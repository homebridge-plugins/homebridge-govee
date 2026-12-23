import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceSensorMonitor from './sensor-monitor.js'

function build(context = {}) {
  const accessory = makeAccessory('H5106', {
    offTemp: 0,
    offHumi: 0,
    ...context,
  })
  const device = new deviceSensorMonitor(makePlatform(), accessory)
  return device
}

function readings(device) {
  return {
    temperature: device.tempService.getCharacteristic('CurrentTemperature').value,
    humidity: device.humiService.getCharacteristic('CurrentRelativeHumidity').value,
  }
}

// Synthetic H5106 status frame: bytes 1-2 are temperature in hundredths,
// bytes 10-11 are humidity in hundredths, and bytes 19-20 are PM2.5.
const COMPACT_STATUS_HEX = '092e0000000000000015b800000000000000000c'
const commandFromHex = hex => Buffer.from(hex, 'hex').toString('base64')

describe('the monitor has no battery tile', () => {
  // The H5106 is USB powered with no battery at all - the tile v11.39.0 gave
  // it never received a reading, so its 0% showed as a permanent Battery Low
  // in the home app (#1296)
  it('never adds a battery service', () => {
    const device = build()

    expect(device.accessory.getService(device.hapServ.Battery)).toBeUndefined()
  })

  it('removes the battery service v11.39.0 wrongly added to existing accessories', () => {
    const accessory = makeAccessory('H5106', { offTemp: 0, offHumi: 0 })
    accessory.addService('Battery')

    const device = new deviceSensorMonitor(makePlatform(), accessory)

    expect(accessory.getService(device.hapServ.Battery)).toBeUndefined()
  })

  it('ignores a battery field arriving in the params', async () => {
    const device = build()

    await device.externalUpdate({ battery: 3 })

    expect(device.accessory.getService(device.hapServ.Battery)).toBeUndefined()
  })
})

