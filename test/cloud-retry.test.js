import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import storage from 'node-persist'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isTemporaryFailure } from '../lib/utils/functions.js'
import platformLang from '../lib/utils/lang-en.js'
import { deleteFolders, FakeAccessory, makePlatform } from './harness.js'

/**
 * After a power cut, Homebridge is often ready before the internet. Govee's
 * cloud was then given up on until a restart: cloud devices did nothing, and a
 * leak sensor went on showing no leak.
 *
 * This runs the real start-up. Only the requests to Govee are fake.
 */

// Sockets that never touch the network
vi.mock('node:dgram', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeSocket extends EventEmitter {
    bind(_port, callback) {
      setImmediate(() => {
        callback?.()
        this.emit('listening')
      })
    }

    addMembership() {}
    address() {
      return { address: '0.0.0.0', port: 4002 }
    }

    send(_message, _port, _host, callback) {
      callback?.(null)
    }

    close() {}
  }
  const createSocket = () => new FakeSocket()
  return {
    default: { createSocket },
    createSocket,
  }
})

const request = vi.hoisted(() => vi.fn())
vi.mock('axios', () => ({ default: request }))

const aws = vi.hoisted(() => ({ clients: 0, connects: 0 }))
vi.mock('../lib/connection/aws.js', () => ({
  default: class {
    constructor() {
      aws.clients += 1
    }

    async connect() {
      aws.connects += 1
    }

    async requestUpdate() {}
  },
}))
vi.mock('../lib/utils/functions.js', async importOriginal => ({
  ...await importOriginal(),
  pfxToCertAndKey: async () => ({ cert: 'cert', key: 'key' }),
}))

// These build HomeKit characteristic classes, which need the real HAP library
vi.mock('../lib/utils/custom-chars.js', async () => {
  const { nameProxy } = await import('./harness.js')
  return {
    default: function CustomChars() { return nameProxy() },
  }
})
vi.mock('../lib/utils/eve-chars.js', async () => {
  const { nameProxy } = await import('./harness.js')
  return {
    default: function EveChars() { return nameProxy() },
  }
})
vi.mock('../lib/fakegato/fakegato-history.js', () => ({
  default: () => class {
    addEntry() {}
    getInitialTime() {
      return 0
    }
  },
}))

const MINUTE = 60000
const PLUG = 'AA:BB:CC:DD:EE:FF:10:01'
const LEAK = 'AA:BB:CC:DD:EE:FF:10:02'
const ACCOUNT = { username: 'someone@example.com', password: 'test-password' }

const noInternet = () => Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH', isAxiosError: true })
const wrongPassword = () => new Error('Incorrect password')

function accountDevices() {
  return [
    {
      device: PLUG,
      deviceName: 'Plug',
      sku: 'H5080',
      deviceExt: {
        deviceSettings: JSON.stringify({ topic: 'GD/plug' }),
      },
    },
    {
      device: LEAK,
      deviceName: 'Leak',
      sku: 'H5054',
      deviceExt: {
        deviceSettings: JSON.stringify({ battery: 90 }),
        lastDeviceData: JSON.stringify({ gwonline: true, online: true, lastTime: 0 }),
      },
    },
  ]
}

function openApiDevice() {
  return {
    device: PLUG,
    deviceName: 'Plug',
    model: 'H5080',
    openApiInfo: { capabilities: [], byInstance: {} },
    properties: {},
    supportCmds: ['turn'],
  }
}

const tempDirs = []
const running = []
const cloudWork = []

// The platform keeps its device lists at module level, so each test loads a
// fresh copy to start from nothing
let GoveePlatform
let HttpClient
let LanClient
let OpenApiClient
beforeEach(async () => {
  vi.resetModules()
  aws.clients = 0
  aws.connects = 0
  HttpClient = (await import('../lib/connection/http.js')).default
  LanClient = (await import('../lib/connection/lan.js')).default
  OpenApiClient = (await import('../lib/connection/openapi.js')).default
  GoveePlatform = (await import('../lib/platform.js')).default
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
    ],
  })
})

