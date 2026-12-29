import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deviceHeater1A from '../lib/device/heater1a.js'
import deviceHeater1B from '../lib/device/heater1b.js'
import deviceHeater2 from '../lib/device/heater2.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * A heater shown as a fan has a speed and an "Active" state, but no "On". When
 * a new speed could not be sent, "On" was written, and the speed was not put
 * back.
 */
describe('a heater shown as a fan, when a new speed could not be sent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('goes back to the speed it had', async () => {
    const accessory = makeAccessory('H7130')
    const device = new deviceHeater1A(makePlatform({
      sendDeviceUpdate: async () => {
        throw new Error('device refused')
      },
    }), accessory)
    const fan = accessory.getService('Fanv2')
    const speed = fan.getCharacteristic('RotationSpeed')
    device.cacheSpeed = 33
    speed.updateValue(66)

    await expect(device.internalSpeedUpdate(66)).rejects.toBeDefined()
    vi.advanceTimersByTime(2000)

    expect(speed.value).toBe(33)
    expect(fan.testCharacteristic('On')).toBe(false)
  })
})

/**
 * These show the speed on a fan tile next to the heater. HomeKit keeps an error
 * on the speed until the speed itself is written again.
 */
describe('the fan tile of a heater, when a new speed could not be sent', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function failToSet(Handler, model, cache, value) {
    const accessory = makeAccessory(model)
    const device = new Handler(makePlatform({
      sendDeviceUpdate: async () => {
        throw new Error('device refused')
      },
    }), accessory)
    Object.assign(device, cache)
    const fan = accessory.getService('Fan')
    fan.updateCharacteristic('RotationSpeed', cache.cacheSpeed)
    const update = vi.spyOn(fan, 'updateCharacteristic')

    const refused = expect(device.internalSpeedUpdate(value)).rejects.toBeDefined()
    await vi.advanceTimersByTimeAsync(1000)
    await refused
    expect(update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    return update.mock.calls
  }

  it.each([
    ['on', true],
    ['off', false],
  ])('writes the old speed again on an H7130 that is %s', async (cacheState, on) => {
    const written = await failToSet(deviceHeater1B, 'H7130', { cacheState, cacheSpeed: 33 }, 66)

    expect(written).toContainEqual(['RotationSpeed', 33])
    expect(written).toContainEqual(['On', on])
  })

  it.each([
    [
      'on low',
      { cacheState: 'on', cacheMode: 'low' },
    ],
    [
      'on auto',
      { cacheState: 'on', cacheMode: 'auto' },
    ],
    [
      'off',
      { cacheState: 'off', cacheMode: 'low' },
    ],
  ])('writes the old level again on an H7131 that is %s', async (_name, cache) => {
    const written = await failToSet(deviceHeater2, 'H7131', { ...cache, cacheSpeed: 50 }, 100)

    expect(written).toContainEqual(['RotationSpeed', 50])
  })
})