describe('the monitor sensor readings', () => {
  it('ignores a command ack frame instead of reading it as an impossible temperature (#1296)', async () => {
    // `33 18 ...` is an ack, but the catch-all frame parser read its leading
    // bytes as 13080 hundredths - so the owner's room showed 130.8°C / 267.4°F
    const device = build()
    await device.externalUpdate({ temperature: 2430, humidity: 5100 })

    await device.externalUpdate({
      commands: [
        commandFromHex('3318000000000000000000000000000000000000'),
      ],
    })

    expect(readings(device)).toEqual({ temperature: 24.3, humidity: 51 })
  })

  it('normalises raw hundredths into HomeKit temperature and humidity', async () => {
    const device = build()

    await device.externalUpdate({ temperature: 2150, humidity: 5560 })

    expect(readings(device)).toEqual({ temperature: 21.5, humidity: 55.6 })
  })

  it('applies configured temperature and humidity offsets before normalising', async () => {
    const device = build({ offTemp: 150, offHumi: -250 })

    await device.externalUpdate({ temperature: 2150, humidity: 5560 })

    expect(readings(device)).toEqual({ temperature: 23, humidity: 53.1 })
  })

  it('shows the OpenAPI PM2.5 reading and its air quality rating', async () => {
    // The OpenAPI's airQuality is the PM2.5 amount in µg/m³ - the same figure
    // the monitor's screen shows
    const device = build()

    await device.externalUpdate({ pm25: 1 })

    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(1)
    expect(device.airService.getCharacteristic('AirQuality').value).toBe(1)
  })

  it('moves through the air quality ratings as the PM2.5 reading rises', async () => {
    const device = build()
    const rating = () => device.airService.getCharacteristic('AirQuality').value

    await device.externalUpdate({ pm25: 11 })
    expect(rating()).toBe(1)
    await device.externalUpdate({ pm25: 12 })
    expect(rating()).toBe(2)
    await device.externalUpdate({ pm25: 34 })
    expect(rating()).toBe(2)
    await device.externalUpdate({ pm25: 114 })
    expect(rating()).toBe(4)
    await device.externalUpdate({ pm25: 115 })
    expect(rating()).toBe(5)
  })

  it('puts the limits of the Govee manual in the higher band, as the monitor light does', async () => {
    // The manual: green under 35, blue from 35, yellow from 75, red from 115
    const device = build()
    const rating = () => device.airService.getCharacteristic('AirQuality').value

    await device.externalUpdate({ pm25: 35 })
    expect(rating()).toBe(3)
    await device.externalUpdate({ pm25: 74 })
    expect(rating()).toBe(3)
    await device.externalUpdate({ pm25: 75 })
    expect(rating()).toBe(4)
  })

  it('rates a reading of zero as excellent rather than leaving it unknown', async () => {
    const device = build()

    await device.externalUpdate({ pm25: 0 })

    expect(device.airService.getCharacteristic('AirQuality').value).toBe(1)
  })

  it('keeps the PM2.5 reading inside the 1000µg/m³ HomeKit allows', async () => {
    const device = build()

    await device.externalUpdate({ pm25: 4000 })

    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(1000)
    expect(device.airService.getCharacteristic('AirQuality').value).toBe(5)
  })

  it('keeps a status frame’s PM2.5 reading inside the same limit', async () => {
    const device = build()

    // Bytes 19-20 are 0x0fa0, a reading of 4000µg/m³
    await device.externalUpdate({
      commands: [
        commandFromHex(`${COMPACT_STATUS_HEX.slice(0, 36)}0fa0`),
      ],
    })

    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(1000)
    expect(device.airService.getCharacteristic('AirQuality').value).toBe(5)
  })

  it('ignores a PM2.5 reading that is not a usable number', async () => {
    const device = build()
    await device.externalUpdate({ pm25: 20 })

    await device.externalUpdate({ pm25: Number.NaN })
    await device.externalUpdate({ pm25: -5 })

    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(20)
    expect(device.airService.getCharacteristic('AirQuality').value).toBe(2)
  })

  it('reads OpenAPI-only accounts, where no HTTP device list supplies the offsets', async () => {
    // Without a Govee username and password there is no HTTP device list, so
    // offTemp and offHumi are never set. They were added as `undefined`, which
    // made every reading NaN and left the tiles at 0°C / 0%
    const device = build({ offTemp: undefined, offHumi: undefined })

    await device.externalUpdate({ temperature: 2110, humidity: 3390 })

    expect(readings(device)).toEqual({ temperature: 21.1, humidity: 33.9 })
  })

  it('decodes status frames when the offsets are undefined', async () => {
    const device = build({ offTemp: undefined, offHumi: undefined })

    await device.externalUpdate({
      commands: [
        commandFromHex(COMPACT_STATUS_HEX),
      ],
    })

    expect(readings(device)).toEqual({ temperature: 23.5, humidity: 56 })
  })

  it('keeps humidity within HomeKit’s zero to one-hundred range', async () => {
    const device = build()

    await device.externalUpdate({ humidity: 10001 })
    expect(readings(device).humidity).toBe(100)

    await device.externalUpdate({ humidity: -1 })
    expect(readings(device).humidity).toBe(0)
  })

  it('keeps valid readings when a later update is missing or malformed', async () => {
    const device = build()
    await device.externalUpdate({ temperature: 2150, humidity: 5560 })

    await device.externalUpdate({})
    await device.externalUpdate({ temperature: 'not-a-number', humidity: 'not-a-number' })

    expect(readings(device)).toEqual({ temperature: 21.5, humidity: 55.6 })
  })

  it('decodes compact twenty-byte monitor status frames', async () => {
    const device = build()

    await device.externalUpdate({
      commands: [
        commandFromHex(COMPACT_STATUS_HEX),
      ],
    })

    expect(readings(device)).toEqual({ temperature: 23.5, humidity: 56 })
    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(12)
  })

  it('ignores monitor status frames shorter than twenty bytes', async () => {
    const device = build()

    await device.externalUpdate({
      commands: [
        commandFromHex(COMPACT_STATUS_HEX.slice(0, -2)),
      ],
    })

    expect(readings(device)).toEqual({ temperature: 0, humidity: 0 })
  })

  it('keeps decoding legacy monitor status frames with a trailing byte', async () => {
    const device = build()

    await device.externalUpdate({
      commands: [
        commandFromHex(`${COMPACT_STATUS_HEX}00`),
      ],
    })

    expect(readings(device)).toEqual({ temperature: 23.5, humidity: 56 })
    expect(device.airService.getCharacteristic('PM2_5Density').value).toBe(12)
  })
})
