import platformConsts from './constants.js'
import { collectTapToRunRules, parseTapToRunRule } from './response-parser.js'

const CACHE_KEY_PREFIX = 'Govee_TapToRunScenes_v1_'
const SWITCH_CACHE_KEY = 'Govee_TapToRunSwitches_v1'
const BASE64_FRAME_REGEX = /^[A-Z0-9+/]+={0,2}$/i

export function isValidPtRealSequence(value) {
  if (typeof value !== 'string') {
    return false
  }
  const frames = value.split(',')
  return frames.length > 0 && frames.every((raw) => {
    const frame = raw.trim()
    return frame.length > 0
      && frame.length % 4 !== 1
      && BASE64_FRAME_REGEX.test(frame)
      && (!frame.includes('=') || frame.length % 4 === 0)
  })
}

function normalizeDeviceId(deviceId) {
  return typeof deviceId === 'string'
    ? deviceId.trim().toUpperCase()
    : ''
}

function isValidTapToRunComponents(response) {
  return Array.isArray(response) && response.every(
    comp => comp
      && typeof comp === 'object'
      && !Array.isArray(comp)
      && (
        comp.oneClicks === undefined
        || comp.oneClicks === null
        || (
          Array.isArray(comp.oneClicks)
          && comp.oneClicks.every(item => item
            && typeof item === 'object'
            && !Array.isArray(item)
            && typeof item.name === 'string'
            && item.name.trim().length > 0
            && (item.iotRules === undefined || item.iotRules === null || Array.isArray(item.iotRules))
            && (item.execRules === undefined || item.execRules === null || Array.isArray(item.execRules)))
        )
      ),
  )
}

/**
 * Returns true when a cached or live Homebridge accessory represents an
 * auto-generated Tap-to-Run switch (#1409). Shared across platform setup and
 * redundant-accessory planning so both classify switch accessories identically.
 *
 * @param {object} accessory Homebridge accessory object
 * @returns {boolean} whether the accessory is a Tap-to-Run switch
 */
export function isTapToRunSwitchAccessory(accessory) {
  return Boolean(
    accessory?.context?.isTapToRunSwitch
    || accessory?.context?.gvModel === 'Tap-to-Run'
    || String(accessory?.context?.gvDeviceId || '').startsWith('ttr_'),
  )
}

/**
 * Sanitizes a list of Tap-to-Run `{ deviceId, ptReal }` actions (from disk
 * cache or persisted Homebridge accessory context), normalizing IDs, trimming
 * `ptReal` values, and deduplicating by deviceId (first valid action wins).
 *
 * @param {Array} actions raw action list
 * @returns {Array<{ deviceId: string, ptReal: string }>} sanitized actions
 */
export function sanitizeTapToRunActions(actions) {
  if (!Array.isArray(actions)) {
    return []
  }
  const seen = new Set()
  const valid = []
  actions.forEach((action) => {
    if (!action || typeof action !== 'object') {
      return
    }
    const deviceId = normalizeDeviceId(action.deviceId)
    if (!deviceId || seen.has(deviceId) || !isValidPtRealSequence(action.ptReal)) {
      return
    }
    seen.add(deviceId)
    valid.push({
      deviceId,
      ptReal: action.ptReal.split(',').map(frame => frame.trim()).join(','),
    })
  })
  return valid
}

/**
 * Extracts deduplicated, LAN/AWS-playable `ptReal` Tap-to-Run scenes per device
 * from Govee's `bff-app/v1/exec-plat/home` components response.
 *
 * Rules are matched strictly by normalized `deviceId` (never by SKU alone) so
 * multiple lights of the same model never receive each other's Tap-to-Run
 * rules. Non-`ptReal` rules (e.g. plain power `turn` actions) are skipped, and
 * when a user-created `iotRules` entry and a Govee preset `execRules` entry
 * share the same name for a device, the user-created entry takes precedence.
 * Only the first `ptReal` rule per Tap-to-Run name per device is kept.
 *
 * @param {Array} components the `data.components` array from `getTapToRuns()`
 * @param {Iterable<string>} [allowedDeviceIds] optional set of device IDs to include
 * @returns {Map<string, Array<{ name: string, ptReal: string }>>} scenes keyed by deviceId
 */
