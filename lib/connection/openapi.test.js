import mqtt from 'mqtt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetReportedUnknowns } from '../utils/report-unknown.js'
import OpenApiClient, { normalizeMqttMessage } from './openapi.js'

/**
 * The payloads sent to Govee's public api, and what happens when a device was
 * never told to expect one.
 *
 * This connection fails more quietly than the others: a request naming a
 * capability the device does not have comes back successful and the device does
 * nothing at all.
 */

function makeClient() {
  return new OpenApiClient({
    config: { apiKey: 'test-key' },
    log: Object.assign(() => {}, {
      warn: () => {},
      debug: () => {},
    }),
  })
}

function makeAccessory(capabilities = {}) {
  const messages = { warn: [], debug: [] }
  return {
    context: {
      gvModel: 'H7160',
      gvDeviceId: 'AA:BB:CC:DD',
      openApiCapabilities: capabilities,
    },
    logDebugWarn: msg => messages.warn.push(msg),
    logDebug: msg => messages.debug.push(msg),
    messages,
  }
}

describe('finding the capability to send', () => {
  beforeEach(() => {
    resetReportedUnknowns()
  })

  it('uses what the device itself listed', () => {
    const accessory = makeAccessory({
      powerSwitch: { type: 'devices.capabilities.on_off', instance: 'powerSwitch' },
    })

    const found = makeClient().getCapability(accessory, 'powerSwitch', 'devices.capabilities.range')

    expect(found.type).toBe('devices.capabilities.on_off')
    expect(accessory.messages.warn).toHaveLength(0)
  })

  it('says something when the device never listed it', () => {
    // Otherwise the control just appears broken, with nothing in the log
    const accessory = makeAccessory({
      powerSwitch: { type: 'devices.capabilities.on_off', instance: 'powerSwitch' },
    })

    makeClient().getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')

    expect(accessory.messages.warn).toHaveLength(1)
    expect(accessory.messages.warn[0]).toContain('oscillationToggle')
    expect(accessory.messages.warn[0]).toContain('powerSwitch')
  })

  it('still sends it, since the list is not always complete', () => {
    const accessory = makeAccessory({})

    const found = makeClient().getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')

    expect(found).toMatchObject({ instance: 'oscillationToggle', type: 'devices.capabilities.toggle' })
  })

  it('says it once, then keeps quiet', () => {
    const accessory = makeAccessory({})
    const client = makeClient()

    client.getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')
    client.getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')
    client.getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')

    expect(accessory.messages.warn).toHaveLength(1)
    expect(accessory.messages.debug).toHaveLength(2)
  })

  it('says it again for a different capability', () => {
    const accessory = makeAccessory({})
    const client = makeClient()

    client.getCapability(accessory, 'oscillationToggle', 'devices.capabilities.toggle')
    client.getCapability(accessory, 'lockToggle', 'devices.capabilities.toggle')

    expect(accessory.messages.warn).toHaveLength(2)
  })
})

