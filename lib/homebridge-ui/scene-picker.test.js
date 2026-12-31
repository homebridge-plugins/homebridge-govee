import { describe, expect, it, vi } from 'vitest'

import { buildScenePickerTargets, TARGETS_CACHE_KEY } from '../utils/scene-picker-targets.js'
import {
  CATALOG_TTL_MS,
  createScenePickerController,
  parseStoredSession,
} from './scene-picker.js'

const DEV_A = 'AA:BB:CC:DD:EE:FF:00:01'
const DEV_B = 'AA:BB:CC:DD:EE:FF:00:02'
const DEV_C = 'AA:BB:CC:DD:EE:FF:00:03'
const FRAME_1 = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='
const FRAME_2 = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='

const FOREST_EFFECTS = [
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
]

const DREAMVIEW_TTR = [
  {
    oneClicks: [
      {
        name: 'DreamView',
        iotRules: [
          {
            deviceObj: { device: DEV_A, sku: 'R707A' },
            rule: [
              {
                iotMsg: JSON.stringify({
                  msg: {
                    cmd: 'ptReal',
                    data: {
                      command: [FRAME_2],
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
]

const sessionStr = (user = 'user@example.com', tok = 'tok123') => `topic:::${tok}:::${user}:::1:::ep:::pass:::`

function makeEnv({ targets, cache = {}, http } = {}) {
  const storeMap = new Map(Object.entries(cache))
  if (targets !== undefined) {
    storeMap.set(TARGETS_CACHE_KEY, targets)
  }
  let clock = 1000
  const createHttpClient = http || vi.fn(() => ({
    getTapToRuns: vi.fn(async () => DREAMVIEW_TTR),
    getLightEffects: vi.fn(async () => FOREST_EFFECTS),
  }))
  const ctrl = createScenePickerController({
    getCacheStore: async () => ({
      getDatumValue: async k => storeMap.get(k),
    }),
    createHttpClient,
    now: () => clock,
  })
  const advance = (ms) => {
    clock += ms
  }
  return {
    storeMap,
    ctrl,
    createHttpClient,
    advance,
  }
}

describe('scene-picker server (#1420)', () => {
  it('builds authoritative RGB light targets with OpenAPI scene names and fixed input counts', () => {
    const acc = (gvDeviceId, gvModel, extra = {}) => ({
      displayName: `Dev ${gvModel}`,
      context: { gvDeviceId, gvModel, ...extra },
    })
    const openApiCaps = {
      lightScene: {
        parameters: {
          options: [
            { name: 'Aurora' },
            { name: 'aurora' },
            { name: 'Sunset Glow' },
          ],
        },
      },
      nightlightScene: {
        parameters: {
          options: [
            { name: 'Warm' },
            { name: 'Soft' },
          ],
        },
      },
      snapshot: {
        parameters: {
          options: [
            { name: 'Desk' },
          ],
        },
      },
      diyScene: {
        parameters: {
          options: [
            { name: 'Custom 1' },
            { name: 'Custom 2' },
            { name: 'Custom 3' },
          ],
        },
      },
    }

    // Without apiKey (account/LAN mode): usesOpenApi is false and H2A41 AWS gets videoModes
    const lanSnapshot = buildScenePickerTargets({
      accessories: [
        acc(DEV_B, 'H2A41', { useAwsControl: true, awsTopic: 'GD/topic_b' }),
        acc(DEV_C, 'H2A41', { useAwsControl: false }),
        acc('ttr_1', 'Tap-to-Run', { isTapToRunSwitch: true }),
        acc('11:22:33:44:55:66:77:88', 'H5179'),
        acc('22:33:44:55:66:77:88:99', 'R707A', { sceneOptions: [] }),
      ],
      config: { username: 'u@e.com', lanDisable: false },
    })
    expect(lanSnapshot).toEqual({
      username: 'u@e.com',
      lanDisable: false,
      lights: [
        {
          deviceId: DEV_B,
          name: 'Dev H2A41',
          model: 'H2A41',
          usesOpenApi: false,
          useLanControl: false,
          useAwsControl: true,
          awsTopic: 'GD/topic_b',
          fixedCounts: {
            nightlight: 0,
            snapshot: 0,
            diy: 0,
            videoMode: 6,
          },
        },
        {
          deviceId: DEV_C,
          name: 'Dev H2A41',
          model: 'H2A41',
          usesOpenApi: false,
          useLanControl: false,
          useAwsControl: false,
          awsTopic: '',
          fixedCounts: {
            nightlight: 0,
            snapshot: 0,
            diy: 0,
            videoMode: 0,
          },
        },
      ],
    })

    // With apiKey enabled: every RGB light stays on OpenAPI mode even during a
    // transient OpenAPI startup outage (useOpenApiControl: false -> empty list,
    // matching platform.js loadLanLightScenes)
    const openApiSnapshot = buildScenePickerTargets({
      accessories: [
        acc(DEV_A, 'R707A', {
          useLanControl: true,
          useOpenApiControl: true,
          openApiCapabilities: openApiCaps,
        }),
        acc(DEV_B, 'H2A41', {
          useOpenApiControl: false,
          useAwsControl: true,
          awsTopic: 'GD/topic_b',
        }),
      ],
      config: { username: 'u@e.com', apiKey: 'test-key' },
    })
    expect(openApiSnapshot).toEqual({
      username: 'u@e.com',
      lanDisable: false,
      lights: [
        {
          deviceId: DEV_A,
          name: 'Dev R707A',
          model: 'R707A',
          usesOpenApi: true,
          useLanControl: true,
          useAwsControl: false,
          awsTopic: '',
          openApiLightScenes: ['Aurora', 'Sunset Glow'],
          fixedCounts: {
            nightlight: 2,
            snapshot: 1,
            diy: 3,
            videoMode: 0,
          },
        },
        {
          deviceId: DEV_B,
          name: 'Dev H2A41',
          model: 'H2A41',
          usesOpenApi: true,
          useLanControl: false,
          useAwsControl: true,
          awsTopic: 'GD/topic_b',
          openApiLightScenes: [],
          fixedCounts: {
            nightlight: 0,
            snapshot: 0,
            diy: 0,
            videoMode: 6,
          },
        },
      ],
    })

    // With openApiDisable: true, apiKey does not force OpenAPI mode
    const disabledSnapshot = buildScenePickerTargets({
      accessories: [
        acc(DEV_A, 'R707A', { useOpenApiControl: true, openApiCapabilities: openApiCaps }),
      ],
      config: { username: 'u@e.com', apiKey: 'test-key', openApiDisable: true },
    })
    expect(disabledSnapshot.lights[0]).toMatchObject({
      deviceId: DEV_A,
      usesOpenApi: false,
    })
    expect(disabledSnapshot.lights[0].openApiLightScenes).toBeUndefined()
  })

  it('requires an exact username match when reading the stored Govee session', () => {
    const raw = sessionStr('User@Example.com')
    expect(parseStoredSession(raw, 'User@Example.com')).toEqual({ token: 'tok123', username: 'User@Example.com' })
    expect(parseStoredSession(raw, 'user@example.com')).toEqual({ token: '', username: '' })
    expect(parseStoredSession(raw, ' User@Example.com ')).toEqual({ token: '', username: '' })
    expect(parseStoredSession('bad:::parts', 'User@Example.com')).toEqual({ token: '', username: '' })
  })

  it('lists RGB lights sorted by name, serves live categorized scenes without leaking tokens/frames, and caches with TTL + refresh', async () => {
    const getTapToRuns = vi.fn(async () => DREAMVIEW_TTR)
    const getLightEffects = vi.fn(async () => FOREST_EFFECTS)
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lights: [
          {
            deviceId: DEV_B,
            name: 'zebra Lamp',
            model: 'H607C',
            useAwsControl: false,
            awsTopic: '',
          },
          {
            deviceId: DEV_A,
            name: 'Desk Lamp',
            model: 'R707A',
            useAwsControl: true,
            awsTopic: 'GD/secret_topic',
          },
          { deviceId: '11:22:33:44:55:66:77:88', name: 'Sensor', model: 'H5179' },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr('user@example.com', 'secret-tok'),
      },
      http: vi.fn(() => ({ getTapToRuns, getLightEffects })),
    })

    const listed = await env.ctrl.getLights()
    expect(listed).toEqual([
      {
        deviceId: DEV_A,
        name: 'Desk Lamp',
        model: 'R707A',
        canToggleLan: true,
        lanDisable: false,
      },
      {
        deviceId: DEV_B,
        name: 'zebra Lamp',
        model: 'H607C',
        canToggleLan: false,
        lanDisable: false,
      },
    ])
    expect(JSON.stringify(listed)).not.toContain('GD/secret_topic')

    // Concurrent calls coalesce; browser payload never leaks token or ptReal frames
    const [cat1, cat2] = await Promise.all([
      env.ctrl.getScenesForDevice({ deviceId: DEV_A }),
      env.ctrl.getScenesForDevice({ deviceId: DEV_A }),
    ])
    expect(getLightEffects).toHaveBeenCalledTimes(1)
    expect(cat1).toEqual({
      scenes: [
        { name: 'DreamView', category: 'Tap-to-Run', source: 'tapToRun' },
        { name: 'Forest', category: 'Natural', source: 'lightScene' },
      ],
      categories: ['Tap-to-Run', 'Natural'],
      hasToken: true,
      fromCache: false,
      liveFetchFailed: false,
      usesOpenApi: false,
      useLanControl: false,
      openApiLightCount: 0,
      lanLightCount: 0,
      fixedCounts: {
        nightlight: 0,
        snapshot: 0,
        diy: 0,
        videoMode: 0,
      },
      model: 'R707A',
    })
    expect(cat2).toEqual(cat1)
    expect(JSON.stringify(cat1)).not.toMatch(new RegExp(`secret-tok|${FRAME_1}|${FRAME_2}`))

    // refresh: true and TTL expiry both force a fresh fetch
    await env.ctrl.getScenesForDevice({ deviceId: DEV_A, refresh: true })
    env.advance(CATALOG_TTL_MS + 1)
    await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).toHaveBeenCalledTimes(3)

    // Validation errors
    await expect(env.ctrl.getScenesForDevice({})).rejects.toMatchObject({ status: 400 })
    await expect(env.ctrl.getScenesForDevice({ deviceId: ':::' })).rejects.toMatchObject({ status: 400 })
    await expect(env.ctrl.getScenesForDevice({ deviceId: '11:22:33:44:55:66:77:88' })).rejects.toMatchObject({ status: 404 })
  })

  it('does not call the scenes of a light that ignores them over LAN local', () => {
    const light = model => ({
      displayName: model,
      context: {
        gvDeviceId: DEV_A,
        gvModel: model,
        useLanControl: true,
        useOpenApiControl: true,
      },
    })
    const { lights } = buildScenePickerTargets({
      accessories: [
        light('H1250'),
        light('R707A'),
      ],
      config: { apiKey: 'key' },
    })
    expect(lights.map(x => x.useLanControl)).toEqual([false, true])
  })

  it('uses OpenAPI scene names directly without fetching light-effect-libraries when the light has no LAN control', async () => {
    const getTapToRuns = vi.fn(async () => DREAMVIEW_TTR)
    const getLightEffects = vi.fn(async () => FOREST_EFFECTS)
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lights: [
          {
            deviceId: DEV_A,
            name: 'Desk',
            model: 'R707A',
            usesOpenApi: true,
            useLanControl: false,
            openApiLightScenes: ['Aurora', 'Sunset Glow'],
            fixedCounts: {
              nightlight: 2,
              snapshot: 1,
              diy: 0,
              videoMode: 0,
            },
          },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      http: vi.fn(() => ({ getTapToRuns, getLightEffects })),
    })

    const res = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).not.toHaveBeenCalled()
    expect(res).toEqual({
      scenes: [
        { name: 'DreamView', category: 'Tap-to-Run', source: 'tapToRun' },
        {
          name: 'Aurora',
          category: 'OpenAPI',
          source: 'lightScene',
          transport: 'openApi',
        },
        {
          name: 'Sunset Glow',
          category: 'OpenAPI',
          source: 'lightScene',
          transport: 'openApi',
        },
      ],
      categories: ['Tap-to-Run', 'OpenAPI'],
      hasToken: true,
      fromCache: false,
      liveFetchFailed: false,
      usesOpenApi: true,
      useLanControl: false,
      openApiLightCount: 2,
      lanLightCount: 0,
      fixedCounts: {
        nightlight: 2,
        snapshot: 1,
        diy: 0,
        videoMode: 0,
      },
      model: 'R707A',
    })
  })

  it('enriches OpenAPI scenes with LAN transport and real categories when LAN is enabled, and invalidates cache when LAN state changes', async () => {
    const getTapToRuns = vi.fn(async () => DREAMVIEW_TTR)
    const getLightEffects = vi.fn(async () => FOREST_EFFECTS)
    const targetLight = {
      deviceId: DEV_A,
      name: 'Desk',
      model: 'R707A',
      usesOpenApi: true,
      useLanControl: false,
      openApiLightScenes: ['Forest', 'CloudOnly'],
      fixedCounts: {
        nightlight: 0,
        snapshot: 1,
        diy: 0,
        videoMode: 0,
      },
    }
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lanDisable: false,
        lights: [targetLight],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      http: vi.fn(() => ({ getTapToRuns, getLightEffects })),
    })

    // Initially LAN off: no light-effect-libraries call, both OpenAPI
    const beforeLan = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).not.toHaveBeenCalled()
    expect(beforeLan.lanLightCount).toBe(0)
    expect(beforeLan.useLanControl).toBe(false)

    // LAN turns on within TTL: cache key changes so LAN enrichment runs immediately
    targetLight.useLanControl = true
    const withLan = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).toHaveBeenCalledTimes(1)
    expect(withLan).toEqual({
      scenes: [
        {
          name: 'DreamView',
          category: 'Tap-to-Run',
          source: 'tapToRun',
          transport: 'lan',
        },
        {
          name: 'Forest',
          category: 'Natural',
          source: 'lightScene',
          transport: 'lan',
        },
        {
          name: 'CloudOnly',
          category: 'OpenAPI',
          source: 'lightScene',
          transport: 'openApi',
        },
      ],
      categories: ['Tap-to-Run', 'Natural', 'OpenAPI'],
      hasToken: true,
      fromCache: false,
      liveFetchFailed: false,
      usesOpenApi: true,
      useLanControl: true,
      openApiLightCount: 2,
      lanLightCount: 1,
      fixedCounts: {
        nightlight: 0,
        snapshot: 1,
        diy: 0,
        videoMode: 0,
      },
      model: 'R707A',
    })

    // Global lanDisable suppresses LAN enrichment and skips getLightEffects
    env.storeMap.set(TARGETS_CACHE_KEY, {
      username: 'user@example.com',
      lanDisable: true,
      lights: [targetLight],
    })
    const withLanDisabled = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(getLightEffects).toHaveBeenCalledTimes(1)
    expect(withLanDisabled.useLanControl).toBe(false)
    expect(withLanDisabled.lanLightCount).toBe(0)
    expect(withLanDisabled.scenes.every(s => s.transport !== 'lan')).toBe(true)
  })

  it('reports fromCache and liveFetchFailed when a live fetch fails and falls back to disk cache', async () => {
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lights: [
          { deviceId: DEV_A, name: 'Desk', model: 'R707A' },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr(),
        Govee_LightEffects_v1_R707A: [
          { name: 'Forest', ptReal: FRAME_1 },
        ],
      },
      http: vi.fn(() => ({
        getTapToRuns: vi.fn(async () => []),
        getLightEffects: vi.fn(async () => {
          throw new Error('ECONNRESET')
        }),
      })),
    })

    const res = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(res).toMatchObject({
      scenes: [
        { name: 'Forest', category: 'Built-in', source: 'lightScene' },
      ],
      hasToken: true,
      fromCache: true,
      liveFetchFailed: true,
    })
  })

  it('falls back to disk cache when the stored session does not match or the cache store is unavailable', async () => {
    const env = makeEnv({
      targets: {
        username: 'user@example.com',
        lights: [
          { deviceId: DEV_A, name: 'Desk', model: 'R707A' },
        ],
      },
      cache: {
        Govee_All_Devices_temp: sessionStr('User@Example.com'),
        Govee_TapToRunScenes_v1_AA_BB_CC_DD_EE_FF_00_01: [
          { name: 'DreamView', ptReal: FRAME_2 },
        ],
        Govee_LightEffects_v1_R707A: [
          { name: 'Forest', ptReal: FRAME_1 },
        ],
      },
    })
    const res = await env.ctrl.getScenesForDevice({ deviceId: DEV_A })
    expect(env.createHttpClient).not.toHaveBeenCalled()
    expect(res).toEqual({
      scenes: [
        { name: 'DreamView', category: 'Tap-to-Run', source: 'tapToRun' },
        { name: 'Forest', category: 'Built-in', source: 'lightScene' },
      ],
      categories: ['Tap-to-Run', 'Built-in'],
      hasToken: false,
      fromCache: true,
      liveFetchFailed: false,
      usesOpenApi: false,
      useLanControl: false,
      openApiLightCount: 0,
      lanLightCount: 0,
      fixedCounts: {
        nightlight: 0,
        snapshot: 0,
        diy: 0,
        videoMode: 0,
      },
      model: 'R707A',
    })

    const emptyCtrl = createScenePickerController({
      getCacheStore: async () => null,
      createHttpClient: vi.fn(),
    })
    await expect(emptyCtrl.getLights()).resolves.toEqual([])
  })
})
