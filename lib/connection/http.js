import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

import axios from 'axios'

import platformConsts from '../utils/constants.js'
import { parseError, sleep } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'

const HYPHEN_REGEX = /-/g
const WHITESPACE_REGEX = /\s+/g
const NEWLINE_REGEX = /\r\n|\n|\r/g
const UUID_TEMPLATE = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'

/**
 * Generates the exact same deterministic UUID as `@homebridge/hap-nodejs`'s
 * `uuid.generate(data)`, so callers outside the Homebridge runtime (such as
 * the custom UI server) derive the exact same Govee `clientId` as the plugin.
 *
 * @param {string} data input string (typically the Govee account username)
 * @returns {string} deterministic HAP-compatible UUID
 */
export function generateHapUuid(data) {
  const s = createHash('sha1').update(String(data ?? '')).digest('hex')
  let i = -1
  return UUID_TEMPLATE.replace(/[xy]/g, (c) => {
    i += 1
    return c === 'y'
      ? ((Number.parseInt(s[i], 16) & 0x3) | 0x8).toString(16)
      : s[i]
  })
}

/**
 * Govee's own status and message from a reply that had no data, for the log.
 * Only these fields are taken, so nothing else in the body can end up there.
 */
export function describeGoveeReply(body) {
  if (!body || typeof body !== 'object') {
    return ` [no reply body: ${JSON.stringify(body ?? null)}]`
  }
  const status = body.status ?? body.code
  const message = body.message ?? body.msg
  if (status === undefined && message === undefined) {
    return ` [reply had no status or message, fields: ${Object.keys(body).join(', ') || 'none'}]`
  }
  return ` [govee status: ${status ?? 'none'}, message: ${message ?? 'none'}]`
}

export default class {
  constructor(platform) {
    // Create variables usable by the class
    this.log = platform.log
    this.password = platform.config.password
    this.token = platform.accountToken
    this.username = platform.config.username
    this.code = platform.config.code

    // May need changing from time to time
    this.appVersion = '7.4.10'
    this.userAgent = `GoveeHome/${this.appVersion} (com.ihoment.GoVeeSensor; build:8; iOS 26.5.0) Alamofire/5.11.0`

    // Create a client id generated from Govee username which should remain constant
    const rawUuid = platform.api?.hap?.uuid?.generate
      ? platform.api.hap.uuid.generate(this.username)
      : generateHapUuid(this.username)
    let clientSuffix = rawUuid.replace(HYPHEN_REGEX, '') // 32 chars
    clientSuffix = clientSuffix.substring(0, clientSuffix.length - 2) // 30 chars
    this.clientId = `hb${clientSuffix}` // 32 chars
  }

