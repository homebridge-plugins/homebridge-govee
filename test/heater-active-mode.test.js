import { describe, expect, it } from 'vitest'

import deviceHeater2 from '../lib/device/heater2.js'
import { generateCodeFromHexValues } from '../lib/utils/functions.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * An H713C answers a status check with three mode messages together: which mode
 * is active, the saved heat level and the saved auto setting. Each saved
 * setting was read as the mode in use, so the mode went to high and back to
 * auto on every check, once a minute (#1440).
 */

// A status message with its checksum, as the heater makes it
const frame = (...bytes) => generateCodeFromHexValues([0xAA, 0x05, ...bytes])

// The three messages from the report, an H713C on auto at 60°F
const ACTIVE_AUTO = 'qgUAAwGXcAAAAAAAAAAAAAAAAEo='
const SAVED_HIGH = 'qgUBAwAAAAAAAAAAAAAAAAAAAK0='
const SAVED_AUTO = 'qgUDAJdwAAAAAAAAAAAAAAAAAEs='

// The three messages from the same owner's next report, with the heater on low.
// The saved auto setting has a 01 here that it does not have on auto
const ACTIVE_LEVEL = 'qgUAAQEAAAAAAAAAAAAAAAAAAK8='
const SAVED_LOW = 'qgUBAQAAAAAAAAAAAAAAAAAAAK8='
const SAVED_AUTO_ON_LOW = 'qgUDAZdwAAAAAAAAAAAAAAAAAEo='

// The same kind of message for the other modes. No owner has sent these yet, so
// they follow the numbers the modes have in their own messages
const ACTIVE_FAN = frame(0x00, 0x09)
const SAVED_FAN = frame(0x09)
const ACTIVE_UNKNOWN = frame(0x00, 0x07)

function buildHeater(model = 'H713C') {
  const accessory = makeAccessory(model, { gvDeviceId: `${model}-${Math.random()}` })
  const control = new deviceHeater2(makePlatform(), accessory)
  const report = (commands, extra = {}) => control.externalUpdate({
    source: 'AWS',
    state: 'on',
    commands,
    ...extra,
  })
  const modesLogged = () => accessory.log.messages().filter(message => message.startsWith('current mode'))
  const fan = () => ({
    on: control.fanService.getCharacteristic('On').value,
    speed: control.fanService.getCharacteristic('RotationSpeed').value,
  })
  return {
    accessory,
    control,
    fan,
    modesLogged,
    report,
  }
}

describe('a heater that says which mode is active', () => {
  it('makes the same messages as the heater', () => {
    // Keeps the made up messages honest
    expect(frame(0x00, 0x03, 0x01, 0x97, 0x70)).toBe(ACTIVE_AUTO)
    expect(frame(0x01, 0x03)).toBe(SAVED_HIGH)
    expect(frame(0x03, 0x00, 0x97, 0x70)).toBe(SAVED_AUTO)
    expect(frame(0x00, 0x01, 0x01)).toBe(ACTIVE_LEVEL)
    expect(frame(0x01, 0x01)).toBe(SAVED_LOW)
    expect(frame(0x03, 0x01, 0x97, 0x70)).toBe(SAVED_AUTO_ON_LOW)
  })

  it('stays on auto, and says so once, however often it is checked', () => {
    const { control, fan, modesLogged, report } = buildHeater()
    control.cacheMode = 'low'

    report([ACTIVE_AUTO, SAVED_HIGH, SAVED_AUTO])
    report([ACTIVE_AUTO, SAVED_HIGH, SAVED_AUTO])
    report([ACTIVE_AUTO, SAVED_HIGH, SAVED_AUTO])

    expect(modesLogged()).toEqual(['current mode [auto]'])
    expect(control.cacheMode).toBe('auto')
    expect(fan()).toEqual({ on: false, speed: 0 })
  })

  it('shows low while the heater is on low, and says so once', () => {
    const { control, fan, modesLogged, report } = buildHeater()

    report([ACTIVE_LEVEL, SAVED_LOW, SAVED_AUTO_ON_LOW])
    report([ACTIVE_LEVEL, SAVED_LOW, SAVED_AUTO_ON_LOW])

    expect(modesLogged()).toEqual(['current mode [low]'])
    expect(control.cacheMode).toBe('low')
    expect(fan()).toEqual({ on: true, speed: 50 })
  })

  it('shows fan only while that is active', () => {
    const { fan, modesLogged, report } = buildHeater()

    report([ACTIVE_FAN, SAVED_HIGH, SAVED_AUTO])

    expect(modesLogged()).toEqual(['current mode [fan-only]'])
    expect(fan()).toEqual({ on: true, speed: 25 })
  })

  it('does not take a saved fan setting for the mode in use', () => {
    const { control, report } = buildHeater()

    report([
      ACTIVE_LEVEL,
      SAVED_LOW,
      SAVED_AUTO_ON_LOW,
      SAVED_FAN,
    ])

    expect(control.cacheMode).toBe('low')
  })

  it.each([
    [
      'active mode last',
      [SAVED_AUTO_ON_LOW, SAVED_LOW, ACTIVE_LEVEL],
      'low',
    ],
    [
      'active mode in the middle',
      [SAVED_HIGH, ACTIVE_AUTO, SAVED_AUTO],
      'auto',
    ],
    [
      'level last',
      [ACTIVE_AUTO, SAVED_AUTO, SAVED_HIGH],
      'auto',
    ],
  ])('reads the messages in any order: %s', (_name, commands, mode) => {
    const { modesLogged, control, report } = buildHeater()
    control.cacheMode = 'medium'

    report(commands)

    expect(control.cacheMode).toBe(mode)
    expect(modesLogged()).toEqual([`current mode [${mode}]`])
  })

  it('goes to auto when only the active mode is sent', () => {
    const { control, fan, report } = buildHeater()
    report([SAVED_HIGH])

    report([ACTIVE_AUTO])

    expect(control.cacheMode).toBe('auto')
    expect(fan().on).toBe(false)
  })

  it('keeps the mode it had when the active one is not known, and reports the message', () => {
    const { accessory, control, modesLogged, report } = buildHeater()
    control.cacheMode = 'low'
    control.cacheSpeed = 50

    report([ACTIVE_UNKNOWN, SAVED_HIGH, SAVED_AUTO])

    expect(control.cacheMode).toBe('low')
    expect(modesLogged()).toEqual([])
    expect(accessory.logDebug.messages().some(message => message.includes('aa050007'))).toBe(true)
  })

  it('does not ask for a report of the active mode message itself', () => {
    const { accessory, report } = buildHeater()
    const before = accessory.logDebug.messages()

    report([ACTIVE_AUTO, SAVED_HIGH, SAVED_AUTO])
    report([ACTIVE_LEVEL, SAVED_LOW, SAVED_AUTO_ON_LOW])

    expect(accessory.logDebug.messages()).toEqual(before)
  })

  it('reads a new target temperature without leaving the level it runs at', () => {
    const { control, fan, modesLogged, report } = buildHeater()
    report([ACTIVE_LEVEL, SAVED_LOW, SAVED_AUTO_ON_LOW])

    report([ACTIVE_LEVEL, SAVED_LOW, SAVED_AUTO_ON_LOW], { setTemperature: 7700 })

    expect(control.cacheTarg).toBe(25)
    expect(fan()).toEqual({ on: true, speed: 50 })
    expect(modesLogged()).toEqual(['current mode [low]'])
  })
})

describe('a heater that only sends the mode it is in', () => {
  // As an H7132 (#398) and an H7131 (#1408) do
  it('follows each message on its own', () => {
    const { control, modesLogged, report } = buildHeater('H7132')
    control.cacheMode = 'low'

    report([SAVED_HIGH])
    report([SAVED_AUTO])
    report([SAVED_FAN])

    expect(modesLogged()).toEqual(['current mode [high]', 'current mode [auto]', 'current mode [fan-only]'])
  })

  it('still takes a new target temperature as being on auto', () => {
    const { control, report } = buildHeater('H7132')
    report([SAVED_HIGH])

    report([], { setTemperature: 7700 })

    expect(control.cacheMode).toBe('auto')
  })

  it('does not remember the active mode from an earlier report', () => {
    const { control, report } = buildHeater()
    report([ACTIVE_AUTO, SAVED_HIGH, SAVED_AUTO])

    report([SAVED_HIGH])

    expect(control.cacheMode).toBe('high')
  })
})
