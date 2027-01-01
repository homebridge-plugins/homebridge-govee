import { Buffer } from 'node:buffer'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import { applyUserConfig } from '../utils/config-parser.js'
import devicePurifier from './purifier-H7126.js'

/**
 * The H7129 has auto, sleep and turbo modes next to its three speeds. Home has a
 * setting for auto, and the other two can have a switch (#1441). It shares a
 * handler with the H7126, which must stay as it was when it has no such modes.
 */

const ID = 'AA:BB'

/** The mode list of the api, as the owner's log has it, with these modes. */
function listOf(...modes) {
  return {
    workMode: {
      type: 'devices.capabilities.work_mode',
      instance: 'workMode',
      parameters: {
        fields: [
          {
            fieldName: 'workMode',
            options: [
              { name: 'gearMode', value: 1 },
              ...modes,
            ],
          },
          {
            fieldName: 'modeValue',
            options: [
              {
                name: 'gearMode',
                options: [
                  { name: 'Sleep', value: 1 },
                  { name: 'Low', value: 2 },
                  { name: 'High', value: 3 },
                ],
              },
            ],
          },
        ],
      },
    },
  }
}

const SLEEP = { name: 'Sleep', value: 5 }
const AUTO = { name: 'Auto', value: 3 }
const TURBO = { name: 'Turbo', value: 7 }

const BOTH = { showSleepMode: true, showTurboMode: true }

function build({ model = 'H7129', conf = {}, capabilities, accessory, send } = {}) {
  const sent = []
  const usedAccessory = accessory ?? makeAccessory(model, { gvDeviceId: ID })
  if (capabilities) {
    usedAccessory.context.openApiCapabilities = capabilities
  }
  const device = new devicePurifier(makePlatform({
    deviceConf: { [ID]: conf },
    sendDeviceUpdate: send ?? (async (_accessory, params) => {
      sent.push(params)
    }),
  }), usedAccessory)
  device.accessory = usedAccessory
  return { device, accessory: usedAccessory, sent }
}

/** A status message from the device, from the first bytes of each frame. */
function report(device, ...frames) {
  device.externalUpdate({
    source: 'AWS',
    commands: frames.map(frame => Buffer.from(frame.replace(/ /g, '').padEnd(40, '0'), 'hex').toString('base64')),
  })
}

/** The bytes after the checksum is left out, which ends the frame. */
function bytes(params) {
  return Buffer.from(params.value, 'base64').toString('hex').slice(0, 8)
}

/** What Home does when it changes something. */
function set(device, name, value) {
  return device.service.getCharacteristic(name).setHandler(value)
}

function flip(accessory, name, value) {
  return accessory.getService(name).getCharacteristic('On').setHandler(value)
}

function tile(device) {
  return {
    auto: device.service.getCharacteristic('TargetAirPurifierState').value,
    speed: device.service.getCharacteristic('RotationSpeed').value,
  }
}

function switches(accessory) {
  return {
    sleep: accessory.getService('Sleep Mode').getCharacteristic('On').value,
    turbo: accessory.getService('Turbo Mode').getCharacteristic('On').value,
  }
}

function targets(device) {
  return device.service.getCharacteristic('TargetAirPurifierState').props.validValues
}

function logged(accessory) {
  return [
    'log',
    'logWarn',
    'logDebug',
    'logDebugWarn',
  ]
    .flatMap(fn => accessory[fn].messages())
    .join('\n')
}

afterEach(() => {
  vi.useRealTimers()
})

describe('which purifiers offer auto in home', () => {
  it('offers it on an h7129, also without a list from the api', () => {
    expect(targets(build().device)).toEqual([0, 1])
  })

  it('offers it on another model when the api lists it', () => {
    expect(targets(build({
      model: 'H7126',
      capabilities: listOf(AUTO),
    }).device)).toEqual([0, 1])
  })

  it('believes the list of the device over the model', () => {
    expect(targets(build({
      capabilities: listOf(SLEEP),
    }).device)).toEqual([0])
  })
})

