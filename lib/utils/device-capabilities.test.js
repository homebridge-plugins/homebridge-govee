import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { COLOR_SUB } from './ble-protocol.js'
import { getDeviceCapabilities } from './device-capabilities.js'

/**
 * The bug these guard against (#1332): the H6102 was sent the 0x0D colour
 * command, which it accepts and then ignores, so on, off and brightness worked
 * while colour silently did nothing. Which colour command the strip wants
 * depends on its firmware, so the capability lookup has to take the version
 * into account rather than picking one for every H6102.
 */
describe('device capabilities', () => {
  it('gives an unlisted model the defaults', () => {
    const caps = getDeviceCapabilities('H0000')

    expect(caps.bleColorCmd).toEqual([COLOR_SUB.RGB_DEFAULT])
    expect(caps.bleColorCmdSuffix).toEqual([])
    expect(caps.bleBrightnessScale).toBe(0xFF)
  })

  describe('h6102 colour command by firmware', () => {
    it('uses the extended command from 1.03.01 upwards', () => {
      const caps = getDeviceCapabilities('H6102', '1.03.01')

      expect(caps.bleColorCmd).toEqual(COLOR_SUB.RGB_EXTENDED)
      expect(caps.bleColorCmdSuffix).toEqual([
        0x00,
        0x00,
        0x00,
        0x00,
        0x00,
        0xFF,
        0x7F,
      ])
    })

    it('uses the extended command on later firmware too', () => {
      expect(getDeviceCapabilities('H6102', '1.06.00').bleColorCmd).toEqual(COLOR_SUB.RGB_EXTENDED)
    })

    it('keeps the standard command below 1.03.01', () => {
      const caps = getDeviceCapabilities('H6102', '1.02.99')

      expect(caps.bleColorCmd).toEqual([COLOR_SUB.RGB_DEFAULT])
      expect(caps.bleColorCmdSuffix).toEqual([])
    })

    it('keeps the standard command when the firmware is unknown', () => {
      expect(getDeviceCapabilities('H6102').bleColorCmd).toEqual([COLOR_SUB.RGB_DEFAULT])
    })

    it('keeps the brightness scale whatever the firmware', () => {
      expect(getDeviceCapabilities('H6102').bleBrightnessScale).toBe(0x64)
      expect(getDeviceCapabilities('H6102', '1.06.00').bleBrightnessScale).toBe(0x64)
    })
  })

  it('compares version parts as numbers, not text', () => {
    // "1.10.00" is newer than "1.03.01" even though it sorts earlier as text
    expect(getDeviceCapabilities('H6102', '1.10.00').bleColorCmd).toEqual(COLOR_SUB.RGB_EXTENDED)
    // and a shorter string is padded rather than treated as newer
    expect(getDeviceCapabilities('H6102', '1.3').bleColorCmd).toEqual([COLOR_SUB.RGB_DEFAULT])
  })

  it('leaves a firmware-gated model alone when another model matches', () => {
    // the H617A is not firmware gated, so its override applies at any version
    expect(getDeviceCapabilities('H617A', '1.00.00').bleColorCmd).toEqual(COLOR_SUB.RGB_EXTENDED)
  })

  describe('video sync modes', () => {
    it('exposes the six captured H2A41 modes with valid 20-byte XOR frames and HAP-safe names', () => {
      const { videoModes } = getDeviceCapabilities('H2A41')
      expect(videoModes).toEqual([
        { name: 'TV Sync Game Smooth', ptReal: 'MwUAAQoyAAIyAAAAAAAAAAAAAD8=' },
        { name: 'TV Sync Game Solid', ptReal: 'MwUAAQkyAAIyAAAAAAAAAAAAADw=' },
        { name: 'TV Sync Game Vivid', ptReal: 'MwUAAQgyAAIyAAAAAAAAAAAAAD0=' },
        { name: 'TV Sync Movie Smooth', ptReal: 'MwUAAAoyAAIyAAAAAAAAAAAAAD4=' },
        { name: 'TV Sync Movie Solid', ptReal: 'MwUAAAkyAAIyAAAAAAAAAAAAAD0=' },
        { name: 'TV Sync Movie Vivid', ptReal: 'MwUAAAgyAAIyAAAAAAAAAAAAADw=' },
      ])

      const hapSafeName = /^[\p{L}\p{N}][\p{L}\p{N} '.,-]*[\p{L}\p{N}]$/u
      const names = new Set()
      videoModes.forEach(({ name, ptReal }) => {
        expect(name).toMatch(hapSafeName)
        expect(names.has(name)).toBe(false)
        names.add(name)

        const buf = Buffer.from(ptReal, 'base64')
        expect(buf).toHaveLength(20)
        expect(buf.subarray(0, 3)).toEqual(Buffer.from([0x33, 0x05, 0x00]))
        expect([0x00, 0x01]).toContain(buf[3])
        expect([0x08, 0x09, 0x0A]).toContain(buf[4])
        expect(buf.subarray(5, 9)).toEqual(Buffer.from([0x32, 0x00, 0x02, 0x32]))
        let xor = 0
        for (let i = 0; i < 19; i += 1) {
          xor ^= buf[i]
        }
        expect(buf[19]).toBe(xor)
      })
    })

    it('defaults videoModes to null on unverified models', () => {
      expect(getDeviceCapabilities('H2A40').videoModes).toBeNull()
      expect(getDeviceCapabilities('H607C').videoModes).toBeNull()
      expect(getDeviceCapabilities('H6099').videoModes).toBeNull()
    })
  })
})
