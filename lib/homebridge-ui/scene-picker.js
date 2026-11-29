import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import dgram from 'node:dgram'
import { isIP } from 'node:net'

import { PACKET_SIZE } from '../utils/ble-protocol.js'
import { extractCategorizedLightEffectScenes } from '../utils/scene-encoder.js'
import { extractTapToRunScenes } from '../utils/ttr-scenes.js'

export const LAN_DEVICE_PORT = 4003
export const MAX_PTREAL_FRAMES = 260
export const LIGHT_EFFECTS_CACHE_PREFIX = 'Govee_LightEffects_v1_'
export const TTR_SCENES_CACHE_PREFIX = 'Govee_TapToRunScenes_v1_'

const BASE64_FRAME_REGEX = /^[A-Z0-9+/]+={0,2}$/i
const GOVEE_APP_VERSION = '7.4.10'
const GOVEE_USER_AGENT = `GoveeHome/${GOVEE_APP_VERSION} (com.ihoment.GoVeeSensor; build:8; iOS 26.5.0) Alamofire/5.11.0`

/**
 * Returns true only for RFC 1918 private unicast or IPv4 link-local addresses
 * (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16), rejecting
 * public internet, loopback, unspecified, multicast, and broadcast addresses.
 *
 * @param {string} ipAddress candidate IPv4 address
 * @returns {boolean} whether the address is a private LAN unicast IPv4
 */
export function isPrivateLanIpv4(ipAddress) {
  if (typeof ipAddress !== 'string' || isIP(ipAddress) !== 4) {
    return false
  }
  const octets = ipAddress.split('.').map(part => Number.parseInt(part, 10))
  if (octets.length !== 4 || octets.some(n => Number.isNaN(n) || n < 0 || n > 255)) {
    return false
  }
  const [a, b, , d] = octets
  if (d === 0 || d === 255) {
    return false
  }
  if (a === 10) {
    return true
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true
  }
  if (a === 192 && b === 168) {
    return true
  }
  if (a === 169 && b === 254) {
    return true
  }
  return false
}

/**
 * Validates and splits a comma-separated `ptReal` frame sequence. Every frame
 * must decode to a 20-byte Govee BLE packet and the total frame count is capped
 * to prevent oversized UDP payloads.
 *
 * @param {string} ptReal comma-separated base64 frames
 * @returns {string[]|null} validated frame list, or null when invalid
 */
export function parsePtRealFrames(ptReal) {
  if (typeof ptReal !== 'string' || !ptReal.trim()) {
    return null
  }
  const frames = ptReal.split(',').map(f => f.trim())
  if (frames.length === 0 || frames.length > MAX_PTREAL_FRAMES) {
    return null
  }
  const valid = frames.every((frame) => {
    if (
      frame.length === 0
      || frame.length % 4 === 1
      || !BASE64_FRAME_REGEX.test(frame)
      || (frame.includes('=') && frame.length % 4 !== 0)
    ) {
      return false
    }
    return Buffer.from(frame, 'base64').length === PACKET_SIZE
  })
  return valid ? frames : null
}

/**
 * Parses the 7-field `Govee_All_Devices_temp` cache entry persisted by the
 * main plugin (`topic:::token:::username:::accountId:::iotEndpoint:::iotPass:::`).
 *
 * @param {any} raw cached string value
 * @returns {{ token: string, username: string }} parsed token and username
 */
export function parseStoredSession(raw) {
  if (typeof raw !== 'string') {
    return { token: '', username: '' }
  }
  const parts = raw.split(':::')
  if (parts.length !== 7) {
    return { token: '', username: '' }
  }
  return {
    token: (parts[1] || '').trim(),
    username: (parts[2] || '').trim(),
  }
}

/**
 * Builds Govee API request headers matching `lib/connection/http.js`.
 *
 * @param {string} token Govee bearer token
 * @param {string} [username] Govee account username used to derive clientId
 * @returns {Record<string, string|number>} HTTP headers
 */
export function buildGoveeHeaders(token, username = '') {
  const hash = createHash('sha1').update(String(username || 'homebridge-govee-ui')).digest('hex')
  const clientId = `hb${hash.substring(0, 30)}`
  return {
    'Authorization': `Bearer ${token}`,
    'appVersion': GOVEE_APP_VERSION,
    'clientId': clientId,
    'clientType': 1,
    'iotVersion': 0,
    'timestamp': Date.now(),
    'User-Agent': GOVEE_USER_AGENT,
  }
}

