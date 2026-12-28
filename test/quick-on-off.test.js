import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AwsClient from '../lib/connection/aws.js'
import deviceLightSwitch from '../lib/device/light-switch.js'
import deviceLight from '../lib/device/light.js'
import deviceSwitchSingle from '../lib/device/switch-single.js'
import GoveePlatform from '../lib/platform.js'
import { makeAccessory, makePlatform } from './harness.js'

// The AWS library, keeping each callback for a test to call, late or never
const published = []
vi.mock('aws-iot-device-sdk', () => ({
  device: () => ({
    on: () => {},
    publish: (_topic, message, _options, callback) => {
      published.push({ value: JSON.parse(message).msg.data.val, callback })
    },
  }),
}))

/**
 * Two quick taps, on and off. The second one was compared with the last state
 * the device had confirmed, so while the first was still on its way it looked
 * like no change and was dropped: the light went off and Home showed it on.
 */

const DEVICES = [
  { name: 'light', Handler: deviceLight, model: 'H6159' },
  { name: 'light shown as a switch', Handler: deviceLightSwitch, model: 'H6159' },
  { name: 'switch', Handler: deviceSwitchSingle, model: 'H5080' },
]

/**
 * A device whose commands take `sendMs` to go out, or fail when told to.
 */
function build(Handler, model, { on, sendMs = 1000, fails = [] }) {
  const sent = []
  const platform = makePlatform({
    sendDeviceUpdate: async (_accessory, { value }) => {
      sent.push(value)
      const attempt = sent.length
      await new Promise((resolve) => {
        setTimeout(resolve, sendMs)
      })
      if (fails.includes(attempt)) {
        throw new Error('device offline')
      }
    },
  })
  const accessory = makeAccessory(model, { useAwsControl: true })
  const device = new Handler(platform, accessory)
  device.cacheState = on ? 'on' : 'off'
  const characteristic = device.service.getCharacteristic('On')
  characteristic.value = on

  // HomeKit stores a value once its handler has finished, but not if it threw
  const tap = async (value) => {
    try {
      await characteristic.setHandler(value)
      characteristic.value = value
      return 'ok'
    } catch {
      return 'failed'
    }
  }
  return {
    device,
    sent,
    tap,
    shown: () => characteristic.value,
  }
}

describe.each(DEVICES)('quick taps on a $name', ({ Handler, model }) => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ends on when on is tapped while off is being sent', async () => {
    const { device, sent, tap, shown } = build(Handler, model, { on: true })

    const off = tap(false)
    await vi.advanceTimersByTimeAsync(600)
    const on = tap(true)
    await vi.advanceTimersByTimeAsync(5000)

    expect(await Promise.all([off, on])).toEqual(['ok', 'ok'])
    expect(sent).toEqual(['off', 'on'])
    expect(device.cacheState).toBe('on')
    expect(shown()).toBe(true)
  })

  it('ends off when off is tapped while on is being sent', async () => {
    const { device, sent, tap, shown } = build(Handler, model, { on: false })

    tap(true)
    await vi.advanceTimersByTimeAsync(100)
    tap(false)
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(['on', 'off'])
    expect(device.cacheState).toBe('off')
    expect(shown()).toBe(false)
  })

  it('sends only the first and the last of many taps', async () => {
    const { device, sent, tap, shown } = build(Handler, model, { on: false })

    tap(true)
    await vi.advanceTimersByTimeAsync(100)
    tap(false)
    tap(true)
    tap(false)
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(['on', 'off'])
    expect(device.cacheState).toBe('off')
    expect(shown()).toBe(false)
  })

  it('does not send the same tap twice', async () => {
    const { sent, tap } = build(Handler, model, { on: false })

    tap(true)
    tap(true)
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(['on'])
  })

  it('leaves the newest state alone when the older command fails', async () => {
    const { device, sent, tap, shown } = build(Handler, model, {
      on: false,
      fails: [1],
    })

    const on = tap(true)
    await vi.advanceTimersByTimeAsync(100)
    const off = tap(false)
    await vi.advanceTimersByTimeAsync(5000)

    expect(await Promise.all([on, off])).toEqual(['ok', 'ok'])
    expect(sent).toEqual(['on', 'off'])
    expect(device.cacheState).toBe('off')
    expect(shown()).toBe(false)
  })

  it('goes back to what the device was last told when the newest command fails', async () => {
    const { device, tap, shown } = build(Handler, model, {
      on: true,
      fails: [2],
    })

    tap(false)
    await vi.advanceTimersByTimeAsync(600)
    const on = tap(true)
    await vi.advanceTimersByTimeAsync(5000)

    // the off did go out, so off is what the tile has to say
    expect(await on).toBe('failed')
    expect(device.cacheState).toBe('off')
    expect(shown()).toBe(false)
  })

  it('takes a new tap after a failed one, without undoing it', async () => {
    const { device, sent, tap, shown } = build(Handler, model, {
      on: false,
      fails: [1],
    })

    const first = tap(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBe('failed')

    // still being sent when the failed one puts the tile back, two seconds on
    await vi.advanceTimersByTimeAsync(1500)
    tap(true)
    await vi.advanceTimersByTimeAsync(700)
    expect(shown()).toBe(true)
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(['on', 'on'])
    expect(device.cacheState).toBe('on')
    expect(shown()).toBe(true)
  })

  it('still sends the newest tap when the device reports the older one meanwhile', async () => {
    const { device, sent, tap, shown } = build(Handler, model, { on: true })

    tap(false)
    await vi.advanceTimersByTimeAsync(600)
    tap(true)
    device.externalUpdate({ state: 'off' })
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(['off', 'on'])
    expect(device.cacheState).toBe('on')
    expect(shown()).toBe(true)
  })

  it('takes a report from elsewhere once nothing is being sent', async () => {
    const { device, tap, shown } = build(Handler, model, { on: false })

    tap(true)
    await vi.advanceTimersByTimeAsync(5000)
    device.externalUpdate({ state: 'off' })

    expect(device.cacheState).toBe('off')
    expect(shown()).toBe(false)
  })
})

