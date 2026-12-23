import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceHumidifier from './humidifier-H7143.js'

/**
 * The H7143 family (H7145 here) has an auto mode that Home cannot reach, as a
 * fan has no auto setting. An optional switch turns it on, and setting a mist
 * level turns it off again (#1414).
 */

function build(deviceConf = { showAutoMode: true }) {
  const accessory = makeAccessory('H7145', { gvDeviceId: 'AA:BB' })
  const sent = []
  const platform = makePlatform({
    deviceConf: { 'AA:BB': deviceConf },
    sendDeviceUpdate: async (_accessory, params) => {
      sent.push(params)
    },
  })
  const device = new deviceHumidifier(platform, accessory)
  device.accessory = accessory
  return { device, accessory, sent }
}

/** A status frame as the device sends it, base64 over AWS. */
function frame(hex) {
  return Buffer.from(hex.replace(/ /g, ''), 'hex').toString('base64')
}

function hex(base64) {
  return Buffer.from(base64, 'base64').toString('hex')
}

function autoOn(device) {
  return device.autoService.getCharacteristic('On').value
}

describe('the h7145 auto mode switch', () => {
  it('is only added when it is turned on in the config', () => {
    expect(build().accessory.getService('Auto Mode')).toBeTruthy()
    expect(build({}).accessory.getService('Auto Mode')).toBeFalsy()
  })

  it('is removed again when it is turned off in the config', () => {
    const { accessory } = build()
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
    })
    const device = new deviceHumidifier(platform, accessory)
    device.accessory = accessory

    expect(accessory.getService('Auto Mode')).toBeFalsy()
  })

  it('sends auto mode as the govee app does, 33 05 03 00', async () => {
    const { device, sent } = build()

    await device.internalAutoModeUpdate(true)

    expect(sent).toHaveLength(1)
    expect(hex(sent[0].value)).toBe('3305030000000000000000000000000000000035')
    expect(device.cacheMode).toBe('auto')
  })

  it('goes back to the last mist level when it is turned off', async () => {
    const { device, sent } = build()
    device.cacheSpeed = 6
    await device.internalAutoModeUpdate(true)

    await device.internalAutoModeUpdate(false)

    expect(hex(sent[1].value)).toBe('3305010600000000000000000000000000000031')
    expect(device.cacheMode).toBe('manual')
  })

  it('turns off when a mist level is set, even the level it had before', async () => {
    const { device, sent } = build()
    device.cacheSpeed = 6
    await device.internalAutoModeUpdate(true)

    await device.internalSpeedUpdate(6)

    expect(hex(sent[1].value)).toBe('3305010600000000000000000000000000000031')
    expect(autoOn(device)).toBe(false)
  })

  it('follows auto mode set in the govee app, from this owner\'s log', () => {
    const { device } = build()

    // Auto mode, then its settings
    device.externalUpdate({
      source: 'AWS',
      commands: ['qgUAAwAAAAAAAAAAAAAAAAAAAKw=', 'qgUDsgEAAAAAAAAAAAAAAAAAAB8='],
    })
    expect(autoOn(device)).toBe(true)

    // Manual mode at level 6
    device.externalUpdate({
      source: 'AWS',
      commands: ['qgUAAQAAAAAAAAAAAAAAAAAAAK4=', 'qgUBBgAAAAAAAAAAAAAAAAAAAKg='],
    })
    expect(autoOn(device)).toBe(false)
    expect(device.service.getCharacteristic('RotationSpeed').value).toBe(6)
  })

  it('no longer reports the mode frames as unrecognised', () => {
    const { device, accessory } = build({})

    device.externalUpdate({
      source: 'AWS',
      commands: [
        frame('aa 05 00 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ac'),
        'qgUDsgEAAAAAAAAAAAAAAAAAAB8=',
      ],
    })

    const logged = [
      'log',
      'logWarn',
      'logDebug',
      'logDebugWarn',
    ].flatMap(fn => accessory[fn].messages())
    expect(logged.join('\n')).not.toContain('unrecognised')
  })
})

/**
 * Most of the family has nine mist levels, but the H7147 and H714E stop at
 * eight. The Govee app lists the levels per model, and level 9 is sent the
 * same way as the others (#1414).
 */
