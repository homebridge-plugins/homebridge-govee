import axios from 'axios'
import mqtt from 'mqtt'

import { k2rgb } from '../utils/colour.js'
import platformConsts from '../utils/constants.js'
import { describeControlFailure, isTemporaryFailure, parseError, sleep } from '../utils/functions.js'
import { isFirstReport } from '../utils/report-unknown.js'

const BASE_URL = 'https://openapi.api.govee.com'

// Where each scene capability's option list lives. The device list names the
// capabilities but leaves their options empty, and each list has its own
// endpoint - anything not named here is in the general scene list.
const SCENE_LIST_PATHS = {
  lightScene: '/router/api/v1/device/scenes',
  diyScene: '/router/api/v1/device/diy-scenes',
}

function normalizeOptions(options = []) {
  return Array.isArray(options)
    ? options.filter(option => option && Object.hasOwn(option, 'value'))
    : []
}

function capabilityLookup(capabilities = []) {
  const byInstance = {}
  capabilities.forEach((capability) => {
    if (capability?.instance) {
      byInstance[capability.instance] = capability
    }
  })
  return byInstance
}

function findRange(capability) {
  const range = capability?.parameters?.range
    || capability?.range
    || capability?.options?.range
    || capability?.struct?.range
  if (!range) {
    return null
  }
  const min = Number(range.min)
  const max = Number(range.max)
  return Number.isFinite(min) && Number.isFinite(max)
    ? { min, max }
    : null
}

function intToRgb(value) {
  const rgb = Number(value)
  if (!Number.isFinite(rgb)) {
    return null
  }
  return {
    r: (rgb >> 16) & 0xFF,
    g: (rgb >> 8) & 0xFF,
    b: rgb & 0xFF,
  }
}

function rgbDistance(a, b) {
  if (!a || !b) {
    return Number.POSITIVE_INFINITY
  }
  return Math.abs(a.r - b[0]) + Math.abs(a.g - b[1]) + Math.abs(a.b - b[2])
}

function inferKelvinFromRgb(rgb) {
  let bestKelvin = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (let kelvin = 2000; kelvin <= 7100; kelvin += 100) {
    const candidate = k2rgb(kelvin)
    const distance = rgbDistance(rgb, candidate)
    if (distance < bestDistance) {
      bestDistance = distance
      bestKelvin = kelvin
    }
  }

  // Only treat RGB as white temperature if it is very close to one of the known
  // Kelvin RGB values. This avoids reclassifying obvious colors like red/blue.
  return bestDistance <= 40
    ? bestKelvin
    : null
}

function getDevicesFromPayload(data) {
  return data?.payload?.devices
    || data?.data?.devices
    || (Array.isArray(data?.data)
      ? data.data
      : null)
    || data?.devices
    || (Array.isArray(data)
      ? data
      : null)
    || []
}

function getCapabilitiesFromPayload(data) {
  return data?.payload?.capabilities
    || data?.payload?.state?.capabilities
    || data?.data?.capabilities
    || data?.capabilities
    || []
}

/**
 * Govee sometimes answers with an empty value for a toggle it does not know the
 * state of (#1395). Read as a number that is 0, so it would show the toggle as
 * off, or a PM2.5 reading as perfectly clean air - leave the last known state
 * alone instead.
 */
function hasValue(value) {
  return value !== undefined && value !== null && value !== ''
}

function getCapabilityValue(capability) {
  if (capability?.state && Object.hasOwn(capability.state, 'value')) {
    return capability.state.value
  } else if (capability?.state && Array.isArray(capability.state)) {
    return capability.state[0].value
  }
  return capability?.value
}

/**
 * Turns a message from the live connection into the same state shape that
 * getState() returns, so the devices read both the same way.
 */
