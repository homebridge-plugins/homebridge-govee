import { describe, expect, it } from 'vitest'

import GoveePlatform from '../lib/platform.js'
import { getWorkMode, readWorkMode } from '../lib/utils/work-mode.js'
import { deviceIdFor, makePlatform } from './harness.js'

/**
 * Models differ in how they number their modes over the official api, and Govee
 * accepts a wrong number, says it worked and does nothing. The lists below are
 * the ones real devices gave, apart from the H7122 one, which has the names its
 * older api used.
 */
function listOf(modes, levels = []) {
  return {
    workMode: {
      type: 'devices.capabilities.work_mode',
      instance: 'workMode',
      parameters: {
        dataType: 'STRUCT',
        fields: [
          { fieldName: 'workMode', options: modes },
          { fieldName: 'modeValue', options: levels },
        ],
      },
    },
  }
}

const GEAR_LEVELS = {
  name: 'gearMode',
  options: [
    { name: 'Low', value: 1 },
    { name: 'Medium', value: 2 },
    { name: 'High', value: 3 },
  ],
}

// H7131 and H713C
const HEATER = listOf(
  [
    { name: 'gearMode', value: 1 },
    { name: 'Fan', value: 9 },
    { name: 'Auto', value: 3 },
  ],
  [
    GEAR_LEVELS,
    { name: 'Fan', defaultValue: 0 },
    { name: 'Auto', defaultValue: 0 },
  ],
)

// H7121
const PURIFIER = listOf(
  [
    { name: 'High', value: 3 },
    { name: 'Medium', value: 2 },
    { name: 'Low', value: 1 },
    { name: 'Sleep', value: 16 },
  ],
  [
    { name: 'High', defaultValue: 0 },
    { name: 'Medium', defaultValue: 0 },
    { name: 'Low', defaultValue: 0 },
    { name: 'Sleep', defaultValue: 0 },
  ],
)

const PURIFIER_WITH_AUTO = listOf(
  [
    { name: 'gearMode', value: 1 },
    { name: 'Auto mode', value: 3 },
    { name: 'Sleep mode', value: 5 },
  ],
  [GEAR_LEVELS],
)

// H8120
const ICE_MAKER = listOf(
  [
    { name: 'IceMakingMode', value: 1 },
  ],
  [
    {
      name: 'IceMakingMode',
      options: [
        { name: 'Small Nugget', value: 1 },
        { name: 'Medium Nugget', value: 2 },
        { name: 'Large Nugget', value: 3 },
      ],
    },
  ],
)

function build(model, capabilities) {
  const sent = []
  const instance = new GoveePlatform()
  Object.assign(instance, makePlatform({
    sendDeviceUpdate: async (_accessory, params) => sent.push(params),
  }))
  const device = {
    device: deviceIdFor(model),
    deviceName: model,
    model,
  }
  instance.initialiseDevice(device)
  const accessory = instance.accessories.get(instance.api.hap.uuid.generate(device.device))
  accessory.context.openApiCapabilities = capabilities
  return {
    control: accessory.control,
    lastMode: () => sent.at(-1).openApi?.value,
  }
}

function accessoryWith(openApiCapabilities) {
  return {
    context: { openApiCapabilities },
  }
}

describe('finding a mode in the list a device gave', () => {
  it('uses the handler\'s own numbers when there is no list', () => {
    const fallback = { workMode: 1, modeValue: 2 }

    expect(getWorkMode(accessoryWith({ workMode: {} }), 'medium', fallback)).toEqual(fallback)
  })

  it('uses them when the levels in the list have no names', () => {
    const accessory = accessoryWith(listOf(
      [
        { name: 'Manual', value: 1 },
      ],
      [
        {
          name: 'Manual',
          options: [
            { value: 1 },
            { value: 2 },
          ],
        },
      ],
    ))

    expect(getWorkMode(accessory, 'medium', { workMode: 1, modeValue: 2 })).toEqual({ workMode: 1, modeValue: 2 })
    expect(getWorkMode(accessory, 'high', { workMode: 1, modeValue: 3 })).toBeUndefined()
  })

  it('does not send a number that means another mode on this device', () => {
    // 3 is High on this one, and it has no auto
    expect(getWorkMode(accessoryWith(PURIFIER), 'auto', { workMode: 3, modeValue: 0 })).toBeUndefined()
  })

  it('does not take FanSpeed for Fan', () => {
    const accessory = accessoryWith(listOf([
      { name: 'FanSpeed', value: 1 },
    ]))

    expect(getWorkMode(accessory, 'fan')).toBeUndefined()
  })

  it('reads a mode without a level whatever level comes with it', () => {
    const modes = { low: undefined, auto: undefined }

    expect(readWorkMode(accessoryWith(HEATER), { workMode: 3, modeValue: 21 }, modes)).toBe('auto')
    expect(readWorkMode(accessoryWith(HEATER), { workMode: 1, modeValue: 1 }, modes)).toBe('low')
    expect(readWorkMode(accessoryWith(HEATER), { workMode: 1, modeValue: 3 }, modes)).toBeUndefined()
  })
})

