import { describe, expect, it, vi } from 'vitest'

import {
  buildGoveeHeaders,
  isPrivateLanIpv4,
  MAX_PTREAL_FRAMES,
  parsePtRealFrames,
  parseStoredSession,
  resolveDeviceScenes,
} from './scene-picker.js'

const DEVICE_A = '28:95:C0:EA:F2:C4:6D:43'
const VALID_FRAME_1 = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='
const VALID_FRAME_2 = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='

describe('scene-picker server helpers (#1412)', () => {
  it('allows only RFC 1918 private unicast and link-local IPv4 addresses', () => {
    expect(isPrivateLanIpv4('10.0.0.1')).toBe(true)
    expect(isPrivateLanIpv4('10.69.213.42')).toBe(true)
    expect(isPrivateLanIpv4('172.16.0.5')).toBe(true)
    expect(isPrivateLanIpv4('172.31.255.254')).toBe(true)
    expect(isPrivateLanIpv4('192.168.1.50')).toBe(true)
    expect(isPrivateLanIpv4('169.254.10.20')).toBe(true)

    // Reject public, loopback, unspecified, multicast, broadcast, non-IPv4
    expect(isPrivateLanIpv4('8.8.8.8')).toBe(false)
    expect(isPrivateLanIpv4('127.0.0.1')).toBe(false)
    expect(isPrivateLanIpv4('0.0.0.0')).toBe(false)
    expect(isPrivateLanIpv4('172.15.0.1')).toBe(false)
    expect(isPrivateLanIpv4('172.32.0.1')).toBe(false)
    expect(isPrivateLanIpv4('224.0.0.1')).toBe(false)
    expect(isPrivateLanIpv4('192.168.1.0')).toBe(false)
    expect(isPrivateLanIpv4('192.168.1.255')).toBe(false)
    expect(isPrivateLanIpv4('::1')).toBe(false)
    expect(isPrivateLanIpv4('')).toBe(false)
    expect(isPrivateLanIpv4(null)).toBe(false)
  })

  it('validates 20-byte base64 ptReal frames and enforces MAX_PTREAL_FRAMES', () => {
    expect(parsePtRealFrames(VALID_FRAME_1)).toEqual([VALID_FRAME_1])
    expect(parsePtRealFrames(` ${VALID_FRAME_1} , ${VALID_FRAME_2} `)).toEqual([
      VALID_FRAME_1,
      VALID_FRAME_2,
    ])

    // Reject non-20-byte base64, malformed base64, empty, and oversized frame counts
    expect(parsePtRealFrames('AAAA')).toBeNull()
    expect(parsePtRealFrames('not-base64!!')).toBeNull()
    expect(parsePtRealFrames('')).toBeNull()
    expect(parsePtRealFrames(null)).toBeNull()
    const tooMany = Array.from({ length: MAX_PTREAL_FRAMES + 1 }).fill(VALID_FRAME_1).join(',')
    expect(parsePtRealFrames(tooMany)).toBeNull()
  })

  it('parses only valid 7-field stored Govee session records and builds matching headers', () => {
    expect(parseStoredSession('topic:::tok123:::user@example.com:::acc1:::ep:::pass:::')).toEqual({
      token: 'tok123',
      username: 'user@example.com',
    })
    expect(parseStoredSession('only:::two')).toEqual({ token: '', username: '' })
    expect(parseStoredSession(null)).toEqual({ token: '', username: '' })

    const headers = buildGoveeHeaders('tok123', 'user@example.com')
    expect(headers.Authorization).toBe('Bearer tok123')
    expect(headers.appVersion).toBe('7.4.10')
    expect(headers.clientId).toMatch(/^hb[a-f0-9]{30}$/)
  })

  it('resolves live Tap-to-Run and categorized built-in scenes in parallel', async () => {
    const fetchTapToRuns = vi.fn(async () => [
      {
        oneClicks: [
          {
            name: 'DreamView',
            iotRules: [
              {
                deviceObj: { device: DEVICE_A, sku: 'R707A' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [VALID_FRAME_2],
                        },
                      },
                    }),
                  },
                ],
              },
            ],
          },
        ],
      },
    ])
    const fetchLightEffects = vi.fn(async () => [
      {
        categoryName: 'Natural',
        scenes: [
          {
            sceneName: 'Forest',
            lightEffects: [
              { scenceParam: '', sceneCode: 402, sceneType: 0 },
            ],
          },
        ],
      },
    ])

    const res = await resolveDeviceScenes({
      deviceId: DEVICE_A,
      model: 'R707A',
      token: 'tok123',
      fetchTapToRuns,
      fetchLightEffects,
    })

    expect(res.hasToken).toBe(true)
    expect(res.categories).toEqual(['Tap-to-Run', 'Natural'])
    expect(res.scenes).toEqual([
      {
        name: 'DreamView',
        ptReal: VALID_FRAME_2,
        category: 'Tap-to-Run',
        source: 'tapToRun',
      },
      {
        name: 'Forest',
        ptReal: VALID_FRAME_1,
        category: 'Natural',
        source: 'lightScene',
      },
    ])
  })

  it('falls back to disk cache when live fetches fail or yield 0 built-in scenes, skipping corrupt entries', async () => {
    const cache = new Map([
      [
        'Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43',
        [
          { name: 123, ptReal: VALID_FRAME_2 },
          { name: 'DreamView', ptReal: 'bad-len' },
          { name: 'DreamView', ptReal: VALID_FRAME_2 },
        ],
      ],
      [
        'Govee_LightEffects_v1_R707A',
        [
          null,
          { name: 'Forest', ptReal: VALID_FRAME_1 },
        ],
      ],
    ])

    const res = await resolveDeviceScenes({
      deviceId: DEVICE_A,
      model: 'R707A',
      token: 'tok123',
      fetchTapToRuns: async () => {
        throw new Error('offline')
      },
      fetchLightEffects: async () => [],
      readCache: async key => cache.get(key),
    })

    expect(res.scenes).toEqual([
      {
        name: 'DreamView',
        ptReal: VALID_FRAME_2,
        category: 'Tap-to-Run',
        source: 'tapToRun',
      },
      {
        name: 'Forest',
        ptReal: VALID_FRAME_1,
        category: 'Built-in',
        source: 'lightScene',
      },
    ])
  })
})
