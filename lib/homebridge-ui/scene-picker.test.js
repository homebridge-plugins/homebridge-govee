import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { devicePort } from '../connection/lan.js'
import {
  buildScenePickerTargets,
  CATALOG_TTL_MS,
  createScenePickerController,
  isPrivateLanIpv4,
  MAX_PTREAL_FRAMES,
  parsePtRealFrames,
  parseStoredSession,
  PREVIEW_MIN_INTERVAL_MS,
  sendLanPtReal,
  TARGETS_CACHE_KEY,
} from './scene-picker.js'

const DEV_A = '28:95:C0:EA:F2:C4:6D:43'
const DEV_B = '3F:CB:EB:1E:5A:82:79:5A'
const FRAME_1 = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='
const FRAME_2 = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='

const forestEffect = { scenceParam: '', sceneCode: 402, sceneType: 0 }
const FOREST_EFFECTS = [
  {
    categoryName: 'Natural',
    scenes: [
      {
        sceneName: 'Forest',
        lightEffects: [forestEffect],
      },
    ],
  },
]
const ttrMsg = JSON.stringify({
  msg: {
    cmd: 'ptReal',
    data: {
      command: [FRAME_2],
    },
  },
})
const DREAMVIEW_TTR = [
  {
    oneClicks: [
      {
        name: 'DreamView',
        iotRules: [
          {
            deviceObj: { device: DEV_A, sku: 'R707A' },
            rule: [
              { iotMsg: ttrMsg },
            ],
          },
        ],
      },
    ],
  },
]
const sessionStr = (user = 'user@example.com', tok = 'tok123') => `topic:::${tok}:::${user}:::1:::ep:::pass:::`

function makeEnv({ targets, cache = {}, http, sendPreview } = {}) {
  const storeMap = new Map(Object.entries(cache))
  if (targets !== undefined) {
    storeMap.set(TARGETS_CACHE_KEY, targets)
  }
  let clock = 1000
  const send = sendPreview || vi.fn(async () => {})
  const createHttpClient = http || vi.fn(() => ({
    getTapToRuns: vi.fn(async () => DREAMVIEW_TTR),
    getLightEffects: vi.fn(async () => FOREST_EFFECTS),
  }))
  const ctrl = createScenePickerController({
    getCacheStore: async () => ({
      getDatumValue: async k => storeMap.get(k),
    }),
    createHttpClient,
    sendPreview: send,
    now: () => clock,
  })
  const advance = (ms) => {
    clock += ms
  }
  return {
    storeMap,
    ctrl,
    send,
    createHttpClient,
    advance,
  }
}

