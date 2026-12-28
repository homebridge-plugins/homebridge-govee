import { chmodSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import GoveePlatform from '../lib/platform.js'
import { makePlatform } from './harness.js'

/**
 * The file with the account's certificate and private key was readable by every
 * user on the system.
 */

const PFX = readFileSync('test/fixtures/identity.pfx')

vi.mock('../lib/connection/http.js', () => ({
  default: class {
    async login() {
      return {
        accountId: 1,
        client: 'client',
        endpoint: 'iot.example.com',
        iot: PFX.toString('base64'),
        iotPass: 'testpassword',
        token: 'token',
        topic: 'topic',
      }
    }

    async getDevices() {
      return []
    }
  },
}))
vi.mock('../lib/utils/custom-chars.js', () => ({ default: class {} }))
vi.mock('../lib/utils/eve-chars.js', () => ({ default: class {} }))
vi.mock('../lib/fakegato/fakegato-history.js', () => ({
  default: () => class {},
}))

describe.skipIf(process.platform === 'win32')('the account certificate file', () => {
  let storagePath
  let iotFile

  beforeEach(() => {
    storagePath = mkdtempSync(join(tmpdir(), 'govee-'))
    iotFile = join(storagePath, 'persist', 'govee.pfx')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(storagePath, { recursive: true, force: true })
  })

  async function start() {
    const platform = new GoveePlatform()
    const fakes = makePlatform()
    fakes.api.user = {
      storagePath: () => storagePath,
    }
    Object.assign(platform, fakes, {
      config: {
        username: 'someone@example.com',
        password: 'secret',
        awsDisable: true,
        bleDisable: true,
        lanDisable: true,
        openApiDisable: true,
        bleControlInterval: 5,
      },
      ignoredDevices: [],
    })
    await platform.pluginSetup()
    return platform
  }

  const access = () => statSync(iotFile).mode & 0o777

  it('is saved for this user only', async () => {
    // Looked at as it is written, as closing it off later leaves a gap
    const write = vi.spyOn(promises, 'writeFile')

    await start()

    expect(readFileSync(iotFile).equals(PFX)).toBe(true)
    expect(write.mock.calls.find(([file]) => file === iotFile)[2]).toEqual({ mode: 0o600 })
    expect(access()).toBe(0o600)
  })

  it('is closed off when an earlier version left it open', async () => {
    mkdirSync(join(storagePath, 'persist'))
    writeFileSync(iotFile, 'old')
    chmodSync(iotFile, 0o644)

    await start()

    expect(access()).toBe(0o600)
  })

  it('is closed off on a start that uses the saved login', async () => {
    await start()
    chmodSync(iotFile, 0o644)
    const write = vi.spyOn(promises, 'writeFile')

    await start()

    expect(write.mock.calls.some(([file]) => file === iotFile)).toBe(false)
    expect(access()).toBe(0o600)
  })

  it('is still used on a disk that cannot change who may read it', async () => {
    vi.spyOn(promises, 'chmod').mockRejectedValue(new Error('not permitted'))

    const platform = await start()

    expect(existsSync(iotFile)).toBe(true)
    expect(platform.httpClient).not.toBe(false)
  })
})