describe('the payload each command turns into', () => {
  beforeEach(() => {
    resetReportedUnknowns()
  })

  const fullDevice = {
    powerSwitch: { type: 'devices.capabilities.on_off', instance: 'powerSwitch' },
    brightness: {
      type: 'devices.capabilities.range',
      instance: 'brightness',
      parameters: {
        range: { min: 1, max: 100 },
      },
    },
    colorRgb: { type: 'devices.capabilities.color_setting', instance: 'colorRgb' },
    colorTemperatureK: {
      type: 'devices.capabilities.color_setting',
      instance: 'colorTemperatureK',
      parameters: {
        range: { min: 2000, max: 9000 },
      },
    },
  }

  it('turns on and off into the one and zero the api expects', () => {
    const client = makeClient()
    const accessory = makeAccessory(fullDevice)

    expect(client.buildCapabilityPayload(accessory, { cmd: 'state', value: 'on' }).value).toBe(1)
    expect(client.buildCapabilityPayload(accessory, { cmd: 'state', value: 'off' }).value).toBe(0)
  })

  it('names the capability the device listed, not a guessed one', () => {
    const client = makeClient()
    const payload = client.buildCapabilityPayload(makeAccessory(fullDevice), { cmd: 'state', value: 'on' })

    expect(payload).toMatchObject({
      type: 'devices.capabilities.on_off',
      instance: 'powerSwitch',
    })
  })

  it('keeps brightness inside the range the device gave', () => {
    const client = makeClient()
    const accessory = makeAccessory(fullDevice)

    expect(client.buildCapabilityPayload(accessory, { cmd: 'brightness', value: 500 }).value).toBe(100)
    expect(client.buildCapabilityPayload(accessory, { cmd: 'brightness', value: 0 }).value).toBe(1)
    expect(client.buildCapabilityPayload(accessory, { cmd: 'brightness', value: 42 }).value).toBe(42)
  })

  it('passes a named capability straight through', () => {
    const client = makeClient()
    const payload = client.buildCapabilityPayload(makeAccessory({}), {
      cmd: 'openApi',
      instance: 'oscillationToggle',
      capabilityType: 'devices.capabilities.toggle',
      value: 1,
    })

    expect(payload).toMatchObject({ instance: 'oscillationToggle', value: 1 })
  })

  it('refuses a command it has no form of, rather than sending something empty', () => {
    const client = makeClient()

    expect(() => client.buildCapabilityPayload(makeAccessory({}), { cmd: 'nonsense', value: 1 }))
      .toThrow(/not supported via OpenAPI/)
  })

  it('refuses a scene the device does not offer', () => {
    // Sending an unknown scene name is accepted and silently ignored
    const client = makeClient()
    const accessory = makeAccessory({
      lightScene: {
        type: 'devices.capabilities.dynamic_scene',
        instance: 'lightScene',
        parameters: {
          options: [
            { name: 'Sunset', value: 1 },
          ],
        },
      },
    })

    expect(client.buildCapabilityPayload(accessory, { cmd: 'lightScene', value: 'Sunset' }).value).toBe(1)
    expect(() => client.buildCapabilityPayload(accessory, { cmd: 'lightScene', value: 'Nonexistent' }))
      .toThrow(/scene not available/)
  })
})

/**
 * The scene list is a second request per device at startup. Sent all at once,
 * the api answered the tail of a thirty-device list with 429s, and because the
 * failure was logged at debug the owner just saw scene selectors missing for
 * about half of their lights (#1362).
 */