describe('scene-picker server (#1420)', () => {
  it.each([
    ['10.0.0.1', true],
    ['10.69.1.0', true],
    ['172.16.0.5', true],
    ['172.31.255.254', true],
    ['192.168.0.255', true],
    ['169.254.169.254', false],
    ['10.0.0.0', false],
    ['10.255.255.255', false],
    ['192.168.0.0', false],
    ['192.168.255.255', false],
    ['8.8.8.8', false],
    ['127.0.0.1', false],
    ['172.15.0.1', false],
    ['172.32.0.1', false],
    ['224.0.0.1', false],
    ['::1', false],
    [null, false],
  ])('isPrivateLanIpv4(%j) === %s', (ip, expected) => {
    expect(isPrivateLanIpv4(ip)).toBe(expected)
  })

  it('builds authoritative targets from platform accessories and lanClient, omitting duplicate IPs and non-RGB devices', () => {
    const acc = (gvDeviceId, gvModel, extra = {}) => ({
      displayName: `Dev ${gvModel}`,
      context: { gvDeviceId, gvModel, ...extra },
    })
    const accessories = [
      acc(DEV_A, 'R707A'),
      acc(DEV_B, 'H607C'),
      acc('ttr_1', 'Tap-to-Run', { isTapToRunSwitch: true }),
      acc('11:22:33:44:55:66:77:88', 'H5179'),
      acc('22:33:44:55:66:77:88:99', 'R707A', { sceneOptions: [] }),
    ]
    const lanDevices = [
      { device: DEV_A, ip: '10.69.213.42' },
      { device: DEV_B, ip: '10.69.213.42' },
    ]
    const lanClient = {
      lanDevices,
      hasUniqueAddress: d => !!d.ip && lanDevices.filter(x => x.ip === d.ip).length === 1,
    }
    const dup = buildScenePickerTargets({
      accessories,
      lanClient,
      config: { username: 'u@e.com', lanDisable: false },
      openApiClient: true,
    })
    expect(dup).toEqual({
      username: 'u@e.com',
      hasOpenApi: true,
      lanDisable: false,
      lights: [
        {
          deviceId: DEV_A,
          name: 'Dev R707A',
          model: 'R707A',
          ip: '',
        },
        {
          deviceId: DEV_B,
          name: 'Dev H607C',
          model: 'H607C',
          ip: '',
        },
      ],
    })
    lanDevices[1].ip = '10.69.213.43'
    const unique = buildScenePickerTargets({
      accessories,
      lanClient,
      config: { username: 'u@e.com', lanDisable: false },
    })
    expect(unique.lights.map(l => l.ip)).toEqual(['10.69.213.42', '10.69.213.43'])
    const disabled = buildScenePickerTargets({
      accessories,
      lanClient,
      config: { username: 'u@e.com', lanDisable: true },
    })
    expect(disabled.lights.map(l => l.ip)).toEqual(['', ''])
  })

  it('validates 20-byte ptReal frames and exact-username stored sessions', () => {
    expect(parsePtRealFrames(` ${FRAME_1} , ${FRAME_2} `)).toEqual([FRAME_1, FRAME_2])
    expect(parsePtRealFrames('AAAA')).toBeNull()
    expect(parsePtRealFrames(Array.from({ length: MAX_PTREAL_FRAMES + 1 }).fill(FRAME_1).join(','))).toBeNull()

    const raw = sessionStr('User@Example.com')
    expect(parseStoredSession(raw, 'User@Example.com')).toEqual({ token: 'tok123', username: 'User@Example.com' })
    expect(parseStoredSession(raw, 'user@example.com')).toEqual({ token: '', username: '' })
    expect(parseStoredSession(raw, ' User@Example.com ')).toEqual({ token: '', username: '' })
    expect(parseStoredSession('bad:::parts', 'User@Example.com')).toEqual({ token: '', username: '' })
  })

  it('sends exact buildCommand ptReal UDP payload on devicePort and closes socket on success or failure', async () => {
    const sent = []
    const makeSocket = (mode) => {
      const sock = new EventEmitter()
      sock.close = vi.fn()
      sock.send = vi.fn((raw, port, ip, cb) => {
        sent.push({
          payload: JSON.parse(raw),
          port,
          ip,
        })
        if (mode === 'ok') {
          cb(null)
        } else if (mode === 'cb') {
          cb(new Error('ENETUNREACH'))
        } else if (mode === 'emit') {
          sock.emit('error', new Error('EHOSTDOWN'))
        } else {
          throw new Error('sync boom')
        }
      })
      return sock
    }

    const ok = makeSocket('ok')
    await sendLanPtReal('10.69.213.42', [FRAME_1, FRAME_2], {
      createSocket: () => ok,
    })
    const expectedMsg = {
      cmd: 'ptReal',
      data: {
        command: [FRAME_1, FRAME_2],
      },
    }
    expect(sent[0]).toEqual({
      payload: { msg: expectedMsg },
      port: devicePort,
      ip: '10.69.213.42',
    })
    expect(ok.close).toHaveBeenCalledTimes(1)

    for (const mode of ['cb', 'emit', 'throw']) {
      const bad = makeSocket(mode)
      await expect(sendLanPtReal('10.69.213.42', [FRAME_1], {
        createSocket: () => bad,
      })).rejects.toThrow()
      expect(bad.close).toHaveBeenCalledTimes(1)
    }
  })

  it('serves categorized scenes without leaking tokens/frames, previews safely, and enforces guards and throttling', async () => {
    const getTapToRuns = vi.fn(async () => DREAMVIEW_TTR)
    const getLightEffects = vi.fn(async () => FOREST_EFFECTS)
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        hasOpenApi: true,
        lanDisable: false,
        lights: [
          {
            deviceId: DEV_A,
            name: 'Desk Lamp',
            model: 'R707A',
            ip: '10.69.213.42',
          },
          {
            deviceId: DEV_B,
            name: 'Public Bad',
            model: 'H607C',
            ip: '8.8.8.8',
          },
          {
            deviceId: '11:22:33:44:55:66:77:88',
            name: 'Sensor',
            model: 'H5179',
            ip: '10.69.213.44',
          },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr('user@example.com', 'secret-tok'),
      },
      http: vi.fn(() => ({ getTapToRuns, getLightEffects })),
    })

    // Non-RGB models are filtered out; public IPs are never marked LAN-ready
    await expect(env.ctrl.getLights()).resolves.toEqual([
      {
        deviceId: DEV_A,
        name: 'Desk Lamp',
        model: 'R707A',
        lan: true,
      },
      {
        deviceId: DEV_B,
        name: 'Public Bad',
        model: 'H607C',
        lan: false,
      },
    ])

    // Concurrent calls coalesce; browser response never leaks token or ptReal frames
    const [cat1, cat2] = await Promise.all([
      env.ctrl.getScenesForDevice({ deviceId: DEV_A }),
      env.ctrl.getScenesForDevice({ deviceId: DEV_A }),
    ])
    expect(getLightEffects).toHaveBeenCalledTimes(1)
    expect(cat1).toMatchObject({
      categories: ['Tap-to-Run', 'Natural'],
      hasToken: true,
      hasOpenApi: true,
      canPreview: true,
    })
    expect(cat2.scenes.map(s => s.key)).toEqual(['tapToRun:dreamview', 'lightScene:forest'])
    expect(JSON.stringify(cat1)).not.toMatch(new RegExp(`secret-tok|${FRAME_1}|${FRAME_2}`))

    // refresh: true and TTL expiry both force a fresh fetch
    await env.ctrl.getScenesForDevice({ deviceId: DEV_A, refresh: true })
    env.advance(CATALOG_TTL_MS + 1)
    await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).toHaveBeenCalledTimes(3)

    // previewScene ignores caller-supplied ipAddress/ptReal, enforces 429 throttle, and wraps UDP failure as 500
    const previewReq = {
      deviceId: DEV_A,
      sceneKey: 'lightScene:forest',
      ipAddress: '8.8.8.8',
      ptReal: FRAME_2,
    }
    await expect(env.ctrl.previewScene(previewReq)).resolves.toEqual({ ok: true })
    expect(env.send).toHaveBeenCalledWith('10.69.213.42', [FRAME_1])

    await expect(env.ctrl.previewScene({ deviceId: DEV_A, sceneKey: 'lightScene:forest' })).rejects.toMatchObject({ status: 429 })
    env.advance(PREVIEW_MIN_INTERVAL_MS)
    env.send.mockRejectedValueOnce(new Error('UDP fail'))
    await expect(env.ctrl.previewScene({ deviceId: DEV_A, sceneKey: 'lightScene:forest' })).rejects.toMatchObject({ status: 500 })

    // Error status matrix: public IP (400), duplicate IP (400), missing/unknown IDs (400/404)
    await expect(env.ctrl.previewScene({ deviceId: DEV_B, sceneKey: 'lightScene:forest' })).rejects.toMatchObject({ status: 400 })
    await expect(env.ctrl.getScenesForDevice({})).rejects.toMatchObject({ status: 400 })
    await expect(env.ctrl.getScenesForDevice({ deviceId: ':::' })).rejects.toMatchObject({ status: 400 })
    await expect(env.ctrl.getScenesForDevice({ deviceId: '11:22:33:44:55:66:77:88' })).rejects.toMatchObject({ status: 404 })
    await expect(env.ctrl.previewScene({ deviceId: DEV_A, sceneKey: 'lightScene:nope' })).rejects.toMatchObject({ status: 404 })
    await expect(env.ctrl.previewScene(null)).rejects.toMatchObject({ status: 400 })

    // Duplicate IP in published targets still rejected defensively
    env.storeMap.set(TARGETS_CACHE_KEY, {
      username: 'user@example.com',
      lanDisable: false,
      lights: [
        {
          deviceId: DEV_A,
          name: 'A',
          model: 'R707A',
          ip: '10.69.213.42',
        },
        {
          deviceId: DEV_B,
          name: 'B',
          model: 'H607C',
          ip: '10.69.213.42',
        },
      ],
    })
    await expect(env.ctrl.previewScene({ deviceId: DEV_A, sceneKey: 'lightScene:forest' })).rejects.toMatchObject({ status: 400 })
  })

  it('falls back to disk cache on username mismatch or malformed Tap-to-Run response, and rechecks target after async load', async () => {
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lanDisable: false,
        lights: [
          {
            deviceId: DEV_A,
            name: 'Desk',
            model: 'R707A',
            ip: '10.69.213.42',
          },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr('User@Example.com'),
        Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43: [
          { name: 'DreamView', ptReal: FRAME_2 },
        ],
        Govee_LightEffects_v1_R707A: [
          { name: 'Forest', ptReal: FRAME_1 },
        ],
      },
    })
    const res = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(env.createHttpClient).not.toHaveBeenCalled()
    expect(res.hasToken).toBe(false)
    expect(res.scenes.map(s => `${s.key}:${s.category}`)).toEqual(['tapToRun:dreamview:Tap-to-Run', 'lightScene:forest:Built-in'])

    // Mid-fetch lanDisable flip aborts preview with 400 without sending UDP
    const midEnv = makeEnv({
      targets: {
        username: 'user@example.com',
        lanDisable: false,
        lights: [
          {
            deviceId: DEV_A,
            name: 'Desk',
            model: 'R707A',
            ip: '10.69.213.42',
          },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      http: () => ({
        getTapToRuns: async () => [
          { oneClicks: 'not-an-array' },
        ],
        getLightEffects: async () => {
          midEnv.storeMap.set(TARGETS_CACHE_KEY, {
            username: 'user@example.com',
            lanDisable: true,
            lights: [
              {
                deviceId: DEV_A,
                name: 'Desk',
                model: 'R707A',
                ip: '',
              },
            ],
          })
          return FOREST_EFFECTS
        },
      }),
    })
    await expect(midEnv.ctrl.previewScene({ deviceId: DEV_A, sceneKey: 'lightScene:forest' })).rejects.toMatchObject({ status: 400 })
    expect(midEnv.send).not.toHaveBeenCalled()
  })
})
