import { describe, expect, it } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceSensorThermoSwitch from './sensor-thermo-switch.js'
import deviceSensorThermo from './sensor-thermo.js'

/**
 * `showExtraSwitch` exists to make the temperature the thing you see. It swaps
 * the temperature sensor for a thermostat, which HomeKit gives a full tile.
 *
 * An accessory carrying a thermostat, a humidity sensor and a battery has to
 * say which one leads, or the Home app picks for itself - and it picked
 * humidity, so an owner who turned this on to see the temperature got a
 * percentage instead and had to open the accessory to find it (#1354).
 *
 * The plain thermo handler has set this since it was written. This one did not.
 */

function build(Handler, model = 'H5179') {
  const accessory = makeAccessory(model)
  const device = new Handler(makePlatform(), accessory)
  return { accessory, device }
}

describe('a thermo sensor shown as a thermostat', () => {
  it('leads with the temperature rather than the humidity', () => {
    const { device } = build(deviceSensorThermoSwitch)

    expect(device.thermoService.isPrimary).toBe(true)
    expect(device.humiService.isPrimary).not.toBe(true)
  })

  it('still builds the humidity and battery alongside it', () => {
    const { device } = build(deviceSensorThermoSwitch)

    expect(device.humiService).toBeTruthy()
    expect(device.battService).toBeTruthy()
  })

  it('leads with the temperature in the plain handler too', () => {
    const { device } = build(deviceSensorThermo)

    expect(device.tempService.isPrimary).toBe(true)
  })
})

describe('a thermometer with no humidity sensor (#1423)', () => {
  it.each([
    ['plain', deviceSensorThermo],
    ['thermostat', deviceSensorThermoSwitch],
  ])('the %s handler gives the h5310 pool thermometer no humidity tile', (_name, Handler) => {
    const { accessory, device } = build(Handler, 'H5310')

    expect(device.humiService).toBeUndefined()
    expect(accessory.getService(device.hapServ.HumiditySensor)).toBeUndefined()
  })

  it.each([
    ['plain', deviceSensorThermo],
    ['thermostat', deviceSensorThermoSwitch],
  ])('the %s handler removes a humidity tile cached from before', (_name, Handler) => {
    const accessory = makeAccessory('H5310')
    const platform = makePlatform()
    accessory.addService(platform.api.hap.Service.HumiditySensor)

    const device = new Handler(platform, accessory)

    expect(device.humiService).toBeUndefined()
    expect(accessory.getService(platform.api.hap.Service.HumiditySensor)).toBeUndefined()
  })

  it('ignores a humidity reading for the h5310 rather than failing', async () => {
    const { accessory, device } = build(deviceSensorThermo, 'H5310')
    accessory.context.offTemp = 0
    accessory.context.offHumi = 0

    await expect(device.externalUpdate({ temperature: 2500, humidity: 10000 })).resolves.toBeUndefined()
    expect(device.cacheTemp).toBe(25)
  })
})
