import { describe, expect, it, vi } from 'vitest'

import { makeAccessory, makePlatform } from '../../test/harness.js'
import deviceTapToRunSwitch from './tap-to-run-switch.js'

const DEVICE_A = '28:95:C0:EA:F2:C4:6D:43'
const DEVICE_B = '3F:CB:EB:1E:5A:82:79:5A'
const DREAMVIEW = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='
const SCENE_B = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='

function triggerOnCharacteristic(sw, value) {
  const char = sw.service.getCharacteristic('On')
  char.value = value
  return char.setHandler(value)
}

describe('tap-to-run switch accessory', () => {
  it('fires ptReal commands to all reachable LAN/AWS target lights in parallel via onSet and resets On from true to false', async () => {
    vi.useFakeTimers()
    try {
      const started = []
      const resolvers = []
      const platform = makePlatform({
        sendDeviceUpdate: (target, params) => new Promise((resolve) => {
          started.push({ deviceId: target.context.gvDeviceId, params })
          resolvers.push(resolve)
        }),
      })
      const targetA = makeAccessory('R707A', { gvDeviceId: DEVICE_A, useLanControl: true })
      const targetB = makeAccessory('H607C', { gvDeviceId: DEVICE_B, useAwsControl: true })
      const targets = new Map([
        [DEVICE_A, targetA],
        [DEVICE_B, targetB],
      ])
      const accessory = makeAccessory('Tap-to-Run', {
        gvDeviceId: 'ttr_40017007',
        isTapToRunSwitch: true,
        tapToRunActions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW },
          { deviceId: DEVICE_B, ptReal: SCENE_B },
        ],
      })
      accessory.displayName = 'Movie Night'

      const sw = new deviceTapToRunSwitch(platform, accessory, {
        resolveTarget: id => targets.get(id),
        resetDelayMs: 500,
      })

      expect(sw.service.getCharacteristic('On').value).toBe(false)

      const pending = triggerOnCharacteristic(sw, true)

      // Both targets must have started before either resolves (parallel dispatch)
      expect(started).toEqual([
        {
          deviceId: DEVICE_A,
          params: {
            cmd: 'rgbScene',
            value: [DREAMVIEW],
          },
        },
        {
          deviceId: DEVICE_B,
          params: {
            cmd: 'rgbScene',
            value: [SCENE_B],
          },
        },
      ])

      // A second tap while the first activation is in flight is ignored
      await triggerOnCharacteristic(sw, true)
      expect(started).toHaveLength(2)

      resolvers.forEach(resolve => resolve())
      await pending

      // Switch stays On until resetDelayMs elapses, then flips back to false
      expect(sw.service.getCharacteristic('On').value).toBe(true)
      vi.advanceTimersByTime(499)
      expect(sw.service.getCharacteristic('On').value).toBe(true)
      vi.advanceTimersByTime(1)
      expect(sw.service.getCharacteristic('On').value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('succeeds when at least one target light succeeds even if another fails', async () => {
    const warnings = []
    const platform = makePlatform({
      sendDeviceUpdate: async (target) => {
        if (target.context.gvDeviceId === DEVICE_B) {
          throw new Error('offline')
        }
      },
    })
    const targetA = makeAccessory('R707A', { gvDeviceId: DEVICE_A, useLanControl: true })
    const targetB = makeAccessory('H607C', { gvDeviceId: DEVICE_B, useAwsControl: true })
    targetB.displayName = 'Floor Lamp 1'
    const targets = new Map([
      [DEVICE_A, targetA],
      [DEVICE_B, targetB],
    ])
    const accessory = makeAccessory('Tap-to-Run', {
      tapToRunActions: [
        { deviceId: DEVICE_A, ptReal: DREAMVIEW },
        { deviceId: DEVICE_B, ptReal: SCENE_B },
      ],
    })
    accessory.logWarn = msg => warnings.push(msg)

    const sw = new deviceTapToRunSwitch(platform, accessory, {
      resolveTarget: id => targets.get(id),
      resetDelayMs: 100,
    })

    await expect(triggerOnCharacteristic(sw, true)).resolves.toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Floor Lamp 1')
    sw.dispose()
  })

  it('throws HapStatusError(-70402) without sending when only BLE targets exist, and resets switch', async () => {
    vi.useFakeTimers()
    try {
      const sendDeviceUpdate = vi.fn(async () => true)
      const warnings = []
      const debugLogs = []
      const platform = makePlatform({ sendDeviceUpdate })
      const bleOnly = makeAccessory('R707A', {
        gvDeviceId: DEVICE_A,
        useLanControl: false,
        useAwsControl: false,
        useBleControl: true,
      })
      const accessory = makeAccessory('Tap-to-Run', {
        tapToRunActions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW },
        ],
      })
      accessory.logWarn = msg => warnings.push(msg)
      accessory.logDebug = msg => debugLogs.push(msg)

      const sw = new deviceTapToRunSwitch(platform, accessory, {
        resolveTarget: () => bleOnly,
        resetDelayMs: 100,
      })

      const err = await triggerOnCharacteristic(sw, true).catch(e => e)
      expect(err).toBeInstanceOf(platform.api.hap.HapStatusError)
      expect(err.message).toBe('-70402')
      expect(sendDeviceUpdate).not.toHaveBeenCalled()
      expect(warnings.some(line => line.includes('no reachable LAN/AWS'))).toBe(true)
      expect(debugLogs.some(line => line.includes(DEVICE_A))).toBe(true)
      expect(sw.service.getCharacteristic('On').value).toBe(true)
      vi.advanceTimersByTime(100)
      expect(sw.service.getCharacteristic('On').value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('throws HapStatusError(-70402) and resets switch when all reachable targets fail', async () => {
    vi.useFakeTimers()
    try {
      const platform = makePlatform({
        sendDeviceUpdate: async () => {
          throw new Error('send failed')
        },
      })
      const lanLight = makeAccessory('R707A', { gvDeviceId: DEVICE_A, useLanControl: true })
      const accessory = makeAccessory('Tap-to-Run', {
        tapToRunActions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW },
        ],
      })
      const sw = new deviceTapToRunSwitch(platform, accessory, {
        resolveTarget: () => lanLight,
        resetDelayMs: 100,
      })

      const err = await triggerOnCharacteristic(sw, true).catch(e => e)
      expect(err).toBeInstanceOf(platform.api.hap.HapStatusError)
      expect(err.message).toBe('-70402')
      expect(sw.service.getCharacteristic('On').value).toBe(true)
      vi.advanceTimersByTime(100)
      expect(sw.service.getCharacteristic('On').value).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels active or in-flight reset timers on Off and on dispose()', async () => {
    vi.useFakeTimers()
    try {
      let resolveSend
      const sendDeviceUpdate = vi.fn(() => new Promise((resolve) => {
        resolveSend = resolve
      }))
      const platform = makePlatform({ sendDeviceUpdate })
      const lanLight = makeAccessory('R707A', { gvDeviceId: DEVICE_A, useLanControl: true })
      const accessory = makeAccessory('Tap-to-Run', {
        tapToRunActions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW },
        ],
      })

      const sw = new deviceTapToRunSwitch(platform, accessory, {
        resolveTarget: () => lanLight,
        resetDelayMs: 500,
      })

      // Start activation, turn Off while send is still pending, then resolve:
      // an immediate 0ms reset runs so a late HAP commit cannot leave On stuck true
      const pending = triggerOnCharacteristic(sw, true)
      await triggerOnCharacteristic(sw, false)
      sw.service.getCharacteristic('On').value = true
      resolveSend()
      await pending
      vi.advanceTimersByTime(0)
      expect(sw.service.getCharacteristic('On').value).toBe(false)

      // Start activation, tap Off then On while still in flight: switch still resets off
      const pendingReon = triggerOnCharacteristic(sw, true)
      await triggerOnCharacteristic(sw, false)
      await triggerOnCharacteristic(sw, true)
      resolveSend()
      await pendingReon
      vi.advanceTimersByTime(500)
      expect(sw.service.getCharacteristic('On').value).toBe(false)

      // Start a third activation, then dispose while pending
      const pending2 = triggerOnCharacteristic(sw, true)
      sw.dispose()
      resolveSend()
      await pending2
      expect(sw.resetTimer).toBeNull()

      // Turning on after dispose does nothing
      await triggerOnCharacteristic(sw, true)
      expect(sendDeviceUpdate).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})
