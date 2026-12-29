import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deviceHeater1A from '../lib/device/heater1a.js'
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