describe('fetching scene lists at startup', () => {
  const sceneCapability = {
    type: 'devices.capabilities.dynamic_scene',
    instance: 'lightScene',
    parameters: { dataType: 'ENUM', options: [] },
  }
  const scenes = [
    {
      type: 'devices.capabilities.dynamic_scene',
      instance: 'lightScene',
      parameters: {
        options: [
          { name: 'Sunrise', value: 1 },
        ],
      },
    },
  ]
  const deviceList = ids => ({
    payload: {
      devices: ids.map(id => ({
        sku: 'H6199',
        device: id,
        deviceName: `Light ${id}`,
        capabilities: [sceneCapability],
      })),
    },
  })

  function makeClientWithApi(handler) {
    const warnings = []
    const debug = []
    const client = new OpenApiClient({
      config: { apiKey: 'test-key' },
      log: Object.assign(() => {}, {
        warn: msg => warnings.push(msg),
        debug: msg => debug.push(msg),
      }),
    })
    client.sceneFetchGapMs = 0
    client.sceneRetryDelaysMs = [0, 0]
    client.request = handler
    return { client, warnings, debug }
  }

  it('logs how long each request took, so a slow startup can be traced (#1414)', async () => {
    const { client, debug } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return deviceList(['A', 'B'])
      }
      return {
        payload: { capabilities: scenes },
      }
    })

    await client.getDevices()

    expect(debug).toHaveLength(3)
    expect(debug[0]).toMatch(/^\[OPENAPI\] fetched the device list \(2 device\(s\)\) in \d+\.\ds$/)
    expect(debug[1]).toMatch(/^\[OPENAPI\] fetched the scene list for Light A in \d+\.\ds$/)
    expect(debug[2]).toContain('Light B')
  })

  it('asks for the scene lists one at a time, not all at once', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const { client } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return deviceList(['A', 'B', 'C', 'D'])
      }
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise(resolve => setTimeout(resolve, 5))
      inFlight--
      return {
        payload: { capabilities: scenes },
      }
    })

    const devices = await client.getDevices()

    expect(maxInFlight).toBe(1)
    expect(devices.every(device => device.openApiInfo.byInstance.lightScene.parameters.options.length === 1)).toBe(true)
  })

  it('waits out a rate limit and tries again rather than dropping the device', async () => {
    let sceneCalls = 0
    const { client, warnings } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return deviceList(['A'])
      }
      sceneCalls++
      if (sceneCalls < 3) {
        throw Object.assign(new Error('Request failed with status code 429'), { status: 429 })
      }
      return {
        payload: { capabilities: scenes },
      }
    })

    const [device] = await client.getDevices()

    expect(sceneCalls).toBe(3)
    expect(device.openApiInfo.byInstance.lightScene.parameters.options).toHaveLength(1)
    expect(warnings).toHaveLength(0)
  })

  it('warns by name when a scene list cannot be fetched, and keeps the device', async () => {
    const { client, warnings } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return deviceList(['A', 'B'])
      }
      if (path.endsWith('/device/scenes')) {
        throw Object.assign(new Error('Request failed with status code 429'), { status: 429 })
      }
      return {}
    })

    const devices = await client.getDevices()

    expect(devices).toHaveLength(2)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('Light A')
    expect(warnings[0]).toContain('no scene selector')
  })

  /**
   * Diy scenes are not in the general scene list - they have an endpoint of
   * their own - so a selector with diy scenes turned on used to come up with
   * none of them (#1375).
   */
  it('fetches the diy scenes from their own list', async () => {
    const diyCapability = {
      type: 'devices.capabilities.dynamic_scene',
      instance: 'diyScene',
      parameters: { dataType: 'ENUM', options: [] },
    }
    const asked = []
    const { client } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return {
          payload: {
            devices: [
              {
                sku: 'H60B1',
                device: 'A',
                deviceName: 'Living Room',
                capabilities: [sceneCapability, diyCapability],
              },
            ],
          },
        }
      }
      asked.push(path)
      if (path.endsWith('/device/diy-scenes')) {
        return {
          payload: {
            capabilities: [
              {
                type: 'devices.capabilities.dynamic_scene',
                instance: 'diyScene',
                parameters: {
                  options: [
                    { name: 'My Party', value: 8241 },
                  ],
                },
              },
            ],
          },
        }
      }
      return {
        payload: { capabilities: scenes },
      }
    })

    const [device] = await client.getDevices()

    expect(asked).toEqual(['/router/api/v1/device/scenes', '/router/api/v1/device/diy-scenes'])
    expect(device.openApiInfo.byInstance.diyScene.parameters.options).toEqual([
      { name: 'My Party', value: 8241 },
    ])
    expect(device.openApiInfo.byInstance.lightScene.parameters.options).toHaveLength(1)
  })

  it('keeps the other scenes when only the diy list cannot be fetched', async () => {
    const diyCapability = {
      type: 'devices.capabilities.dynamic_scene',
      instance: 'diyScene',
      parameters: { dataType: 'ENUM', options: [] },
    }
    const { client, warnings } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return {
          payload: {
            devices: [
              {
                sku: 'H60B1',
                device: 'A',
                deviceName: 'Living Room',
                capabilities: [sceneCapability, diyCapability],
              },
            ],
          },
        }
      }
      if (path.endsWith('/device/diy-scenes')) {
        throw Object.assign(new Error('Request failed with status code 500'), { status: 500 })
      }
      return {
        payload: { capabilities: scenes },
      }
    })

    const [device] = await client.getDevices()

    expect(device.openApiInfo.byInstance.lightScene.parameters.options).toHaveLength(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('diy scene list for Living Room')
  })

  it('does not retry an error that is not a rate limit', async () => {
    let sceneCalls = 0
    const { client, warnings } = makeClientWithApi(async ({ path }) => {
      if (path.endsWith('/user/devices')) {
        return deviceList(['A'])
      }
      sceneCalls++
      throw Object.assign(new Error('Request failed with status code 500'), { status: 500 })
    })

    await client.getDevices()

    expect(sceneCalls).toBe(1)
    expect(warnings).toHaveLength(1)
  })
})