export function normalizeMqttMessage(message) {
  const normalized = {}
  message.capabilities.forEach((capability) => {
    const value = getCapabilityValue(capability)
    switch (capability?.instance) {
      case 'bodyAppearedEvent':
        // Govee sends this one event for two different sensors - 1 means wet
        // and 2 dry on a leak sensor (#1312), and 1 someone there on a presence
        // sensor. Read as a leak, a presence sensor's update went nowhere
        if (platformConsts.models.sensorPresence.includes(message.sku)) {
          normalized.presenceDetected = Number(value) === 1
        } else {
          normalized.leakDetected = !(Number(value) - 1)
        }
        break
      case 'online':
        normalized.online = !!value
        break
      case 'powerSwitch':
        normalized.onOff = Number(value)
        break
      case 'brightness':
        normalized.brightness = Number(value)
        break
      case 'colorRgb': {
        const rgb = intToRgb(value)
        if (rgb) {
          normalized.color = rgb
        }
        break
      }
      case 'colorTemperatureK':
        if (Number.isFinite(Number(value)) && Number(value) > 0) {
          normalized.colorTemInKelvin = Number(value)
        }
        break
      case 'workMode':
        normalized.workMode = value
        break
      case 'sensorTemperature':
        if (hasValue(value)) {
          normalized.sensorTemperature = Number(value)
        }
        break
      case 'sensorHumidity':
        if (hasValue(value)) {
          normalized.sensorHumidity = Number(value)
        }
        break
      case 'airQuality':
        if (hasValue(value)) {
          normalized.airQuality = Number(value)
        }
        break
      case 'filterLifeTime':
        normalized.filterLife = Number(value)
        break
      case 'lackWaterEvent':
        // Only ever sent as 1, for a tank that has run dry - there is no event
        // for one filled again
        normalized.waterShortage = Number(value) === 1
        break
      case 'humidity':
        normalized.targetHumidity = Number(value)
        break
      case 'hdmiSource':
        // 1 to 4 on the sync boxes, and nothing usable before they report one
        if (Number.isInteger(Number(value)) && Number(value) > 0) {
          normalized.hdmiSource = Number(value)
        }
        break
      case 'targetTemperature':
      case 'sliderTemperature':
        normalized.targetTemperature = value
        break
      default:
        if (capability?.instance?.endsWith('Toggle') && hasValue(value)) {
          normalized.toggles = normalized.toggles || {}
          normalized.toggles[capability.instance] = Number(value) === 1
        }
        break
    }
  })
  return normalized
}

function getCapabilityOptions(capability) {
  return normalizeOptions(capability?.parameters?.options)
}

function cloneCapabilities(capabilities = []) {
  return capabilities.map(capability => ({
    ...capability,
    parameters: capability?.parameters
      ? {
          ...capability.parameters,
          options: normalizeOptions(capability.parameters.options),
        }
      : capability?.parameters,
  }))
}

function capabilityHasSceneOptions(capability) {
  return getCapabilityOptions(capability).length > 0
}

function mergeSceneCapabilities(baseCapabilities = [], sceneCapabilities = []) {
  if (!Array.isArray(sceneCapabilities) || sceneCapabilities.length === 0) {
    return baseCapabilities
  }

  const scenesByInstance = {}
  sceneCapabilities.forEach((sceneCapability) => {
    if (sceneCapability?.instance) {
      scenesByInstance[sceneCapability.instance] = sceneCapability
    }
  })

  return baseCapabilities.map((capability) => {
    const sceneCapability = scenesByInstance[capability?.instance]
    if (!sceneCapability) {
      return capability
    }
    return {
      ...capability,
      parameters: {
        ...(capability?.parameters || {}),
        ...(sceneCapability?.parameters || {}),
        options: normalizeOptions(sceneCapability?.parameters?.options),
      },
    }
  })
}

function findOptionByName(capability, name) {
  const lowered = `${name}`.trim().toLowerCase()
  return getCapabilityOptions(capability).find(option => `${option?.name || ''}`.trim().toLowerCase() === lowered)
}

function validateRangeValue(capability, value, cmd) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    throw new TypeError(`invalid numeric value for ${cmd}`)
  }

  const range = findRange(capability)
  if (!range) {
    return numeric
  }

  const clamped = Math.max(range.min, Math.min(range.max, numeric))
  if (range.precision && range.precision >= 1) {
    return Math.round(clamped / range.precision) * range.precision
  }
  return clamped
}