/**
 * Resolves categorized LAN-playable scenes (Tap-to-Run + built-in light effects)
 * for one device, fetching live endpoints concurrently when a token is present
 * and falling back to `bwp91_cache` entries on error or empty live results.
 *
 * @param {object} opts dependencies and target device info
 * @param {string} opts.deviceId normalized Govee device ID
 * @param {string} opts.model Govee model SKU
 * @param {string} [opts.token] cached Govee bearer token
 * @param {() => Promise<Array>} [opts.fetchTapToRuns] live Tap-to-Run fetcher
 * @param {(sku: string) => Promise<Array>} [opts.fetchLightEffects] live light-effect fetcher
 * @param {(key: string) => Promise<any>} [opts.readCache] read-only cache getter
 * @returns {Promise<{ scenes: Array<{ name: string, ptReal: string, category: string, source: string }>, categories: string[], hasToken: boolean }>} resolved catalog
 */
export async function resolveDeviceScenes({
  deviceId,
  model,
  token = '',
  fetchTapToRuns,
  fetchLightEffects,
  readCache,
}) {
  const scenes = []
  const seenKeys = new Set()
  const addScene = (entry) => {
    if (
      !entry
      || typeof entry.name !== 'string'
      || !entry.name.trim()
      || !parsePtRealFrames(entry.ptReal)
    ) {
      return
    }
    const name = entry.name.trim()
    const key = `${entry.source}:${name.toLowerCase()}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      scenes.push({
        name,
        ptReal: entry.ptReal.trim(),
        category: entry.category || 'Other',
        source: entry.source,
      })
    }
  }

  const [ttrSettled, effectsSettled] = await Promise.allSettled([
    token && fetchTapToRuns
      ? fetchTapToRuns()
      : Promise.resolve(null),
    token && fetchLightEffects
      ? fetchLightEffects(model)
      : Promise.resolve(null),
  ])

  // 1. Tap-to-Run scenes
  let ttrLoaded = false
  if (ttrSettled.status === 'fulfilled' && Array.isArray(ttrSettled.value)) {
    const byDevice = extractTapToRunScenes(ttrSettled.value, [deviceId])
    const list = byDevice.get(deviceId) || []
    list.forEach(item => addScene({
      name: item.name,
      ptReal: item.ptReal,
      category: 'Tap-to-Run',
      source: 'tapToRun',
    }))
    ttrLoaded = true
  }
  if (!ttrLoaded && readCache) {
    try {
      const safeId = deviceId.replace(/[^\w-]/g, '_')
      const cachedTtr = await readCache(`${TTR_SCENES_CACHE_PREFIX}${safeId}`)
      if (Array.isArray(cachedTtr)) {
        cachedTtr.forEach(item => addScene({
          name: item?.name,
          ptReal: item?.ptReal,
          category: 'Tap-to-Run',
          source: 'tapToRun',
        }))
      }
    } catch {
      // Ignore cache read errors
    }
  }

  // 2. Built-in scenes (fall back to cache if live fetch failed OR yielded 0 playable effects)
  let builtInCount = 0
  if (effectsSettled.status === 'fulfilled' && Array.isArray(effectsSettled.value)) {
    const extracted = extractCategorizedLightEffectScenes(effectsSettled.value, model)
    extracted.forEach((item) => {
      addScene({
        name: item.name,
        ptReal: item.ptReal,
        category: item.category,
        source: 'lightScene',
      })
      builtInCount += 1
    })
  }
  if (builtInCount === 0 && readCache) {
    try {
      const safeSku = model.replace(/[^\w-]/g, '_')
      const cachedEffects = await readCache(`${LIGHT_EFFECTS_CACHE_PREFIX}${safeSku}`)
      if (Array.isArray(cachedEffects)) {
        cachedEffects.forEach(item => addScene({
          name: item?.name,
          ptReal: item?.ptReal,
          category: 'Built-in',
          source: 'lightScene',
        }))
      }
    } catch {
      // Ignore cache read errors
    }
  }

  const categories = Array.from(new Set(scenes.map(s => s.category)))
  return {
    scenes,
    categories,
    hasToken: Boolean(token),
  }
}

/**
 * Sends a `ptReal` JSON command directly to a Govee LAN light on UDP port 4003.
 *
 * @param {string} ipAddress private LAN IPv4 address
 * @param {string[]} frames validated 20-byte base64 frames
 * @returns {Promise<void>} resolves when UDP send completes
 */
export function sendLanPtReal(ipAddress, frames) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    const payload = JSON.stringify({
      msg: {
        cmd: 'ptReal',
        data: {
          command: frames,
        },
      },
    })
    let settled = false
    const finish = (err) => {
      if (settled) {
        return
      }
      settled = true
      try {
        socket.close()
      } catch {
        // Ignore close errors
      }
      if (err) {
        reject(err)
      } else {
        resolve()
      }
    }
    socket.once('error', finish)
    try {
      socket.send(payload, LAN_DEVICE_PORT, ipAddress, err => finish(err))
    } catch (err) {
      finish(err)
    }
  })
}
