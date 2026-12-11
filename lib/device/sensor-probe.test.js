import { describe, expect, it } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceSensorProbe from './sensor-probe.js'

/**
 * Meat thermometer tiles. The H5610's probes are decoded from its broadcast
 * (#1425); the other models still have no tiles, as nothing about their
 * readings is known yet (#338).
 */

function build(model = 'H5610', setup = () => {}) {
  const accessory = makeAccessory(model)
  setup(accessory)
  const device = new deviceSensorProbe(makePlatform(), accessory)
  return { accessory, device }
}

function probeTiles(accessory) {
  return accessory.services.filter(service => String(service.subtype || '').startsWith('probe'))
}

function reading(probe, tempInC, connected = true) {
  return {
    probe,
    connected,
    alarm: false,
    tempInC,
  }
}

describe('the h5610 meat thermometer (#1425)', () => {
  it('starts with a battery tile and no probe tiles', () => {
    const { accessory, device } = build()

    expect(device.battService).toBeTruthy()
    expect(probeTiles(accessory)).toEqual([])
  })

  it('adds a tile for each probe the first time it is plugged in', () => {
    const { accessory, device } = build()

    device.externalUpdate({
      battery: 80,
      probes: [
        reading(1, 63.5),
        reading(2, 21.25),
      ],
      source: 'BLE',
    })

    const tiles = probeTiles(accessory)
    expect(tiles.map(tile => tile.displayName)).toEqual(['Probe 1', 'Probe 2'])
    expect(tiles[0].getCharacteristic('CurrentTemperature').value).toBe(63.5)
    expect(tiles[1].getCharacteristic('CurrentTemperature').value).toBe(21.3)
    expect(tiles[0].isPrimary).toBe(true)
  })

  it('gives no tile to a probe that has never been plugged in', () => {
    const { accessory, device } = build()

    device.externalUpdate({
      probes: [
        reading(3, null, false),
        reading(4, null, false),
      ],
      source: 'BLE',
    })

    expect(probeTiles(accessory)).toEqual([])
  })

  it('keeps a probe\'s tile when it is unplugged, showing it as not active', () => {
    const { accessory, device } = build()
    device.externalUpdate({
      probes: [
        reading(1, 50),
      ],
      source: 'BLE',
    })

    device.externalUpdate({
      probes: [
        reading(1, null, false),
      ],
      source: 'BLE',
    })

    const [tile] = probeTiles(accessory)
    expect(tile.getCharacteristic('StatusActive').value).toBe(false)
    expect(tile.getCharacteristic('CurrentTemperature').value).toBe(50)
  })

  it('lets a probe read past the 100°C HomeKit stops at by default', () => {
    const { accessory, device } = build()

    device.externalUpdate({
      probes: [
        reading(1, 250),
      ],
      source: 'BLE',
    })

    const [tile] = probeTiles(accessory)
    expect(tile.getCharacteristic('CurrentTemperature').props.maxValue).toBeGreaterThanOrEqual(250)
  })

  it('shows the base unit battery', () => {
    const { device } = build()

    device.externalUpdate({ battery: 42, probes: [], source: 'BLE' })

    expect(device.battService.getCharacteristic('BatteryLevel').value).toBe(42)
  })

  it('picks up its probe tiles again after a restart', () => {
    const { accessory, device } = build('H5610', (cached) => {
      const tile = cached.addService('TemperatureSensor', 'Probe 2', 'probe2')
      tile.getCharacteristic('CurrentTemperature').value = 40
    })

    device.externalUpdate({
      probes: [
        reading(1, null, false),
        reading(2, 41),
      ],
      source: 'BLE',
    })

    const tiles = probeTiles(accessory)
    expect(tiles).toHaveLength(1)
    expect(tiles[0].getCharacteristic('CurrentTemperature').value).toBe(41)
  })

  it('removes the single temperature tile an older version left behind', () => {
    const { accessory } = build('H5610', (cached) => {
      cached.addService('TemperatureSensor')
      cached.addService('HumiditySensor')
    })

    expect(accessory.getServiceById('TemperatureSensor', undefined)).toBeUndefined()
    expect(accessory.getService('HumiditySensor')).toBeUndefined()
  })
})

describe('the other probe thermometers decoded from their broadcast (#1425)', () => {
  it.each([
    'H5191',
    'H5192',
    'H5194',
    'H5196',
    'H5198',
    'H5199',
  ])('the %s gets a tile for a probe it reports', (model) => {
    const { accessory, device } = build(model)

    device.externalUpdate({
      battery: 50,
      probes: [
        reading(2, 45),
      ],
      source: 'BLE',
    })

    expect(probeTiles(accessory).map(tile => tile.displayName)).toEqual(['Probe 2'])
    expect(device.battService.getCharacteristic('BatteryLevel').value).toBe(50)
  })
})

describe('a meat thermometer whose readings are not known yet', () => {
  it('still has no tiles, and reports what it sends instead', () => {
    const { accessory, device } = build('H5181')

    device.externalUpdate({
      probes: [
        reading(1, 50),
      ],
      source: 'BLE',
    })

    expect(accessory.services.map(service => service.hapType)).toEqual(['AccessoryInformation'])
  })
})
