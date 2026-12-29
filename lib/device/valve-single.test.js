import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceValveSingle from './valve-single.js'

/**
 * A socket shown as a valve turns itself off after its set duration.
 *
 * The timer only lives in memory. After a restart the accessory comes back with
 * the valve still on, and the first report that the socket is on used to skip
 * the timer because the valve already looked on - so it never turned off (#1387).
 */

function makeValve(accessory = makeAccessory('H5080'), sendDelay = 0) {
  const sent = []
  const platform = makePlatform({
    sendDeviceUpdate: async (_accessory, params) => {
      sent.push(params.value)
      if (sendDelay) {
        await new Promise(resolve => setTimeout(resolve, sendDelay))
      }
    },
  })
  const device = new deviceValveSingle(platform, accessory)
  device.service.updateCharacteristic(device.hapChar.SetDuration, 5)
  return { device, accessory, sent }
}

// The timer turns the valve off through the Active characteristic
const isOn = device => device.service.getCharacteristic(device.hapChar.Active).value === 1

describe('a socket shown as a valve', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('turns off after its duration when turned on from home', async () => {
    const { device } = makeValve()
    device.service.updateCharacteristic(device.hapChar.Active, 1)

    await device.internalStateUpdate(1)
    await vi.advanceTimersByTimeAsync(4900)
    expect(isOn(device)).toBe(true)

    await vi.advanceTimersByTimeAsync(100)
    expect(isOn(device)).toBe(false)
  })

  it('turns off after its duration when restored as on after a restart', async () => {
    const { device: before, accessory } = makeValve()
    before.service.updateCharacteristic(before.hapChar.Active, 1)
    before.service.updateCharacteristic(before.hapChar.InUse, 1)

    // A new handler on the same accessory, as after a restart
    const { device } = makeValve(accessory)
    device.externalUpdate({ state: 'on' })
    await vi.advanceTimersByTimeAsync(5000)

    expect(isOn(device)).toBe(false)
  })

  it('keeps only one timer when the report of its own command arrives first', async () => {
    const { device, sent } = makeValve(undefined, 3000)

    // The command takes 3s to send, and the socket reports it is on after 1s
    const pending = device.internalStateUpdate(1)
    await vi.advanceTimersByTimeAsync(1000)
    device.externalUpdate({ state: 'on' })
    await vi.advanceTimersByTimeAsync(2000)
    await pending

    // An extra timer from the report would turn it off 2s early, at 6s
    await vi.advanceTimersByTimeAsync(4900)
    expect(sent).toEqual(['on'])

    await vi.advanceTimersByTimeAsync(100)
    expect(sent).toEqual(['on', 'off'])
  })

  describe('that cannot be turned off when its time is over', () => {
    // Turn it on for 5 seconds, and then let every command fail
    async function runOutOfTime() {
      const commands = []
      const govee = { offline: false }
      let shutdown
      const platform = makePlatform({
        sendDeviceUpdate: async (_accessory, params) => {
          commands.push(params.value)
          if (govee.offline) {
            throw new Error('device is offline')
          }
        },
      })
      platform.api.on = (event, listener) => {
        shutdown = event === 'shutdown'
          ? listener
          : shutdown
      }
      const device = new deviceValveSingle(platform, makeAccessory('H5080'))
      // As the real one does, which does not pass on that the command failed
      device.service.setCharacteristic = (_name, value) => {
        device.internalStateUpdate(value).catch(() => {})
      }
      device.service.updateCharacteristic(device.hapChar.SetDuration, 5)
      await device.internalStateUpdate(1)
      device.service.updateCharacteristic(device.hapChar.Active, 1)
      govee.offline = true
      await vi.advanceTimersByTimeAsync(5000)
      expect(commands.splice(0)).toEqual(['on', 'off'])
      return {
        commands,
        device,
        govee,
        shutdown: () => shutdown(),
      }
    }

    it('is tried again until it is off', async () => {
      const { commands, device, govee } = await runOutOfTime()
      await vi.advanceTimersByTimeAsync(9900)
      expect(commands).toEqual([])

      await vi.advanceTimersByTimeAsync(100)
      expect(commands).toEqual(['off'])
      await vi.advanceTimersByTimeAsync(2000)
      expect(isOn(device)).toBe(true)

      govee.offline = false
      await vi.advanceTimersByTimeAsync(28000)
      expect(commands).toEqual(['off', 'off'])
      expect(isOn(device)).toBe(false)
      expect(device.service.getCharacteristic(device.hapChar.InUse).value).toBe(0)

      await vi.advanceTimersByTimeAsync(3600000)
      expect(commands).toHaveLength(2)
    })

    it('goes on trying, but less often', async () => {
      const { commands } = await runOutOfTime()
      await vi.advanceTimersByTimeAsync((10 + 30 + 60 + 120) * 1000)
      expect(commands).toHaveLength(4)

      await vi.advanceTimersByTimeAsync(600000)
      expect(commands).toHaveLength(6)
    })

    it('is left alone once the device says it is off', async () => {
      const { commands, device } = await runOutOfTime()
      device.externalUpdate({ state: 'off' })
      await vi.advanceTimersByTimeAsync(3600000)

      expect(commands).toEqual([])
    })

    it('is left alone when the device goes off while a command is still being sent', async () => {
      const { commands, device } = await runOutOfTime()
      let fail
      device.platform.sendDeviceUpdate = () => new Promise((_resolve, reject) => {
        commands.push('off')
        fail = reject
      })
      await vi.advanceTimersByTimeAsync(10000)
      device.externalUpdate({ state: 'off' })
      fail(new Error('no answer'))
      await vi.advanceTimersByTimeAsync(3600000)

      expect(commands).toEqual(['off'])
      expect(isOn(device)).toBe(false)
    })

    it('is left alone once it is turned off from home', async () => {
      const { commands, device, govee } = await runOutOfTime()
      govee.offline = false
      await device.internalStateUpdate(0)
      await vi.advanceTimersByTimeAsync(3600000)

      expect(commands).toEqual(['off'])
    })

    it('starts a new time when it is turned on again from home', async () => {
      const { commands, device, govee } = await runOutOfTime()
      govee.offline = false
      device.service.updateCharacteristic(device.hapChar.SetDuration, 60)
      await device.internalStateUpdate(1)
      await vi.advanceTimersByTimeAsync(59900)
      expect(commands).toEqual(['on'])

      await vi.advanceTimersByTimeAsync(100)
      expect(commands).toEqual(['on', 'off'])
    })

    it('is not tried again after homebridge shuts down', async () => {
      const { commands, shutdown } = await runOutOfTime()
      shutdown()
      await vi.advanceTimersByTimeAsync(3600000)

      expect(commands).toEqual([])
    })
  })
})