describe('the small heaters', () => {
  it('sends and reads the levels the heater lists', async () => {
    const { control, lastMode } = build('H7130', HEATER)

    await control.internalSpeedUpdate(66)
    expect(lastMode()).toEqual({ workMode: 1, modeValue: 2 })

    control.externalUpdate({
      workMode: { workMode: 1, modeValue: 3 },
    })
    expect(control.cacheSpeed).toBe(99)
  })

  it('reads an H7130 that reports its level as the mode', () => {
    // The status an H7130 owner posted
    const { control } = build('H7130', { workMode: {} })

    control.externalUpdate({
      workMode: { workMode: 2, modeValue: 0 },
    })

    expect(control.cacheSpeed).toBe(66)
  })

  it('keeps its level when the heater reports another mode', () => {
    const { control } = build('H7130', HEATER)
    control.externalUpdate({
      workMode: { workMode: 1, modeValue: 1 },
    })

    control.externalUpdate({
      workMode: { workMode: 3, modeValue: 0 },
    })

    expect(control.cacheSpeed).toBe(33)
  })
})

describe('the heater2 models', () => {
  describe.each(['H7131', 'H713C'])('the %s', model => it.each([
    [
      25,
      { workMode: 9, modeValue: 0 },
    ],
    [
      50,
      { workMode: 1, modeValue: 1 },
    ],
    [
      100,
      { workMode: 1, modeValue: 3 },
    ],
  ])('sends level %i over the api', async (level, value) => {
    const { control, lastMode } = build(model, HEATER)

    await control.internalSpeedUpdate(level)

    expect(lastMode()).toEqual(value)
  }))

  it('sends the auto mode the heater lists', () => {
    const { control } = build('H7131', HEATER)
    control.cacheTarg = 21

    expect(control.autoModeParams().openApi.value).toEqual({ workMode: 3, modeValue: 0 })
  })

  it('sends the temperature with auto when the heater lists one for it', () => {
    // The H713B example in Govee's own documentation has 22 here
    const { control } = build('H713B', listOf([
      { name: 'Auto', value: 3 },
    ], [
      { name: 'Auto', defaultValue: 22 },
    ]))
    control.cacheTarg = 21

    expect(control.autoModeParams().openApi.value).toEqual({ workMode: 3, modeValue: 21 })
  })

  it('shows the level the heater reports on the fan tile', () => {
    const { control } = build('H7131', HEATER)
    control.cacheState = 'on'

    control.externalUpdate({
      workMode: { workMode: 1, modeValue: 2 },
    })

    expect(control.cacheMode).toBe('medium')
    expect(control.fanService.getCharacteristic('RotationSpeed').value).toBe(75)
  })

  it('keeps the target temperature when auto is reported without one', () => {
    const { control } = build('H7131', HEATER)
    control.cacheTarg = 21

    control.externalUpdate({
      workMode: { workMode: 3, modeValue: 0 },
    })

    expect(control.cacheMode).toBe('auto')
    expect(control.cacheTarg).toBe(21)
  })
})

describe('the purifiers', () => {
  it.each([
    [25, 16],
    [50, 1],
    [75, 2],
    [100, 3],
  ])('sends and reads the H7121 mode for %i%%', async (speed, workMode) => {
    const { control, lastMode } = build('H7121', PURIFIER)

    await control.internalSpeedUpdate(speed)
    expect(lastMode()).toEqual({ workMode, modeValue: 0 })

    control.cacheSpeed = 0
    control.externalUpdate({
      workMode: { workMode, modeValue: 0 },
    })
    expect(control.cacheSpeed).toBe(speed)
  })

  describe.each(['H7122', 'H7123', 'H7124'])('the %s', (model) => {
    it.each([
      ['its own list', PURIFIER_WITH_AUTO],
      [
        'no list',
        { workMode: {} },
      ],
    ])('sends and reads every mode with %s', async (_name, capabilities) => {
      const { control, lastMode } = build(model, capabilities)
      const expected = {
        20: { workMode: 5, modeValue: 0 },
        40: { workMode: 1, modeValue: 1 },
        60: { workMode: 1, modeValue: 2 },
        80: { workMode: 1, modeValue: 3 },
        100: { workMode: 3, modeValue: 0 },
      }

      for (const [speed, value] of Object.entries(expected)) {
        await control.internalSpeedUpdate(Number(speed))
        expect(lastMode()).toEqual(value)

        control.cacheMode = 0
        control.externalUpdate({ workMode: value })
        expect(control.cacheMode * 20).toBe(Number(speed))
      }
    })
  })
})

describe('the ice makers', () => {
  it('sends and reads the size the machine lists', async () => {
    const { control, lastMode } = build('H7172', ICE_MAKER)

    await control.internalSizeUpdate(3)
    expect(lastMode()).toEqual({ workMode: 1, modeValue: 3 })

    control.externalUpdate({
      workMode: { workMode: 1, modeValue: 1 },
    })
    expect(control.cacheSize).toBe(1)
  })
})
