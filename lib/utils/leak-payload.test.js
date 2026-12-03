import { describe, expect, it } from 'vitest'

import { parseDeviceUpdate } from './response-parser.js'

/**
 * A leak sensor's state as the OpenAPI reports it, `{ state: { leakDetected } }`.
 */
describe('reading a leak sensor update from the openapi', () => {
  it('clears the leak when the sensor reports dry (#1381)', () => {
    // the exact payload an h5059 sent after a wet/dry test, which was turned
    // away as unrecognised because false was read as "not there"
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { leakDetected: false },
    }, { gvModel: 'H5059' })
    expect(data.leakDetected).toBe(false)
  })

  it('reports the leak when the sensor reports wet', () => {
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { leakDetected: true },
    }, { gvModel: 'H5059' })
    expect(data.leakDetected).toBe(true)
  })
})

/**
 * The Govee app shows a leak sensor as online from the HTTP device record,
 * `gwonline && online`. The OpenAPI reported H5058s behind a gateway as
 * offline while the app showed them fine, so a leak sensor's online state is
 * taken from the HTTP record only (#1421).
 */
describe('reading a leak sensor\'s online state', () => {
  it('ignores the openapi online state for a leak sensor', () => {
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { online: false },
    }, { gvModel: 'H5058' })
    expect(data.online).toBeUndefined()
  })

  it('takes the online state from the http device record', () => {
    const online = parseDeviceUpdate({
      source: 'HTTP',
      online: true,
      leakDetected: false,
    }, { gvModel: 'H5058' })
    expect(online.online).toBe(true)

    const offline = parseDeviceUpdate({
      source: 'HTTP',
      online: false,
      leakDetected: false,
    }, { gvModel: 'H5058' })
    expect(offline.online).toBe(false)
  })

  it('still takes the openapi online state for other devices', () => {
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { online: false },
    }, { gvModel: 'H5179' })
    expect(data.online).toBe(false)
  })
})
