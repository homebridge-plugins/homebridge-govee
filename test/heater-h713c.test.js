import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import deviceTypes from '../lib/device/index.js'
import GoveePlatform from '../lib/platform.js'
import { buildCommand } from '../lib/utils/command-builder.js'
import { deviceIdFor, makePlatform } from './harness.js'

/**
 * The H713C heater, on the handler that reads its mode messages the right way.
 *
 * With the H7130 its saved level (0501) was read as low and its saved auto
 * setting (0503) as high, so the log said low and then high once a minute while
 * nothing changed (#1440).
 */
function buildH713C(deviceConf = {}) {
  const sent = []
  const instance = new GoveePlatform()
  const device = {
    device: deviceIdFor('H713C'),
    deviceName: 'H713C',
    model: 'H713C',
  }
  Object.assign(instance, makePlatform({
    deviceConf: { [device.device]: deviceConf },
    sendDeviceUpdate: async (_accessory, params) => sent.push(params),
  }))
  instance.initialiseDevice(device)
  const accessory = instance.accessories.get(instance.api.hap.uuid.generate(device.device))
  const logged = []
  accessory.log = message => logged.push(message)
  return { accessory, logged, sent }
}

// What the heater answers to each status check, on auto at 60°F
const STATUS = [
  'qgUAAwGXcAAAAAAAAAAAAAAAAEo=',
  'qgUBAwAAAAAAAAAAAAAAAAAAAK0=',
  'qgUDAJdwAAAAAAAAAAAAAAAAAEs=',
]

describe('the H713C heater', () => {
  it.each([
    [{}],
    [
      { tempReporting: true },
    ],
    [
      { tempReporting: false },
    ],
  ])('is set up on the heater2 handler with the settings %j', (deviceConf) => {
    const { accessory } = buildH713C(deviceConf)

    expect(accessory.control).toBeInstanceOf(deviceTypes.deviceHeater2)
  })

  it('logs nothing more while it stays the same', () => {
    const { accessory, logged } = buildH713C({ tempReporting: true })
    const check = () => accessory.control.externalUpdate({
      source: 'AWS',
      state: 'on',
      commands: STATUS,
    })
    check()
    logged.length = 0

    check()
    check()

    expect(logged).toEqual([])
  })

  it('switches power with a command AWS sends as multiSync', async () => {
    const { accessory, sent } = buildH713C()
    accessory.control.cacheState = 'on'

    await accessory.control.internalStateUpdate(0)

    expect(sent).toHaveLength(1)
    expect(buildCommand(sent[0]).awsParams.cmd).toBe('multiSync')
  })

  it('asks for a target temperature with the values the heater itself reports', async () => {
    const { accessory, sent } = buildH713C()
    accessory.control.cacheMode = 'auto'
    accessory.control.cacheTarg = 20

    // 60°F is 16°C to the nearest degree
    await accessory.control.internalTempUpdate(16)

    // 33 05 [03 01 97 70] against aa 05 00 [03 01 97 70]
    const command = Buffer.from(sent[0].value, 'base64')
    const reported = Buffer.from(STATUS[0], 'base64')
    expect(command.subarray(2, 6)).toEqual(reported.subarray(3, 7))
  })
})
