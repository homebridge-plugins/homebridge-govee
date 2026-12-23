import { describe, expect, it } from 'vitest'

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