describe('an h7126 without modes of its own', () => {
  it.each([
    ['no list', undefined],
    [
      'a list with speeds only',
      listOf(),
    ],
  ])('stays as it was, with %s', async (_name, capabilities) => {
    const { device, accessory, sent } = build({ model: 'H7126', conf: BOTH, capabilities })

    expect(targets(device)).toEqual([0])
    expect(device.service.getCharacteristic('TargetAirPurifierState').setHandler).toBeUndefined()
    expect(accessory.getService('Sleep Mode')).toBeFalsy()
    expect(accessory.getService('Turbo Mode')).toBeFalsy()

    // The speed still counts whatever the mode frame says, and that frame is
    // still recorded
    report(device, 'aa 05 00 03', 'aa 05 01 02')
    expect(tile(device)).toEqual({ auto: 0, speed: 66 })
    expect(logged(accessory)).toContain('aa050003')

    // The same speed again is still left out
    await set(device, 'RotationSpeed', 66)
    expect(sent).toHaveLength(0)
    await set(device, 'RotationSpeed', 99)
    expect(sent.map(bytes)).toEqual(['33050103'])
    expect(accessory.context.cacheMode).toBeUndefined()
  })
})

describe('the modes an h7129 reports', () => {
  // Each pair is from the owner's log
  it.each([
    [
      'low',
      'aa 05 00 01',
      'aa 05 01 01',
      { auto: 0, speed: 33 },
      { sleep: false, turbo: false },
    ],
    [
      'medium',
      'aa 05 00 01',
      'aa 05 01 02',
      { auto: 0, speed: 66 },
      { sleep: false, turbo: false },
    ],
    [
      'high',
      'aa 05 00 01',
      'aa 05 01 03',
      { auto: 0, speed: 99 },
      { sleep: false, turbo: false },
    ],
    [
      'sleep',
      'aa 05 00 05',
      'aa 05 01 04',
      { auto: 0, speed: 33 },
      { sleep: true, turbo: false },
    ],
    [
      'turbo',
      'aa 05 00 07',
      'aa 05 01 05',
      { auto: 0, speed: 99 },
      { sleep: false, turbo: true },
    ],
    // Auto keeps the last manual speed, though the frame says 01
    [
      'auto',
      'aa 05 00 03',
      'aa 05 01 01',
      { auto: 1, speed: 66 },
      { sleep: false, turbo: false },
    ],
  ])('shows %s, whichever frame comes first', (_name, mode, speed, expectedTile, expectedSwitches) => {
    [
      [mode, speed],
      [speed, mode],
    ].forEach((frames) => {
      const { device, accessory } = build({ conf: BOTH })
      report(device, 'aa 05 00 01', 'aa 05 01 02')

      report(device, ...frames)

      expect(tile(device)).toEqual(expectedTile)
      expect(switches(accessory)).toEqual(expectedSwitches)
      expect(logged(accessory)).not.toContain('unrecognised')
    })
  })

  it('does not leave auto for a speed frame that comes alone', () => {
    const { device } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    report(device, 'aa 05 00 03')

    report(device, 'aa 05 01 01')

    expect(tile(device)).toEqual({ auto: 1, speed: 66 })
  })

  it('still records a mode it does not know', () => {
    const { device, accessory } = build()
    report(device, 'aa 05 00 09')
    expect(logged(accessory)).toContain('unrecognised status')
  })

  it('reads the mode from the api, and a level only in manual mode', () => {
    const { device, accessory } = build({
      conf: BOTH,
      capabilities: listOf(SLEEP, AUTO, TURBO),
    })

    device.externalUpdate({
      workMode: { workMode: 1, modeValue: 2 },
    })
    expect(tile(device)).toEqual({ auto: 0, speed: 66 })

    device.externalUpdate({
      workMode: { workMode: 3, modeValue: 1 },
    })
    expect(tile(device)).toEqual({ auto: 1, speed: 66 })

    device.externalUpdate({
      workMode: { workMode: 5, modeValue: 0 },
    })
    expect(tile(device)).toEqual({ auto: 0, speed: 33 })
    expect(switches(accessory)).toEqual({ sleep: true, turbo: false })

    device.externalUpdate({
      workMode: { workMode: 7, modeValue: 0 },
    })
    expect(tile(device)).toEqual({ auto: 0, speed: 99 })
    expect(switches(accessory)).toEqual({ sleep: false, turbo: true })
  })
})

