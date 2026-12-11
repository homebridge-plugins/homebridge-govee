import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { decodeH5610Values } from './decode.js'
import { parseDeviceUpdate } from './response-parser.js'
import { probeBroadcastModel } from './validation.js'

/**
 * The H5610 meat thermometer's bluetooth broadcast (#1425). These build a
 * broadcast byte by byte from its layout and check it decodes to what was put
 * in.
 */

function temp(value) {
  if (value === null) {
    return [0xFF, 0xFF]
  }
  const buffer = Buffer.alloc(2)
  buffer.writeInt16BE(Math.round(value * 100))
  return [...buffer]
}

function buildH5610({
  header = 1,
  fahrenheit = false,
  battery = 80,
  pair = 0,
  connected = 0b000011,
  alarms = 0,
  first = 0,
  second = 0,
} = {}) {
  const bytes = [
    0x01,
    0x00,
    0x00,
    header,
    0x00,
    0x01,
    0x02,
    (fahrenheit ? 0x80 : 0) | battery,
    (pair << 6) | connected,
    alarms,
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

describe('decoding the h5610 broadcast (#1425)', () => {
  it('reads both probes of the first pair, and the base unit battery', () => {
    const hex = buildH5610({ battery: 72, first: 63.5, second: 21.25 })

    expect(hex).toHaveLength(44)
    expect(decodeH5610Values(hex)).toEqual({
      battery: 72,
      probes: [
        {
          probe: 1,
          connected: true,
          alarm: false,
          tempInC: 63.5,
        },
        {
          probe: 2,
          connected: true,
          alarm: false,
          tempInC: 21.25,
        },
      ],
    })
  })

  it('reads the battery without the fahrenheit flag in the same byte', () => {
    expect(decodeH5610Values(buildH5610({ fahrenheit: true, battery: 55 })).battery).toBe(55)
  })

  it('numbers the probes by the pair the broadcast says it carries', () => {
    const { probes } = decodeH5610Values(buildH5610({
      pair: 2,
      connected: 0b110000,
      first: 30,
      second: 40,
    }))

    expect(probes.map(p => p.probe)).toEqual([5, 6])
    expect(probes.every(p => p.connected)).toBe(true)
  })

  it('reads which probes are plugged in and alarming from their own bits', () => {
    const { probes } = decodeH5610Values(buildH5610({ pair: 1, connected: 0b000100, alarms: 0b001000 }))

    expect(probes).toEqual([
      {
        probe: 3,
        connected: true,
        alarm: false,
        tempInC: 0,
      },
      {
        probe: 4,
        connected: false,
        alarm: true,
        tempInC: 0,
      },
    ])
  })

  it('reads a temperature below zero', () => {
    expect(decodeH5610Values(buildH5610({ first: -12.5 })).probes[0].tempInC).toBe(-12.5)
  })

  it('reads a temperature well past what a room thermometer would see', () => {
    expect(decodeH5610Values(buildH5610({ first: 287.4 })).probes[0].tempInC).toBe(287.4)
  })

  it('gives no temperature for a probe with no reading', () => {
    expect(decodeH5610Values(buildH5610({ first: null })).probes[0].tempInC).toBeNull()
  })

  it('gives nothing for a pair number the app ignores', () => {
    expect(decodeH5610Values(buildH5610({ pair: 3 })).probes).toEqual([])
  })

  it('gives nothing when the header says the rest is not a reading', () => {
    expect(decodeH5610Values(buildH5610({ header: 0 })).probes).toEqual([])
  })

  it('treats a header byte of 80 or more as not a reading, as it is read signed', () => {
    expect(decodeH5610Values(buildH5610({ header: 0x81 })).probes).toEqual([])
  })

  it('refuses a broadcast of the wrong length', () => {
    expect(() => decodeH5610Values('0100')).toThrow()
  })
})

describe('recognising the h5610 broadcast (#1425)', () => {
  const hex = buildH5610({ first: 50 })

  it('knows it by its name', () => {
    expect(probeBroadcastModel(hex, 'GVH5610_1A2B')).toBe('H5610')
  })

  it('does not take another device\'s broadcast of the same length', () => {
    expect(probeBroadcastModel(hex, 'GVH5179_1A2B')).toBeNull()
    expect(probeBroadcastModel(hex, undefined)).toBeNull()
  })
})

describe('passing the h5610 probes on to its handler (#1425)', () => {
  it('keeps the probes and the battery from the bluetooth reading', () => {
    const probes = [
      {
        probe: 1,
        connected: true,
        alarm: false,
        tempInC: 50,
      },
    ]

    const data = parseDeviceUpdate({ probes, battery: 60, source: 'BLE' }, { gvModel: 'H5610' })

    expect(data.probes).toEqual(probes)
    expect(data.battery).toBe(60)
  })
})
