import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deviceCoolerSingle from '../lib/device/cooler-single.js'
import deviceHeaterSingle from '../lib/device/heater-single.js'
import GoveePlatform from '../lib/platform.js'
import platformLang from '../lib/utils/lang-en.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * A plug shown as a heater or cooler works on the saved temperature of another
 * device. When that sensor's battery ran out, the last value stayed as it was
 * and the plug stayed on without end.
 */

const SOURCE = 'AA:BB:CC:DD:EE:FF:00:11'
const HOUR = 60 * 60 * 1000

const KINDS = [
  { name: 'heater', Handler: deviceHeaterSingle, needsIt: 18 },
  { name: 'cooler', Handler: deviceCoolerSingle, needsIt: 22 },
]

/**
 * A plug with its tile on, in a room that needs it, and the sensor it reads.
 * `report` is an update for the sensor, through the platform's own receiver.
 */
function build({ name, Handler }, { stored = true } = {}) {
  const sent = []
  const saved = new Map()
  const platform = makePlatform({
    config: { bleRefreshTime: 300, lanRefreshTime: 30 },
    sensorReports: new Map(),
    storageClientData: true,
    storageData: {
      getItem: async key => saved.get(key),
      setItem: async () => {},
    },
    sendDeviceUpdate: async (_accessory, params) => {
      sent.push(params.value)
    },
  })
  platform.api.on = () => {}
  const temp = name === 'heater'
    ? 18
    : 22
  if (stored) {
    saved.set(`${SOURCE}_temp`, temp)
  }

  const accessory = makeAccessory('H5080', {
    cacheTarget: 20,
    cacheType: name,
    temperatureSource: SOURCE,
  })
  accessory.addService('HeaterCooler').updateCharacteristic('Active', 1)
  const device = new Handler(platform, accessory)

  const sensor = makeAccessory('H5179', { gvDeviceId: SOURCE })
  sensor.control = {
    externalUpdate: () => {},
  }
  return {
    accessory,
    device,
    sent,
    report: params => GoveePlatform.prototype.receiveDeviceUpdate.call(platform, sensor, params),
    setTemp: value => saved.set(`${SOURCE}_temp`, value),
  }
}

const reading = online => ({ source: 'HTTP', temperature: 1800, online })

// Lets time go by with an update from the sensor every ten minutes
async function wait(ms, update = () => {}) {
  for (let passed = 0; passed < ms; passed += 600000) {
    update()
    await vi.advanceTimersByTimeAsync(600000)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe.each(KINDS)('a plug shown as a $name', (kind) => {
  it('is turned off when its sensor goes offline, and on when it is back', async () => {
    const { accessory, report, sent } = build(kind)
    report(reading(true))
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent).toEqual(['on'])

    report(reading(false))
    await vi.advanceTimersByTimeAsync(120000)
    expect(sent).toEqual(['on', 'off'])

    // Said once, and not on every check
    await vi.advanceTimersByTimeAsync(600000)
    expect(accessory.logWarn.messages().filter(line => line === platformLang.tempSourceLost)).toHaveLength(1)
    expect(sent).toEqual(['on', 'off'])

    report(reading(true))
    await vi.advanceTimersByTimeAsync(120000)
    expect(sent).toEqual(['on', 'off', 'on'])
  })

  it('stays on for a steady temperature from a sensor that is online', async () => {
    const { report, sent } = build(kind)
    await wait(12 * HOUR, () => report(reading(true)))

    expect(sent).toEqual(['on'])
  })

  it('stays on for a steady temperature heard over bluetooth, even if the cloud says offline', async () => {
    const { report, sent } = build(kind)
    await wait(12 * HOUR, () => {
      report({ source: 'BLE', temperature: 1800 })
      report(reading(false))
    })

    expect(sent).toEqual(['on'])
  })

  it('is turned off when nothing at all is heard for two hours', async () => {
    const { report, sent } = build(kind)
    report(reading(true))
    await wait(HOUR)
    expect(sent).toEqual(['on'])

    await wait(2 * HOUR)
    expect(sent).toEqual(['on', 'off'])
  })

  it('stays on while the temperature of a sensor from another plugin changes', async () => {
    const { sent, setTemp } = build(kind)
    let step = 0
    await wait(6 * HOUR, () => setTemp(kind.needsIt + (step++ % 2) / 10))

    expect(sent).toEqual(['on'])
  })

  it('is not turned on without any temperature', async () => {
    const { device, sent } = build(kind, { stored: false })
    await vi.advanceTimersByTimeAsync(5000)
    await device.internalStateUpdate(1)

    expect(sent).not.toContain('on')
  })

  it('is not turned on from its tile while the sensor is offline', async () => {
    const { device, report, sent } = build(kind)
    report(reading(false))
    await vi.advanceTimersByTimeAsync(5000)
    await device.internalStateUpdate(1)
    await device.internalTargetTempUpdate(kind.name === 'heater'
      ? 25
      : 15)

    expect(sent).not.toContain('on')
  })
})

describe('the online state of a sensor', () => {
  it.each([
    {
      openApi: false,
      http: true,
      sent: ['on'],
    },
    {
      openApi: false,
      http: undefined,
      sent: ['off'],
    },
  ])('uses the app\'s own record before the OpenAPI ($http, $openApi)', async ({ openApi, http, sent: expected }) => {
    const { report, sent } = build(KINDS[0])
    report(reading(http))
    report({
      source: 'OPENAPI',
      state: { online: openApi },
    })
    await vi.advanceTimersByTimeAsync(5000)

    expect(sent).toEqual(expected)
  })

  it.each([
    {
      data: { online: true },
      online: true,
    },
    {
      data: { online: false },
      online: false,
    },
    {
      data: { online: true, gwonline: false },
      online: false,
    },
  ])('is passed on from the device list for $data', async ({ data, online }) => {
    const id = 'AA:BB:CC:DD:EE:FF:00:22'
    const instance = new GoveePlatform()
    Object.assign(instance, makePlatform(), {
      sensorReports: new Map(),
    })
    instance.config = { bleRefreshTime: 300, lanRefreshTime: 30 }
    instance.initialiseDevice({ device: id, deviceName: 'Bedroom', model: 'H5179' })
    instance.httpClient = {
      getDevices: async () => [
        {
          device: id,
          deviceName: 'Bedroom',
          sku: 'H5179',
          deviceExt: {
            deviceSettings: '{}',
            lastDeviceData: JSON.stringify({ tem: 1800, ...data }),
          },
        },
      ],
    }
    await instance.goveeHTTPSync()

    expect(instance.sensorReports.get(id).online).toBe(online)
  })
})
