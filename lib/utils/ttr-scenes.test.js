import { describe, expect, it, vi } from 'vitest'

import {
  extractTapToRunScenes,
  extractTapToRunSwitches,
  resolveTapToRunScenes,
  resolveTapToRunSwitches,
} from './ttr-scenes.js'

const DEVICE_A = '28:95:C0:EA:F2:C4:6D:43'
const DEVICE_B = '84:63:F2:2A:D5:5A:DB:D5'
const DEVICE_C = '3F:CB:EB:1E:5A:82:79:5A'

const DREAMVIEW_CODE = 'M2ABAQAAAAAAAAAAAAAAAAAAAFM='
const MEDITATION_FRAMES = [
  'owABBQoCIgAAAAECAT8VAwAyAZU=',
  'owEA+TICAAB4AABQAACAAACAAEM=',
  'owIBAgAB/ygAAhkZAgHlegAAAes=',
  'owMBAPkyBAAAeAAyeAAA/wB7/yc=',
  'o/8AAIAAAIAAAAIAAf8AAAAAAKA=',
  'MwUEkgEAAAAAAAAAAAAAAAAAAKE=',
]

const sampleComponents = [
  {
    type: 1,
    name: 'Default',
    oneClicks: [
      {
        name: 'DreamView Test',
        iotRules: [
          {
            deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Permanent Lights Prism' },
            rule: [
              {
                cmdType: 15,
                cmdVal: '{"feastId":2341305,"open":1}',
                iotMsg: JSON.stringify({
                  msg: {
                    cmd: 'ptReal',
                    data: {
                      command: [DREAMVIEW_CODE],
                    },
                  },
                }),
              },
              {
                cmdType: 0,
                cmdVal: '{"open":1}',
                iotMsg: JSON.stringify({
                  msg: {
                    cmd: 'turn',
                    data: { val: 1 },
                  },
                }),
              },
            ],
          },
        ],
      },
      {
        name: 'Power Only',
        iotRules: [
          {
            deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Permanent Lights Prism' },
            rule: [
              {
                cmdType: 0,
                cmdVal: '{"open":1}',
                iotMsg: JSON.stringify({
                  msg: {
                    cmd: 'turn',
                    data: { val: 1 },
                  },
                }),
              },
            ],
          },
        ],
      },
    ],
  },
  {
    type: 1,
    name: 'Daily',
    oneClicks: [
      {
        name: 'Meditation',
        execRules: [
          {
            devices: [
              {
                device: DEVICE_B,
                sku: 'H607C',
                deviceName: 'Floor Lamp 1',
                rule: {
                  effectCommand: JSON.stringify({
                    cmd: 'ptReal',
                    data: { command: MEDITATION_FRAMES },
                  }),
                },
              },
              {
                device: DEVICE_C,
                sku: 'H607C',
                deviceName: 'Floor Lamp 2',
                rule: {
                  effectCommand: JSON.stringify({
                    cmd: 'ptReal',
                    data: { command: MEDITATION_FRAMES },
                  }),
                },
              },
            ],
          },
        ],
      },
    ],
  },
]

