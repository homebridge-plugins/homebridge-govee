import platformConsts from './constants.js'
import { awsBrightnessIsScaled } from './device-capabilities.js'

const hasProperty = (obj, prop) => Object.hasOwn(obj, prop)

/**
 * Works out which unit an OpenAPI `sensorTemperature` value is in.
 *
 * Govee's OpenAPI reports this value in whatever unit the Govee app is set to, and
 * sends no unit alongside it. The HTTP API always reports hundredths of a degree
 * Celsius, so where a device has both we can compare the two and see which fits.
 *
 * @param {number} value - The raw OpenAPI sensorTemperature value
 * @param {object} context - Accessory context
 * @returns {'c'|'f'|null} The unit, or null if it cannot be determined
 */
function resolveOpenApiTempUnit(value, context) {
  // An explicit setting always wins
  if (context.openApiTempUnit === 'c' || context.openApiTempUnit === 'f') {
    return context.openApiTempUnit
  }

  // Govee may declare the unit on the capability itself
  const declared = context.openApiCapabilities?.sensorTemperature?.parameters?.unit
  if (typeof declared === 'string') {
    if (declared.toLowerCase().startsWith('f')) {
      return 'f'
    }
    if (declared.toLowerCase().startsWith('c')) {
      return 'c'
    }
  }

  // Otherwise compare against the last HTTP reading, which is always Celsius
  const reference = context.lastHttpTempCelsius
  if (typeof reference === 'number') {
    const asCelsius = Math.abs(value - reference)
    const asFahrenheit = Math.abs(((value - 32) * 5) / 9 - reference)
    if (asFahrenheit + 0.5 < asCelsius) {
      return 'f'
    }
    if (asCelsius + 0.5 < asFahrenheit) {
      return 'c'
    }
  }

  return null
}

/**
 * Whether a payload is only govee's receipt for a command we sent.
 *
 * These carry a command name and a `result` and nothing else - no status at
 * all - so there is nothing in them to have failed to understand. Anything
 * that names even one other field is a real payload and is not this.
 *
 * @param {object} params - Raw payload with source, cmd, state, etc.
 * @returns {boolean} true if the payload is a bare acknowledgement
 */
export function isCommandAcknowledgement(params) {
  if (!params?.cmd || !params.state || typeof params.state !== 'object') {
    return false
  }
  const keys = Object.keys(params.state)
  return keys.length > 0 && keys.every(key => key === 'result')
}

/**
 * Payload commands that are broadcasts about the device's own goings-on, with
 * nothing in them a HomeKit tile could show.
 *
 * The camera-based TV backlights announce their video-sync mode whenever it
 * changes - a `videomode` payload saying whether sync is running and what it
 * is detecting. The plugin has no control that maps to it and there is nothing
 * the owner can do about it, so it is not worth warning anyone about - it is
 * logged at debug instead, where it can still be fetched if ever needed
 * (#1363).
 *
 * @param {object} params - Raw payload with source, cmd, state, etc.
 * @returns {boolean} true if the payload is a recognised broadcast
 */
const informationalCommands = new Set(['videomode'])

export function isInformationalBroadcast(params) {
  return typeof params?.cmd === 'string' && informationalCommands.has(params.cmd)
}

/**
 * A leak sensor's online state from anywhere but the HTTP device record. It is
 * ignored on purpose (see ONLINE below), so it is not a payload nobody
 * understood and should not be reported as one (#1421).
 *
 * @param {object} params - Raw payload with source, state, etc.
 * @param {object} context - Accessory context (gvModel)
 * @returns {boolean} true if the payload is only an ignored online state
 */
export function isIgnoredLeakOnlineState(params, context) {
  if (!platformConsts.models.sensorLeak.includes(context?.gvModel) || params?.source === 'HTTP') {
    return false
  }
  const keys = params?.state && typeof params.state === 'object'
    ? Object.keys(params.state)
    : []
  return keys.length > 0 && keys.every(key => key === 'online')
}

/**
 * Parses a raw device update payload into a standardised data object.
 * Handles different payload structures from AWS, LAN, OpenAPI, and legacy devices.
 *
 * @param {object} params - Raw payload with source, state, op, bulb, etc.
 * @param {object} context - Accessory context (gvModel, awsBrightnessNoScale)
 * @returns {object} Standardised data object for device handler externalUpdate()
 */
