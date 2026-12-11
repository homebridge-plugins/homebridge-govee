import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import url from 'node:url'

import { device as iotDevice } from 'aws-iot-device-sdk'

import { parseDeviceId } from '../utils/functions.js'
import {
  buildLanControlPayload,
  classifyLanControlOutcome,
  LAN_CONTROL_CMD,
} from '../utils/lan-control.js'
import { RGB_MODELS, TARGETS_CACHE_KEY } from '../utils/scene-picker-targets.js'

const ACCOUNT_CACHE_KEY = 'Govee_All_Devices_temp'
const DEFAULT_TIMEOUT_MS = 6000
const END_FALLBACK_MS = 500
const dirname = url.fileURLToPath(new URL('.', import.meta.url))
const CA_CERT_PATH = resolve(dirname, '../connection/cert/AmazonRootCA1.pem')

function str(v) {
  return typeof v === 'string'
    ? v.trim()
    : ''
}

function cleanId(id) {
  return typeof id === 'string' && /[A-F0-9]/i.test(id)
    ? parseDeviceId(id)
    : ''
}

const httpErr = (message, status) => Object.assign(new Error(message), { status })

// Mirrors platform.js exact username matching on Govee_All_Devices_temp.
export function parseStoredAwsSession(raw, expectedUsername = '') {
  if (typeof expectedUsername !== 'string' || !expectedUsername || typeof raw !== 'string') {
    return null
  }
  const parts = raw.split(':::')
  if (parts.length !== 7 || parts[2] !== expectedUsername) {
    return null
  }
  const accountTopic = str(parts[0])
  const accountId = str(parts[3])
  const iotEndpoint = str(parts[4])
  const iotPass = parts[5]
  if (!accountTopic || !accountId || !iotEndpoint || !iotPass) {
    return null
  }
  return {
    accountTopic,
    accountId,
    iotEndpoint,
    iotPass,
  }
}

export function sendAwsPtIotOp({
  accountTopic,
  accountId,
  iotEndpoint,
  iotCert,
  deviceTopic,
  deviceId,
  enable,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  caCert = readFileSync(CA_CERT_PATH),
  createClient = opts => iotDevice(opts),
}) {
  const suffix = randomBytes(6).toString('hex')
  const transaction = `v_${Date.now()}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`
  const payload = buildLanControlPayload({
    enable,
    transaction,
    accountTopic,
  })

  return new Promise((resolveDone, rejectDone) => {
    let client
    let timer
    let settled = false
    let published = false
    const done = (err, reply) => {
      if (err) {
        rejectDone(err)
      } else {
        resolveDone(reply)
      }
    }
    const finish = (err, reply) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (!client || typeof client.end !== 'function') {
        done(err, reply)
        return
      }
      let finished = false
      let endTimer
      const settleOnce = () => {
        if (finished) {
          return
        }
        finished = true
        clearTimeout(endTimer)
        done(err, reply)
      }
      endTimer = setTimeout(settleOnce, END_FALLBACK_MS)
      endTimer.unref?.()
      try {
        client.end(true, settleOnce)
      } catch {
        settleOnce()
      }
    }

    timer = setTimeout(finish, timeoutMs, null, null)
    timer.unref?.()

    try {
      client = createClient({
        privateKey: Buffer.from(iotCert.key, 'utf8'),
        clientCert: Buffer.from(iotCert.cert, 'utf8'),
        caCert,
        // Use a distinct ephemeral clientId so the running plugin's fixed AWS
        // session is never kicked offline (#1428).
        clientId: `AP/${accountId}/ui_${suffix}`,
        host: iotEndpoint,
        enableMetrics: false,
        autoResubscribe: false,
        offlineQueueing: false,
      })
    } catch (err) {
      finish(err)
      return
    }

    client.on('error', err => finish(err))
    client.on('close', () => finish(new Error('AWS connection closed before a reply was received.')))
    client.on('offline', () => finish(new Error('AWS connection went offline before a reply was received.')))
    client.once('connect', () => {
      if (settled) {
        return
      }
      client.subscribe(accountTopic, (subErr) => {
        if (settled) {
          return
        }
        if (subErr) {
          finish(subErr)
          return
        }
        published = true
        client.publish(deviceTopic, JSON.stringify(payload), {}, (pubErr) => {
          if (settled) {
            return
          }
          if (pubErr) {
            finish(pubErr)
          }
        })
      })
    })
    client.on('message', (_topic, raw) => {
      if (settled || !published) {
        return
      }
      let parsed
      try {
        parsed = JSON.parse(Buffer.from(raw).toString())
        if (parsed?.msg && typeof parsed.msg === 'string') {
          parsed = JSON.parse(parsed.msg)
        } else if (parsed?.msg && typeof parsed.msg === 'object') {
          parsed = parsed.msg
        }
      } catch {
        return
      }
      if (parsed?.cmd !== LAN_CONTROL_CMD) {
        return
      }
      const sameTx = typeof parsed.transaction === 'string' && parsed.transaction === transaction
      const replyDev = cleanId(parsed.device)
      const deviceMatches = !replyDev || replyDev === deviceId
      if (sameTx && deviceMatches) {
        finish(null, parsed)
      }
    })
  })
}

