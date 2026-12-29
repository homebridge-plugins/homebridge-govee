import { describe, expect, it } from 'vitest'

import { parseDeviceUpdate } from '../utils/response-parser.js'
import OpenApiClient, { normalizeMqttMessage } from './openapi.js'

function capabilities(value) {
  return [
    {
      instance: 'sensorTemperature',
      state: { value },
    },
    {
      instance: 'sensorHumidity',
      state: { value },
    },
  ]
}

async function poll(value) {
  const client = new OpenApiClient({
    config: { apiKey: 'test-key' },
    log: () => {},
  })
  client.request = async () => ({
    payload: {
      capabilities: capabilities(value),
    },
  })
  return client.getState('H5106', 'AA:BB:CC:DD')
}

function live(value) {
  return normalizeMqttMessage({
    sku: 'H5106',
    capabilities: capabilities(value),
  })
}

// Read as a number, an empty value is 0 - which would show as a real reading of
// 0% and, for an account set to Fahrenheit, -17.78°C
describe('a sensor reading govee reports as empty', () => {
  it.each([
    [''],
    [null],
    [undefined],
  ])('is left out when polled (%j)', async (value) => {
    const state = await poll(value)

    expect(state).not.toHaveProperty('sensorTemperature')
    expect(state).not.toHaveProperty('sensorHumidity')
  })

  it.each([
    [''],
    [null],
    [undefined],
  ])('is left out of a live message (%j)', (value) => {
    const state = live(value)

    expect(state).not.toHaveProperty('sensorTemperature')
    expect(state).not.toHaveProperty('sensorHumidity')
  })

  it('still reads a real zero', async () => {
    const expected = {
      sensorTemperature: 0,
      sensorHumidity: 0,
    }

    expect(await poll(0)).toMatchObject(expected)
    expect(live(0)).toMatchObject(expected)
  })
})

// Every value goes through the same check. A heater was shown as off, a leak
// sensor as dry and a new filter as used up, while Govee had said nothing
describe('any other value govee reports as empty', () => {
  const NAMES = [
    'online',
    'powerSwitch',
    'brightness',
    'colorRgb',
    'colorTemperatureK',
    'workMode',
    'filterLifeTime',
    'humidity',
    'hdmiSource',
    'targetTemperature',
    'oscillationToggle',
  ]
  const EVENTS = ['bodyAppearedEvent', 'lackWaterEvent']
  const list = (names, value) => names.map(instance => ({
    instance,
    state: { value },
  }))

  async function pollAll(names, value) {
    const client = new OpenApiClient({
      config: { apiKey: 'test-key' },
      log: () => {},
    })
    client.request = async () => ({
      payload: {
        capabilities: list(names, value),
      },
    })
    return client.getState('H7130', 'AA:BB:CC:DD')
  }

  it.each([
    [''],
    [null],
    [undefined],
  ])('is left out (%j)', async (value) => {
    expect(await pollAll(NAMES, value)).toEqual({})
    expect(normalizeMqttMessage({
      sku: 'H7130',
      capabilities: list([
        ...NAMES,
        ...EVENTS,
      ], value),
    })).toEqual({})
  })

  it.each([
    [0, 'off'],
    [1, 'on'],
  ])('still reads a real power value of %i', async (value, state) => {
    const polled = await pollAll(['powerSwitch'], value)
    const pushed = normalizeMqttMessage({
      sku: 'H7130',
      capabilities: list(['powerSwitch'], value),
    })

    expect(parseDeviceUpdate({ source: 'OPENAPI', state: polled }, { gvModel: 'H7130' }).state).toBe(state)
    expect(parseDeviceUpdate({ source: 'OPENAPI', state: pushed }, { gvModel: 'H7130' }).state).toBe(state)
  })

  it('still reads a device that is offline', async () => {
    expect(await pollAll(['online'], false)).toEqual({ online: false })
  })
})
