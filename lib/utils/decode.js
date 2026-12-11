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
 * pair.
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
  // The fourth byte is read as a signed byte, so anything from 80 up is out too
  if (bytes[3] < 1 || bytes[3] > 0x7F) {
    return { probes: [] }
  }
  const v = bytes.subarray(4)
  const battery = v[3] & 0x7F
  const pair = (v[4] >> 6) & 0x03
  if (pair > 2) {
    return { battery, probes: [] }
  }
  const temperature = offset => probeTemperature(v, offset)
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

/**
 * The H5198 meat thermometer. Up to four probes, sent two at a time. Laid out
 * like the H5610 above, except for these:
 *  - the low four bits of the fourth byte must be at least 1
 *  - 4   bits 0-3 which pair (1 = probes 1+2, 2 = 3+4), bit 6 the first probe
 *        is plugged in, bit 7 the second, bit 4 the first probe's alarm is
 *        going off, bit 5 the second's
 */
export function decodeH5198Values(streamUpdate) {
  if (streamUpdate.length !== 44) {
    throw new Error(`H5198 stream is ${streamUpdate.length} chars (need 44)`)
  }
  const bytes = Buffer.from(streamUpdate, 'hex')
  if ((bytes[3] & 0x0F) < 1) {
    return { probes: [] }
  }
  const v = bytes.subarray(4)
  const battery = v[3] & 0x7F
  const pair = v[4] & 0x0F
  if (pair < 1 || pair > 2) {
    return { battery, probes: [] }
  }
  const probes = [0, 1].map(index => ({
    probe: (pair - 1) * 2 + index + 1,
    connected: ((v[4] >> (6 + index)) & 1) === 1,
    alarm: ((v[4] >> (4 + index)) & 1) === 1,
    tempInC: probeTemperature(v, 6 + index * 6),
  }))
  return { battery, probes }
}

/**
 * The H5191, H5192, H5194, H5196 and H5199 meat thermometers. One probe per
 * broadcast, so the probes take turns. Manufacturer data is 22 bytes:
 *  - 0-2   the end of the device's address, 3 the broadcast type
 *  - 4-5   protocol type, 6 protocol code
 *  - 7     bit 7 the display unit is fahrenheit, bits 0-6 the base unit's
 *          battery (above 100 means it is charging or full)
 *  - 8     the probe's own battery, ff for none
 *  - 9     bit 3 which probe (0 = probe 1, 1 = probe 2), bit 2 it is plugged
 *          in, bit 1 its food alarm is going off. The H5194 has four probes,
 *          so bit 7 is the high bit of its probe number
 *  - 10-11 the food temperature now, 12-15 its alarm high and low
 *  - 16-21 the same three for the air around the probe
 * ff f6 in a temperature means the probe has a fault.
 */
export function decodeH519xValues(streamUpdate, model) {
  if (streamUpdate.length !== 44) {
    throw new Error(`${model} stream is ${streamUpdate.length} chars (need 44)`)
  }
  const bytes = Buffer.from(streamUpdate, 'hex')
  const battery = Math.min(bytes[7] & 0x7F, 100)
  const flags = bytes[9]
  const highBit = model === 'H5194'
    ? (flags >> 7) & 1
    : 0
  return {
    battery,
    probes: [
      {
        probe: highBit * 2 + ((flags >> 3) & 1) + 1,
        connected: ((flags >> 2) & 1) === 1,
        alarm: ((flags >> 1) & 1) === 1,
        tempInC: probeTemperature(bytes, 10),
      },
    ],
  }
}

/**
 * A probe thermometer's broadcast, for the model `probeBroadcastModel` found.
 */
export function decodeProbeBroadcast(model, streamUpdate) {
  if (model === 'H5610') {
    return decodeH5610Values(streamUpdate)
  }
  if (model === 'H5198') {
    return decodeH5198Values(streamUpdate)
  }
  return decodeH519xValues(streamUpdate, model)
}

/**
 * A probe temperature: a signed big-endian pair in hundredths of a degree
 * celsius. ff ff means no reading, and ff f6 a probe fault, so neither is a
 * temperature.
 */
function probeTemperature(bytes, offset) {
  const raw = bytes.readUInt16BE(offset)
  if (raw === 0xFFFF || raw === 0xFFF6) {
    return null
  }
  return bytes.readInt16BE(offset) / 100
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