afterEach(async () => {
  running.splice(0).forEach(instance => instance.pluginShutdown())
  cloudWork.splice(0)
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  await deleteFolders(tempDirs.splice(0))
})

/**
 * Run start-up. `govee.http` and `govee.openApi` hold the error each one gives,
 * or nothing while it works. `govee.devices` replaces the account's device list.
 */
async function startPlatform(govee, config, cached = []) {
  const login = vi.spyOn(HttpClient.prototype, 'login').mockImplementation(async () => {
    if (govee.http) {
      throw govee.http()
    }
    return {
      accountId: '1',
      topic: 'GA/1',
      token: 'token',
      client: 'client',
      endpoint: 'host',
      iotPass: 'pass',
      iot: 'aW90',
    }
  })
  vi.spyOn(HttpClient.prototype, 'logout').mockImplementation(async () => {})
  const httpList = vi.spyOn(HttpClient.prototype, 'getDevices').mockImplementation(async () => {
    if (govee.http) {
      throw govee.http()
    }
    return govee.devices ?? accountDevices()
  })
  const openApiList = vi.spyOn(OpenApiClient.prototype, 'getDevices').mockImplementation(async () => {
    if (govee.openApi) {
      throw govee.openApi()
    }
    return [
      openApiDevice(),
    ]
  })
  const connectMQTT = vi.spyOn(OpenApiClient.prototype, 'connectMQTT').mockImplementation(async () => {})
  vi.spyOn(OpenApiClient.prototype, 'getState').mockImplementation(async () => ({}))

  // Save files at once. The queue for this waits for a timer when another save is
  // not done yet, and `pass` holds the timers until the saves are done. Its
  // timer still runs, every second, so make that rare
  const { create } = storage
  vi.spyOn(storage, 'create').mockImplementation(options => create.call(storage, {
    ...options,
    writeQueue: false,
    writeQueueIntervalMs: 24 * 60 * MINUTE,
  }))

  const storagePath = mkdtempSync(join(tmpdir(), 'govee-cloud-retry-'))
  tempDirs.push(storagePath)
  const harness = makePlatform()
  const registered = []
  const removed = []
  const api = {
    ...harness.api,
    hap: {
      ...harness.api.hap,
      HAPLibraryVersion: () => 'test',
    },
    on: () => {},
    serverVersion: 'test',
    user: {
      storagePath: () => storagePath,
    },
    versionGreaterOrEqual: () => true,
    registerPlatformAccessories: (_name, _alias, added) => registered.push(...added),
    unregisterPlatformAccessories: (_name, _alias, gone) => removed.push(...gone),
  }
  const instance = new GoveePlatform(harness.log, { bleDisable: true, lanDisable: true, ...config }, api)
  running.push(instance)
  // In this order, as a retry starts the cloud sync
  cloudWork.push(vi.spyOn(instance, 'retryCloud'), vi.spyOn(instance, 'startCloudSync'))
  cached.forEach(accessory => instance.configureAccessory(accessory))
  await instance.pluginSetup()
  return {
    connectMQTT,
    httpList,
    instance,
    log: harness.log,
    login,
    openApiList,
    registered,
    removed,
  }
}

async function cloudWorkDone() {
  for (const { mock } of cloudWork) {
    await Promise.allSettled(mock.results.map(result => result.value))
  }
}

/**
 * Let time go by. A retry also uses files, which takes real time and not the
 * fake timers. So this goes from one timer to the next, and the clock stands
 * still until the work of each is done, however slow the disk is.
 */
async function pass(ms) {
  const timeIsUp = vi.fn()
  setTimeout(timeIsUp, ms)
  while (timeIsUp.mock.calls.length === 0) {
    await vi.advanceTimersToNextTimerAsync()
    await cloudWorkDone()
  }
}