export function parseDeviceUpdate(params, context) {
  const data = {}

  // Legacy devices (H6104 etc.) send status in data instead of state
  if (params.data && !params.state) {
    params.state = []
    if (hasProperty(params.data, 'turn')) {
      params.state.onOff = params.data.turn
    }
    if (hasProperty(params.data, 'brightness')) {
      params.state.brightness = params.data.brightness
    }
  }

  // ON/OFF
  if (params.state && hasProperty(params.state, 'onOff')) {
    if (platformConsts.models.switchDouble.includes(context.gvModel)) {
      switch (params.state.onOff) {
        case 0:
          data.state = ['off', 'off']
          break
        case 1:
          data.state = ['on', 'off']
          break
        case 2:
          data.state = ['off', 'on']
          break
        case 3:
          data.state = ['on', 'on']
          break
      }
    } else {
      // H5080/H5083 use 17 for on, most use 1
      data.state = [1, 17].includes(params.state.onOff)
        ? 'on'
        : 'off'
    }
  }

  // BRIGHTNESS
  if (params.state && hasProperty(params.state, 'brightness')) {
    // The models that count to 254 over AWS report on that scale too, so
    // their readings come back down to HomeKit's 0-100 (#1262). Everything
    // else already reports 0-100 (#1364).
    if (params.source === 'AWS') {
      data.brightness = awsBrightnessIsScaled(context)
        ? Math.round(params.state.brightness / 2.54)
        : params.state.brightness
    } else {
      data.brightness = params.state.brightness
    }
  }
  // Govee occasionally sends a value outside [0, 100] anyway
  if (hasProperty(data, 'brightness')) {
    data.brightness = Math.max(Math.min(data.brightness, 100), 0)
  }

  // COLOUR (RGB)
  if (params.state && hasProperty(params.state, 'color')) {
    data.rgb = params.state.color
  }

  // COLOUR TEMP (KELVIN)
  if (params.state && params.state.colorTemInKelvin) {
    data.kelvin = params.state.colorTemInKelvin
  }
  if (hasProperty(data, 'kelvin') && (data.kelvin < 2000 || data.kelvin > 7143)) {
    data.kelvinOutOfRange = data.kelvin > 9000
    data.kelvin = Math.max(Math.min(data.kelvin, 7143), 2000)
  }

  // MEAT THERMOMETER PROBES, decoded from its bluetooth broadcast (#1425)
  if (Array.isArray(params.probes)) {
    data.probes = params.probes
  }

  // BATTERY
  if (hasProperty(params, 'battery')) {
    data.battery = Math.min(Math.max(params.battery, 0), 100)
  }

  // LEAK DETECTED
  if (hasProperty(params, 'leakDetected')) {
    data.leakDetected = params.leakDetected
  } else if (params?.state && hasProperty(params.state, 'leakDetected')) {
    data.leakDetected = params.state.leakDetected
  }
  // FILTER LIFE
  if (params?.state && hasProperty(params.state, 'filterLife')) {
    data.filterLife = Number(params.state.filterLife)
  }

  // WATER TANK
  if (params?.state && hasProperty(params.state, 'waterShortage')) {
    data.waterShortage = params.state.waterShortage
  }

  // HDMI INPUT
  if (params?.state && hasProperty(params.state, 'hdmiSource')) {
    data.hdmiSource = params.state.hdmiSource
  }

  // PRESENCE
  if (params?.state && hasProperty(params.state, 'presenceDetected')) {
    data.presenceDetected = params.state.presenceDetected
  }

  // ONLINE
  // A leak sensor's online state comes from the HTTP device record, the same
  // gwonline/online pair the Govee app shows. The OpenAPI reported H5058s behind
  // a gateway as offline while the app showed them fine (#1421)
  if (platformConsts.models.sensorLeak.includes(context?.gvModel)) {
    if (params.source === 'HTTP' && typeof params.online === 'boolean') {
      data.online = params.online
    }
  } else if (params?.state && hasProperty(params.state, 'online')) {
    data.online = params.state.online
  }

  // CURRENT TEMPERATURE
  if (hasProperty(params, 'temperature')) {
    data.temperature = params.temperature

    // The HTTP value is always Celsius, so keep it as a reference for the OpenAPI value
    if (params.source === 'HTTP' && Number.isFinite(params.temperature)) {
      context.lastHttpTempCelsius = params.temperature / 100
    }
  } else if (params?.state?.sta && hasProperty(params.state.sta, 'curTem')) {
    data.temperature = params.state.sta.curTem
  }
  if (hasProperty(params, 'temperatureF')) {
    data.temperatureF = params.temperatureF
  }

  // SET TEMPERATURE
  if (params.state?.sta && hasProperty(params.state.sta, 'setTem')) {
    data.setTemperature = params.state.sta.setTem
  }

  // HUMIDITY
  if (hasProperty(params, 'humidity')) {
    data.humidity = params.humidity
  }

  // WORK MODE (OpenAPI)
  if (params.state?.workMode) {
    data.workMode = params.state.workMode
  }

  // TOGGLES (OpenAPI)
  if (params.state?.toggles) {
    data.toggles = params.state.toggles
  }

  // TARGET TEMPERATURE (OpenAPI)
  if (params.state?.targetTemperature) {
    data.targetTemperature = params.state.targetTemperature
  }

  // TARGET HUMIDITY (OpenAPI)
  if (params.state && hasProperty(params.state, 'targetHumidity')) {
    data.targetHumidity = params.state.targetHumidity
  }

  // SENSOR TEMPERATURE (OpenAPI property)
  if (params.state && hasProperty(params.state, 'sensorTemperature')) {
    const sensorTemp = Number(params.state.sensorTemperature)
    const unit = resolveOpenApiTempUnit(sensorTemp, context)
    if (unit === 'f') {
      data.temperature = Math.round((((sensorTemp - 32) * 5) / 9) * 100)
    } else if (unit === 'c') {
      data.temperature = Math.round(sensorTemp * 100)
    } else {
      // Unit unknown, so report nothing rather than a wrong reading
      data.temperatureUnitUnknown = true
    }
  }

  // SENSOR HUMIDITY (OpenAPI property)
  if (params.state && hasProperty(params.state, 'sensorHumidity')) {
    data.humidity = params.state.sensorHumidity * 100
  }

  // PM2.5 (OpenAPI property) - a µg/m³ amount, as the monitor's own screen shows
  if (params.state && hasProperty(params.state, 'airQuality')) {
    data.pm25 = Number(params.state.airQuality)
  }

  // COMMANDS (light scenes, modes)
  if (params.commands) {
    data.commands = params.commands
    data.baseCmd = 'none'
  } else if (params.op) {
    if (params.op.command) {
      data.commands = params.op.command
      data.baseCmd = 'op'
    } else if (params.op.mode && Array.isArray(params.op.value)) {
      data.commands = params.op.value
      data.baseCmd = 'opMode'
    } else if (params.op.opcode === 'mode' && Array.isArray(params.op.modeValue)) {
      data.commands = params.op.modeValue
      data.baseCmd = 'opCodeMode'
    }
  } else if (params.bulb) {
    data.commands = params.bulb
    data.baseCmd = 'bulb'
  } else if (params.data?.op === 'mode' && Array.isArray(params.data.value)) {
    data.commands = params.data.value
    data.baseCmd = 'opMode'
  }

  data.source = params.source
  return data
}

