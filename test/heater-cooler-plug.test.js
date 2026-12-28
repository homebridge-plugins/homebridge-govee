import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deviceCoolerSingle from '../lib/device/cooler-single.js'
import deviceHeaterSingle from '../lib/device/heater-single.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * A plug shown as a heater or a cooler. After a restart the plugin always
 * thought the plug was off, so a heater that was still on was not turned off:
 * not when the room was warm enough, and not when its tile was turned off.
 */

const SOURCE = 'AA:BB:CC:DD:EE:FF:00:11'

const KINDS = [
  {
    name: 'heater',
    Handler: deviceHeaterSingle,
    runningState: 2,
    // The target is 20, so this room needs the plug and that one does not
    needsIt: 18,
    hadEnough: 22,
  },
  {
    name: 'cooler',
    Handler: deviceCoolerSingle,
    runningState: 3,
    needsIt: 22,
    hadEnough: 18,
  },
]

/**
 * The tile as Homebridge brings it back after a restart, with `temp` as the
 * last temperature the sensor saved.
 */
function restore({ name, Handler }, { active = 1, currentState = 0, temp }) {
  const sent = []
  const room = { temp }
  const failing = { value: false }
  const platform = makePlatform({
    storageClientData: true,
    storageData: {
      getItem: async key => (key === `${SOURCE}_temp`
        ? room.temp
        : undefined),
      setItem: async () => {},
    },
    sendDeviceUpdate: async (_accessory, params) => {
      sent.push(params.value)
      if (failing.value) {
        throw new Error('device offline')
      }
    },
  })
  platform.api.on = () => {}
  const accessory = makeAccessory('H5080', {
    cacheTarget: 20,
    cacheType: name,
    temperatureSource: SOURCE,
  })
  const service = accessory.addService('HeaterCooler')
  service.updateCharacteristic('Active', active)
  service.updateCharacteristic('CurrentHeaterCoolerState', currentState)
  service.updateCharacteristic('CurrentTemperature', temp)
  const device = new Handler(platform, accessory)
  return {
    device,
    failing,
    room,
    sent,
    tapActive: value => service.getCharacteristic('Active').setHandler(value),
    shown: () => service.getCharacteristic('CurrentHeaterCoolerState').value,
  }
}

const firstCheck = () => vi.advanceTimersByTimeAsync(5000)
const nextCheck = () => vi.advanceTimersByTimeAsync(120000)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe.each(KINDS)('a plug shown as a $name, after a restart', (kind) => {
  it('is turned off when the room no longer needs it', async () => {
    const { sent, shown } = restore(kind, { currentState: kind.runningState, temp: kind.hadEnough })
    await firstCheck()

    expect(sent).toEqual(['off'])
    expect(shown()).toBe(1)

    // Told once, and not again on every check
    await nextCheck()
    expect(sent).toEqual(['off'])
  })

  it('is turned off with its tile before the first check', async () => {
    const { sent, tapActive } = restore(kind, { currentState: kind.runningState, temp: kind.needsIt })
    await tapActive(0)

    expect(sent).toEqual(['off'])
  })

  it('is turned off with its tile when the saved state was wrong', async () => {
    const { sent, tapActive } = restore(kind, { currentState: 1, temp: kind.needsIt })
    await tapActive(0)

    expect(sent).toEqual(['off'])
  })

  it('is turned on when the room needs it, and stays on', async () => {
    const { sent, shown } = restore(kind, { currentState: kind.runningState, temp: kind.needsIt })
    await firstCheck()
    await nextCheck()

    expect(sent).toEqual(['on'])
    expect(shown()).toBe(kind.runningState)
  })

  it('is left alone while its tile is off', async () => {
    const { sent } = restore(kind, { active: 0, temp: kind.needsIt })
    await firstCheck()
    await nextCheck()

    expect(sent).toEqual([])
  })
})

describe.each(KINDS)('a plug shown as a $name, while running', (kind) => {
  it('is turned off when it reports it is on and the room does not need it', async () => {
    const { device, sent } = restore(kind, { temp: kind.hadEnough })
    await firstCheck()
    sent.length = 0

    device.externalUpdate({ state: 'on' })
    await nextCheck()

    expect(sent).toEqual(['off'])
  })

  it('is not turned on again when somebody turned the plug off by hand', async () => {
    const { device, room, sent } = restore(kind, { temp: kind.needsIt })
    await firstCheck()
    sent.length = 0

    device.externalUpdate({ state: 'off' })
    room.temp += 0.1
    await nextCheck()

    expect(sent).toEqual([])
  })

  it('tries again when turning it off failed, without waiting for a new temperature', async () => {
    const { failing, room, sent } = restore(kind, { temp: kind.needsIt })
    await firstCheck()
    sent.length = 0

    room.temp = kind.hadEnough
    failing.value = true
    await nextCheck()
    failing.value = false
    await nextCheck()
    await nextCheck()

    expect(sent).toEqual(['off', 'off'])
  })
})