export default class {
  constructor(platform) {
    this.apiKey = platform.config.apiKey
    this.log = platform.log
    this.platform = platform

    // Pacing for the per-device scene list requests at startup - see getDevices
    this.sceneFetchGapMs = 250
    this.sceneRetryDelaysMs = [2000, 5000, 10000]
  }

  async request({ method, path, data }) {
    try {
      const res = await axios({
        url: `${BASE_URL}${path}`,
        method,
        headers: this.headers(),
        data,
        timeout: 30000,
      })

      if (Number(res?.data?.code) && Number(res.data.code) !== 200) {
        const refused = new Error(res?.data?.message || res?.data?.msg || `OpenAPI code ${res.data.code}`)
        refused.goveeStatus = res.data.code
        throw refused
      }

      return res.data
    } catch (err) {
      // Keep the status, so a caller can tell a rate limit from a failure. Govee
      // gives it either as the http status or inside the answer
      const wrapped = new Error(parseError(err))
      wrapped.temporary = isTemporaryFailure(err)
      const status = err?.response?.status ?? err?.goveeStatus
      if (status) {
        wrapped.status = Number(status)
      }
      throw wrapped
    }
  }

  headers() {
    return {
      'Content-Type': 'application/json',
      'Govee-API-Key': this.apiKey,
    }
  }

  async getScenes(sku, device, path = SCENE_LIST_PATHS.lightScene) {
    const data = await this.request({
      method: 'post',
      path,
      data: {
        requestId: `hb-scenes-${Date.now()}`,
        payload: { sku, device },
      },
    })

    return getCapabilitiesFromPayload(data)
  }