  async login() {
    try {
      // Perform the HTTP request
      const loginData = {
        email: this.username,
        password: this.password,
        client: this.clientId,
      }
      if (this.code) {
        loginData.code = this.code
      }

      const res = await axios({
        url: 'https://app2.govee.com/account/rest/account/v2/login',
        method: 'post',
        data: loginData,
        headers: {
          'appVersion': this.appVersion,
          'clientId': this.clientId,
          'clientType': 1,
          'iotVersion': 0,
          'timestamp': Date.now(),
          'User-Agent': this.userAgent,
        },
        timeout: 30000,
      })

      // Check to see we got a response
      if (!res.data) {
        throw new Error(`${platformLang.noToken} (HTTP ${res.status})`)
      }

      // Handle 2FA requirement (status 454)
      if (res.data.status === 454) {
        if (this.code) {
          throw new Error(platformLang.twoFACodeInvalid)
        }

        // Request a verification code to be sent to the user's email
        await axios({
          url: 'https://app2.govee.com/account/rest/account/v1/verification',
          method: 'post',
          data: {
            type: 8,
            email: this.username,
          },
          headers: {
            'appVersion': this.appVersion,
            'clientId': this.clientId,
            'clientType': 1,
            'iotVersion': 0,
            'timestamp': Date.now(),
            'User-Agent': this.userAgent,
          },
          timeout: 30000,
        })

        throw new Error(platformLang.twoFARequired)
      }

      // Check to see we got a needed response
      if (!res.data.client || !res.data.client.token) {
        if (res.data.message && res.data.message.replace(WHITESPACE_REGEX, '') === 'Incorrectpassword') {
          if (this.base64Tried) {
            throw new Error(res.data.message || platformLang.noToken)
          } else {
            this.base64Tried = true
            this.password = Buffer.from(this.password, 'base64')
              .toString('utf8')
              .replace(NEWLINE_REGEX, '')
              .trim()
            return await this.login()
          }
        }
        throw new Error(res.data.message || `${platformLang.noToken} (HTTP ${res.status})`)
      }

      // Make the token available in other functions
      this.token = res.data.client.token

      // Mark this request complete if in debug mode
      this.log.debug('[HTTP] %s.', platformLang.loginSuccess)

      // Also grab the iot data
      const iotRes = await axios({
        url: 'https://app2.govee.com/app/v1/account/iot/key',
        method: 'get',
        headers: {
          'Authorization': `Bearer ${this.token}`,
          'appVersion': this.appVersion,
          'clientId': this.clientId,
          'clientType': 1,
          'iotVersion': 0,
          'timestamp': Date.now(),
          'User-Agent': this.userAgent,
        },
        timeout: 30000,
      })

      // Return the account token and topic for AWS
      return {
        accountId: res.data.client.accountId,
        client: this.clientId,
        endpoint: iotRes.data.data.endpoint,
        iot: iotRes.data.data.p12,
        iotPass: iotRes.data.data.p12Pass,
        token: res.data.client.token,
        topic: res.data.client.topic,
      }
    } catch (err) {
      if (err.code && platformConsts.httpRetryCodes.includes(err.code)) {
        if (this.loginRetryCount >= 3) {
          this.loginRetryCount = 0
          throw err
        }
        this.loginRetryCount = (this.loginRetryCount || 0) + 1
        this.log.warn('[HTTP] %s [login() - %s] (attempt %d/3).', platformLang.httpRetry, err.code, this.loginRetryCount)
        await sleep(30000)
        return this.login()
      }
      throw err
    }
  }

  async logout() {
    try {
      await axios({
        url: 'https://app2.govee.com/account/rest/account/v1/logout',
        method: 'post',
        headers: {
          'Authorization': `Bearer ${this.token}`,
          'appVersion': this.appVersion,
          'clientId': this.clientId,
          'clientType': 1,
          'iotVersion': 0,
          'timestamp': Date.now(),
          'User-Agent': this.userAgent,
        },
        timeout: 30000,
      })
    } catch (err) {
      // Logout is only called on homebridge shutdown, so we can just log the error
      this.log.warn('[HTTP] %s %s.', platformLang.logoutFail, parseError(err))
    }
  }