describe('extractTapToRunScenes', () => {
  it('extracts ptReal rules per exact deviceId, skipping non-ptReal turn rules', () => {
    const byDevice = extractTapToRunScenes(sampleComponents)

    expect(byDevice.get(DEVICE_A)).toEqual([
      { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
    ])
    expect(byDevice.get(DEVICE_B)).toEqual([
      {
        name: 'Meditation',
        ptReal: MEDITATION_FRAMES.join(','),
      },
    ])
    expect(byDevice.get(DEVICE_C)).toEqual([
      {
        name: 'Meditation',
        ptReal: MEDITATION_FRAMES.join(','),
      },
    ])
  })

  it('filters strictly to allowedDeviceIds without bleeding across duplicate SKUs', () => {
    const byDevice = extractTapToRunScenes(sampleComponents, [DEVICE_B])

    expect(Array.from(byDevice.keys())).toEqual([DEVICE_B])
    expect(byDevice.has(DEVICE_C)).toBe(false)
    expect(byDevice.has(DEVICE_A)).toBe(false)
  })

  it('prefers user-created iotRules over preset execRules when both share a name', () => {
    const customCode = 'MwUEkgEAAAAAAAAAAAAAAAAAAKE='
    const components = [
      {
        oneClicks: [
          {
            name: 'Meditation',
            execRules: [
              {
                devices: [
                  {
                    device: DEVICE_B,
                    sku: 'H607C',
                    deviceName: 'Floor Lamp 1',
                    rule: {
                      effectCommand: JSON.stringify({
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      }),
                    },
                  },
                ],
              },
            ],
          },
          {
            name: 'Meditation',
            iotRules: [
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C', name: 'Floor Lamp 1' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [customCode],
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

    expect(extractTapToRunScenes(components).get(DEVICE_B)).toEqual([
      { name: 'Meditation', ptReal: customCode },
    ])
  })

  it('returns an empty map for malformed input and normalizes deviceId case, names, and precedence', () => {
    expect(extractTapToRunScenes(null).size).toBe(0)
    expect(extractTapToRunScenes([]).size).toBe(0)

    const userFirst = [
      {
        oneClicks: [
          {
            name: '  Custom  ',
            iotRules: [
              {
                deviceObj: {
                  device: DEVICE_B.toLowerCase(),
                  sku: 'H607C',
                  name: 'Floor Lamp 1',
                },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: ['MwUEkgEAAAAAAAAAAAAAAAAAAKE='],
                        },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            name: 'Custom',
            execRules: [
              {
                devices: [
                  {
                    device: DEVICE_B,
                    sku: 'H607C',
                    deviceName: 'Floor Lamp 1',
                    rule: {
                      effectCommand: JSON.stringify({
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      }),
                    },
                  },
                ],
              },
            ],
          },
          {
            name: '   ',
            iotRules: [
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C', name: 'Floor Lamp 1' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            name: 'BadFrames',
            iotRules: [
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C', name: 'Floor Lamp 1' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: ['', ''],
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

    const extracted = extractTapToRunScenes(userFirst, [DEVICE_B])
    expect(extracted.get(DEVICE_B)).toEqual([
      { name: 'Custom', ptReal: DREAMVIEW_CODE },
    ])
  })
})

describe('resolveTapToRunScenes', () => {
  it('returns empty immediately when deviceIds is empty', async () => {
    const fetchTapToRuns = vi.fn(async () => sampleComponents)
    const res = await resolveTapToRunScenes({ deviceIds: [], fetchTapToRuns })
    expect(fetchTapToRuns).not.toHaveBeenCalled()
    expect(res.scenesByDevice.size).toBe(0)
    expect(res.fetched).toBe(false)
  })

  it('fetches once, writes per-device caches, and returns raw components for log reuse', async () => {
    const store = new Map()
    const fetchTapToRuns = vi.fn(async () => sampleComponents)
    const readCache = vi.fn(async key => store.get(key))

    const result = await resolveTapToRunScenes({
      deviceIds: [DEVICE_A, DEVICE_A, DEVICE_B],
      fetchTapToRuns,
      readCache,
      writeCache: async (key, value) => store.set(key, value),
    })

    expect(fetchTapToRuns).toHaveBeenCalledTimes(1)
    expect(readCache).not.toHaveBeenCalled()
    expect(result.fetched).toBe(true)
    expect(result.components).toBe(sampleComponents)
    expect(result.scenesByDevice.get(DEVICE_A)).toEqual([
      { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
    ])
    expect(store.get('Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43')).toEqual([
      { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
    ])
  })

  it('preserves disk cache when fetchTapToRuns returns a malformed non-array or invalid-element response', async () => {
    const key = 'Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43'
    const store = new Map([
      [
        key,
        [
          { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
        ],
      ],
    ])
    const writeCache = vi.fn(async (k, v) => store.set(k, v))

    for (const badResponse of [
      { unexpected: true },
      [
        { oneClicks: {} },
      ],
    ]) {
      const result = await resolveTapToRunScenes({
        deviceIds: [
          DEVICE_A.toLowerCase(),
        ],
        fetchTapToRuns: async () => badResponse,
        readCache: async k => store.get(k),
        writeCache,
      })

      expect(result.fetched).toBe(false)
      expect(result.fetchError).toBeInstanceOf(Error)
      expect(writeCache).not.toHaveBeenCalled()
      expect(result.scenesByDevice.get(DEVICE_A.toLowerCase())).toEqual([
        { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
      ])
    }
  })

  it('clears stale cache when fetch succeeds and a device no longer has Tap-to-Runs', async () => {
    const key = 'Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43'
    const store = new Map([
      [
        key,
        [
          { name: 'Old', ptReal: DREAMVIEW_CODE },
        ],
      ],
    ])

    const result = await resolveTapToRunScenes({
      deviceIds: [DEVICE_A],
      fetchTapToRuns: async () => [],
      readCache: async k => store.get(k),
      writeCache: async (k, v) => store.set(k, v),
    })

    expect(result.scenesByDevice.size).toBe(0)
    expect(store.get(key)).toEqual([])
  })

  it('falls back to disk cache per device, warns per uncached device, and handles offline/no-fetcher & cache errors', async () => {
    const keyA = 'Govee_TapToRunScenes_v1_28_95_C0_EA_F2_C4_6D_43'
    const keyC = 'Govee_TapToRunScenes_v1_3F_CB_EB_1E_5A_82_79_5A'
    const store = new Map([
      [
        keyA,
        [
          { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
          { name: 'Corrupt', ptReal: 'not!!base64' },
          { name: '', ptReal: DREAMVIEW_CODE },
          null,
        ],
      ],
      [keyC, []],
    ])
    const warnings = []
    const debugWarnings = []

    const mixed = await resolveTapToRunScenes({
      deviceIds: [DEVICE_A, DEVICE_B, DEVICE_C],
      deviceNames: new Map([
        [DEVICE_B, 'Floor Lamp 1'],
      ]),
      fetchTapToRuns: async () => {
        throw new Error('network down')
      },
      readCache: async k => store.get(k),
      onDebugWarn: msg => debugWarnings.push(msg),
      onWarn: msg => warnings.push(msg),
    })

    expect(mixed.fetched).toBe(false)
    expect(mixed.warned).toBe(true)
    expect(mixed.scenesByDevice.get(DEVICE_A)).toEqual([
      { name: 'DreamView Test', ptReal: DREAMVIEW_CODE },
    ])
    expect(mixed.scenesByDevice.has(DEVICE_B)).toBe(false)
    expect(mixed.scenesByDevice.has(DEVICE_C)).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Floor Lamp 1')
    expect(warnings[0]).not.toContain(DEVICE_B)

    const offlineWarnings = []
    const offlineDebug = []
    await resolveTapToRunScenes({
      deviceIds: [DEVICE_B],
      readCache: async () => {
        throw new Error('disk fail')
      },
      onDebugWarn: msg => offlineDebug.push(msg),
      onWarn: msg => offlineWarnings.push(msg),
    })
    expect(offlineDebug).toHaveLength(1)
    expect(offlineWarnings).toHaveLength(1)
    expect(offlineWarnings[0]).toContain('unavailable')
  })
})

describe('extractTapToRunSwitches', () => {
  it('extracts user-created iotRules keyed by siriEngineId across multiple lights, skipping presets and non-RGB/power-only rules', () => {
    const components = [
      {
        oneClicks: [
          {
            siriEngineId: 40017007,
            name: 'Movie Night',
            iotRules: [
              {
                deviceObj: {
                  device: DEVICE_A.toLowerCase(),
                  sku: 'R707A',
                  name: 'Prism',
                },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'turn',
                        data: { val: 1 },
                      },
                    }),
                  },
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                ],
              },
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C', name: 'Floor Lamp 1' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      },
                    }),
                  },
                ],
              },
              {
                deviceObj: { device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H5075', name: 'Thermo' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            // Built-in preset (execRules) must be ignored
            siriEngineId: 99999999,
            name: 'Party',
            execRules: [
              {
                devices: [
                  {
                    device: DEVICE_B,
                    sku: 'H607C',
                    deviceName: 'Floor Lamp 1',
                    rule: {
                      effectCommand: JSON.stringify({
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      }),
                    },
                  },
                ],
              },
            ],
          },
          {
            // Missing stable ID -> skipped
            siriEngineId: 0,
            name: 'No Id',
            iotRules: [
              {
                deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Prism' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            // Power-only -> skipped
            siriEngineId: 40012682,
            name: 'Turn On Only',
            iotRules: [
              {
                deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Prism' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'turn',
                        data: { val: 1 },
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

    expect(extractTapToRunSwitches(components)).toEqual([
      {
        id: '40017007',
        name: 'Movie Night',
        actions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW_CODE },
          {
            deviceId: DEVICE_B,
            ptReal: MEDITATION_FRAMES.join(','),
          },
        ],
      },
    ])
  })

  it('falls back to oneClickId and id, deduplicates seen IDs, and keeps only the first ptReal per device', () => {
    const components = [
      {
        oneClicks: [
          {
            oneClickId: 'oc-42',
            name: 'Fallback OneClick',
            iotRules: [
              {
                deviceObj: { device: DEVICE_A, sku: 'R707A' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: {
                          command: [DREAMVIEW_CODE],
                        },
                      },
                    }),
                  },
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            // Duplicate ID must be ignored
            oneClickId: 'oc-42',
            name: 'Duplicate OneClick',
            iotRules: [
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
                      },
                    }),
                  },
                ],
              },
            ],
          },
          {
            id: 777,
            name: 'Fallback Id',
            iotRules: [
              {
                deviceObj: { device: DEVICE_B, sku: 'H607C' },
                rule: [
                  {
                    iotMsg: JSON.stringify({
                      msg: {
                        cmd: 'ptReal',
                        data: { command: MEDITATION_FRAMES },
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

    expect(extractTapToRunSwitches(components)).toEqual([
      {
        id: 'oc-42',
        name: 'Fallback OneClick',
        actions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW_CODE },
        ],
      },
      {
        id: '777',
        name: 'Fallback Id',
        actions: [
          {
            deviceId: DEVICE_B,
            ptReal: MEDITATION_FRAMES.join(','),
          },
        ],
      },
    ])
  })
})

describe('resolveTapToRunSwitches', () => {
  const userComponents = [
    {
      oneClicks: [
        {
          siriEngineId: 40017007,
          name: 'DreamView',
          iotRules: [
            {
              deviceObj: { device: DEVICE_A, sku: 'R707A', name: 'Prism' },
              rule: [
                {
                  iotMsg: JSON.stringify({
                    msg: {
                      cmd: 'ptReal',
                      data: {
                        command: [DREAMVIEW_CODE],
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

  it('fetches directly when no existingFetch is provided and writes cache', async () => {
    const store = new Map()
    const fetchTapToRuns = vi.fn(async () => userComponents)

    const result = await resolveTapToRunSwitches({
      fetchTapToRuns,
      writeCache: async (k, v) => store.set(k, v),
    })

    expect(fetchTapToRuns).toHaveBeenCalledTimes(1)
    expect(result.fetched).toBe(true)
    expect(result.switches).toHaveLength(1)
    expect(store.get('Govee_TapToRunSwitches_v1')).toEqual(result.switches)
  })

  it('reuses existingFetch components without calling fetchTapToRuns again and caches switches', async () => {
    const store = new Map()
    const fetchTapToRuns = vi.fn(async () => userComponents)

    const result = await resolveTapToRunSwitches({
      existingFetch: { fetched: true, components: userComponents },
      fetchTapToRuns,
      writeCache: async (k, v) => store.set(k, v),
    })

    expect(fetchTapToRuns).not.toHaveBeenCalled()
    expect(result.fetched).toBe(true)
    expect(result.switches).toEqual([
      {
        id: '40017007',
        name: 'DreamView',
        actions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW_CODE },
        ],
      },
    ])
    expect(store.get('Govee_TapToRunSwitches_v1')).toEqual(result.switches)
  })

  it('does not refetch when existingFetch already failed and suppresses duplicate warnings when existingFetch.warned or cached accessories exist', async () => {
    const fetchTapToRuns = vi.fn(async () => userComponents)
    const writeCache = vi.fn()
    const warnings = []

    const res1 = await resolveTapToRunSwitches({
      existingFetch: {
        fetched: false,
        fetchError: new Error('boom'),
        warned: true,
      },
      fetchTapToRuns,
      writeCache,
      readCache: async () => undefined,
      onWarn: msg => warnings.push(msg),
    })
    expect(fetchTapToRuns).not.toHaveBeenCalled()
    expect(writeCache).not.toHaveBeenCalled()
    expect(res1.fetched).toBe(false)
    expect(res1.warned).toBe(false)
    expect(warnings).toHaveLength(0)

    const res2 = await resolveTapToRunSwitches({
      existingFetch: {
        fetched: false,
        fetchError: new Error('boom'),
        warned: false,
      },
      hasCachedAccessories: true,
      fetchTapToRuns,
      readCache: async () => undefined,
      onWarn: msg => warnings.push(msg),
    })
    expect(res2.warned).toBe(false)
    expect(warnings).toHaveLength(0)
  })

  it('rejects malformed oneClicks elements on both direct and reused responses instead of treating them as an empty list', async () => {
    const writeCache = vi.fn()
    const direct = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => [
        {
          oneClicks: [null],
        },
      ],
      writeCache,
    })
    expect(direct.fetched).toBe(false)
    expect(direct.fetchError).toBeInstanceOf(TypeError)
    expect(writeCache).not.toHaveBeenCalled()

    const reused = await resolveTapToRunSwitches({
      existingFetch: {
        fetched: true,
        components: [
          {
            oneClicks: [null],
          },
        ],
      },
      writeCache,
    })
    expect(reused.fetched).toBe(false)
    expect(reused.fetchError).toBeInstanceOf(TypeError)
    expect(writeCache).not.toHaveBeenCalled()

    const emptyObj = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => [
        {
          oneClicks: [{}],
        },
      ],
      writeCache,
    })
    expect(emptyObj.fetched).toBe(false)
    expect(emptyObj.fetchError).toBeInstanceOf(TypeError)

    const badIotRules = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => [
        {
          oneClicks: [
            {
              siriEngineId: 1,
              name: 'Broken',
              iotRules: 'not-an-array',
            },
          ],
        },
      ],
      writeCache,
    })
    expect(badIotRules.fetched).toBe(false)
    expect(badIotRules.fetchError).toBeInstanceOf(TypeError)
    expect(writeCache).not.toHaveBeenCalled()
  })

  it('preserves cached switches on fetch failure or malformed response, filters corrupt cache entries, and warns when uncached or all-corrupt', async () => {
    const cachedList = [
      {
        id: '40017007',
        name: 'DreamView',
        actions: [
          { deviceId: DEVICE_A, ptReal: DREAMVIEW_CODE },
        ],
      },
    ]
    const store = new Map([
      ['Govee_TapToRunSwitches_v1', cachedList],
    ])
    const warnings = []
    const debugWarnings = []

    const fromCache = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => {
        throw new Error('offline')
      },
      readCache: async k => store.get(k),
      onWarn: msg => warnings.push(msg),
    })
    expect(fromCache.fetched).toBe(false)
    expect(fromCache.switches).toEqual(cachedList)
    expect(warnings).toHaveLength(0)

    // Corrupt entries mixed with valid ones are filtered cleanly
    const mixedCache = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => {
        throw new Error('offline')
      },
      readCache: async () => [
        null,
        { id: '', name: 'NoId', actions: [] },
        {
          id: '40017007',
          name: 'DreamView',
          actions: [
            { deviceId: DEVICE_A, ptReal: 'not base64!' },
            { deviceId: DEVICE_A, ptReal: DREAMVIEW_CODE },
          ],
        },
      ],
      onWarn: msg => warnings.push(msg),
    })
    expect(mixedCache.switches).toEqual(cachedList)
    expect(warnings).toHaveLength(0)

    // Non-empty all-corrupt cache is treated as unusable and triggers onWarn
    const allCorrupt = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => {
        throw new Error('offline')
      },
      readCache: async () => [
        { bad: true },
      ],
      onWarn: msg => warnings.push(msg),
    })
    expect(allCorrupt.switches).toEqual([])
    expect(allCorrupt.warned).toBe(true)
    expect(warnings).toHaveLength(1)

    // readCache throwing is caught and falls through to onWarn
    const readFailed = await resolveTapToRunSwitches({
      fetchTapToRuns: async () => {
        throw new Error('timeout')
      },
      readCache: async () => {
        throw new Error('disk io error')
      },
      onDebugWarn: msg => debugWarnings.push(msg),
      onWarn: msg => warnings.push(msg),
    })
    expect(readFailed.switches).toEqual([])
    expect(readFailed.warned).toBe(true)
    expect(debugWarnings.some(msg => msg.includes('disk io error'))).toBe(true)
    expect(warnings).toHaveLength(2)
  })
})