const WHITESPACE = /\s+/g

// Gateway sensors the app does not judge by the record flag. Its home card
// reads their probe statuses instead, and the flag can stay unread for months
// after the probes have dried (#1381)
const PROBE_STATUS_MODELS = ['H5059', 'H5830']

/**
 * Whether a leak sensor's cloud record says an alarm is waiting to be seen.
 *
 * The device record carries two signals. The warning message list is what the
 * sensor's own detail screen shows, and an unread "leakage alert" entry means
 * a leak nobody has dismissed yet. The record itself also carries the time of
 * the last alarm and whether it has been read - that pair is what the app's
 * home screen uses to decide whether to show a sensor as alarming, and it is
 * marked read only when the owner taps "Got it" on the alarm (#1356).
 *
 * The message list has been seen empty while a gateway-attached sensor was
 * actually sounding and its record said unread, so for those the record is
 * consulted as well. Sensors that talk to the cloud themselves keep to the
 * message list alone: the record flag was tried for them once and taken out
 * again, and there is no capture yet to say what it means on those models.
 * Nor does the app use it for the H5059 and H5830, which it judges by their
 * probes, so they keep to the message list too.
 *
 * @param {object} deviceData the record's lastDeviceData, with lastTime and read
 * @param {Array<{message: string, read: boolean}>} messages the warning messages
 * @param {object} [options]
 * @param {boolean} [options.behindGateway] whether the sensor reports via a gateway
 * @param {string} [options.model] the sensor's model, e.g. H5058
 * @returns {boolean} true if a leak alarm has not been acknowledged
 */