describe('the wait before a light is switched off', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('drops the off when on is tapped before it was sent', async () => {
    const { device, sent, tap, shown } = build(deviceLight, 'H6159', { on: true })

    const off = tap(false)
    await vi.advanceTimersByTimeAsync(200)
    const on = tap(true)
    await vi.advanceTimersByTimeAsync(0)

    // the on does not wait for the time the off still had to go
    expect(sent).toEqual(['on'])
    await vi.advanceTimersByTimeAsync(5000)

    expect(await Promise.all([off, on])).toEqual(['ok', 'ok'])
    expect(sent).toEqual(['on'])
    expect(device.cacheState).toBe('on')
    expect(shown()).toBe(true)
  })

  it('is still there for off, and not for on', async () => {
    const { sent, tap } = build(deviceLight, 'H6159', { on: false, sendMs: 0 })

    tap(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual(['on'])

    tap(false)
    await vi.advanceTimersByTimeAsync(399)
    expect(sent).toEqual(['on'])
    await vi.advanceTimersByTimeAsync(1)
    expect(sent).toEqual(['on', 'off'])
  })

  it('sends an on tapped while a brightness of 0 is switching the light off', async () => {
    const { device, sent, tap, shown } = build(deviceLight, 'H6159', { on: true })
    device.cacheBright = 100

    const dimmed = device.internalBrightnessUpdate(0)
    await vi.advanceTimersByTimeAsync(400)
    expect(sent).toEqual(['off'])
    tap(true)
    await vi.advanceTimersByTimeAsync(5000)
    await dimmed

    expect(sent).toEqual(['off', 'on'])
    expect(device.cacheState).toBe('on')
    expect(shown()).toBe(true)
  })
})

/**
 * The AWS library calls back once a command has gone out, and never does when
 * the connection drops at that moment. A later tap waits for the one before it,
 * so without a limit on that every tap after it would wait too, until a restart.
 */
describe('a command that never finishes sending', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    published.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function buildOverAws(openApiClient) {
    const platform = Object.assign(Object.create(GoveePlatform.prototype), makePlatform())
    delete platform.sendDeviceUpdate
    platform.log.debugWarn = () => {}
    platform.awsClient = new AwsClient(platform, { key: 'k', cert: 'c' })
    platform.awsClient.connected = true
    platform.openApiClient = openApiClient
    // Bluetooth is off, so what is left for its queue fails straight away
    platform.queue = {
      add: async task => task(),
    }

    const accessory = makeAccessory('H6159', {
      useAwsControl: true,
      useOpenApiControl: Boolean(openApiClient),
    })
    const device = new deviceLight(platform, accessory)
    device.cacheState = 'on'
    const characteristic = device.service.getCharacteristic('On')
    characteristic.value = true
    const on = async (value) => {
      await characteristic.setHandler(value)
      characteristic.value = value
    }
    return { device, on }
  }

  it('does not hold up the taps after it', async () => {
    const { device, on } = buildOverAws()

    const off = on(false)
    await vi.advanceTimersByTimeAsync(400)
    expect(published.map(({ value }) => value)).toEqual([0])

    const last = on(true)
    await vi.advanceTimersByTimeAsync(10000)
    expect(published.map(({ value }) => value)).toEqual([0, 1])
    published[1].callback()
    await Promise.all([off, last])

    expect(device.cacheState).toBe('on')
    expect(device.expectedState).toBe('on')

    // the first one finishing after all changes nothing any more
    published[0].callback()
    await vi.advanceTimersByTimeAsync(5000)
    expect(device.cacheState).toBe('on')
    expect(device.service.getCharacteristic('On').value).toBe(true)
  })

  it('is sent over the next connection instead', async () => {
    const sent = []
    const { device, on } = buildOverAws({
      updateDevice: async (_accessory, { value }) => sent.push(value),
    })

    const off = on(false)
    await vi.advanceTimersByTimeAsync(10400)
    await off

    expect(sent).toEqual(['off'])
    expect(device.cacheState).toBe('off')
  })

  it('fails when there is no other connection, and puts the tile back', async () => {
    const { device, on } = buildOverAws()

    const off = expect(on(false)).rejects.toBeDefined()
    // as the Home app shows it, before it is put back
    device.service.updateCharacteristic('On', false)
    await vi.advanceTimersByTimeAsync(12400)
    await off

    expect(device.expectedState).toBe('on')
    expect(device.service.getCharacteristic('On').value).toBe(true)
  })
})