export function extractTapToRunScenes(components, allowedDeviceIds) {
  const scenesByDevice = new Map()
  if (!Array.isArray(components)) {
    return scenesByDevice
  }

  let allowed = null
  if (allowedDeviceIds) {
    allowed = new Map()
    for (const id of allowedDeviceIds) {
      const normalized = normalizeDeviceId(id)
      if (normalized && !allowed.has(normalized)) {
        allowed.set(normalized, id)
      }
    }
  }

  // Track per-device map of name -> { ptReal, isPreset } so user-created
  // iotRules override built-in execRules presets with the same name
  const perDevice = new Map()

  components.forEach((component) => {
    const oneClicks = Array.isArray(component?.oneClicks)
      ? component.oneClicks
      : []
    oneClicks.forEach((oneClick) => {
      const name = typeof oneClick?.name === 'string'
        ? oneClick.name.trim()
        : ''
      if (!name) {
        return
      }
      collectTapToRunRules(oneClick).forEach(({ deviceId, rule, isPreset }) => {
        const normalizedId = normalizeDeviceId(deviceId)
        if (!normalizedId) {
          return
        }
        let targetKey = normalizedId
        if (allowed) {
          if (!allowed.has(normalizedId)) {
            return
          }
          targetKey = allowed.get(normalizedId)
        }
        const { awsCode } = parseTapToRunRule(rule)
        if (!isValidPtRealSequence(awsCode)) {
          return
        }
        let entries = perDevice.get(targetKey)
        if (!entries) {
          entries = new Map()
          perDevice.set(targetKey, entries)
        }
        const existing = entries.get(name)
        if (!existing || (existing.isPreset && !isPreset)) {
          entries.set(name, {
            ptReal: awsCode,
            isPreset: Boolean(isPreset),
          })
        }
      })
    })
  })

  perDevice.forEach((entries, deviceId) => {
    const list = []
    entries.forEach(({ ptReal }, name) => {
      list.push({ name, ptReal })
    })
    if (list.length > 0) {
      scenesByDevice.set(deviceId, list)
    }
  })

  return scenesByDevice
}

function sanitizeCachedScenes(cached) {
  if (!Array.isArray(cached)) {
    return null
  }
  return cached.filter(
    item => item
      && typeof item.name === 'string'
      && item.name.trim().length > 0
      && isValidPtRealSequence(item.ptReal),
  )
}

/**
 * Loads `ptReal` Tap-to-Run scenes for a set of devices with a single
 * `getTapToRuns()` call and per-device on-disk cache fallback so a transient
 * HTTP outage or offline boot never drops a paired Scene Selector accessory.
 *
 * Only a valid array response from `fetchTapToRuns()` updates or clears
 * per-device caches. Non-array responses, thrown errors, or missing HTTP
 * clients fall back to cached scenes per device and emit `onWarn` for each
 * device that has no cached entry at all.
 *
 * @param {object} opts loader dependencies
 * @param {Iterable<string>} opts.deviceIds unique device IDs to resolve
 * @param {Map<string, string>|Record<string, string>} [opts.deviceNames] optional display names keyed by deviceId for warnings
 * @param {() => Promise<Array>} [opts.fetchTapToRuns] HTTP fetcher returning `components`
 * @param {(key: string) => Promise<any>} [opts.readCache] disk cache reader
 * @param {(key: string, value: any) => Promise<void>} [opts.writeCache] disk cache writer
 * @param {(message: string) => void} [opts.onDebugWarn] debug warning sink
 * @param {(message: string) => void} [opts.onWarn] user-visible warning sink per uncached device on failure/offline
 * @returns {Promise<{ scenesByDevice: Map<string, Array<{ name: string, ptReal: string }>>, components: Array|undefined, fetched: boolean, fetchError: any, warned: boolean }>} resolved scenes and raw components
 */
