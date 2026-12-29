import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import platformLang from '../lib/utils/lang-en.js'
import { holdTiles, releaseTile } from '../lib/utils/unconnected-tile.js'
import { FakeAccessory, makePlatform } from './harness.js'

/**
 * Start-up while a part of Govee's cloud cannot be reached.
 *
 * This runs the real start-up. Only the requests to Govee are fake.
 */

// Sockets that never touch the network
vi.mock('node:dgram', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeSocket extends EventEmitter {
    bind(_port, callback) {
      setImmediate(() => {
        callback?.()
        this.emit('listening')
      })
    }

    addMembership() {}
    address() {
      return { address: '0.0.0.0', port: 4002 }
    }

    send(_message, _port, _host, callback) {
      callback?.(null)
    }

    close() {}
  }
  const createSocket = () => new FakeSocket()
  return {
    default: { createSocket },
    createSocket,
  }
})

const aws = vi.hoisted(() => ({ connect: undefined }))
vi.mock('../lib/connection/aws.js', () => ({
  default: class {
    connect() {
      return aws.connect()
    }

    async requestUpdate() {}
  },
}))
vi.mock('../lib/utils/functions.js', async importOriginal => ({
  ...await importOriginal(),
  pfxToCertAndKey: async () => ({ cert: 'cert', key: 'key' }),
}))

// These build HomeKit characteristic classes, which need the real HAP library
vi.mock('../lib/utils/custom-chars.js', async () => {
  const { nameProxy } = await import('./harness.js')
  return {
    default: function CustomChars() { return nameProxy() },
  }
})
vi.mock('../lib/utils/eve-chars.js', async () => {
  const { nameProxy } = await import('./harness.js')
  return {
    default: function EveChars() { return nameProxy() },
  }
})
vi.mock('../lib/fakegato/fakegato-history.js', () => ({
  default: () => class {
    addEntry() {}
    getInitialTime() {
      return 0
    }
  },
}))

const PLUG = 'AA:BB:CC:DD:EE:FF:20:01'
const LIGHT = 'AA:BB:CC:DD:EE:FF:20:02'

const tempDirs = []
const running = []

// The platform keeps its device lists at module level, so each test loads a
// fresh copy to start from nothing
let GoveePlatform
let HttpClient
let LanClient
beforeEach(async () => {
  vi.resetModules()
  aws.connect = async () => {}
  HttpClient = (await import('../lib/connection/http.js')).default
  LanClient = (await import('../lib/connection/lan.js')).default
  GoveePlatform = (await import('../lib/platform.js')).default
})

afterEach(() => {
  running.splice(0).forEach(instance => instance.pluginShutdown())
  vi.restoreAllMocks()
  // Start-up can still be writing its cache here, and then a delete has to be
  // tried again
  tempDirs.splice(0).forEach(dir => rmSync(dir, {
    force: true,
    maxRetries: 10,
    recursive: true,
    retryDelay: 20,
  }))
})

/**
 * Make a platform that is ready to start. `govee.answer` stands in for each
 * request to the account, and can throw or wait.
 */
function preparePlatform(govee = {}, cached = []) {
  const answer = govee.answer ?? (async () => {})
  vi.spyOn(HttpClient.prototype, 'login').mockImplementation(async () => {
    await answer()
    return {
      accountId: '1',
      topic: 'GA/1',
      token: 'token',
      client: 'client',
      endpoint: 'host',
      iotPass: 'pass',
      iot: 'aW90',
    }
  })
  vi.spyOn(HttpClient.prototype, 'logout').mockImplementation(async () => {})
  vi.spyOn(HttpClient.prototype, 'getTapToRuns').mockImplementation(async () => [])
  vi.spyOn(HttpClient.prototype, 'getDevices').mockImplementation(async () => {
    await answer()
    return [
      {
        device: PLUG,
        deviceName: 'Plug',
        sku: 'H5080',
        deviceExt: {
          deviceSettings: JSON.stringify({ topic: 'GD/plug' }),
        },
      },
    ]
  })
  vi.spyOn(LanClient.prototype, 'getDevices').mockImplementation(async function () {
    if (govee.lanLight) {
      this.lanDevices.push({ device: LIGHT, ip: '192.0.2.1', sku: 'H6008' })
    }
    return this.lanDevices
  })

  const storagePath = mkdtempSync(join(tmpdir(), 'govee-start-'))
  tempDirs.push(storagePath)
  const harness = makePlatform()
  const api = {
    ...harness.api,
    hap: {
      ...harness.api.hap,
      HAPLibraryVersion: () => 'test',
    },
    on: () => {},
    serverVersion: 'test',
    user: {
      storagePath: () => storagePath,
    },
    versionGreaterOrEqual: () => true,
  }
  const instance = new GoveePlatform(harness.log, {
    bleDisable: true,
    username: 'someone@example.com',
    password: 'test-password',
  }, api)
  running.push(instance)
  cached.forEach(accessory => instance.configureAccessory(accessory))
  return { instance, log: harness.log }
}

const lines = log => log.entries.map(entry => entry.args.join(' '))