describe('changing the mode of an h7129 from home', () => {
  it('sends auto, and manual with the last speed', async () => {
    const { device, sent } = build({
      capabilities: listOf(SLEEP, AUTO, TURBO),
    })
    report(device, 'aa 05 00 01', 'aa 05 01 02')

    await set(device, 'TargetAirPurifierState', 1)
    await set(device, 'TargetAirPurifierState', 0)

    expect(sent.map(bytes)).toEqual(['33050300', '33050102'])
    expect(sent.map(params => params.openApi.value)).toEqual([
      { workMode: 3, modeValue: 0 },
      { workMode: 1, modeValue: 2 },
    ])
    expect(tile(device)).toEqual({ auto: 0, speed: 66 })
  })

  it('sends a speed in auto, also the one it had before', async () => {
    const { device, sent } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    await set(device, 'TargetAirPurifierState', 1)

    await set(device, 'RotationSpeed', 66)
    expect(bytes(sent[1])).toBe('33050102')
    expect(tile(device)).toEqual({ auto: 0, speed: 66 })

    // Now it is the speed in use, so there is nothing to send
    await set(device, 'RotationSpeed', 66)
    expect(sent).toHaveLength(2)
  })

  it('sends a speed when the mode is not known yet', async () => {
    const { device, sent } = build()
    await set(device, 'RotationSpeed', 33)
    expect(sent.map(bytes)).toEqual(['33050101'])
  })

  it('still turns off and on, and stays in its mode', async () => {
    const { device, sent } = build()
    report(device, 'aa 05 00 03')

    await set(device, 'Active', 1)
    await set(device, 'Active', 0)
    await set(device, 'Active', 1)

    expect(sent.map(({ cmd, value }) => [cmd, value])).toEqual([
      ['statePuri', 1],
      ['statePuri', 0],
      ['statePuri', 1],
    ])
    expect(tile(device).auto).toBe(1)
  })

  it('puts the tile back when auto could not be sent', async () => {
    vi.useFakeTimers()
    const { device } = build({
      send: async () => {
        throw new Error('offline')
      },
    })
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    device.service.updateCharacteristic('TargetAirPurifierState', 1)

    const failed = expect(set(device, 'TargetAirPurifierState', 1)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(3000)
    await failed

    expect(tile(device)).toEqual({ auto: 0, speed: 66 })
  })

  it('puts the speed of turbo back when a speed could not be sent', async () => {
    vi.useFakeTimers()
    const { device } = build({
      send: async () => {
        throw new Error('offline')
      },
    })
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    report(device, 'aa 05 00 07', 'aa 05 01 05')
    device.service.updateCharacteristic('RotationSpeed', 33)

    const failed = expect(set(device, 'RotationSpeed', 33)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(3000)
    await failed

    expect(tile(device)).toEqual({ auto: 0, speed: 99 })
  })
})

// Home gives each part of a scene to the plugin as its own change, all at once
describe('a scene that sets more than one thing', () => {
  it.each([
    [
      'speed first',
      ['RotationSpeed', 99],
      ['TargetAirPurifierState', 1],
    ],
    [
      'mode first',
      ['TargetAirPurifierState', 1],
      ['RotationSpeed', 99],
    ],
  ])('keeps auto when a speed comes with it, %s', async (_name, ...changes) => {
    const { device, sent } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')

    await Promise.all(changes.map(change => set(device, ...change)))

    expect(sent.map(bytes)).toEqual(['33050300'])
  })

  it.each([
    [
      'speed first',
      ['RotationSpeed', 99],
      ['TargetAirPurifierState', 0],
    ],
    [
      'mode first',
      ['TargetAirPurifierState', 0],
      ['RotationSpeed', 99],
    ],
  ])('sends only the new speed when manual comes with it, %s', async (_name, ...changes) => {
    const { device, sent } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    report(device, 'aa 05 00 03')

    await Promise.all(changes.map(change => set(device, ...change)))

    expect(sent.map(bytes)).toEqual(['33050103'])
    expect(tile(device)).toEqual({ auto: 0, speed: 99 })
  })

  it('does not keep showing a speed that was not used', async () => {
    vi.useFakeTimers()
    const { device } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')

    const done = Promise.all([
      set(device, 'TargetAirPurifierState', 1),
      // Home keeps the value it was given once the change is done
      set(device, 'RotationSpeed', 99).then(() => device.service.updateCharacteristic('RotationSpeed', 99)),
    ])
    await vi.advanceTimersByTimeAsync(100)
    await done
    await vi.advanceTimersByTimeAsync(3000)

    expect(tile(device)).toEqual({ auto: 1, speed: 66 })
  })

  it('goes from turbo to sleep when the whole tile is set', async () => {
    const { device, accessory, sent } = build({ conf: BOTH })
    report(device, 'aa 05 00 07')

    await Promise.all([
      flip(accessory, 'Sleep Mode', true),
      flip(accessory, 'Turbo Mode', false),
      set(device, 'TargetAirPurifierState', 0),
      set(device, 'RotationSpeed', 33),
    ])

    expect(sent.map(bytes)).toEqual(['33050500'])
    expect(switches(accessory)).toEqual({ sleep: true, turbo: false })
  })
})

describe('the sleep and turbo switches', () => {
  it('are only there when they are turned on in the config', () => {
    const none = build().accessory
    expect(none.getService('Sleep Mode')).toBeFalsy()
    expect(none.getService('Turbo Mode')).toBeFalsy()

    const one = build({
      conf: { showTurboMode: true },
    }).accessory
    expect(one.getService('Sleep Mode')).toBeFalsy()
    expect(one.getService('Turbo Mode')).toBeTruthy()
  })

  it('go away again when they are turned off in the config', () => {
    const { accessory } = build({ conf: BOTH })
    expect(accessory.getService('Sleep Mode')).toBeTruthy()

    build({ accessory })

    expect(accessory.getService('Sleep Mode')).toBeFalsy()
    expect(accessory.getService('Turbo Mode')).toBeFalsy()
  })

  it('can be set in the config', () => {
    const platform = makePlatform()
    platform.ignoredDevices = []
    platform.log.warn = () => {}
    applyUserConfig(platform, {
      purifierDevices: [
        { deviceId: '12:AB:A1:C5:A8:99:D2:17', showSleepMode: true, showTurboMode: 'false' },
      ],
    })
    expect(platform.deviceConf['12:AB:A1:C5:A8:99:D2:17']).toMatchObject({
      showSleepMode: true,
      showTurboMode: false,
    })
  })

  it('send their mode, with only one of them on at a time', async () => {
    const { device, accessory, sent } = build({
      conf: BOTH,
      capabilities: listOf(SLEEP, AUTO, TURBO),
    })
    report(device, 'aa 05 00 01', 'aa 05 01 02')

    await flip(accessory, 'Sleep Mode', true)
    expect(switches(accessory)).toEqual({ sleep: true, turbo: false })
    await flip(accessory, 'Turbo Mode', true)
    expect(switches(accessory)).toEqual({ sleep: false, turbo: true })
    await set(device, 'TargetAirPurifierState', 1)
    expect(switches(accessory)).toEqual({ sleep: false, turbo: false })
    expect(tile(device)).toEqual({ auto: 1, speed: 66 })

    expect(sent.map(bytes)).toEqual(['33050500', '33050700', '33050300'])
    expect(sent.map(params => params.openApi.value)).toEqual([
      { workMode: 5, modeValue: 0 },
      { workMode: 7, modeValue: 0 },
      { workMode: 3, modeValue: 0 },
    ])
  })

  it('go back to manual with the last speed when they are turned off', async () => {
    const { device, accessory, sent } = build({ conf: BOTH })
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    await flip(accessory, 'Turbo Mode', true)

    await flip(accessory, 'Turbo Mode', false)

    expect(bytes(sent[1])).toBe('33050102')
    expect(switches(accessory)).toEqual({ sleep: false, turbo: false })
    expect(tile(device)).toEqual({ auto: 0, speed: 66 })
  })

  it('change nothing when one that is not in use is turned off', async () => {
    const { device, accessory, sent } = build({ conf: BOTH })
    report(device, 'aa 05 00 03')
    await flip(accessory, 'Turbo Mode', false)
    expect(sent).toHaveLength(0)
  })

  it('know the mode and the last manual speed after a restart', async () => {
    const { device, accessory } = build()
    report(device, 'aa 05 00 01', 'aa 05 01 02')
    report(device, 'aa 05 00 07', 'aa 05 01 05')

    const { sent } = build({ accessory, conf: BOTH })
    expect(switches(accessory)).toEqual({ sleep: false, turbo: true })

    await flip(accessory, 'Turbo Mode', false)
    expect(sent.map(bytes)).toEqual(['33050102'])
  })
})
