import { describe, expect, it } from 'vitest'

import { parseDeviceUpdate } from './response-parser.js'

describe('the PM2.5 reading from the openapi', () => {
  it('is passed on to the device', () => {
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { online: true, airQuality: 14 },
    }, { gvModel: 'H5106' })

    expect(data.pm25).toBe(14)
  })

  it('is left out when the payload carries none', () => {
    const data = parseDeviceUpdate({
      source: 'OPENAPI',
      state: { online: true },
    }, { gvModel: 'H5106' })

    expect(data).not.toHaveProperty('pm25')
  })
})