export function createLanControlController({
  getCacheStore,
  loadIotCert,
  sendPtIotOp = sendAwsPtIotOp,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  // Single global lock so never more than one extra ephemeral AWS connection is
  // open at a time across all devices (#1428).
  let inFlight = false

  const readStore = async (store, key) => {
    if (!store) {
      return null
    }
    try {
      return await (store.getDatumValue || store.getItem).call(store, key)
    } catch {
      return null
    }
  }

  return {
    async toggleLanControl(payload) {
      const deviceId = cleanId(payload?.deviceId)
      if (!deviceId || typeof payload?.enable !== 'boolean') {
        throw httpErr('Missing deviceId or enable flag', 400)
      }
      if (inFlight) {
        throw httpErr('A LAN Control request is already in progress. Please wait a moment and try again.', 409)
      }
      inFlight = true

      try {
        const { enable } = payload
        const store = await getCacheStore()
        const snapshot = await readStore(store, TARGETS_CACHE_KEY)
        const lights = Array.isArray(snapshot?.lights)
          ? snapshot.lights
          : []
        const target = lights.find(l => cleanId(l?.deviceId) === deviceId)
        if (!target || !RGB_MODELS.has(str(target.model))) {
          throw httpErr('LAN Control toggle is currently available for RGB lights only.', 400)
        }
        if (!target.useAwsControl || !str(target.awsTopic)) {
          throw httpErr('AWS control must be enabled for this light.', 400)
        }
        if (enable && snapshot?.lanDisable) {
          throw httpErr('LAN control is disabled in plugin settings.', 400)
        }

        const username = typeof snapshot?.username === 'string'
          ? snapshot.username
          : ''
        const session = parseStoredAwsSession(await readStore(store, ACCOUNT_CACHE_KEY), username)
        if (!session) {
          throw httpErr('Saved Govee AWS session is unavailable. Restart Homebridge with your Govee credentials first.', 400)
        }

        const iotCert = await loadIotCert(session.iotPass)
        const reply = await sendPtIotOp({
          accountTopic: session.accountTopic,
          accountId: session.accountId,
          iotEndpoint: session.iotEndpoint,
          iotCert,
          deviceTopic: str(target.awsTopic),
          deviceId,
          enable,
          timeoutMs,
        })
        if (!reply) {
          return {
            outcome: 'timeout',
            enabled: null,
            message: 'No reply from device over AWS. Make sure it is online and try again.',
          }
        }
        return classifyLanControlOutcome(reply, enable)
      } catch (err) {
        if (err?.status) {
          throw err
        }
        throw httpErr(`Could not send AWS LAN Control command: ${err?.message || err}`, 500)
      } finally {
        inFlight = false
      }
    },
  }
}