export async function resolveTapToRunScenes({
  deviceIds,
  deviceNames,
  fetchTapToRuns,
  readCache,
  writeCache,
  onDebugWarn,
  onWarn,
}) {
  const uniqueIds = Array.from(new Set(deviceIds))
  const scenesByDevice = new Map()
  if (uniqueIds.length === 0) {
    return {
      scenesByDevice,
      components: undefined,
      fetched: false,
      fetchError: undefined,
      warned: false,
    }
  }

  let components
  let extracted
  let fetched = false
  let fetchError

  if (fetchTapToRuns) {
    try {
      const response = await fetchTapToRuns()
      if (!isValidTapToRunComponents(response)) {
        throw new TypeError('unexpected tap-to-run response')
      }
      extracted = extractTapToRunScenes(response, uniqueIds)
      components = response
      fetched = true
    } catch (err) {
      fetchError = err
      onDebugWarn?.(`could not retrieve tap-to-run scenes: ${err?.message || String(err)}`)
    }
  }

  if (fetched) {
    await Promise.allSettled(uniqueIds.map(async (deviceId) => {
      const safeId = normalizeDeviceId(deviceId).replace(/[^\w-]/g, '_')
      const cacheKey = `${CACHE_KEY_PREFIX}${safeId}`
      const scenes = extracted.get(deviceId) || []
      if (scenes.length > 0) {
        scenesByDevice.set(deviceId, scenes)
      }
      if (writeCache) {
        try {
          await writeCache(cacheKey, scenes)
        } catch (cacheErr) {
          onDebugWarn?.(`could not cache tap-to-run scenes for ${deviceId}: ${cacheErr?.message || cacheErr}`)
        }
      }
    }))
    return {
      scenesByDevice,
      components,
      fetched,
      fetchError,
      warned: false,
    }
  }

  const uncachedIds = []
  await Promise.allSettled(uniqueIds.map(async (deviceId) => {
    const safeId = normalizeDeviceId(deviceId).replace(/[^\w-]/g, '_')
    const cacheKey = `${CACHE_KEY_PREFIX}${safeId}`
    let sanitized = null
    if (readCache) {
      try {
        const cached = await readCache(cacheKey)
        sanitized = sanitizeCachedScenes(cached)
      } catch (cacheErr) {
        onDebugWarn?.(`could not read cached tap-to-run scenes for ${deviceId}: ${cacheErr?.message || cacheErr}`)
      }
    }
    if (sanitized !== null) {
      if (sanitized.length > 0) {
        scenesByDevice.set(deviceId, sanitized)
      }
    } else {
      uncachedIds.push(deviceId)
    }
  }))

  let warned = false
  if (uncachedIds.length > 0) {
    const reason = fetchError
      ? (fetchError?.message || String(fetchError))
      : 'Govee account client is unavailable'
    uncachedIds.forEach((deviceId) => {
      if (onWarn) {
        const label = (deviceNames instanceof Map
          ? deviceNames.get(deviceId)
          : deviceNames?.[deviceId]) || deviceId
        onWarn(`could not retrieve tap-to-run scenes for ${label} (${reason}) and no cached scenes are available`)
        warned = true
      }
    })
  }

  return {
    scenesByDevice,
    components,
    fetched,
    fetchError,
    warned,
  }
}

function extractTapToRunId(oneClick) {
  const candidates = [oneClick?.siriEngineId, oneClick?.oneClickId, oneClick?.id]
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
      return String(raw)
    }
    if (typeof raw === 'string' && raw.trim().length > 0 && raw.trim() !== '0') {
      return raw.trim()
    }
  }
  return ''
}

/**
 * Extracts user-created (`iotRules`) Tap-to-Runs with at least one valid
 * RGB-light `ptReal` action, keyed by Govee's stable Tap-to-Run ID so renaming
 * a Tap-to-Run in the Govee app preserves the same HomeKit switch accessory.
 *
 * Built-in Govee preset Tap-to-Runs (`execRules`) and non-`ptReal` rules
 * (such as plain `turn` on/off actions) are skipped.
 *
 * @param {Array} components the `data.components` array from `getTapToRuns()`
 * @returns {Array<{ id: string, name: string, actions: Array<{ deviceId: string, ptReal: string }> }>} user Tap-to-Run switch definitions
 */
export function extractTapToRunSwitches(components) {
  const switches = []
  if (!Array.isArray(components)) {
    return switches
  }

  const seenIds = new Set()
  components.forEach((component) => {
    const oneClicks = Array.isArray(component?.oneClicks)
      ? component.oneClicks
      : []
    oneClicks.forEach((oneClick) => {
      const id = extractTapToRunId(oneClick)
      const name = typeof oneClick?.name === 'string'
        ? oneClick.name.trim()
        : ''
      if (!id || !name || seenIds.has(id)) {
        return
      }

      const actionsByDevice = new Map()
      collectTapToRunRules(oneClick).forEach(({ deviceId, sku, rule, isPreset }) => {
        if (isPreset) {
          return
        }
        const normalizedId = normalizeDeviceId(deviceId)
        if (!normalizedId || actionsByDevice.has(normalizedId)) {
          return
        }
        if (!sku || !platformConsts.models.rgb.includes(sku)) {
          return
        }
        const { awsCode } = parseTapToRunRule(rule)
        if (!isValidPtRealSequence(awsCode)) {
          return
        }
        actionsByDevice.set(normalizedId, awsCode)
      })

      if (actionsByDevice.size > 0) {
        seenIds.add(id)
        const actions = []
        actionsByDevice.forEach((ptReal, deviceId) => {
          actions.push({ deviceId, ptReal })
        })
        switches.push({ id, name, actions })
      }
    })
  })

  return switches
}