describe('the mist levels of the h7143 family', () => {
  function buildModel(model) {
    const accessory = makeAccessory(model, { gvDeviceId: 'AA:BB' })
    const sent = []
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
      sendDeviceUpdate: async (_accessory, params) => {
        sent.push(params)
      },
    })
    const device = new deviceHumidifier(platform, accessory)
    device.accessory = accessory
    return { device, sent }
  }

  function maxLevel(device) {
    return device.service.getCharacteristic('RotationSpeed').props.maxValue
  }

  it.each(['H7143', 'H7145', 'H7148', 'H7149'])('offers nine levels on the %s', (model) => {
    expect(maxLevel(buildModel(model).device)).toBe(9)
  })

  it.each(['H7147', 'H714E'])('keeps eight levels on the %s', (model) => {
    expect(maxLevel(buildModel(model).device)).toBe(8)
  })

  it('sends level 9 as 33 05 01 09', async () => {
    const { device, sent } = buildModel('H7145')

    await device.internalSpeedUpdate(9)

    expect(sent).toHaveLength(1)
    expect(hex(sent[0].value)).toBe('330501090000000000000000000000000000003e')
    expect(device.cacheSpeed).toBe(9)
  })

  it('shows level 9 when the device reports it', () => {
    const { device } = buildModel('H7145')

    device.externalUpdate({
      source: 'AWS',
      commands: [
        frame('aa 05 01 09 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a7'),
      ],
    })

    expect(device.service.getCharacteristic('RotationSpeed').value).toBe(9)
  })

  it('shows level 9 when the api reports it', () => {
    const { device } = buildModel('H7145')

    device.externalUpdate({
      workMode: { workMode: 1, modeValue: 9 },
    })

    expect(device.service.getCharacteristic('RotationSpeed').value).toBe(9)
  })

  it('goes back to level 9 when auto mode is turned off', async () => {
    const accessory = makeAccessory('H7145', { gvDeviceId: 'AA:BB' })
    const sent = []
    const platform = makePlatform({
      deviceConf: {
        'AA:BB': { showAutoMode: true },
      },
      sendDeviceUpdate: async (_accessory, params) => {
        sent.push(params)
      },
    })
    const device = new deviceHumidifier(platform, accessory)
    device.accessory = accessory
    device.cacheSpeed = 9
    await device.internalAutoModeUpdate(true)

    await device.internalAutoModeUpdate(false)

    expect(hex(sent[1].value)).toBe('330501090000000000000000000000000000003e')
  })

  it('keeps the fan service when the level count is unchanged', () => {
    const accessory = makeAccessory('H7145', { gvDeviceId: 'AA:BB' })
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
    })
    const first = new deviceHumidifier(platform, accessory)
    const fan = first.service

    const second = new deviceHumidifier(platform, accessory)

    expect(second.service).toBe(fan)
  })

  // Home keeps a characteristic's old props until the service is replaced, so
  // a fan cached with eight levels kept its slider at 8 in Home (#1414)
  it('rebuilds a fan service cached with eight levels', () => {
    const accessory = makeAccessory('H7145', { gvDeviceId: 'AA:BB' })
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
    })
    const cached = accessory.addService('Fan')
    cached.getCharacteristic('RotationSpeed').setProps({
      maxValue: 8,
      minStep: 1,
      minValue: 0,
      unit: 'unitless',
    })

    const device = new deviceHumidifier(platform, accessory)

    expect(device.service).not.toBe(cached)
    expect(device.service.getCharacteristic('RotationSpeed').props.maxValue).toBe(9)
  })

  it('keeps a fan service cached with eight levels on the h7147', () => {
    const accessory = makeAccessory('H7147', { gvDeviceId: 'AA:BB' })
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
    })
    const cached = accessory.addService('Fan')
    cached.getCharacteristic('RotationSpeed').setProps({
      maxValue: 8,
      minStep: 1,
      minValue: 0,
      unit: 'unitless',
    })

    const device = new deviceHumidifier(platform, accessory)

    expect(device.service).toBe(cached)
  })
})

/**
 * The tank lifted off the base sets 0x20 in `aa 17 01` (or `aa 17 00` once the
 * humidifier has stopped), and putting it back
 * clears it - captured from an H7145 in #1414, where the Water Tank tile never
 * moved because the plugin ignored that frame.
 */
describe('the h7145 water tank', () => {
  function buildWithTank() {
    const accessory = makeAccessory('H7145', {
      gvDeviceId: 'AA:BB',
      openApiCapabilities: { lackWaterEvent: true },
    })
    const platform = makePlatform({
      deviceConf: { 'AA:BB': {} },
      sendDeviceUpdate: async () => {},
    })
    const device = new deviceHumidifier(platform, accessory)
    device.accessory = accessory
    const tank = () => accessory.getService('Water Tank').getCharacteristic('ContactSensorState').value
    return { device, accessory, tank }
  }

  it('opens while the tank is off the base and closes when it is back', () => {
    const { device, tank } = buildWithTank()
    device.externalUpdate({
      commands: [
        frame('aa 17 01 00'),
      ],
    })
    expect(tank()).toBe(0)
    device.externalUpdate({
      commands: [
        frame('aa 17 01 20'),
      ],
    })
    expect(tank()).toBe(1)
    device.externalUpdate({
      commands: [
        frame('aa 17 01 00'),
      ],
    })
    expect(tank()).toBe(0)
  })

  it('opens when the humidifier stops as the tank comes off, which sends aa 17 00', () => {
    // the owner's second log (#1414): running, then 00 20 with the tank lifted,
    // then 00 00 once it was back
    const { device, tank } = buildWithTank()
    device.externalUpdate({
      commands: [
        frame('aa 17 01 00'),
      ],
    })
    device.externalUpdate({
      commands: [
        frame('aa 17 00 20'),
      ],
    })
    expect(tank()).toBe(1)
    device.externalUpdate({
      commands: [
        frame('aa 17 00 00'),
      ],
    })
    expect(tank()).toBe(0)
  })

  it('opens when the tank runs dry, stays open while it is lifted, and closes once it is back', () => {
    // the owner's dry-tank log (#1414): 00 00 while running, 00 01 as the tank
    // ran dry, 00 20 when it was lifted to refill, then all clear
    const { device, tank } = buildWithTank()
    device.externalUpdate({
      commands: [
        frame('aa 17 00 00'),
      ],
    })
    expect(tank()).toBe(0)
    device.externalUpdate({
      commands: [
        frame('aa 17 00 01'),
      ],
    })
    expect(tank()).toBe(1)
    device.externalUpdate({
      commands: [
        frame('aa 17 00 20'),
      ],
    })
    expect(tank()).toBe(1)
    device.externalUpdate({
      commands: [
        frame('aa 17 00 00'),
      ],
    })
    expect(tank()).toBe(0)
  })

  it('leaves a dry tank reported by the api open on a routine all-clear frame', () => {
    const { device, tank } = buildWithTank()
    device.externalUpdate({
      commands: [
        frame('aa 17 01 00'),
      ],
    })
    device.externalUpdate({ waterShortage: true })
    expect(tank()).toBe(1)
    device.externalUpdate({
      commands: [
        frame('aa 17 01 00'),
      ],
    })
    expect(tank()).toBe(1)
  })
})
