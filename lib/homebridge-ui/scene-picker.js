import { parseDeviceId } from '../utils/functions.js'
import { resolveLanLightScenes } from '../utils/scene-encoder.js'
import { RGB_MODELS, TARGETS_CACHE_KEY } from '../utils/scene-picker-targets.js'
import { resolveTapToRunScenes } from '../utils/ttr-scenes.js'

export { TARGETS_CACHE_KEY }
export const CATALOG_TTL_MS = 60_000

const ACCOUNT_CACHE_KEY = 'Govee_All_Devices_temp'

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

function nonNegInt(v) {
  return Number.isInteger(v) && v > 0
    ? v
    : 0
}

function cleanId(id) {
  return typeof id === 'string' && /[A-F0-9]/i.test(id)
    ? parseDeviceId(id)
    : ''
}

const httpErr = (message, status) => Object.assign(new Error(message), { status })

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

export function createScenePickerController({
  getCacheStore,
  createHttpClient,
  now = () => Date.now(),
  catalogTtlMs = CATALOG_TTL_MS,
}) {
  const catalogCache = new Map()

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
      ? raw.lights
          .filter(l => cleanId(l?.deviceId) && RGB_MODELS.has(str(l?.model)))
          .map(l => ({
            deviceId: cleanId(l.deviceId),
            name: str(l.name) || cleanId(l.deviceId),
            model: str(l.model),
            usesOpenApi: Boolean(l.usesOpenApi),
            useLanControl: Boolean(l.useLanControl),
            canToggleLan: Boolean(l.useAwsControl && str(l.awsTopic)),
            openApiLightScenes: Array.isArray(l.openApiLightScenes)
              ? l.openApiLightScenes.map(str).filter(Boolean)
              : [],
            fixedCounts: {
              nightlight: nonNegInt(l.fixedCounts?.nightlight),
              snapshot: nonNegInt(l.fixedCounts?.snapshot),
              diy: nonNegInt(l.fixedCounts?.diy),
              videoMode: nonNegInt(l.fixedCounts?.videoMode),
            },
          }))
      : []
    return {
      store,
      username: typeof raw?.username === 'string'
        ? raw.username
        : '',
      lanDisable: Boolean(raw?.lanDisable),
      lights,
    }
  }

  const loadCatalog = async (snapshot, target, forceRefresh = false) => {
    const { token, username } = parseStoredSession(await readStore(snapshot.store, ACCOUNT_CACHE_KEY), snapshot.username)
    const lanActive = Boolean(target.useLanControl && !snapshot.lanDisable)
    const openApiSig = target.usesOpenApi
      ? target.openApiLightScenes.join('\u0001')
      : ''
    const cacheKey = `${username}\0${token}\0${target.deviceId}\0${target.model}\0${target.usesOpenApi ? '1' : '0'}\0${lanActive ? '1' : '0'}\0${openApiSig}`
    const hit = !forceRefresh && catalogCache.get(cacheKey)
    if (hit && now() - hit.ts < catalogTtlMs) {
      return hit.promise
    }

    const client = token
      ? createHttpClient({ token, username })
      : null

    const promise = (async () => {
      let effectsUsedCache = false
      let effectsFetchFailed = false
      let ttrUsedCache = false
      let ttrFetchFailed = false

      const readTtrCache = snapshot.store
        ? async (key) => {
          const cached = await readStore(snapshot.store, key)
          if (Array.isArray(cached) && cached.length > 0) {
            ttrUsedCache = true
          }
          return cached
        }
        : undefined

      const fetchTapToRuns = client
        ? async () => {
          try {
            return await client.getTapToRuns()
          } catch (err) {
            ttrFetchFailed = true
            throw err
          }
        }
        : undefined

      const ttrPromise = resolveTapToRunScenes({
        deviceIds: [target.deviceId],
        fetchTapToRuns,
        readCache: readTtrCache,
      })

      const readEffectsCache = snapshot.store
        ? async (key) => {
          const cached = await readStore(snapshot.store, key)
          if (Array.isArray(cached) && cached.length > 0) {
            effectsUsedCache = true
          }
          return cached
        }
        : undefined
      const fetchCategories = client
        ? async (sku) => {
          try {
            return await client.getLightEffects(sku)
          } catch (err) {
            effectsFetchFailed = true
            throw err
          }
        }
        : undefined

      let effectsList = []
      let ttrRes
      if (target.usesOpenApi) {
        if (lanActive && target.openApiLightScenes.length > 0) {
          const [resolvedTtr, effectsBySku] = await Promise.all([
            ttrPromise,
            resolveLanLightScenes({
              skus: [target.model],
              fetchCategories,
              readCache: readEffectsCache,
              includeCategory: true,
            }),
          ])
          ttrRes = resolvedTtr
          const lanByName = new Map()
          ;(effectsBySku.get(target.model) || []).forEach((scene) => {
            const key = str(scene?.name).toLowerCase()
            if (key && !lanByName.has(key)) {
              lanByName.set(key, scene)
            }
          })
          effectsList = target.openApiLightScenes.map((name) => {
            const lanMatch = lanByName.get(name.toLowerCase())
            return lanMatch
              ? { name, category: lanMatch.category || 'Built-in', transport: 'lan' }
              : { name, category: 'OpenAPI', transport: 'openApi' }
          })
        } else {
          ttrRes = await ttrPromise
          effectsList = target.openApiLightScenes.map(name => ({
            name,
            category: 'OpenAPI',
            transport: 'openApi',
          }))
        }
      } else {
        const [resolvedTtr, effectsBySku] = await Promise.all([
          ttrPromise,
          resolveLanLightScenes({
            skus: [target.model],
            fetchCategories,
            readCache: readEffectsCache,
            includeCategory: true,
          }),
        ])
        ttrRes = resolvedTtr
        effectsList = (effectsBySku.get(target.model) || []).map(scene => (
          lanActive
            ? { ...scene, transport: 'lan' }
            : scene
        ))
      }

      if (client && !ttrRes.fetched) {
        ttrFetchFailed = true
      }

      const scenes = []
      const seen = new Set()
      const add = (item, source, fallbackCategory) => {
        const name = str(item?.name)
        const key = name
          ? `${source}:${name.toLowerCase()}`
          : ''
        if (key && !seen.has(key)) {
          seen.add(key)
          scenes.push({
            name,
            category: item.category || fallbackCategory,
            source,
            ...(item.transport
              ? { transport: item.transport }
              : {}),
          })
        }
      }
      ;(ttrRes.scenesByDevice.get(target.deviceId) || []).forEach(s => add(
        lanActive
          ? { ...s, transport: 'lan' }
          : s,
        'tapToRun',
        'Tap-to-Run',
      ))
      effectsList.forEach(s => add(s, 'lightScene', 'Built-in'))

      const lanLightCount = scenes.filter(s => s.source === 'lightScene' && s.transport === 'lan').length
      const fromCache = target.usesOpenApi
        ? ttrUsedCache
        : (effectsUsedCache || ttrUsedCache || !client)
      const liveFetchFailed = target.usesOpenApi
        ? ttrFetchFailed
        : (effectsFetchFailed || ttrFetchFailed)

      return {
        scenes,
        categories: Array.from(new Set(scenes.map(s => s.category))),
        hasToken: Boolean(client),
        fromCache,
        liveFetchFailed,
        lanLightCount,
        useLanControl: lanActive,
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
        .map(({ deviceId, name, model, canToggleLan }) => ({
          deviceId,
          name,
          model,
          canToggleLan,
          lanDisable: snapshot.lanDisable,
        }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    },

    async getScenesForDevice(payload) {
      const id = cleanId(payload?.deviceId)
      if (!id) {
        throw httpErr('Missing deviceId', 400)
      }
      const snapshot = await loadSnapshot()
      const target = snapshot.lights.find(l => l.deviceId === id)
      if (!target) {
        throw httpErr('Light not found in Homebridge cache', 404)
      }
      const {
        scenes,
        categories,
        hasToken,
        fromCache,
        liveFetchFailed,
        lanLightCount,
        useLanControl,
      } = await loadCatalog(snapshot, target, Boolean(payload?.refresh))
      return {
        scenes,
        categories,
        hasToken,
        fromCache,
        liveFetchFailed,
        usesOpenApi: target.usesOpenApi,
        useLanControl,
        openApiLightCount: target.openApiLightScenes.length,
        lanLightCount,
        fixedCounts: target.fixedCounts,
        model: target.model,
      }
    },
  }
}
