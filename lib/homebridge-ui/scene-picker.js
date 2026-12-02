import { Buffer } from 'node:buffer'
import dgram from 'node:dgram'
import { BlockList, isIP } from 'node:net'

import { devicePort } from '../connection/lan.js'
import { PACKET_SIZE } from '../utils/ble-protocol.js'
import { buildCommand } from '../utils/command-builder.js'
import platformConsts from '../utils/constants.js'
import { parseDeviceId } from '../utils/functions.js'
import { resolveLanLightScenes } from '../utils/scene-encoder.js'
import { isTapToRunSwitchAccessory, isValidPtRealSequence, resolveTapToRunScenes } from '../utils/ttr-scenes.js'

export const TARGETS_CACHE_KEY = 'Govee_ScenePickerTargets_v1'
export const MAX_PTREAL_FRAMES = 260
export const PREVIEW_MIN_INTERVAL_MS = 150
export const CATALOG_TTL_MS = 60_000

const ACCOUNT_CACHE_KEY = 'Govee_All_Devices_temp'
const RGB_MODELS = new Set(platformConsts.models.rgb || [])
const RFC1918_BOUNDARY_RE = /^(?:10\.(?:0\.0\.0|255\.255\.255)|172\.(?:16\.0\.0|31\.255\.255)|192\.168\.(?:0\.0|255\.255))$/

const PRIVATE_LAN_SUBNETS = new BlockList()
PRIVATE_LAN_SUBNETS.addSubnet('10.0.0.0', 8, 'ipv4')
PRIVATE_LAN_SUBNETS.addSubnet('172.16.0.0', 12, 'ipv4')
PRIVATE_LAN_SUBNETS.addSubnet('192.168.0.0', 16, 'ipv4')

export const silentLog = Object.assign(() => {}, {
  warn() {},
  debug() {},
  debugWarn() {},
  error() {},
})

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

// Builds the authoritative RGB light & unique LAN route snapshot persisted by platform.js.
export function buildScenePickerTargets({ accessories, lanClient, config, openApiClient }) {
  const lanById = new Map()
  if (lanClient && !config?.lanDisable) {
    lanClient.lanDevices.forEach((dev) => {
      if (dev?.device && lanClient.hasUniqueAddress(dev)) {
        lanById.set(dev.device, dev.ip)
      }
    })
  }
  const lights = []
  accessories.forEach((acc) => {
    const ctx = acc?.context || {}
    if (isTapToRunSwitchAccessory(acc) || ctx.sceneOptions || !RGB_MODELS.has(ctx.gvModel)) {
      return
    }
    lights.push({
      deviceId: ctx.gvDeviceId,
      name: acc.displayName || ctx.gvDeviceId,
      model: ctx.gvModel,
      ip: lanById.get(ctx.gvDeviceId) || '',
    })
  })
  return {
    username: config?.username || '',
    hasOpenApi: Boolean(openApiClient),
    lanDisable: Boolean(config?.lanDisable),
    lights,
  }
}

export function isPrivateLanIpv4(ip) {
  return typeof ip === 'string' && isIP(ip) === 4 && !RFC1918_BOUNDARY_RE.test(ip) && PRIVATE_LAN_SUBNETS.check(ip, 'ipv4')
}

export function parsePtRealFrames(ptReal) {
  if (!isValidPtRealSequence(ptReal)) {
    return null
  }
  const frames = ptReal.split(',').map(f => f.trim())
  if (frames.length === 0 || frames.length > MAX_PTREAL_FRAMES) {
    return null
  }
  return frames.every(f => Buffer.from(f, 'base64').length === PACKET_SIZE)
    ? frames
    : null
}

// Mirrors platform.js exact username matching so HttpClient derives the same clientId.
export function parseStoredSession(raw, expectedUsername = '') {
  if (typeof expectedUsername !== 'string' || !expectedUsername || typeof raw !== 'string') {
    return { token: '', username: '' }
  }
  const parts = raw.split(':::')
  const token = parts.length === 7
    ? str(parts[1])
    : ''
  return token && parts[2] === expectedUsername
    ? { token, username: parts[2] }
    : { token: '', username: '' }
}

