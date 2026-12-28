import { beforeEach, describe, expect, it, vi } from 'vitest'

import HttpClient, { generateHapUuid } from './http.js'

vi.mock('axios', () => ({
  default: vi.fn(),
}))

const { default: axios } = await import('axios')

/**
 * The account login, as Govee's servers answer it.
 *
 * Every response here is made up, but each has the shape the real servers send:
 * the account login and the iot key from app2.govee.com, and the tap-to-run
 * token from a different server altogether.
 */

function makeClient() {
  return new HttpClient({
    config: { username: 'someone@example.com', password: 'secret' },
    api: {
      hap: {
        uuid: {
          generate: () => '0123456789abcdef0123456789abcdef',
        },
      },
    },
    log: Object.assign(() => {}, {
      warn: () => {},
      debug: () => {},
    }),
  })
}

function answer({ ttr }) {
  return async ({ url }) => {
    if (url.endsWith('/v2/login')) {
      return {
        data: {
          client: { token: 'account-token', accountId: 1, topic: 'GA/topic' },
        },
      }
    }
    if (url.endsWith('/iot/key')) {
      return {
        data: {
          data: { endpoint: 'iot.example.com', p12: 'cDEy', p12Pass: 'pass' },
        },
      }
    }
    if (url.includes('community-api')) {
      return ttr()
    }
    throw new Error(`unexpected request to ${url}`)
  }
}

describe('logging in to the govee account', () => {
  beforeEach(() => {
    axios.mockReset()
  })

  it('logs in without the separate tap-to-run login, which govee now refuses (#1270)', async () => {
    axios.mockImplementation(answer({
      ttr: async () => {
        throw new Error('the tap-to-run login should not be used')
      },
    }))

    const data = await makeClient().login()

    expect(data.token).toBe('account-token')
    expect(data.endpoint).toBe('iot.example.com')
    expect(axios.mock.calls.some(([req]) => req.url.includes('community-api'))).toBe(false)
  })

  it('gives up on every request that is never answered, when logging in and out', async () => {
    axios.mockImplementation(answer({}))
    const client = makeClient()

    await client.login()
    axios.mockImplementation(async () => ({ data: {} }))
    await client.logout()

    const requests = axios.mock.calls.map(([{ url, timeout }]) => ({
      path: url.split('/').slice(-2).join('/'),
      timeout,
    }))
    expect(requests).toEqual([
      { path: 'v2/login', timeout: 30000 },
      { path: 'iot/key', timeout: 30000 },
      { path: 'v1/logout', timeout: 30000 },
    ])
  })
})

/**
 * An account token stops being accepted after a while. Every sync then failed
 * until Homebridge was restarted, leaving the sensors showing old readings.
 */
describe('syncing once the account token has expired', () => {
  const refused = () => Object.assign(new Error('Request failed with status code 401'), {
    response: { status: 401 },
  })

  function expiredClient() {
    const client = makeClient()
    client.token = 'expired-token'
    return client
  }

  function listAnswer({ login }) {
    const ttrAndKey = answer({
      ttr: async () => ({
        data: {
          data: { token: 'ttr-token' },
        },
      }),
    })
    return async (request) => {
      if (request.url.endsWith('/device/list')) {
        if (request.headers.Authorization === 'Bearer account-token') {
          return {
            data: {
              data: {
                devices: [
                  { sku: 'H5179' },
                ],
              },
            },
          }
        }
        throw refused()
      }
      if (request.url.endsWith('/v2/login')) {
        return login()
      }
      return ttrAndKey(request)
    }
  }

  beforeEach(() => {
    axios.mockReset()
  })

  it('logs in again and carries on', async () => {
    axios.mockImplementation(listAnswer({
      login: async () => ({
        data: {
          client: { token: 'account-token', accountId: 1, topic: 'GA/topic' },
        },
      }),
    }))
    const client = expiredClient()

    const devices = await client.getDevices(true)

    expect(devices).toEqual([
      { sku: 'H5179' },
    ])
    expect(client.token).toBe('account-token')
    expect(client.tokenRefreshed).toBe(true)
  })

  it('tries only once when logging in again fails, so no stream of 2fa emails', async () => {
    const login = vi.fn(async () => ({
      data: { message: 'Incorrect password' },
    }))
    axios.mockImplementation(listAnswer({ login }))
    const client = expiredClient()
    client.base64Tried = true

    await expect(client.getDevices(true)).rejects.toThrow('401')
    await expect(client.getDevices(true)).rejects.toThrow('401')

    expect(login).toHaveBeenCalledTimes(1)
  })
})

describe('fetching light effect libraries', () => {
  beforeEach(() => {
    axios.mockReset()
  })

  it('returns the categories list for a model sku', async () => {
    axios.mockResolvedValue({
      data: {
        data: {
          categories: [
            { categoryName: 'Natural', scenes: [] },
          ],
        },
      },
    })
    const client = makeClient()
    client.token = 'account-token'

    const categories = await client.getLightEffects('R707A')

    expect(categories).toEqual([
      { categoryName: 'Natural', scenes: [] },
    ])
    const expectedRequest = expect.objectContaining({
      url: 'https://app2.govee.com/appsku/v1/light-effect-libraries?sku=R707A',
      method: 'get',
    })
    expect(axios).toHaveBeenCalledWith(expectedRequest)
  })

  it('throws when no account token is present or the response has no categories', async () => {
    const client = makeClient()
    await expect(client.getLightEffects('R707A')).rejects.toThrow()

    client.token = 'account-token'
    axios.mockResolvedValue({
      status: 200,
      data: { message: 'empty' },
    })
    await expect(client.getLightEffects('R707A')).rejects.toThrow('not a valid response')
  })

  it('matches @homebridge/hap-nodejs uuid.generate golden vectors and preserves api.hap.uuid binding', () => {
    expect(generateHapUuid('someone@example.com')).toBe('79e7bfa6-2fad-46c7-a5ba-c69154c2f24c')
    expect(generateHapUuid('a@b.com')).toBe('1022b0c3-a1d9-4a64-89ae-0dd2364fdcfe')
    expect(generateHapUuid('User@Example.COM')).toBe('0cc6466e-afc7-4915-849a-077af7737c3c')
    expect(generateHapUuid('')).toBe('da39a3ee-5e6b-44b0-9325-5bfef9560189')

    const log = Object.assign(() => {}, {
      warn() {},
      debug() {},
    })
    const uuid = {
      prefix: '79e7bfa6-2fad-46c7-a5ba-c69154c2f24c',
      generate() {
        return this.prefix
      },
    }
    const withoutApi = new HttpClient({
      config: { username: 'someone@example.com' },
      accountToken: 'tok',
      log,
    })
    const withApi = new HttpClient({
      config: { username: 'someone@example.com' },
      accountToken: 'tok',
      api: {
        hap: { uuid },
      },
      log,
    })
    expect(withoutApi.clientId).toBe('hb79e7bfa62fad46c7a5bac69154c2f2')
    expect(withApi.clientId).toBe('hb79e7bfa62fad46c7a5bac69154c2f2')
  })
})