  /**
   * Fetch a device's scene list, waiting out the api's rate limit if it is hit.
   *
   * The api answers a burst of requests with 429s rather than queuing them, so
   * a limit is not a failure - it is a request to slow down, and the same call
   * a few seconds later goes through. Anything other than a 429 is thrown as
   * it is.
   */
  async getScenesWithRetry(sku, device, path) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.getScenes(sku, device, path)
      } catch (err) {
        if (err?.status !== 429 || attempt >= this.sceneRetryDelaysMs.length) {
          throw err
        }
        this.log.debug?.(`[OPENAPI] rate limited fetching scenes for ${device}, retrying in ${this.sceneRetryDelaysMs[attempt]}ms`)
        await sleep(this.sceneRetryDelaysMs[attempt])
      }
    }
  }

  async getDevices() {
    // Startup waits on these requests and logged nothing while it did, so a
    // minute-long pause gave no clue which one was slow (#1414)
    const seconds = since => ((Date.now() - since) / 1000).toFixed(1)
    const listStarted = Date.now()
    const data = await this.request({
      method: 'get',
      path: '/router/api/v1/user/devices',
    })

    const devices = getDevicesFromPayload(data).filter(device => device?.sku && device?.device)
    this.log.debug?.(`[OPENAPI] fetched the device list (${devices.length} device(s)) in ${seconds(listStarted)}s`)

    // The device list names each scene capability but not its options, so the
    // scene list is a second request per device. Those used to go out all at
    // once, and past a dozen or so devices the api started answering 429 - and
    // because the failure was only logged at debug, the owner just saw scene
    // selectors silently missing for the devices at the tail of the list
    // (#1362). So: one at a time, a short gap between, a wait-and-retry on a
    // 429, and a warning that names the device if it still cannot be fetched.
    //
    // The diy scenes are a separate list again, at their own endpoint - the
    // general scene list never includes them, so a selector with diy scenes
    // turned on came up without a single one (#1375).
    const sceneCapabilitiesByDevice = new Map()
    let fetched = 0
    for (const device of devices) {
      const capabilities = Array.isArray(device.capabilities)
        ? device.capabilities
        : []
      const paths = new Set(capabilities
        .filter(capability => capability?.type === 'devices.capabilities.dynamic_scene' && !capabilityHasSceneOptions(capability))
        .map(capability => SCENE_LIST_PATHS[capability.instance] || SCENE_LIST_PATHS.lightScene))
      for (const path of paths) {
        if (fetched > 0 && this.sceneFetchGapMs > 0) {
          await sleep(this.sceneFetchGapMs)
        }
        fetched++
        const name = device.deviceName || device.device
        const sceneStarted = Date.now()
        try {
          const found = await this.getScenesWithRetry(device.sku, device.device, path)
          this.log.debug?.(`[OPENAPI] fetched the ${path === SCENE_LIST_PATHS.diyScene
            ? 'diy '
            : ''}scene list for ${name} in ${seconds(sceneStarted)}s`)
          sceneCapabilitiesByDevice.set(device.device, [
            ...(sceneCapabilitiesByDevice.get(device.device) || []),
            ...found,
          ])
        } catch (err) {
          this.log.warn(path === SCENE_LIST_PATHS.diyScene
            ? `[OPENAPI] could not fetch the diy scene list for ${name} (${err.message}), so its diy scenes will be missing from its scene selector until the next restart.`
            : `[OPENAPI] could not fetch the scene list for ${name} (${err.message}), so it will have no scene selector until the next restart.`)
        }
      }
    }

    const parsedDevices = devices.map((device) => {
      let capabilities = cloneCapabilities(Array.isArray(device.capabilities)
        ? device.capabilities
        : [])

      if (sceneCapabilitiesByDevice.has(device.device)) {
        capabilities = mergeSceneCapabilities(capabilities, sceneCapabilitiesByDevice.get(device.device))
      }

      const byInstance = capabilityLookup(capabilities)
      const colorTempRange = findRange(byInstance.colorTemperatureK)
      const brightnessRange = findRange(byInstance.brightness)
      const properties = {}
      const supportCmds = []

      if (byInstance.powerSwitch) {
        supportCmds.push('turn')
      }

      if (brightnessRange) {
        supportCmds.push('bright')
        properties.bright = { range: brightnessRange }
      }

      if (byInstance.colorRgb) {
        supportCmds.push('colour')
      }

      if (colorTempRange) {
        supportCmds.push('colorTem')
        properties.colorTem = { range: colorTempRange }
      }

      return {
        device: device.device,
        deviceName: device.deviceName || device.name || device.device,
        model: device.sku,
        openApiInfo: {
          capabilities,
          byInstance,
          category: device.category || device.type || null,
          image: device.skuUrl || null,
        },
        properties,
        supportCmds,
      }
    })

    return parsedDevices
  }

  async requestUpdate(accessory) {
    const state = await this.getState(accessory.context.gvModel, accessory.context.gvDeviceId)
    this.platform.receiveUpdateOpenAPI(accessory.context.gvDeviceId, state)
  }

  async getState(sku, device) {
    const data = await this.request({
      method: 'post',
      path: '/router/api/v1/device/state',
      data: {
        requestId: `hb-state-${Date.now()}`,
        payload: { sku, device },
      },
    })

    const capabilities = getCapabilitiesFromPayload(data)
    const normalized = {}
    let colorRgb = null
    let colorTemInKelvin = null

    capabilities.forEach((capability) => {
      const value = getCapabilityValue(capability)
      switch (capability?.instance) {
        case 'online':
          normalized.online = !!value
          break
        case 'powerSwitch':
          normalized.onOff = Number(value)
          break
        case 'brightness':
          normalized.brightness = Number(value)
          break
        case 'colorRgb': {
          const rgb = intToRgb(value)
          if (rgb) {
            colorRgb = rgb
          }
          break
        }
        case 'colorTemperatureK':
          colorTemInKelvin = Number(value)
          break
        case 'workMode':
          normalized.workMode = value
          break
        case 'sensorTemperature':
          if (hasValue(value)) {
            normalized.sensorTemperature = Number(value)
          }
          break
        case 'sensorHumidity':
          if (hasValue(value)) {
            normalized.sensorHumidity = Number(value)
          }
          break
        case 'airQuality':
          if (hasValue(value)) {
            normalized.airQuality = Number(value)
          }
          break
        case 'filterLifeTime':
          normalized.filterLife = Number(value)
          break
        case 'humidity':
          normalized.targetHumidity = Number(value)
          break
        case 'hdmiSource':
          // 1 to 4 on the sync boxes, and nothing usable before they report one
          if (Number.isInteger(Number(value)) && Number(value) > 0) {
            normalized.hdmiSource = Number(value)
          }
          break
        case 'targetTemperature':
        case 'sliderTemperature':
          normalized.targetTemperature = value
          break
        default:
          if (capability?.instance?.endsWith('Toggle') && hasValue(value)) {
            normalized.toggles = normalized.toggles || {}
            normalized.toggles[capability.instance] = Number(value) === 1
          }
          break
      }
    })

    if (Number.isFinite(colorTemInKelvin) && colorTemInKelvin > 0) {
      normalized.colorTemInKelvin = colorTemInKelvin
    }

    if (colorRgb) {
      if (Number.isFinite(colorTemInKelvin) && colorTemInKelvin > 0) {
        const kelvinRgb = k2rgb(colorTemInKelvin)

        // OpenAPI reports both RGB and Kelvin even in white mode, so only treat RGB as active
        // when it differs materially from the RGB equivalent of the reported Kelvin.
        if (rgbDistance(colorRgb, kelvinRgb) > 30) {
          normalized.color = colorRgb
          delete normalized.colorTemInKelvin
        }
      } else {
        const inferredKelvin = inferKelvinFromRgb(colorRgb)
        if (inferredKelvin) {
          normalized.colorTemInKelvin = inferredKelvin
        } else {
          normalized.color = colorRgb
        }
      }
    }

    return normalized
  }

  getCapability(accessory, instance, fallbackType) {
    const lookup = accessory.context.openApiCapabilities || {}
    const capability = lookup[instance]
    if (capability?.type && capability?.instance) {
      return capability
    }

    // The device never listed this one. Govee will still accept the request and
    // answer as though it worked, then do nothing - so without saying something
    // here the control simply appears broken with no clue why. Said once per
    // device and capability, then dropped to debug
    const fingerprint = `openapi-unlisted|${accessory.context.gvDeviceId}|${instance}`
    const message = `govee did not list [${instance}] for this device, so that command may be ignored - please report this line if the control does not work: ${JSON.stringify({
      model: accessory.context.gvModel,
      instance,
      listed: Object.keys(lookup),
    })}`
    if (isFirstReport(fingerprint)) {
      accessory.logDebugWarn(message)
    } else {
      accessory.logDebug(message)
    }

    return {
      type: fallbackType,
      instance,
      parameters: {},
    }
  }

  buildCapabilityPayload(accessory, params) {
    let capability

    switch (params.cmd) {
      case 'state': {
        const base = this.getCapability(accessory, 'powerSwitch', 'devices.capabilities.on_off')
        capability = {
          type: base.type,
          instance: base.instance,
          value: params.value === 'on'
            ? 1
            : 0,
        }
        break
      }
      case 'brightness': {
        const base = this.getCapability(accessory, 'brightness', 'devices.capabilities.range')
        capability = {
          type: base.type,
          instance: base.instance,
          value: validateRangeValue(base, params.value, params.cmd),
        }
        break
      }
      case 'color': {
        const base = this.getCapability(accessory, 'colorRgb', 'devices.capabilities.color_setting')
        capability = {
          type: base.type,
          instance: base.instance,
          value: (params.value.r << 16) + (params.value.g << 8) + params.value.b,
        }
        break
      }
      case 'colorTem': {
        const base = this.getCapability(accessory, 'colorTemperatureK', 'devices.capabilities.color_setting')
        capability = {
          type: base.type,
          instance: base.instance,
          value: validateRangeValue(base, params.value, params.cmd),
        }
        break
      }
      case 'stateOutlet': {
        // stateOutlet receives 'on'/'off' strings
        const base = this.getCapability(accessory, 'powerSwitch', 'devices.capabilities.on_off')
        capability = {
          type: base.type,
          instance: base.instance,
          value: params.value === 'on'
            ? 1
            : 0,
        }
        break
      }
      case 'stateHumi':
      case 'statePuri':
      case 'stateHeat': {
        // These receive numeric (1/0) or boolean values
        const base = this.getCapability(accessory, 'powerSwitch', 'devices.capabilities.on_off')
        capability = {
          type: base.type,
          instance: base.instance,
          value: params.value ? 1 : 0,
        }
        break
      }
      case 'stateDual': {
        const base = this.getCapability(accessory, 'powerSwitch', 'devices.capabilities.on_off')
        capability = {
          type: base.type,
          instance: base.instance,
          value: params.value,
        }
        break
      }
      case 'lightScene':
      case 'diyScene':
      case 'scene': {
        const instance = params.instance || (params.cmd === 'diyScene'
          ? 'diyScene'
          : 'lightScene')
        const base = this.getCapability(accessory, instance, 'devices.capabilities.dynamic_scene')
        let value = params.value

        if (typeof value === 'string') {
          const matched = findOptionByName(base, value)
          if (!matched) {
            throw new Error(`scene not available via OpenAPI [${value}]`)
          }
          value = matched.value
        }

        capability = {
          type: base.type,
          instance: base.instance,
          value,
        }
        break
      }
      case 'openApi': {
        const base = this.getCapability(accessory, params.instance, params.capabilityType || 'devices.capabilities.work_mode')
        capability = {
          type: base.type,
          instance: base.instance,
          value: params.value,
        }
        break
      }
      default:
        throw new Error(`command not supported via OpenAPI [${params.cmd}]`)
    }

    return capability
  }

  async updateDevice(accessory, params) {
    const capability = this.buildCapabilityPayload(accessory, params)

    const response = await this.request({
      method: 'post',
      path: '/router/api/v1/device/control',
      data: {
        requestId: `hb-control-${Date.now()}`,
        payload: {
          sku: accessory.context.gvModel,
          device: accessory.context.gvDeviceId,
          capability,
        },
      },
    })

    // Govee can accept the request and still refuse the command, reporting it
    // only inside `capability.state`. Without this the plugin treated that as
    // success and the device quietly ignored the command (#1324).
    const refusal = describeControlFailure(response)
    if (refusal) {
      const error = new Error(refusal)
      // Their wording is aimed at the user and describes the device's state, so
      // log it on its own — a stack trace here suggests a fault in the plugin.
      error.deviceRefusal = true
      throw error
    }
  }

  async connectMQTT() {
    if (this.mqttClient) {
      return
    }

    const topic = `GA/${this.apiKey}`

    try {
      this.mqttClient = await mqtt.connectAsync('mqtts://mqtt.openapi.govee.com:8883', {
        username: this.apiKey,
        password: this.apiKey,
        reconnectPeriod: 5000,
        connectTimeout: 30000,
      })

      this.mqttClient.on('close', () => {
        this.log.debug('[OPENAPI MQTT] connection closed.')
        this.mqttConnected = false
      })

      this.mqttClient.on('reconnect', () => {
        this.log.debug('[OPENAPI MQTT] reconnecting...')
      })

      this.mqttClient.on('offline', () => {
        this.log.debug('[OPENAPI MQTT] offline.')
        this.mqttConnected = false
      })

      this.mqttClient.on('error', (err) => {
        this.log.debug('[OPENAPI MQTT] error: %s.', parseError(err))
        this.mqttConnected = false
      })

      this.mqttClient.on('message', (receivedTopic, payload) => {
        try {
          const message = JSON.parse(payload.toString())
          this.log.debug('[OPENAPI MQTT] message: %s', JSON.stringify(message))

          if (!message?.device || !Array.isArray(message?.capabilities)) {
            return
          }

          const normalized = normalizeMqttMessage(message)

          if (Object.keys(normalized).length > 0) {
            this.platform.receiveUpdateOpenAPI(message.device, normalized)
          }
        } catch (err) {
          this.log.debug('[OPENAPI MQTT] failed to parse message: %s.', parseError(err))
        }
      })

      await this.mqttClient.subscribeAsync(topic)
      this.mqttConnected = true
      // The topic is the api key itself, so it stays out of the log
      this.log('[OPENAPI MQTT] connected and subscribed to device events.')
    } catch (err) {
      this.log.warn('[OPENAPI MQTT] failed to connect: %s.', parseError(err))
      this.mqttClient = null
      this.mqttConnected = false
    }
  }

  async disconnectMQTT() {
    if (this.mqttClient) {
      try {
        await this.mqttClient.endAsync()
      } catch {
        // Ignore errors during shutdown
      }
      this.mqttClient = null
      this.mqttConnected = false
    }
  }
}
