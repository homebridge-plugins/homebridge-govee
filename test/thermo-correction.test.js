import { describe, expect, it } from 'vitest'

import deviceSensorThermoSwitch from '../lib/device/sensor-thermo-switch.js'
import deviceSensorThermo from '../lib/device/sensor-thermo.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * Govee's correction for a thermometer only comes with the account login. With
 * just an API key there is none, and every reading was then dropped, so the
 * tile stayed at 0°C.
 */
describe.each([
  ['a thermometer', deviceSensorThermo, 'TemperatureSensor'],
  ['a thermometer shown as a thermostat', deviceSensorThermoSwitch, 'Thermostat'],
])('%s', (_name, Handler, service) => {
  function readings(context) {
    const accessory = makeAccessory('H5179', context)
    const device = new Handler(makePlatform({
      config: { bleRefreshTime: 300 },
    }), accessory)
    device.externalUpdate({ source: 'OPENAPI', temperature: 2100, humidity: 4500 })
    return [
      accessory.getService(service).getCharacteristic('CurrentTemperature').value,
      accessory.getService('HumiditySensor').getCharacteristic('CurrentRelativeHumidity').value,
    ]
  }

  it('shows its readings without a correction from the account', () => {
    expect(readings({})).toEqual([21, 45])
  })

  it('still adds the correction from the account', () => {
    expect(readings({ offTemp: 50, offHumi: -200 })).toEqual([21.5, 43])
  })
})
