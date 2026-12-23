import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import platformLang from '../lib/utils/lang-en.js'
import { FakeAccessory, makePlatform } from './harness.js'

/**
 * After a power cut, Homebridge can start before the Wi-Fi and the lights are
 * back. The first LAN scan then finds nothing, and for someone with every other
 * connection method turned off, start-up used to disable the whole plugin and
 * close the LAN client until a manual restart (#1432).
 *
 * Now the LAN client keeps scanning, and a device that answers later is set up
 * the same way start-up would have set it up.
 *
 * This runs the real start-up and the real LAN client. Only the network
 * sockets are fake, so a test can play a device's scan answer into them.
 */

// Sockets that record what is sent and never touch the network. The import is
// inside because mocks run before the file's own imports
vi.mock('node:dgram', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeSocket extends EventEmitter {
    constructor() {
      super()
      this.sent = []
    }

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

    send(message, port, host, callback) {
      this.sent.push({
        message: String(message),
        port,
        host,
      })
      callback?.(null)
    }

    close() {
      this.closed = true
    }
  }
  const createSocket = () => new FakeSocket()
  return {
    default: { createSocket },
    createSocket,
  }
})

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

const MODEL = 'H6008'
const tempDirs = []
const running = []

// The platform keeps its device lists at module level, so each test loads a
// fresh copy to start from nothing
let GoveePlatform
let LanClient
beforeEach(async () => {
  vi.resetModules()
  LanClient = (await import('../lib/connection/lan.js')).default
  GoveePlatform = (await import('../lib/platform.js')).default
})

afterEach(() => {
  running.splice(0).forEach(instance => instance.pluginShutdown())
  tempDirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }))
  vi.restoreAllMocks()
})

/**
 * Run start-up. `foundAtStartup` is what the first scan finds. The real scan
 * waits two seconds for answers, which is skipped here.
 */
async function startPlatform({ config = {}, foundAtStartup = [], cached = [] } = {}) {
  vi.spyOn(LanClient.prototype, 'getDevices').mockImplementation(async function () {
    await this.connectionPromise
    foundAtStartup.forEach(device => this.lanDevices.push({ ...device }))
    return this.lanDevices
  })

  const storagePath = mkdtempSync(join(tmpdir(), 'govee-lan-late-'))
  tempDirs.push(storagePath)

  const harness = makePlatform()
  const registered = []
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
    registerPlatformAccessories: (name, alias, added) => {
      registered.push(...added)
      harness.api.registerPlatformAccessories(name, alias, added)
    },
  }

  const instance = new GoveePlatform(harness.log, { bleDisable: true, ...config }, api)
  running.push(instance)
  cached.forEach(accessory => instance.configureAccessory(accessory))
  await instance.pluginSetup()
  return { instance, log: harness.log, registered }
}

function scanAnswer(instance, device, ip) {
  const message = {
    msg: {
      cmd: 'scan',
      data: { device, ip, sku: MODEL },
    },
  }
  instance.lanClient.receiver.emit('message', Buffer.from(JSON.stringify(message)), { address: ip, port: 4001 })
}

function warnings(log) {
  return log.entries.filter(entry => entry.level === 'warn').map(entry => entry.args.join(' '))
}

function initialisedLines(log, deviceId) {
  return log.entries.filter(entry => entry.args.includes(platformLang.devInit) && entry.args.includes(deviceId))
}

describe('lAN devices that answer after start-up (#1432)', () => {
  it('keeps the plugin and its LAN scan running when the first scan finds nothing', async () => {
    const { instance, log } = await startPlatform()

    expect(instance.isShuttingDown).toBe(false)
    expect(instance.lanClient).toBeTruthy()
    expect(instance.lanClient.receiver.closed).toBeUndefined()
    expect(instance.lanClient.devicesPolling).toBeDefined()
    expect(instance.lanClient.statusPolling).toBeDefined()
    expect(warnings(log).some(line => line.includes(platformLang.disabling))).toBe(false)
    expect(warnings(log).some(line => line.includes(platformLang.lanWaitingForDevices))).toBe(true)
  })

  it('sets up a device found by a later scan once, even when it answers again', async () => {
    const { instance, log, registered } = await startPlatform()
    const id = 'AA:BB:CC:DD:EE:FF:00:01'

    scanAnswer(instance, id, '192.168.1.20')
    await vi.waitFor(() => expect(initialisedLines(log, id)).toHaveLength(1))

    // A second answer, and a direct second attempt, must not build it again
    scanAnswer(instance, id, '192.168.1.20')
    await instance.initialiseNewLanDevice({ device: id, ip: '192.168.1.20', sku: MODEL })
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(initialisedLines(log, id)).toHaveLength(1)
    expect(registered.map(accessory => accessory.UUID)).toEqual([`uuid-${id}`])
    expect(registered[0].control).toBeDefined()
    expect(registered[0].context.useLanControl).toBe(true)

    // The status polling reads this list, so the new device is polled too
    expect(instance.lanClient.lanDevices.map(device => device.device)).toContain(id)
  })

  it('reuses the cached tile for a device that answers later', async () => {
    const id = 'AA:BB:CC:DD:EE:FF:00:02'
    const cachedAccessory = new FakeAccessory('Porch', `uuid-${id}`)
    Object.assign(cachedAccessory.context, { gvDeviceId: id, gvModel: MODEL })

    const { instance, log, registered } = await startPlatform({
      cached: [cachedAccessory],
    })

    // Nothing answered, so the cached tile is kept as it was
    expect(instance.isShuttingDown).toBe(false)
    expect(cachedAccessory.control).toBeUndefined()

    scanAnswer(instance, id, '192.168.1.21')
    await vi.waitFor(() => expect(initialisedLines(log, id)).toHaveLength(1))

    expect(cachedAccessory.control).toBeDefined()
    expect(registered).toEqual([])
  })

  it('sets up a later device when start-up found others', async () => {
    const early = 'AA:BB:CC:DD:EE:FF:00:03'
    const late = 'AA:BB:CC:DD:EE:FF:00:04'
    const { instance, log } = await startPlatform({
      foundAtStartup: [
        { device: early, ip: '192.168.1.22', sku: MODEL },
      ],
    })
    expect(initialisedLines(log, early)).toHaveLength(1)

    scanAnswer(instance, late, '192.168.1.23')
    await vi.waitFor(() => expect(initialisedLines(log, late)).toHaveLength(1))
    expect(initialisedLines(log, early)).toHaveLength(1)
  })

  it('leaves an ignored device alone when it answers later', async () => {
    const id = 'AA:BB:CC:DD:EE:FF:00:05'
    const { instance, log, registered } = await startPlatform({
      config: {
        lightDevices: [
          { deviceId: id, ignoreDevice: true },
        ],
      },
    })

    scanAnswer(instance, id, '192.168.1.24')
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(initialisedLines(log, id)).toHaveLength(0)
    expect(registered).toEqual([])
  })

  it('still disables the plugin when the LAN client is off and nothing is found', async () => {
    const { instance, log } = await startPlatform({
      config: { lanDisable: true },
    })

    expect(instance.lanClient).toBe(false)
    expect(instance.isShuttingDown).toBe(true)
    expect(warnings(log).some(line => line.includes(platformLang.disabling))).toBe(true)
    expect(warnings(log).some(line => line.includes(platformLang.noDevs))).toBe(true)
  })
})