function timesSetUp(log, id) {
  return log.entries
    .filter(entry => entry.args.includes(platformLang.devInit) && entry.args.includes(id))
    .length
}

const lines = log => log.entries.map(entry => entry.args.join(' '))

describe('the govee cloud not being there at start-up', () => {
  it('sets up the devices once it is back, without a restart', async () => {
    const govee = { http: noInternet }
    const leakSensor = new FakeAccessory('Leak', `uuid-${LEAK}`)
    Object.assign(leakSensor.context, { gvDeviceId: LEAK, gvModel: 'H5054' })
    const { instance, log, registered } = await startPlatform(govee, ACCOUNT, [leakSensor])

    expect(instance.isShuttingDown).toBe(false)
    expect(leakSensor.control).toBeUndefined()

    govee.http = undefined
    await pass(MINUTE)
    expect(leakSensor.control).toBeDefined()

    // The cached tile is used again, and only the plug is new
    expect(registered.map(accessory => accessory.UUID)).toEqual([`uuid-${PLUG}`])
    expect(registered[0].context.useAwsControl).toBe(true)
    expect(instance.refreshHTTPInterval).toBeDefined()
    expect(instance.refreshAWSInterval).toBeDefined()
    expect(aws).toEqual({ clients: 1, connects: 1 })

    // And nothing is tried or set up again after that
    await pass(300 * MINUTE)
    expect(timesSetUp(log, PLUG)).toBe(1)
    expect(timesSetUp(log, LEAK)).toBe(1)
    expect(aws).toEqual({ clients: 1, connects: 1 })
  })

  it('waits longer before each new try', async () => {
    const { log } = await startPlatform({ http: noInternet }, ACCOUNT)
    await pass(200 * MINUTE)

    const waits = [1, 2, 5, 10, 30, 60, 60, 60]
    expect(lines(log).filter(line => line.includes('trying again in')))
      .toEqual(waits.map(minutes => `%s. ${platformLang.cloudRetry(minutes)}`))
  })

  it('tries the OpenAPI again, and only gives a running device the new connection', async () => {
    const govee = {
      openApi: () => Object.assign(new Error('no internet'), { temporary: true }),
    }
    const { connectMQTT, instance, log, registered } = await startPlatform(govee, { ...ACCOUNT, apiKey: 'test-key' })
    const plug = registered.find(accessory => accessory.UUID === `uuid-${PLUG}`)
    const { control } = plug
    expect(plug.context.useOpenApiControl).toBe(false)

    govee.openApi = undefined
    await pass(MINUTE)

    expect(plug.context.useOpenApiControl).toBe(true)
    expect(plug.control).toBe(control)
    expect(plug.context.useAwsControl).toBe(true)
    expect(timesSetUp(log, PLUG)).toBe(1)
    expect(instance.refreshOpenApiInterval).toBeDefined()
    expect(connectMQTT).toHaveBeenCalledTimes(1)
    expect(aws).toEqual({ clients: 1, connects: 1 })
  })

  it('gives a light already found over LAN its cloud connection', async () => {
    const govee = { http: noInternet }
    vi.spyOn(LanClient.prototype, 'getDevices').mockImplementation(async function () {
      this.lanDevices.push({ device: PLUG, ip: '192.0.2.1', sku: 'H5080' })
      return this.lanDevices
    })
    const { log, registered } = await startPlatform(govee, { ...ACCOUNT, lanDisable: false })
    const [plug] = registered
    const { control } = plug
    expect(plug.context.useAwsControl).toBe(false)

    govee.http = undefined
    await pass(MINUTE)

    expect(plug.context.useAwsControl).toBe(true)
    expect(plug.control).toBe(control)
    expect(plug.context.useLanControl).toBe(true)
    expect(timesSetUp(log, PLUG)).toBe(1)
  })

  it('stops trying at shutdown', async () => {
    const { httpList, instance, login } = await startPlatform({ http: noInternet }, ACCOUNT)
    instance.pluginShutdown()
    httpList.mockClear()
    login.mockClear()
    await pass(300 * MINUTE)

    expect(httpList).not.toHaveBeenCalled()
    expect(login).not.toHaveBeenCalled()
  })

  it('does not try again after a wrong password', async () => {
    const { instance, login } = await startPlatform({ http: wrongPassword }, ACCOUNT)
    login.mockClear()
    await pass(300 * MINUTE)

    expect(instance.isShuttingDown).toBe(true)
    expect(login).not.toHaveBeenCalled()
  })
})