export function sendLanPtReal(ipAddress, frames, { createSocket = () => dgram.createSocket('udp4') } = {}) {
  const value = [
    frames.join(','),
  ]
  const payload = JSON.stringify({ msg: buildCommand({ cmd: 'rgbScene', value }).lanParams })
  return new Promise((resolve, reject) => {
    let socket
    let settled = false
    const finish = (err) => {
      if (settled) {
        return
      }
      settled = true
      try {
        socket?.close()
      } catch {}
      if (err) {
        reject(err)
      } else {
        resolve()
      }
    }
    try {
      socket = createSocket()
      socket.once('error', finish)
      socket.send(payload, devicePort, ipAddress, finish)
    } catch (err) {
      finish(err)
    }
  })
}

export function createScenePickerController({
  getCacheStore,
  createHttpClient,
  sendPreview = sendLanPtReal,
  now = () => Date.now(),
  catalogTtlMs = CATALOG_TTL_MS,
}) {
  const catalogCache = new Map()
  const lastPreviewAt = new Map()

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

  const loadSnapshot = async () => {
    const store = await getCacheStore()
    const raw = await readStore(store, TARGETS_CACHE_KEY)
    const lights = Array.isArray(raw?.lights)
      ? raw.lights.filter(l => cleanId(l?.deviceId) && RGB_MODELS.has(str(l?.model))).map(l => ({
          deviceId: cleanId(l.deviceId),
          name: str(l.name) || cleanId(l.deviceId),
          model: str(l.model),
          ip: str(l.ip),
        }))
      : []
    return {
      store,
      username: typeof raw?.username === 'string'
        ? raw.username
        : '',
      hasOpenApi: Boolean(raw?.hasOpenApi),
      lanDisable: Boolean(raw?.lanDisable),
      lights,
    }
  }

  const resolveTarget = (snapshot, rawDeviceId, needPreview = false) => {
    const id = cleanId(rawDeviceId)
    if (!id) {
      throw httpErr('Missing deviceId', 400)
    }
    const light = snapshot.lights.find(l => l.deviceId === id)
    if (!light) {
      throw httpErr('Light not found in Homebridge cache', 404)
    }
    const ipCount = light.ip
      ? snapshot.lights.filter(l => l.ip === light.ip).length
      : 0
    let previewReason = ''
    if (snapshot.lanDisable) {
      previewReason = 'LAN control is disabled in plugin settings'
    } else if (!light.ip) {
      previewReason = 'No unique LAN IP available (enable LAN Control in the Govee app)'
    } else if (!isPrivateLanIpv4(light.ip)) {
      previewReason = 'Resolved IP address is not a private LAN IPv4 address'
    } else if (ipCount > 1) {
      previewReason = 'Multiple Govee devices share this IP address'
    }
    if (needPreview && previewReason) {
      throw httpErr(previewReason, 400)
    }
    return {
      ...light,
      ipAddress: previewReason ? '' : light.ip,
      canPreview: !previewReason,
      previewReason,
    }
  }

  const loadCatalog = async (snapshot, target, forceRefresh = false) => {
    const { token, username } = parseStoredSession(await readStore(snapshot.store, ACCOUNT_CACHE_KEY), snapshot.username)
    const cacheKey = `${username}\0${token}\0${target.deviceId}\0${target.model}`
    const hit = !forceRefresh && catalogCache.get(cacheKey)
    if (hit && now() - hit.ts < catalogTtlMs) {
      return hit.promise
    }

    const client = token
      ? createHttpClient({ token, username })
      : null
    const readCache = snapshot.store
      ? key => readStore(snapshot.store, key)
      : undefined
    const fetchTapToRuns = client
      ? () => client.getTapToRuns()
      : undefined
    const fetchCategories = client
      ? sku => client.getLightEffects(sku)
      : undefined

    const promise = (async () => {
      const [ttrRes, effectsBySku] = await Promise.all([
        resolveTapToRunScenes({
          deviceIds: [target.deviceId],
          fetchTapToRuns,
          readCache,
        }),
        resolveLanLightScenes({
          skus: [target.model],
          fetchCategories,
          readCache,
          includeCategory: true,
        }),
      ])
      const scenes = []
      const framesByKey = new Map()
      const add = (item, source, fallbackCat) => {
        const name = str(item?.name)
        const frames = parsePtRealFrames(item?.ptReal)
        const key = name && frames
          ? `${source}:${name.toLowerCase()}`
          : ''
        if (key && !framesByKey.has(key)) {
          const category = item.category || fallbackCat
          framesByKey.set(key, frames)
          scenes.push({ key, name, category, source })
        }
      }
      ;(ttrRes.scenesByDevice.get(target.deviceId) || []).forEach(s => add(s, 'tapToRun', 'Tap-to-Run'))
      ;(effectsBySku.get(target.model) || []).forEach(s => add(s, 'lightScene', 'Built-in'))
      const categories = Array.from(new Set(scenes.map(s => s.category)))
      return {
        scenes,
        framesByKey,
        categories,
        hasToken: Boolean(client),
      }
    })()

    catalogCache.set(cacheKey, {
      ts: now(),
      promise,
    })
    promise.catch(() => {
      if (catalogCache.get(cacheKey)?.promise === promise) {
        catalogCache.delete(cacheKey)
      }
    })
    return promise
  }

  return {
    async getLights() {
      const snapshot = await loadSnapshot()
      return snapshot.lights
        .map(({ deviceId, name, model, ip }) => ({
          deviceId,
          name,
          model,
          lan: Boolean(!snapshot.lanDisable && isPrivateLanIpv4(ip)),
        }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    },

    async getScenesForDevice(payload) {
      const snapshot = await loadSnapshot()
      const target = resolveTarget(snapshot, payload?.deviceId)
      const catalog = await loadCatalog(snapshot, target, Boolean(payload?.refresh))
      const { scenes, categories, hasToken } = catalog
      const { model, canPreview, previewReason } = target
      return {
        scenes,
        categories,
        hasToken,
        hasOpenApi: snapshot.hasOpenApi,
        model,
        canPreview,
        previewReason,
      }
    },

    async previewScene(payload) {
      const sceneKey = str(payload?.sceneKey)
      if (!cleanId(payload?.deviceId) || !sceneKey) {
        throw httpErr('Missing deviceId or sceneKey', 400)
      }
      const initialSnap = await loadSnapshot()
      const initial = resolveTarget(initialSnap, payload.deviceId, true)
      const catalog = await loadCatalog(initialSnap, initial)

      // Re-read authoritative routes after async catalog fetch in case LAN state changed mid-fetch.
      const freshSnap = await loadSnapshot()
      const target = resolveTarget(freshSnap, initial.deviceId, true)
      if (freshSnap.username !== initialSnap.username || target.model !== initial.model) {
        throw httpErr('Light configuration changed; please reload scenes', 409)
      }
      const frames = catalog.framesByKey.get(sceneKey)
      if (!frames) {
        throw httpErr('Scene not found in this light\'s catalog', 404)
      }
      const ts = now()
      const lastSent = lastPreviewAt.get(target.deviceId)
      if (lastSent !== undefined && ts - lastSent < PREVIEW_MIN_INTERVAL_MS) {
        throw httpErr('Please wait a moment before previewing again', 429)
      }
      lastPreviewAt.set(target.deviceId, ts)
      try {
        await sendPreview(target.ipAddress, frames)
        return { ok: true }
      } catch (err) {
        throw httpErr(`Could not send LAN preview: ${err?.message || err}`, 500)
      }
    },
  }
}
