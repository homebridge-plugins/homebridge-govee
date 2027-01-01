/*
  How a device names its modes over the official api.

  A mode is a pair of numbers, and models differ in which of the two carries the
  level. An H7131 heater's low is gearMode 1 with a level of 1, while an H7121
  purifier's low is a mode of its own with no level at all. So the numbers are
  looked up by name in the list the device itself gave, and a handler's own
  numbers are only used where that list does not name the mode.
*/
const CAPABILITY_TYPE = 'devices.capabilities.work_mode'

// "Auto mode", "Small Nugget" and "gearMode" all come from real devices, so a
// name is matched on a whole word of it. "FanSpeed" is not "Fan"
function hasWord(name, word) {
  return String(name ?? '').toLowerCase().split(/[^a-z]+/).includes(word)
}

function fieldOptions(accessory, fieldName) {
  const fields = accessory.context.openApiCapabilities?.workMode?.parameters?.fields
  const options = Array.isArray(fields)
    ? fields.find(field => field?.fieldName === fieldName)?.options
    : undefined
  return Array.isArray(options)
    ? options
    : []
}

function findMode(accessory, name, fallback) {
  const modes = fieldOptions(accessory, 'workMode')
  const levels = fieldOptions(accessory, 'modeValue')

  // A mode of its own. The level says nothing here, so any level read back is it
  const mode = modes.find(option => hasWord(option.name, name))
  if (mode) {
    const modeValue = levels.find(option => option.name === mode.name)?.defaultValue ?? 0
    return { workMode: mode.value, modeValue, anyLevel: true }
  }

  // A level inside another mode
  for (const { name: modeName, options } of levels) {
    const level = Array.isArray(options) && options.find(option => hasWord(option.name, name))
    const parent = modes.find(option => option.name === modeName)
    if (level && parent) {
      return { workMode: parent.value, modeValue: level.value }
    }
  }

  // No list at all, or a list whose levels have numbers and no names. A named
  // list without this mode is an answer: the api would take the command, say it
  // worked and do nothing, or set another mode that has this number
  const parent = modes.find(option => option.value === fallback?.workMode)
  const siblings = parent && levels.find(option => option.name === parent.name)?.options
  const unnamed = Array.isArray(siblings)
    && siblings.some(option => !option.name && option.value === fallback.modeValue)
  return !modes.length || unnamed
    ? fallback
    : undefined
}

/** The mode with this name as `{ workMode, modeValue }`, or undefined. */
export function getWorkMode(accessory, name, fallback) {
  const found = findMode(accessory, name, fallback)
  return found && { workMode: found.workMode, modeValue: found.modeValue }
}

/**
 * The numbers of the modes of its own that the device lists, by these names, or
 * undefined when it gave no list. A level with such a name does not count, like
 * the lowest speed of a purifier, which can be called "Sleep".
 */
export function listedModes(accessory, names) {
  const modes = fieldOptions(accessory, 'workMode')
  return modes.length
    ? Object.fromEntries(names
        .map(name => [name, modes.find(option => hasWord(option.name, name))?.value])
        .filter(([, value]) => value !== undefined))
    : undefined
}

/** The `openApi` part of a command that sets this mode, or undefined. */
export function workModeCommand(accessory, value) {
  return value && accessory.context.openApiCapabilities?.workMode
    ? { instance: 'workMode', capabilityType: CAPABILITY_TYPE, value }
    : undefined
}

/**
 * Which of these modes the device reports, or undefined when it is none of them.
 * `modes` holds the handler's own numbers by name, as used for sending.
 */
export function readWorkMode(accessory, reported, modes) {
  return Object.keys(modes).find((name) => {
    const mode = findMode(accessory, name, modes[name])
    return mode
      && mode.workMode === reported.workMode
      && (mode.anyLevel || mode.modeValue === (reported.modeValue ?? 0))
  })
}
