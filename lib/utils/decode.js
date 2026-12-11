import { Buffer } from 'node:buffer'

import { isHt5074, isHt5075, isHt5101, isHt5179 } from './validation.js'

export function decodeH5074Values(streamUpdate) {
  if (streamUpdate.length < 16) {
    throw new Error(`H5074 stream too short: ${streamUpdate.length} chars (need 16)`)
  }
  // inspired by https://github.com/Home-Is-Where-You-Hang-Your-Hack/sensor.goveetemp_bt_hci/blob/master/custom_components/govee_ble_hci/govee_advertisement.py#L116
  const temp_lsb = streamUpdate.substring(8, 10) + streamUpdate.substring(6, 8)
  const hum_lsb = streamUpdate.substring(12, 14) + streamUpdate.substring(10, 12)

  const tempInC = twos_complement(Number.parseInt(temp_lsb, 16)) / 100
  const tempInF = (tempInC * 9) / 5 + 32
  const humidity = Number.parseInt(hum_lsb, 16) / 100

  const battery = Number.parseInt(streamUpdate.substring(14, 16), 16)

  return {
    battery,
    humidity,
    tempInC,
    tempInF,
  }
}

export function decodeH5075Values(streamUpdate) {
  if (streamUpdate.length < 14) {
    throw new Error(`H5075 stream too short: ${streamUpdate.length} chars (need 14)`)
  }

  let encodedData = Number.parseInt(streamUpdate.substring(6, 12), 16)

  let tempIsNegative = false
  if (encodedData & 0x800000) {
    tempIsNegative = true
    encodedData = encodedData ^ 0x800000
  }

  const battery = Number.parseInt(streamUpdate.substring(12, 14), 16)
  let tempInC = encodedData / 10000
  if (tempIsNegative) {
    tempInC = 0 - tempInC
  }
  const tempInF = (tempInC * 9) / 5 + 32
  const humidity = (encodedData % 1000) / 10

  return {
    battery,
    humidity,
    tempInC,
    tempInF,
  }
}

export function decodeH5101Values(streamUpdate) {
  if (streamUpdate.length < 16) {
    throw new Error(`H5101 stream too short: ${streamUpdate.length} chars (need 16)`)
  }
  let encodedData = Number.parseInt(streamUpdate.substring(8, 14), 16)

  let tempIsNegative = false
  if (encodedData & 0x800000) {
    tempIsNegative = true
    encodedData = encodedData ^ 0x800000
  }

  const battery = Number.parseInt(streamUpdate.substring(14, 16), 16)
  let tempInC = encodedData / 10000
  if (tempIsNegative) {
    tempInC = 0 - tempInC
  }
  const tempInF = (tempInC * 9) / 5 + 32
  const humidity = (encodedData % 1000) / 10

  return {
    battery,
    humidity,
    tempInC,
    tempInF,
  }
}

export function decodeH5179Values(streamUpdate) {
  if (streamUpdate.length < 22) {
    throw new Error(`H5179 stream too short: ${streamUpdate.length} chars (need 22)`)
  }

  // Temperature and humidity are each a little-endian pair, so the high byte is
  // read before the low one. They must not share a byte: the temperature pair
  // is bytes 6 and 7, the humidity pair bytes 8 and 9, and the battery byte 10.
  const temp_lsb = streamUpdate.substring(14, 16) + streamUpdate.substring(12, 14)
  const hum_lsb = streamUpdate.substring(18, 20) + streamUpdate.substring(16, 18)

  const tempInC = twos_complement(Number.parseInt(temp_lsb, 16)) / 100
  const tempInF = (tempInC * 9) / 5 + 32
  const humidity = Number.parseInt(hum_lsb, 16) / 100

  const battery = Number.parseInt(streamUpdate.substring(20, 22), 16)

  return {
    battery,
    humidity,
    tempInC,
    tempInF,
  }
}

/**
 * The H5610 meat thermometer (#1425). Up to six probes, sent two at a time: each
 * broadcast says which pair it carries, and the next one moves on to the next
 * pair. The layout is the Govee app's own broadcast parser for this model.
 *
 * Manufacturer data is 22 bytes. The first four are a header, and the fourth
 * must be at least 1 for the rest to mean anything. Then, from byte 4:
 *  - 0-1 protocol type, 2 protocol code
 *  - 3   bit 7 the display unit is fahrenheit, bits 0-6 the base unit's battery
 *  - 4   bits 7-6 which pair (0 = probes 1+2, 1 = 3+4, 2 = 5+6), bits 0-5 a
 *        probe is plugged in (bit 0 = probe 1)
 *  - 5   bits 0-5 a probe's alarm is going off
 *  - 6-11  the first probe of the pair: now, alarm high, alarm low
 *  - 12-17 the second probe, the same way
 * A temperature is a signed big-endian pair in hundredths of a degree celsius,
 * and ff ff means the probe has no reading.
 */
export function decodeH5610Values(streamUpdate) {
  if (streamUpdate.length !== 44) {
    throw new Error(`H5610 stream is ${streamUpdate.length} chars (need 44)`)
  }
  const bytes = Buffer.from(streamUpdate, 'hex')
  if (bytes[3] < 1) {
    return { probes: [] }
  }
  const v = bytes.subarray(4)
  const battery = v[3] & 0x7F
  const pair = (v[4] >> 6) & 0x03
  if (pair > 2) {
    return { battery, probes: [] }
  }
  const temperature = (offset) => {
    if (v[offset] === 0xFF && v[offset + 1] === 0xFF) {
      return null
    }
    return v.readInt16BE(offset) / 100
  }
  const probes = [0, 1].map((index) => {
    const probe = pair * 2 + index + 1
    return {
      probe,
      connected: ((v[4] >> (probe - 1)) & 1) === 1,
      alarm: ((v[5] >> (probe - 1)) & 1) === 1,
      tempInC: temperature(6 + index * 6),
    }
  })
  return { battery, probes }
}

export function decodeAny(streamUpdate) {
  if (isHt5074(streamUpdate)) {
    return decodeH5074Values(streamUpdate)
  }
  if (isHt5075(streamUpdate)) {
    return decodeH5075Values(streamUpdate)
  }
  if (isHt5101(streamUpdate)) {
    return decodeH5101Values(streamUpdate)
  }
  if (isHt5179(streamUpdate)) {
    return decodeH5179Values(streamUpdate)
  }

  throw new Error(`Unsupported stream update: ${streamUpdate}`)
}

function twos_complement(n, w = 16) {
  // Adapted from: https://stackoverflow.com/a/33716541.
  if (n & (1 << (w - 1))) {
    n = n - (1 << w)
  }
  return n
}
