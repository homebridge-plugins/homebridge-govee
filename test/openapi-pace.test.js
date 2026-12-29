import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import platformLang from '../lib/utils/lang-en.js'
import { FakeAccessory, makePlatform } from './harness.js'

/**
 * Govee allows an account 10,000 OpenAPI requests a day. Devices without AWS
 * were asked for their state every 30 seconds whatever their number, and also
 * after Govee had answered that there were too many requests.
 */

const request = vi.hoisted(() => vi.fn())
vi.mock('axios', () => ({ default: request }))

const SECOND = 1000
const MINUTE = 60 * SECOND

// The platform keeps its devices at module level, so each test loads a fresh
// copy to start from nothing
let GoveePlatform
let OpenApiClient
beforeEach(async () => {
  vi.resetModules()
  request.mockReset()
  OpenApiClient = (await import('../lib/connection/openapi.js')).default
  GoveePlatform = (await import('../lib/platform.js')).default
  vi.useFakeTimers()
})

let platform
afterEach(() => {
  clearInterval(platform.refreshOpenApiInterval)
  vi.useRealTimers()
})

// Runs the plugin's own timer, with only the requests to Govee being fake
function start(deviceCount, { config = {}, context = {} } = {}) {
  const harness = makePlatform()
  platform = new GoveePlatform(harness.log, { apiKey: 'test-key', ...config }, {
    ...harness.api,
    hap: {
      ...harness.api.hap,
      HAPLibraryVersion: () => 'test',
    },
    versionGreaterOrEqual: () => true,
  })
  for (let i = 0; i < deviceCount; i += 1) {
    const accessory = new FakeAccessory(`Device ${i}`, `uuid-${i}`)
    Object.assign(accessory.context, { gvDeviceId: `AA:${i}`, gvModel: 'H5080', useOpenApiControl: true }, context)
    platform.applyAccessoryLogging(accessory)
    platform.configureAccessory(accessory)
  }
  platform.openApiClient = new OpenApiClient(platform)
  platform.openApiClient.connectMQTT = async () => {}
  platform.startCloudSync({ openApiNeeded: true, awsNeeded: false })
  return harness.log
}

function answer() {
  return Promise.resolve({
    data: {
      code: 200,
      payload: { capabilities: [] },
    },
  })
}
const warnings = log => log.entries.filter(entry => entry.level === 'warn').map(entry => entry.args.join(' '))

describe('when govee says there were too many requests', () => {
  it.each([
    [
      'with the http status',
      () => Promise.reject(Object.assign(new Error('Request failed with status code 429'), {
        isAxiosError: true,
        response: { status: 429 },
      })),
    ],
    [
      'inside the answer',
      () => Promise.resolve({
        data: { code: 429, message: 'Too many requests' },
      }),
    ],
  ])('%s, it waits longer each time before asking again', async (_name, refuse) => {
    request.mockImplementation(refuse)
    const log = start(2)
    await vi.advanceTimersByTimeAsync(0)
    // The second device is not asked any more
    expect(request).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(160 * MINUTE)
    expect(warnings(log)).toEqual([1, 2, 5, 10, 30, 60, 60].map(minutes => `[OPENAPI] %s. ${platformLang.openApiLimit(minutes)}`))
    expect(request).toHaveBeenCalledTimes(7)
  })

  it('goes back to the normal pace once govee answers again', async () => {
    request.mockImplementationOnce(() => Promise.resolve({
      data: { code: 429 },
    }))
    request.mockImplementation(answer)
    const log = start(1)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)

    // The refused one, then every 30 seconds from the first minute on
    expect(request).toHaveBeenCalledTimes(1 + 9)
    expect(platform.openApiLimitCount).toBe(0)
    expect(warnings(log)).toHaveLength(1)
  })

  it('keeps asking the other devices after another error', async () => {
    request.mockImplementation(() => Promise.resolve({
      data: { code: 400, message: 'Device is offline' },
    }))
    const log = start(2)
    await vi.advanceTimersByTimeAsync(MINUTE)

    expect(request).toHaveBeenCalledTimes(6)
    expect(warnings(log)).toEqual([])
  })
})