describe('the AWS server not being there at start-up', () => {
  // Start-up takes a few milliseconds here, so this is long enough to be sure
  const outcome = started => Promise.race([
    started.then(() => 'finished'),
    new Promise(resolve => setTimeout(resolve, 1000, 'still waiting')),
  ])

  it('still starts the updates over the home network', async () => {
    aws.connect = () => new Promise(() => {})
    const { instance, log } = preparePlatform({ lanLight: true })

    expect(await outcome(instance.pluginSetup())).toBe('finished')
    expect(instance.lanClient.devicesPolling).toBeDefined()
    expect(instance.lanClient.statusPolling).toBeDefined()
    expect(lines(log).some(line => line.includes('AWS every 60s'))).toBe(true)
  })

  it('starts the AWS updates once it does answer', async () => {
    let answer
    aws.connect = () => new Promise((resolve) => {
      answer = resolve
    })
    const { instance } = preparePlatform()
    expect(await outcome(instance.pluginSetup())).toBe('finished')
    expect(instance.refreshAWSInterval).toBeUndefined()

    answer()
    await vi.waitFor(() => expect(instance.refreshAWSInterval).toBeDefined())
  })

  it('keeps the other connections when AWS refuses', async () => {
    aws.connect = async () => {
      throw new Error('refused')
    }
    const { instance, log } = preparePlatform({ lanLight: true })
    await instance.pluginSetup()
    await vi.waitFor(() => expect(lines(log).some(line => line.includes('refused'))).toBe(true))

    expect(instance.isShuttingDown).toBe(false)
    expect(instance.lanClient.statusPolling).toBeDefined()
  })

  it('does not start the AWS updates after a shutdown', async () => {
    let answer
    aws.connect = () => new Promise((resolve) => {
      answer = resolve
    })
    const { instance } = preparePlatform()
    expect(await outcome(instance.pluginSetup())).toBe('finished')

    instance.pluginShutdown()
    answer()
    await new Promise(resolve => setImmediate(resolve))
    expect(instance.refreshAWSInterval).toBeUndefined()
  })
})

describe('a saved tile whose device is not connected yet', () => {
  const noInternet = () => {
    throw Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH', isAxiosError: true })
  }
  const wrongPassword = () => {
    throw new Error('Incorrect password')
  }

  function savedPlug() {
    const accessory = new FakeAccessory('Plug', `uuid-${PLUG}`)
    Object.assign(accessory.context, { gvDeviceId: PLUG, gvModel: 'H5080' })
    accessory.getService('AccessoryInformation').getCharacteristic('Identify').setProps({
      perms: ['pw'],
    })
    const outlet = accessory.addService('Outlet')
    const power = outlet.getCharacteristic('On').setProps({
      perms: ['ev', 'pr', 'pw'],
    })
    const inUse = outlet.getCharacteristic('OutletInUse').setProps({
      perms: ['ev', 'pr'],
    })
    const name = outlet.getCharacteristic('ConfiguredName').setProps({
      perms: ['ev', 'pr', 'pw'],
    })
    power.updateValue(true)
    return { accessory, inUse, name, power }
  }

  it('refuses a tap while the cloud has not answered yet', async () => {
    const { accessory, inUse, power } = savedPlug()
    const { instance, log } = preparePlatform({
      answer: () => new Promise(() => {}),
    }, [accessory])
    instance.pluginSetup()

    // Right away, as the Home app can use the tile from here on
    expect(() => power.setHandler(false)).toThrow('-70402')
    expect(power.value).toBe(true)
    expect(lines(log).some(line => line.includes(platformLang.devNotReady))).toBe(true)

    // Only what can be changed from HomeKit, and never Homebridge's own control
    expect(inUse.setHandler).toBeUndefined()
    expect(accessory.getService('AccessoryInformation').getCharacteristic('Identify').setHandler).toBeUndefined()
  })

  it('refuses a tap without internet, and works once the cloud is back', async () => {
    const { accessory, name, power } = savedPlug()
    const govee = { answer: noInternet }
    const { instance } = preparePlatform({
      answer: () => govee.answer(),
    }, [accessory])
    await instance.pluginSetup()
    expect(accessory.control).toBeUndefined()
    expect(() => power.setHandler(false)).toThrow('-70402')

    govee.answer = async () => {}
    clearTimeout(instance.cloudRetryTimer)
    await instance.retryCloud()

    const sent = vi.spyOn(instance, 'sendDeviceUpdate').mockImplementation(async () => true)
    await power.setHandler(false)
    expect(sent).toHaveBeenCalledOnce()
    expect(name.setHandler).toBeUndefined()
  })

  it('refuses a tap when govee does not accept the login', async () => {
    const { accessory, power } = savedPlug()
    const { instance } = preparePlatform({ answer: wrongPassword }, [accessory])
    await instance.pluginSetup()

    expect(accessory.control).toBeUndefined()
    expect(() => power.setHandler(false)).toThrow('-70402')
  })

  it('gives a saved Tap-to-Run switch back too', async () => {
    const accessory = new FakeAccessory('Evening', 'uuid-ttr_1')
    Object.assign(accessory.context, { gvDeviceId: 'ttr_1', gvModel: 'Tap-to-Run' })
    const name = accessory.addService('Switch').getCharacteristic('ConfiguredName').setProps({
      perms: ['pw'],
    })
    const { instance } = preparePlatform({ answer: noInternet }, [accessory])
    const started = instance.pluginSetup()
    expect(name.setHandler).toBeDefined()

    instance.initialiseTapToRunSwitch({ id: '1', name: 'Evening', actions: [] })
    expect(accessory.control).toBeDefined()
    expect(name.setHandler).toBeUndefined()
    await started
  })

  it('clears the error of a refused tap after two seconds, or once the device is there', () => {
    vi.useFakeTimers()
    try {
      const { accessory, power } = savedPlug()
      const update = vi.spyOn(power, 'updateValue')
      holdTiles(makePlatform(), [accessory])

      expect(() => power.setHandler(false)).toThrow('-70402')
      expect(update).not.toHaveBeenCalled()
      vi.advanceTimersByTime(2000)
      expect(update.mock.calls).toEqual([
        [true],
      ])

      expect(() => power.setHandler(false)).toThrow('-70402')
      releaseTile(accessory)
      expect(update.mock.calls).toEqual([
        [true],
        [true],
      ])

      // And not again later, when the device can have changed it
      vi.advanceTimersByTime(5000)
      expect(update).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
