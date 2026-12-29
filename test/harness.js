import { promises } from 'node:fs'

/**
 * A stand-in for Homebridge, good enough to build a device and look at what it
 * created.
 *
 * Services and characteristics are identified by their name rather than by a
 * real HAP UUID. The point of this harness is to notice when a change alters
 * what a device offers, and a name is what someone reading that diff can act
 * on. It does mean the harness cannot tell us whether HomeKit would accept a
 * given characteristic on a given service - that is a job for a real device.
 */

/**
 * HAP hangs a characteristic's allowed values off the characteristic itself, so
 * plugin code uses the same expression as both a name and a namespace:
 *
 *   updateCharacteristic(hapChar.ContactSensorState, hapChar.ContactSensorState.CONTACT_DETECTED)
 *
 * Without these a test could only ever assert `undefined === undefined`, which
 * is a test that cannot fail. Add an entry when a device starts using one.
 */
const CHARACTERISTIC_VALUES = {
  ContactSensorState: { CONTACT_DETECTED: 0, CONTACT_NOT_DETECTED: 1 },
}

/**
 * Returns an object where any property read gives back its own name, so
 * `Service.Fan` is the string 'Fan'. Homebridge hands out classes here; we only
 * ever need something unique and readable to use as a key.
 *
 * A name that has allowed values above comes back as an object that still reads
 * as its own name, with the values hanging off it. The objects are cached so the
 * same one comes back every time, and services key on `String(name)` so a plain
 * string from a test finds the same characteristic.
 */
function nameProxy() {
  const cache = new Map()
  return new Proxy({}, {
    get: (_target, prop) => {
      if (typeof prop !== 'string') {
        return undefined
      }
      if (!CHARACTERISTIC_VALUES[prop]) {
        return prop
      }
      if (!cache.has(prop)) {
        cache.set(prop, {
          ...CHARACTERISTIC_VALUES[prop],
          toString: () => prop,
        })
      }
      return cache.get(prop)
    },
    has: () => true,
  })
}

class FakeCharacteristic {
  constructor(name) {
    this.name = name
    this.props = {}
    this.value = defaultValueFor(name)
  }

  onGet(fn) {
    this.getHandler = fn
    return this
  }

  onSet(fn) {
    this.setHandler = fn
    return this
  }

  removeOnSet() {
    this.setHandler = undefined
    return this
  }

  setProps(props) {
    Object.assign(this.props, props)
    return this
  }

  updateValue(value) {
    this.value = value
    return this
  }

  getValue() {
    return this.value
  }
}

/**
 * HomeKit characteristics start at a sensible zero value. A handler often reads
 * one back during setup to seed its cache, so returning undefined here would
 * change behaviour rather than just observe it.
 */
function defaultValueFor(name) {
  if (name === 'On' || name === 'OutletInUse' || name === 'StatusLowBattery') {
    return false
  }
  if (name === 'ColorTemperature') {
    return 140
  }
  return 0
}

class FakeService {
  constructor(type, name, subtype) {
    this.type = type
    // Real HAP has no `.type` field - accessory lookups actually match on the
    // service's UUID/constructor. `.type` above is kept only because so much
    // of this suite already asserts against it as a readable stand-in for
    // that; `hapType` is the separate field lookups match against, so a test
    // can delete `.type` to see what code looks like against a real Service
    this.hapType = type
    this.displayName = name
    this.subtype = subtype
    this.characteristics = new Map()
    this.isPrimary = false
    this.linked = []
  }

  getCharacteristic(name) {
    // Keyed on the plain name, so a characteristic carrying allowed values
    // (a String object - see nameProxy) and a plain string from a test both
    // reach the same one
    const key = String(name)
    // Real HAP adds an optional characteristic on first read, so this does too
    if (!this.characteristics.has(key)) {
      this.characteristics.set(key, new FakeCharacteristic(key))
    }
    return this.characteristics.get(key)
  }

  testCharacteristic(name) {
    return this.characteristics.has(String(name))
  }

  addCharacteristic(name) {
    return this.getCharacteristic(name)
  }

  removeCharacteristic(characteristic) {
    this.characteristics.delete(String(characteristic?.name ?? characteristic))
  }

  updateCharacteristic(name, value) {
    this.getCharacteristic(name).value = value
    return this
  }

  setCharacteristic(name, value) {
    this.getCharacteristic(name).value = value
    return this
  }

  setPrimaryService(isPrimary = true) {
    this.isPrimary = isPrimary
    return this
  }

  addLinkedService(service) {
    this.linked.push(service)
    return this
  }
}

class FakeAccessory {
  constructor(displayName, uuid) {
    this.displayName = displayName
    this.UUID = uuid
    this.context = {}
    this.services = []
    this.controllers = []

    // Homebridge always provides this one, before any handler runs
    this.addService('AccessoryInformation')
  }

