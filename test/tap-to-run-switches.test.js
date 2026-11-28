import { afterEach, describe, expect, it, vi } from 'vitest'

import GoveePlatform from '../lib/platform.js'
import { makeAccessory, makePlatform } from './harness.js'

const DEVICE_A = '28:95:C0:EA:F2:C4:6D:43'
const DREAMVIEW = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='
const SCENE_B = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='

function makeComponents(name = 'Movie Night', ptReal = DREAMVIEW) {
  return [
    {
      oneClicks: [
        {
          siriEngineId: 40017007,
          name,
          iotRules: [
            {
              deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Prism' },
              rule: [
                {
                  iotMsg: JSON.stringify({
                    msg: {
                      cmd: 'ptReal',
                      data: {
                        command: [ptReal],
                      },
                    },
                  }),
                },
              ],
            },
          ],
        },
      ],
    },
  ]
}

function makeHarnessPlatform(overrides = {}) {
  const logs = []
  const warnings = []
  const debugWarnings = []
  const registered = []
  const updated = []
  const unregistered = []
  const base = makePlatform()
  const platform = {
    logs,
    warnings,
    debugWarnings,
    registered,
    updated,
    unregistered,
    isShuttingDown: false,
    api: {
      ...base.api,
      hap: {
        ...base.api.hap,
        uuid: {
          generate: id => `uuid-${id}`,
        },
      },
      registerPlatformAccessories: vi.fn((_name, _alias, accs) => {
        registered.push(...accs)
      }),
      updatePlatformAccessories: vi.fn((accs) => {
        updated.push(...accs)
      }),
      unregisterPlatformAccessories: vi.fn((_name, _alias, accs) => {
        unregistered.push(...accs)
      }),
    },
    config: {
      tapToRunSwitches: true,
    },
    deviceConf: {},
    ignoredDevices: [],
    httpClient: false,
    storageClientData: false,
    log: Object.assign((...args) => logs.push(args.join(' ')), {
      warn: (...args) => warnings.push(args.join(' ')),
      debug: () => {},
      debugWarn: (...args) => debugWarnings.push(args.join(' ')),
      error: () => {},
    }),
    isTapToRunSwitchAccessory: GoveePlatform.prototype.isTapToRunSwitchAccessory,
    findTapToRunTarget: GoveePlatform.prototype.findTapToRunTarget,
    applyAccessoryLogging: GoveePlatform.prototype.applyAccessoryLogging,
    initialiseTapToRunSwitch: GoveePlatform.prototype.initialiseTapToRunSwitch,
    applyTapToRunSwitches: GoveePlatform.prototype.applyTapToRunSwitches,
    loadTapToRunSwitches: GoveePlatform.prototype.loadTapToRunSwitches,
    removeAccessory: GoveePlatform.prototype.removeAccessory,
    addAccessory: vi.fn((device) => {
      const acc = makeAccessory(device.model, {
        gvDeviceId: device.device,
        gvModel: device.model,
      })
      acc.UUID = `uuid-${device.device}`
      acc.displayName = device.deviceName
      acc.updateDisplayName = vi.fn((nextName) => {
        acc.displayName = nextName
      })
      registered.push(acc)
      return acc
    }),
    sendDeviceUpdate: vi.fn(async () => true),
    ...overrides,
  }
  return platform
}

const configuredToClean = []

function registerCached(platform, accessory) {
  GoveePlatform.prototype.configureAccessory.call(platform, accessory)
  configuredToClean.push({ platform, accessory })
  return accessory
}

afterEach(() => {
  while (configuredToClean.length > 0) {
    const { platform, accessory } = configuredToClean.pop()
    GoveePlatform.prototype.removeAccessory.call(platform, accessory)
  }
})