describe('the govee cloud giving a list at start-up without', () => {
  const OTHER = 'AA:BB:CC:DD:EE:FF:10:03'

  // A light found over LAN, and two devices only the cloud ever had
  async function startWith(devices) {
    vi.spyOn(LanClient.prototype, 'getDevices').mockImplementation(async function () {
      this.lanDevices.push({ device: OTHER, ip: '192.0.2.1', sku: 'H6102' })
      return this.lanDevices
    })
    const cached = [PLUG, LEAK].map((id) => {
      const accessory = new FakeAccessory(id, `uuid-${id}`)
      Object.assign(accessory.context, { firmware: '1.00.01', gvDeviceId: id })
      return accessory
    })
    const { log, removed } = await startPlatform({ devices }, { ...ACCOUNT, lanDisable: false }, cached)
    return {
      removed: removed.map(accessory => accessory.UUID),
      warnings: lines(log).filter(line => line.includes('empty device list')),
    }
  }

  it('any device keeps the accessories, and says so once', async () => {
    const { removed, warnings } = await startWith([])

    expect(removed).toEqual([])
    expect(warnings).toEqual([`%s. ${platformLang.cloudListEmpty(2)}`])
  })

  it('one device still lets go of that one', async () => {
    const { removed, warnings } = await startWith(accountDevices().slice(0, 1))

    expect(removed).toEqual([`uuid-${LEAK}`])
    expect(warnings).toEqual([])
  })
})

describe('the folder with saved device details', () => {
  it('is not read again and again while homebridge runs', async () => {
    const { instance } = await startPlatform({}, ACCOUNT)
    const read = vi.spyOn(instance.storageData, 'readDirectory')
    await pass(10 * MINUTE)

    expect(read).not.toHaveBeenCalled()
  })
})

describe('which failures are tried again', () => {
  it.each([
    {
      name: 'no connection',
      err: noInternet(),
      expected: true,
    },
    {
      name: 'a server error',
      err: {
        isAxiosError: true,
        response: { status: 503 },
      },
      expected: true,
    },
    {
      name: 'too many requests',
      err: {
        isAxiosError: true,
        response: { status: 429 },
      },
      expected: true,
    },
    {
      name: 'a refused key',
      err: {
        isAxiosError: true,
        response: { status: 401 },
      },
      expected: false,
    },
    {
      name: 'a server error in the reply itself',
      err: { goveeStatus: 500 },
      expected: true,
    },
    {
      name: 'a wrong password',
      err: wrongPassword(),
      expected: false,
    },
  ])('$name: $expected', ({ err, expected }) => {
    expect(isTemporaryFailure(err)).toBe(expected)
  })

  it.each([
    {
      name: 'no connection',
      err: noInternet(),
      expected: true,
    },
    {
      name: 'a refused key',
      err: Object.assign(new Error('401'), {
        isAxiosError: true,
        response: { status: 401 },
      }),
      expected: false,
    },
  ])('is still known after an OpenAPI request with $name', async ({ err, expected }) => {
    request.mockRejectedValueOnce(err)
    const client = new OpenApiClient(makePlatform())
    const failure = await client.request({ method: 'get', path: '/' }).catch(thrown => thrown)

    expect(isTemporaryFailure(failure)).toBe(expected)
  })
})