export function hasUnacknowledgedLeak(deviceData, messages, { behindGateway = false, model } = {}) {
  const lastTime = Number(deviceData?.lastTime) || 0
  if (lastTime <= 0) {
    return false
  }

  const unreadMessage = (Array.isArray(messages)
    ? messages
    : []).some(msg => (
    !msg.read
    && typeof msg.message === 'string'
    && msg.message.toLowerCase().replace(WHITESPACE, '').startsWith('leakagealert')
  ))
  if (unreadMessage) {
    return true
  }

  return behindGateway && !PROBE_STATUS_MODELS.includes(model) && deviceData.read === false
}

/**
 * Pull what the plugin needs out of one tap-to-run rule.
 *
 * The rule carries the full cloud message, including the account's MQTT topic,
 * so it must not be logged as it is - people paste debug logs into public
 * issues. This keeps only the command types for the debug line, plus the scene
 * codes a user can copy into their config. A malformed message is skipped
 * rather than throwing, and each side is read on its own.
 *
 * Govee's preset tap-to-runs (see `collectTapToRunRules`) leave `iotMsg` empty
 * and carry the cloud command in `effectCommand` instead, without the `msg`
 * wrapper, so that is read as a fallback.
 */
export function parseTapToRunRule(rule) {
  const parsed = {
    awsCmd: undefined,
    bleType: undefined,
    awsCode: undefined,
    bleCode: undefined,
  }

  try {
    let msg
    if (rule?.iotMsg) {
      msg = JSON.parse(rule.iotMsg)?.msg
    } else if (rule?.effectCommand) {
      msg = JSON.parse(rule.effectCommand)
    }
    parsed.awsCmd = msg?.cmd
    if (msg?.cmd === 'ptReal' && Array.isArray(msg.data?.command) && msg.data.command.every(item => typeof item === 'string')) {
      parsed.awsCode = msg.data.command.join(',')
    }
  } catch {
    // Ignore a malformed cloud message
  }

  try {
    const ble = rule?.blueMsg
      ? JSON.parse(rule.blueMsg)
      : undefined
    parsed.bleType = ble?.type
    if (ble?.type === 'scene') {
      parsed.bleCode = ble.modeCmd
    }
  } catch {
    // Ignore a malformed bluetooth message
  }

  return parsed
}

/**
 * List every device rule in one tap-to-run, whichever format Govee used.
 *
 * Tap-to-runs a user builds come as `iotRules`, one entry per device with a
 * list of rules. Govee's preset ones (eg. 'Get Home', 'Party') come as
 * `execRules` instead, each action holding a list of devices with one rule
 * each. Both are flattened to `{ deviceId, deviceName, sku, rule, isPreset }`.
 */
export function collectTapToRunRules(oneClick) {
  const rules = []

  for (const iotRule of Array.isArray(oneClick?.iotRules)
    ? oneClick.iotRules
    : []) {
    for (const rule of Array.isArray(iotRule?.rule)
      ? iotRule.rule
      : []) {
      rules.push({
        deviceId: iotRule.deviceObj?.device,
        deviceName: iotRule.deviceObj?.name,
        sku: iotRule.deviceObj?.sku,
        rule,
        isPreset: false,
      })
    }
  }

  for (const execRule of Array.isArray(oneClick?.execRules)
    ? oneClick.execRules
    : []) {
    for (const device of Array.isArray(execRule?.devices)
      ? execRule.devices
      : []) {
      if (device?.rule) {
        rules.push({
          deviceId: device.device,
          deviceName: device.deviceName,
          sku: device.sku,
          rule: device.rule,
          isPreset: true,
        })
      }
    }
  }

  return rules
}
