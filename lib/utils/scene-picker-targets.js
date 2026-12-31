import platformConsts from './constants.js'
import { getDeviceCapabilities, ignoresLanScenes } from './device-capabilities.js'
import { isTapToRunSwitchAccessory } from './ttr-scenes.js'

export const TARGETS_CACHE_KEY = 'Govee_ScenePickerTargets_v1'
export const RGB_MODELS = new Set(platformConsts.models.rgb || [])

function extractOptionNames(capability) {
  const options = capability?.parameters?.options
  if (!Array.isArray(options)) {
    return []
  }
  const seen = new Set()
  const names = []
  options.forEach((opt) => {
    const name = typeof opt?.name === 'string'
      ? opt.name.trim()
      : ''
    const low = name.toLowerCase()
    if (name && !seen.has(low)) {
      seen.add(low)
      names.push(name)
    }
  })
  return names
}

/**
 * Builds the authoritative RGB light snapshot persisted by `platform.js` on
 * startup for the custom UI Scene Picker (#1420).
 *
 * Lives in `lib/utils/` so the running plugin never imports from
 * `lib/homebridge-ui/`.
 *
 * @param {object} opts snapshot inputs from the running platform
 * @param {Iterable<object>} opts.accessories registered platform accessories
 * @param {object} [opts.config] parsed platform config
 * @returns {{ username: string, lights: Array<object> }} persisted target snapshot for the UI server
 */
export function buildScenePickerTargets({ accessories, config }) {
  const usesOpenApi = Boolean(config?.apiKey && !config?.openApiDisable)
  const lights = []
  accessories.forEach((acc) => {
    const ctx = acc?.context || {}
    if (isTapToRunSwitchAccessory(acc) || ctx.sceneOptions || !RGB_MODELS.has(ctx.gvModel)) {
      return
    }
    const caps = usesOpenApi && ctx.useOpenApiControl && ctx.openApiCapabilities && typeof ctx.openApiCapabilities === 'object'
      ? ctx.openApiCapabilities
      : null
    const useAwsControl = Boolean(ctx.useAwsControl)
    const awsTopic = useAwsControl && typeof ctx.awsTopic === 'string'
      ? ctx.awsTopic.trim()
      : ''
    const videoModes = useAwsControl
      ? getDeviceCapabilities(ctx.gvModel, ctx.firmware).videoModes
      : null
    const light = {
      deviceId: ctx.gvDeviceId,
      name: acc.displayName || ctx.gvDeviceId,
      model: ctx.gvModel,
      usesOpenApi,
      useLanControl: Boolean(ctx.useLanControl) && !(usesOpenApi && ignoresLanScenes(ctx.gvModel)),
      useAwsControl,
      awsTopic,
      fixedCounts: {
        nightlight: caps
          ? extractOptionNames(caps.nightlightScene).length
          : 0,
        snapshot: caps
          ? extractOptionNames(caps.snapshot).length
          : 0,
        diy: caps
          ? extractOptionNames(caps.diyScene).length
          : 0,
        videoMode: Array.isArray(videoModes)
          ? videoModes.length
          : 0,
      },
    }
    if (usesOpenApi) {
      light.openApiLightScenes = caps
        ? extractOptionNames(caps.lightScene)
        : []
    }
    lights.push(light)
  })
  return {
    username: config?.username || '',
    lanDisable: Boolean(config?.lanDisable),
    lights,
  }
}