  /**
   * Homebridge looks a service up by its type or by its display name, and
   * handlers rely on the name form to find and clear out a tile left behind
   * from a previous setting. Matching only the type would silently skip that.
   */
  getService(nameOrType) {
    return this.services.find(service => service.hapType === nameOrType)
      || this.services.find(service => service.displayName === nameOrType)
  }

  /**
   * Real HAP looks a service up this way by its type and subtype together,
   * which is what distinguishes two services of the same type (e.g. two
   * Lightbulbs) on one accessory. `getService` alone cannot do that - it only
   * matches by type OR by display name.
   */
  getServiceById(type, subtype) {
    return this.services.find(service => service.hapType === type && service.subtype === subtype)
  }

  addService(type, name, subtype) {
    const service = new FakeService(type, name, subtype)
    this.services.push(service)
    return service
  }

  removeService(service) {
    this.services = this.services.filter(existing => existing !== service)
  }

  configureController(controller) {
    this.controllers.push(controller)
  }
}

/**
 * Every log call is captured rather than printed. A device that fails to
 * initialise is only reported through a warning, so a snapshot that ignored
 * these would record the failure as though it were the intended result.
 */
function makeLog() {
  const entries = []
  const record = level => (...args) => entries.push({ level, args })
  const log = record('info')
  log.warn = record('warn')
  log.error = record('error')
  log.debug = record('debug')
  log.entries = entries
  return log
}

/**
 * A device id for a test device.
 *
 * The platform keeps a module-level map of everything it has already set up,
 * and reuses the cached accessory when it sees a device id it knows. That is
 * right in production and wrong here, where each build should start from
 * nothing - so every call gets its own id.
 */
let deviceCounter = 0
function deviceIdFor(model) {
  deviceCounter += 1
  const hex = [...model].map(char => char.charCodeAt(0).toString(16).padStart(2, '0'))
  const suffix = deviceCounter.toString(16).padStart(6, '0').match(/../g)
  return [
    ...hex.slice(0, 4),
    ...suffix,
  ].join(':').toUpperCase()
}

export function makePlatform(overrides = {}) {
  const log = makeLog()
  const accessories = new Map()

  const platform = {
    log,
    config: { disableDeviceLogging: false },
    deviceConf: {},
    accessories,
    api: {
      hap: {
        Service: nameProxy(),
        Characteristic: nameProxy(),
        Categories: nameProxy(),
        Formats: { FLOAT: 'float', UINT16: 'uint16' },
        uuid: {
          generate: input => `uuid-${input}`,
        },
        HapStatusError: class extends Error {},
        AdaptiveLightingController: class {
          constructor(service, options) {
            this.service = service
            this.options = options
          }
        },
      },
      on: () => {},
      platformAccessory: FakeAccessory,
      updatePlatformAccessories: () => {},
      // The platform keeps its own private list of accessories, so these are
      // where a test can get hold of what was actually built
      registerPlatformAccessories: (_name, _alias, added) => {
        added.forEach(accessory => accessories.set(accessory.UUID, accessory))
      },
      publishExternalAccessories: (_name, added) => {
        added.forEach(accessory => accessories.set(accessory.UUID, accessory))
      },
      unregisterPlatformAccessories: (_name, _alias, removed) => {
        removed.forEach(accessory => accessories.delete(accessory.UUID))
      },
    },
    cusChar: nameProxy(),
    eveChar: nameProxy(),
    eveService: class {
      constructor(type, accessory) {
        this.type = type
        this.accessory = accessory
      }

      addEntry() {}
      getInitialTime() {
        return 0
      }
    },
    storageClientData: false,
    storageData: {
      getItem: async () => null,
      setItem: async () => {},
    },
    sendDeviceUpdate: async () => {},
    updateAccessoryStatus: () => {},
    ...overrides,
  }

  return platform
}

/**
 * Records every call, so a test can look at what was logged without pulling in
 * a mocking library here.
 */
function recorder() {
  const calls = []
  const fn = (...args) => calls.push(args)
  fn.calls = calls
  fn.messages = () => calls.map(call => String(call[0]))
  return fn
}

/**
 * An accessory ready to hand to a device handler directly, for the behaviour
 * the model snapshot cannot see - how a device reads a message back.
 */
export function makeAccessory(model, context = {}) {
  const accessory = new FakeAccessory(model, `uuid-${model}`)
  Object.assign(accessory.context, { gvModel: model, gvDeviceId: 'AA:BB' }, context)
  accessory.log = recorder()
  accessory.logWarn = recorder()
  accessory.logDebug = recorder()
  accessory.logDebugWarn = recorder()
  return accessory
}

/**
 * Delete the folders a test made. The plugin can still be writing a file there,
 * and then a delete has to be tried again. `rmSync` has the same options, but
 * on Node 26 it gives up at once.
 */
export async function deleteFolders(folders) {
  await Promise.all(folders.map(folder => promises.rm(folder, {
    force: true,
    maxRetries: 10,
    recursive: true,
    retryDelay: 20,
  })))
}

export { deviceIdFor, FakeAccessory, FakeService, nameProxy }