function sanitizeCachedSwitches(cached) {
  if (!Array.isArray(cached)) {
    return null
  }
  const seenIds = new Set()
  const valid = []
  cached.forEach((entry) => {
    if (!entry || typeof entry !== 'object') {
      return
    }
    const id = typeof entry.id === 'string'
      ? entry.id.trim()
      : ''
    const name = typeof entry.name === 'string'
      ? entry.name.trim()
      : ''
    if (!id || !name || seenIds.has(id) || !Array.isArray(entry.actions)) {
      return
    }
    const actions = sanitizeTapToRunActions(entry.actions)
    if (actions.length > 0) {
      seenIds.add(id)
      valid.push({ id, name, actions })
    }
  })
  if (cached.length > 0 && valid.length === 0) {
    return null
  }
  return valid
}

/**
 * Resolves user-created Tap-to-Run switch definitions with network-first +
 * disk cache fallback (`Govee_TapToRunSwitches_v1`). Reuses an already-fetched
 * `components` payload when provided so startup only calls `getTapToRuns()` once.
 *
 * @param {object} opts loader dependencies
 * @param {() => Promise<Array>} [opts.fetchTapToRuns] HTTP fetcher returning `components`
 * @param {object} [opts.existingFetch] optional prior result `{ components, fetched, fetchError, warned }`
 * @param {(key: string) => Promise<any>} [opts.readCache] disk cache reader
 * @param {(key: string, value: any) => Promise<void>} [opts.writeCache] disk cache writer
 * @param {boolean} [opts.hasCachedAccessories] whether Homebridge already has cached Tap-to-Run switch accessories
 * @param {(message: string) => void} [opts.onDebugWarn] debug warning sink
 * @param {(message: string) => void} [opts.onWarn] user-visible warning sink when fetch fails and nothing is cached
 * @returns {Promise<{ switches: Array, components: Array|undefined, fetched: boolean, fetchError: any, warned: boolean }>} resolved switches and fetch metadata
 */
export async function resolveTapToRunSwitches({
  fetchTapToRuns,
  existingFetch,
  readCache,
  writeCache,
  hasCachedAccessories = false,
  onDebugWarn,
  onWarn,
}) {
  let components = existingFetch?.components
  let fetched = Boolean(existingFetch?.fetched)
  let fetchError = existingFetch?.fetchError
  let switches = []

  if (fetched) {
    try {
      if (!isValidTapToRunComponents(components)) {
        throw new TypeError('unexpected tap-to-run response')
      }
      switches = extractTapToRunSwitches(components)
    } catch (err) {
      fetched = false
      fetchError = err
      onDebugWarn?.(`could not retrieve tap-to-run switches: ${err?.message || String(err)}`)
    }
  } else if (!fetchError && fetchTapToRuns) {
    try {
      const response = await fetchTapToRuns()
      if (!isValidTapToRunComponents(response)) {
        throw new TypeError('unexpected tap-to-run response')
      }
      switches = extractTapToRunSwitches(response)
      components = response
      fetched = true
    } catch (err) {
      fetchError = err
      onDebugWarn?.(`could not retrieve tap-to-run switches: ${err?.message || String(err)}`)
    }
  }

  if (fetched) {
    if (writeCache) {
      try {
        await writeCache(SWITCH_CACHE_KEY, switches)
      } catch (cacheErr) {
        onDebugWarn?.(`could not cache tap-to-run switches: ${cacheErr?.message || cacheErr}`)
      }
    }
    return {
      switches,
      components,
      fetched,
      fetchError,
      warned: false,
    }
  }

  let sanitized = null
  if (readCache) {
    try {
      const cached = await readCache(SWITCH_CACHE_KEY)
      sanitized = sanitizeCachedSwitches(cached)
    } catch (cacheErr) {
      onDebugWarn?.(`could not read cached tap-to-run switches: ${cacheErr?.message || cacheErr}`)
    }
  }

  let warned = false
  if (sanitized !== null) {
    switches = sanitized
  } else if (onWarn && !hasCachedAccessories && !existingFetch?.warned) {
    const reason = fetchError
      ? (fetchError?.message || String(fetchError))
      : 'Govee account client is unavailable'
    onWarn(`could not retrieve tap-to-run switches (${reason}) and no cached switches are available`)
    warned = true
  }

  return {
    switches,
    components,
    fetched,
    fetchError,
    warned,
  }
}
