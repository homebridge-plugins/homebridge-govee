import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { decodeH519xValues, decodeH5198Values, decodeProbeBroadcast } from './decode.js'
import { probeBroadcastModel } from './validation.js'

/**
 * The H5191, H5192, H5194, H5196, H5198 and H5199 meat thermometers' bluetooth
 * broadcasts (#1425). These build a broadcast byte by byte from each layout and
 * check it decodes to what was put in.
 */

function temp(value) {
  if (value === null) {
    return [0xFF, 0xFF]
  }
  if (value === 'fault') {
    return [0xFF, 0xF6]
  }
  const buffer = Buffer.alloc(2)
  buffer.writeInt16BE(Math.round(value * 100))
  return [...buffer]
}

// One probe per broadcast: H5191, H5192, H5194, H5196, H5199
function buildSingle({ battery = 80, fahrenheit = false, flags = 0b0100, food = 0, air = 0 } = {}) {
  const bytes = [
    0xA6,
    0xB4,
    0xF7,
    0x01,
    0x00,
    0x01,
    0x01,
    (fahrenheit ? 0x80 : 0) | battery,
    0x64,
    flags,
    ...temp(food),
    0xFF,
    0xFF,
    0xFF,
    0xFF,
    ...temp(air),
    0xFF,
    0xFF,
    0xFF,
    0xFF,
  ]
  return Buffer.from(bytes).toString('hex')
}

// Two probes per broadcast: H5198
function buildH5198({ header = 1, battery = 70, pair = 1, flags = 0, first = 0, second = 0 } = {}) {
  const bytes = [
    0x37,
    0x21,
    0x88,
    header,
    0x00,
    0x01,
    0x01,
    battery,
    (flags & 0xF0) | pair,
    0x00,
    ...temp(first),
    0xFF,
    0xFF,
    0xFF,
    0xFF,
    ...temp(second),
    0xFF,
    0xFF,
    0xFF,
    0xFF,
  ]
  return Buffer.from(bytes).toString('hex')
}

describe('the one-probe-per-broadcast thermometers (#1425)', () => {
  it('reads the food temperature, the probe and the base unit battery', () => {
    const hex = buildSingle({
      battery: 64,
      flags: 0b0100,
      food: 58.25,
      air: 110,
    })

    expect(hex).toHaveLength(44)
    expect(decodeH519xValues(hex, 'H5191')).toEqual({
      battery: 64,
      probes: [
        {
          probe: 1,
          connected: true,
          alarm: false,
          tempInC: 58.25,
        },
      ],
    })
  })

  it('reads the second probe from its own bit', () => {
    const { probes } = decodeH519xValues(buildSingle({ flags: 0b1110, food: 40 }), 'H5192')

    expect(probes).toEqual([
      {
        probe: 2,
        connected: true,
        alarm: true,
        tempInC: 40,
      },
    ])
  })

  it('reads probes 3 and 4 on the h5194 from its extra bit', () => {
    expect(decodeH519xValues(buildSingle({ flags: 0b10000100 }), 'H5194').probes[0].probe).toBe(3)
    expect(decodeH519xValues(buildSingle({ flags: 0b10001100 }), 'H5194').probes[0].probe).toBe(4)
  })

  it('ignores that bit on a model with only two probes', () => {
    expect(decodeH519xValues(buildSingle({ flags: 0b10001100 }), 'H5199').probes[0].probe).toBe(2)
  })

  it('reads a probe that is not plugged in', () => {
    expect(decodeH519xValues(buildSingle({ flags: 0b0000, food: null }), 'H5196').probes[0]).toEqual({
      probe: 1,
      connected: false,
      alarm: false,
      tempInC: null,
    })
  })

  it('gives no temperature for a probe fault', () => {
    expect(decodeH519xValues(buildSingle({ food: 'fault' }), 'H5191').probes[0].tempInC).toBeNull()
  })

  it('reads the battery without the fahrenheit flag, and as full while charging', () => {
    expect(decodeH519xValues(buildSingle({ fahrenheit: true, battery: 33 }), 'H5191').battery).toBe(33)
    expect(decodeH519xValues(buildSingle({ battery: 101 }), 'H5191').battery).toBe(100)
  })

  it('reads a temperature below zero', () => {
    expect(decodeH519xValues(buildSingle({ food: -18.5 }), 'H5191').probes[0].tempInC).toBe(-18.5)
  })
})

describe('the h5198, two probes per broadcast (#1425)', () => {
  it('reads both probes of the first pair', () => {
    const hex = buildH5198({
      pair: 1,
      flags: 0b11010000,
      first: 71.5,
      second: 22,
    })

    expect(decodeH5198Values(hex)).toEqual({
      battery: 70,
      probes: [
        {
          probe: 1,
          connected: true,
          alarm: true,
          tempInC: 71.5,
        },
        {
          probe: 2,
          connected: true,
          alarm: false,
          tempInC: 22,
        },
      ],
    })
  })

  it('numbers the second pair as probes 3 and 4', () => {
    const { probes } = decodeH5198Values(buildH5198({ pair: 2, flags: 0b01000000 }))

    expect(probes.map(p => [p.probe, p.connected])).toEqual([
      [3, true],
      [4, false],
    ])
  })

  it('gives nothing for a pair number it does not have', () => {
    expect(decodeH5198Values(buildH5198({ pair: 3 })).probes).toEqual([])
  })

  it('gives nothing when the header says the rest is not a reading', () => {
    expect(decodeH5198Values(buildH5198({ header: 0x40 })).probes).toEqual([])
  })
})

describe('recognising a probe thermometer by its name (#1425)', () => {
  const hex = buildSingle()

  it.each([
    ['GVH5191_A6B4F7', 'H5191'],
    ['GVH5192_A6B4F7', 'H5192'],
    ['GVH5194_A6B4F7', 'H5194'],
    ['GVH5196_A6B4F7', 'H5196'],
    ['GVH5198_372188', 'H5198'],
    ['GVH5199_A6B4F7', 'H5199'],
    ['GVH5610_A6B4F7', 'H5610'],
  ])('knows %s as the %s', (name, model) => {
    expect(probeBroadcastModel(hex, name)).toBe(model)
  })

  it('does not take a model whose readings are not known', () => {
    expect(probeBroadcastModel(hex, 'GVH5185_323384')).toBeNull()
  })

  it('does not take a broadcast of another length', () => {
    expect(probeBroadcastModel(hex.slice(2), 'GVH5191_A6B4F7')).toBeNull()
  })

  it('sends each model to its own decoder', () => {
    expect(decodeProbeBroadcast('H5191', hex).probes).toHaveLength(1)
    expect(decodeProbeBroadcast('H5198', buildH5198()).probes).toHaveLength(2)
  })
})
