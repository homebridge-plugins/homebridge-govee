import { describe, expect, it } from 'vitest'

import deviceHeater2 from '../lib/device/heater2.js'
import platformConsts from '../lib/utils/constants.js'
import { generateCodeFromHexValues } from '../lib/utils/functions.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * The night light tile of the heater2 models. An owner of an H713C confirmed
 * that it has no night light, and that the tile did nothing (#1440). Every other
 * model keeps the tile, as nobody has confirmed the same for those.
 */
function buildHeater(model, { context = {}, deviceConf = {}, savedLight = false } = {}) {
  const accessory = makeAccessory(model, context)
  if (savedLight) {
    accessory.addService('Lightbulb')
  }
  const platform = makePlatform({
    deviceConf: { [accessory.context.gvDeviceId]: deviceConf },
  })
  const control = new deviceHeater2(platform, accessory)
  return { accessory, control }
}

// Night light on at 50%, and then red
const LIGHT_STATUS = [
  generateCodeFromHexValues([0xAA, 0x1B, 0x01, 0x01, 0x32]),
  generateCodeFromHexValues([
    0xAA,
    0x1B,
    0x05,
    0x0D,
    0xFF,
    0x00,
    0x00,
  ]),
]

const reportLight = control => control.externalUpdate({ source: 'AWS', commands: LIGHT_STATUS })

const OTHER_MODELS = platformConsts.models.heater2.filter(model => model !== 'H713C')

describe('the H713C, which has no night light', () => {
  it('gets no light tile', () => {
    const { accessory } = buildHeater('H713C')

    expect(accessory.getService('Lightbulb')).toBeUndefined()
  })

  it('loses the light tile it had from the beta', () => {
    const { accessory } = buildHeater('H713C', { savedLight: true })

    expect(accessory.getService('Lightbulb')).toBeUndefined()
  })

  it('gets no light tile when the official api lists a night light', () => {
    const { accessory } = buildHeater('H713C', {
      context: {
        openApiCapabilities: { nightlightToggle: {} },
      },
    })

    expect(accessory.getService('Lightbulb')).toBeUndefined()
  })

  it('ignores a status message about a light', () => {
    const { accessory, control } = buildHeater('H713C')

    expect(() => reportLight(control)).not.toThrow()
    expect(accessory.log.messages()).toEqual([])
    expect(accessory.getService('Lightbulb')).toBeUndefined()
  })

  it('still reads the messages that come after one about a light', () => {
    const { control } = buildHeater('H713C')

    // The heater on low, as in the report
    control.externalUpdate({
      source: 'AWS',
      commands: [
        ...LIGHT_STATUS,
        'qgUAAQEAAAAAAAAAAAAAAAAAAK8=',
        'qgUBAQAAAAAAAAAAAAAAAAAAAK8=',
      ],
    })

    expect(control.cacheMode).toBe('low')
  })

  it('keeps its swing and child lock', () => {
    const { control } = buildHeater('H713C')

    expect(control.service.getCharacteristic('SwingMode').setHandler).toBeTypeOf('function')
    expect(control.service.getCharacteristic('LockPhysicalControls').setHandler).toBeTypeOf('function')
  })
})

describe.each(OTHER_MODELS)('the %s, which keeps its night light tile', (model) => {
  it.each([
    ['without the official api', {}],
    [
      'when the official api lists no light',
      {
        openApiCapabilities: { powerSwitch: {}, workMode: {} },
      },
    ],
  ])('has a light tile that follows the heater %s', (_name, context) => {
    const { accessory, control } = buildHeater(model, { context })
    const light = accessory.getService('Lightbulb')

    reportLight(control)

    expect(light.getCharacteristic('On').value).toBe(true)
    expect(light.getCharacteristic('Brightness').value).toBe(50)
    expect(light.getCharacteristic('Saturation').value).toBe(100)
    ;[
      'On',
      'Brightness',
      'Hue',
      'Saturation',
    ].forEach((name) => {
      expect(light.getCharacteristic(name).setHandler).toBeTypeOf('function')
    })
  })
})

describe('the hideLight setting on a heater', () => {
  // The settings page only has it for fans, but it is read for any device
  it('takes the light tile away, and nothing fails without it', () => {
    const { accessory, control } = buildHeater('H7131', {
      deviceConf: { hideLight: true },
      savedLight: true,
    })

    expect(() => reportLight(control)).not.toThrow()
    expect(accessory.getService('Lightbulb')).toBeUndefined()
  })
})