describe('platform Tap-to-Run switch wiring (#1409)', () => {
  it('reuses cached switch accessory on rename using updateDisplayName, updates actions, and preserves UUID', () => {
    const platform = makeHarnessPlatform()
    const cached = makeAccessory('Tap-to-Run', {
      gvDeviceId: 'ttr_40017007',
      gvModel: 'Tap-to-Run',
      isTapToRunSwitch: true,
      tapToRunId: '40017007',
      tapToRunActions: [
        { deviceId: DEVICE_A, ptReal: DREAMVIEW },
      ],
    })
    cached.UUID = 'uuid-ttr_40017007'
    cached.displayName = 'Old Name'
    cached.updateDisplayName = vi.fn((name) => {
      cached.displayName = name
    })
    registerCached(platform, cached)

    platform.initialiseTapToRunSwitch({
      id: '40017007',
      name: 'New Name',
      actions: [
        { deviceId: DEVICE_A, ptReal: SCENE_B },
      ],
    })

    expect(platform.addAccessory).not.toHaveBeenCalled()
    expect(cached.updateDisplayName).toHaveBeenCalledWith('New Name')
    expect(cached.displayName).toBe('New Name')
    expect(cached.context.tapToRunActions).toEqual([
      { deviceId: DEVICE_A, ptReal: SCENE_B },
    ])
    expect(cached.getService('AccessoryInformation').getCharacteristic('Name').value).toBe('New Name')
    expect(cached.getService('AccessoryInformation').getCharacteristic('ConfiguredName').value).toBe('New Name')
    expect(platform.logs.some(line => line.includes('Old Name') && line.includes('New Name'))).toBe(true)
    expect(cached.control).toBeDefined()
  })

  it('re-hydrates cached Tap-to-Run switches from accessory context when fetch fails and disk cache is missing', async () => {
    const platform = makeHarnessPlatform({
      storageClientData: false,
      httpClient: {
        getTapToRuns: vi.fn(async () => {
          throw new Error('network down')
        }),
      },
    })
    const light = makeAccessory('R707A', {
      gvDeviceId: DEVICE_A,
      useLanControl: true,
    })
    light.UUID = `uuid-${DEVICE_A}`
    light.control = {}
    registerCached(platform, light)

    const cachedSwitch = makeAccessory('Tap-to-Run', {
      gvDeviceId: 'ttr_40017007',
      gvModel: 'Tap-to-Run',
      isTapToRunSwitch: true,
      tapToRunId: '40017007',
      tapToRunActions: [
        { deviceId: DEVICE_A, ptReal: DREAMVIEW },
      ],
    })
    cachedSwitch.UUID = 'uuid-ttr_40017007'
    cachedSwitch.displayName = 'Movie Night'
    registerCached(platform, cachedSwitch)

    const result = await platform.loadTapToRunSwitches(null)
    expect(result.fetched).toBe(false)
    expect(result.warned).toBe(false)

    platform.applyTapToRunSwitches(result)

    expect(cachedSwitch.control).toBeDefined()
    const onChar = cachedSwitch.getService('Switch').getCharacteristic('On')
    onChar.value = true
    await onChar.setHandler(true)
    expect(platform.sendDeviceUpdate).toHaveBeenCalledWith(light, {
      cmd: 'rgbScene',
      value: [DREAMVIEW],
    })
  })

  it('does not create brand-new switches from stale disk cache during a failed fetch', () => {
    const platform = makeHarnessPlatform()
    platform.applyTapToRunSwitches({
      fetched: false,
      switches: [
        {
          id: '99999',
          name: 'Deleted Switch',
          actions: [
            { deviceId: DEVICE_A, ptReal: DREAMVIEW },
          ],
        },
      ],
    })

    expect(platform.addAccessory).not.toHaveBeenCalled()
  })

  it('prefers persisted accessory context over stale disk cache during an outage', () => {
    const platform = makeHarnessPlatform()
    const cachedSwitch = makeAccessory('Tap-to-Run', {
      gvDeviceId: 'ttr_40017007',
      gvModel: 'Tap-to-Run',
      isTapToRunSwitch: true,
      tapToRunId: '40017007',
      tapToRunActions: [
        { deviceId: DEVICE_A, ptReal: SCENE_B },
      ],
    })
    cachedSwitch.UUID = 'uuid-ttr_40017007'
    cachedSwitch.displayName = 'Newer Name'
    registerCached(platform, cachedSwitch)

    platform.applyTapToRunSwitches({
      fetched: false,
      switches: [
        {
          id: '40017007',
          name: 'Stale Disk Name',
          actions: [
            { deviceId: DEVICE_A, ptReal: DREAMVIEW },
          ],
        },
      ],
    })

    expect(cachedSwitch.displayName).toBe('Newer Name')
    expect(cachedSwitch.context.tapToRunActions).toEqual([
      { deviceId: DEVICE_A, ptReal: SCENE_B },
    ])
  })

  it('findTapToRunTarget skips uninitialised accessories, Tap-to-Run switches, and Scene Selector TVs, but matches initialised external RGB lights', () => {
    const platform = makeHarnessPlatform()

    const uninitialisedLight = makeAccessory('R707A', {
      gvDeviceId: DEVICE_A,
      useLanControl: true,
    })
    uninitialisedLight.UUID = 'uuid-uninitialised-light'
    registerCached(platform, uninitialisedLight)

    const switchAcc = makeAccessory('Tap-to-Run', {
      gvDeviceId: DEVICE_A,
      isTapToRunSwitch: true,
    })
    switchAcc.UUID = 'uuid-switch-collision'
    switchAcc.control = {}
    registerCached(platform, switchAcc)

    const sceneTvAcc = makeAccessory('R707A', {
      gvDeviceId: DEVICE_A,
      isExternal: true,
      sceneOptions: [
        { name: 'Forest' },
      ],
    })
    sceneTvAcc.UUID = 'uuid-scene-tv'
    sceneTvAcc.control = {}
    registerCached(platform, sceneTvAcc)

    expect(platform.findTapToRunTarget(DEVICE_A)).toBeNull()

    const externalLight = makeAccessory('R707A', {
      gvDeviceId: DEVICE_A,
      isExternal: true,
      useLanControl: true,
    })
    externalLight.UUID = 'uuid-external-light'
    externalLight.control = {}
    registerCached(platform, externalLight)

    expect(platform.findTapToRunTarget(DEVICE_A)).toBe(externalLight)
  })

  it('returns null from loadTapToRunSwitches when tapToRunSwitches is disabled', async () => {
    const getTapToRuns = vi.fn(async () => makeComponents())
    const platform = makeHarnessPlatform({
      config: { tapToRunSwitches: false },
      httpClient: { getTapToRuns },
    })

    const result = await platform.loadTapToRunSwitches(null)
    expect(result).toBeNull()
    expect(getTapToRuns).not.toHaveBeenCalled()
  })

  it('reuses a single getTapToRuns() fetch across scenes and switches on both success and failure', async () => {
    const getTapToRuns = vi.fn(async () => makeComponents())
    const platform = makeHarnessPlatform({
      config: { tapToRunSwitches: true },
      deviceConf: {
        [DEVICE_A]: { sceneSelectorTapToRun: true },
      },
      httpClient: { getTapToRuns },
    })
    const devices = [
      { device: DEVICE_A, model: 'R707A', deviceName: 'Prism' },
    ]

    const sceneRes = await GoveePlatform.prototype.loadTapToRunScenes.call(platform, devices)
    const switchRes = await platform.loadTapToRunSwitches(sceneRes)

    expect(getTapToRuns).toHaveBeenCalledTimes(1)
    expect(switchRes.fetched).toBe(true)
    expect(switchRes.switches).toHaveLength(1)

    // Failure path also makes only 1 call and emits only 1 warning across both loaders
    const failingGet = vi.fn(async () => {
      throw new Error('503 unavailable')
    })
    const failPlatform = makeHarnessPlatform({
      config: { tapToRunSwitches: true },
      deviceConf: {
        [DEVICE_A]: { sceneSelectorTapToRun: true },
      },
      httpClient: { getTapToRuns: failingGet },
    })
    const failSceneRes = await GoveePlatform.prototype.loadTapToRunScenes.call(failPlatform, devices)
    const failSwitchRes = await failPlatform.loadTapToRunSwitches(failSceneRes)

    expect(failingGet).toHaveBeenCalledTimes(1)
    expect(failSceneRes.warned).toBe(true)
    expect(failSwitchRes.warned).toBe(false)
    expect(failPlatform.warnings).toHaveLength(1)
  })

  it('disposes switch timers on pluginShutdown and removeAccessory', () => {
    const platform = makeHarnessPlatform()
    const dispose = vi.fn()
    const cachedSwitch = makeAccessory('Tap-to-Run', {
      gvDeviceId: 'ttr_40017007',
      isTapToRunSwitch: true,
    })
    cachedSwitch.UUID = 'uuid-ttr_40017007'
    cachedSwitch.control = { dispose }
    registerCached(platform, cachedSwitch)

    GoveePlatform.prototype.pluginShutdown.call(platform)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(platform.isShuttingDown).toBe(true)

    platform.removeAccessory(cachedSwitch)
    expect(dispose).toHaveBeenCalledTimes(2)
  })

  it('does not share defaultConfig across separate GoveePlatform instances', () => {
    const base = makePlatform()
    const api = {
      ...base.api,
      serverVersion: '1.8.0',
      versionGreaterOrEqual: () => true,
      hap: {
        ...base.api.hap,
        HAPLibraryVersion: () => '0.12.0',
      },
      on: vi.fn(),
    }
    const log = Object.assign(() => {}, {
      warn: () => {},
      debug: () => {},
      error: () => {},
    })

    const p1 = new GoveePlatform(log, { tapToRunSwitches: true }, api)
    const p2 = new GoveePlatform(log, {}, api)

    expect(p1.config.tapToRunSwitches).toBe(true)
    expect(p2.config.tapToRunSwitches).toBe(false)
  })
})