  async getDevices(isSync = true, isRelogin = false) {
    try {
      // Make sure we do have the account token
      if (!this.token) {
        throw new Error(platformLang.noTokenExists)
      }

      // Use the token received to get a device list
      const res = await axios({
        url: 'https://app2.govee.com/bff-app/v1/device/list',
        method: 'get',
        headers: {
          'Authorization': `Bearer ${this.token}`,
          'appVersion': this.appVersion,
          'clientId': this.clientId,
          'clientType': 1,
          'iotVersion': 0,
          'timestamp': Date.now(),
          'User-Agent': this.userAgent,
        },
        timeout: 30000,
      })

      // Check to see we got a response. Govee can answer without a device list
      // and say why in the body, so include that - the bare message gave no
      // clue why a sync kept failing (#1402)
      if (!res.data || !res.data.data || !res.data.data.devices) {
        const refused = new Error(`${platformLang.noDevices}${describeGoveeReply(res.data)}`)
        refused.goveeStatus = res.data?.status ?? res.data?.code
        throw refused
      }

      // Return the device list
      return res.data.data.devices || []
    } catch (err) {
      // An account token does not last for ever. Once Govee stops accepting it,
      // every sync fails until the plugin logs in again, which used to need a
      // restart. So log in again here - but only once. If that fails as well,
      // something needs the owner (a changed password, a 2FA code), and trying
      // on every sync would only send them another code each time
      if (isSync && !isRelogin && err.response?.status === 401 && !this.reloginFailed) {
        try {
          await this.login()
        } catch (loginErr) {
          this.reloginFailed = true
          this.log.warn('[HTTP] %s %s.', platformLang.accTokenRenewFail, parseError(loginErr))
          throw err
        }
        this.tokenRefreshed = true
        this.log('[HTTP] %s.', platformLang.accTokenRenewed)
        return this.getDevices(isSync, true)
      }
      if (!isSync && err.code && platformConsts.httpRetryCodes.includes(err.code)) {
        if (this.getDevicesRetryCount >= 3) {
          this.getDevicesRetryCount = 0
          throw err
        }
        this.getDevicesRetryCount = (this.getDevicesRetryCount || 0) + 1
        this.log.warn('[HTTP] %s [getDevices() - %s] (attempt %d/3).', platformLang.httpRetry, err.code, this.getDevicesRetryCount)
        await sleep(30000)
        return this.getDevices(isSync)
      }
      throw err
    }
  }

  async getTapToRuns() {
    // Make sure we do have the account token. This endpoint used to take a
    // separate token from community-api.govee.com, but Govee now rejects that
    // one ('authorization token is invalid') and accepts the account token.
    if (!this.token) {
      throw new Error(platformLang.noTokenExists)
    }

    // Build and send the request
    const res = await axios({
      url: 'https://app2.govee.com/bff-app/v1/exec-plat/home',
      method: 'get',
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'appVersion': this.appVersion,
        'clientId': this.clientId,
        'clientType': 1,
        'iotVersion': 0,
        'timestamp': Date.now(),
        'User-Agent': this.userAgent,
      },
      timeout: 10000,
    })

    // Check to see we got a response
    if (!res?.data?.data?.components) {
      throw new Error(`not a valid response (${res.data?.message || `HTTP ${res.status}`})`)
    }

    return res.data.data.components
  }

  async getLightEffects(sku) {
    if (!this.token) {
      throw new Error(platformLang.noTokenExists)
    }

    const res = await axios({
      url: `https://app2.govee.com/appsku/v1/light-effect-libraries?sku=${encodeURIComponent(sku)}`,
      method: 'get',
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'appVersion': this.appVersion,
        'clientId': this.clientId,
        'clientType': 1,
        'iotVersion': 0,
        'timestamp': Date.now(),
        'User-Agent': this.userAgent,
      },
      timeout: 15000,
    })

    if (!res?.data?.data?.categories) {
      throw new Error(`not a valid response (${res?.data?.message || `HTTP ${res?.status}`})`)
    }

    return res.data.data.categories
  }

  async getLeakDeviceWarning(deviceId, deviceSku) {
    // Make sure we do have the account token
    if (!this.token) {
      throw new Error(platformLang.noTokenExists)
    }

    // Build and send the request
    const res = await axios({
      url: 'https://app2.govee.com/leak/rest/device/v1/warnMessage',
      method: 'post',
      headers: {
        'Authorization': `Bearer ${this.token}`,
        'appVersion': this.appVersion,
        'clientId': this.clientId,
        'clientType': 1,
        'iotVersion': 0,
        'timestamp': Date.now(),
        'User-Agent': this.userAgent,
      },
      data: {
        device: deviceId.replaceAll(':', ''),
        limit: 50,
        sku: deviceSku,
      },
      timeout: 10000,
    })

    // Check to see we got a response
    if (!res?.data?.data) {
      throw new Error(platformLang.noDevices)
    }

    return res.data.data
  }
}