describe('a toggle govee reports as empty (#1395)', () => {
  function toggle(value) {
    return {
      type: 'devices.capabilities.toggle',
      instance: 'oscillationToggle',
      state: { value },
    }
  }

  it('leaves the state alone when polled, rather than reading it as off', async () => {
    const client = makeClient()
    client.request = async () => ({
      payload: {
        capabilities: [
          toggle(''),
        ],
      },
    })

    const state = await client.getState('H7107', 'AA:BB:CC:DD')

    expect(state.toggles?.oscillationToggle).toBeUndefined()
  })

  it('leaves the state alone in a live message too', () => {
    const state = normalizeMqttMessage({
      sku: 'H7107',
      capabilities: [
        toggle(''),
      ],
    })

    expect(state.toggles?.oscillationToggle).toBeUndefined()
  })

  it('still reads a real on and off', async () => {
    const client = makeClient()
    client.request = async () => ({
      payload: {
        capabilities: [
          toggle(1),
          {
            type: 'devices.capabilities.toggle',
            instance: 'lockToggle',
            state: { value: 0 },
          },
        ],
      },
    })

    const state = await client.getState('H7107', 'AA:BB:CC:DD')

    expect(state.toggles).toEqual({ oscillationToggle: true, lockToggle: false })
  })
})

describe('the live event connection', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps the api key out of the log when it connects', async () => {
    // The topic it subscribes to is `GA/<api key>`, and logging it put the key
    // in every log an owner pasted into an issue
    const lines = []
    const log = Object.assign((...args) => lines.push(args.join(' ')), {
      warn: (...args) => lines.push(args.join(' ')),
      debug: (...args) => lines.push(args.join(' ')),
    })
    vi.spyOn(mqtt, 'connectAsync').mockResolvedValue({
      on: () => {},
      subscribeAsync: async () => {},
    })
    const client = new OpenApiClient({
      config: { apiKey: 'secret-api-key' },
      log,
    })

    await client.connectMQTT()

    expect(lines.join('\n')).toContain('connected and subscribed')
    expect(lines.join('\n')).not.toContain('secret-api-key')
  })
})

describe('a monitor PM2.5 reading', () => {
  const airQuality = {
    type: 'devices.capabilities.property',
    instance: 'airQuality',
    state: { value: 14 },
  }

  it('is read when polled', async () => {
    const client = makeClient()
    client.request = async () => ({
      payload: {
        capabilities: [airQuality],
      },
    })

    const state = await client.getState('H5106', 'AA:BB:CC:DD')

    expect(state.airQuality).toBe(14)
  })

  it('is read in a live message too', () => {
    const state = normalizeMqttMessage({
      sku: 'H5106',
      capabilities: [airQuality],
    })

    expect(state.airQuality).toBe(14)
  })

  it.each([
    [''],
    [null],
    [undefined],
  ])('is left out when polled with an empty value (%j)', async (value) => {
    const client = makeClient()
    client.request = async () => ({
      payload: {
        capabilities: [
          {
            ...airQuality,
            state: { value },
          },
        ],
      },
    })

    const state = await client.getState('H5106', 'AA:BB:CC:DD')

    expect(state).not.toHaveProperty('airQuality')
  })

  it.each([
    [''],
    [null],
    [undefined],
  ])('is left out of a live message with an empty value (%j)', (value) => {
    const state = normalizeMqttMessage({
      sku: 'H5106',
      capabilities: [
        {
          ...airQuality,
          state: { value },
        },
      ],
    })

    expect(state).not.toHaveProperty('airQuality')
  })

  it('keeps a real reading of zero', () => {
    const state = normalizeMqttMessage({
      sku: 'H5106',
      capabilities: [
        {
          ...airQuality,
          state: { value: 0 },
        },
      ],
    })

    expect(state.airQuality).toBe(0)
  })
})
