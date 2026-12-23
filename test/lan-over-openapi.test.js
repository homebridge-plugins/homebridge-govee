import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import GoveePlatform from '../lib/platform.js'

/**
 * A light with both LAN and OpenAPI control is asked for its state over each,
 * every thirty seconds. Commands go out over LAN, and Govee's cloud does not
 * always notice: hours after a light had been turned off over LAN the cloud was
 * still reporting it as on at 100%. The two answers were shown in turn, so the
 * tile went on and off every thirty seconds with the light itself off (#1438).
 */

const LAN_OFF = {
  onOff: 0,
  brightness: 97,
  color: { r: 245, g: 242, b: 255 },
  colorTemInKelvin: 0,
}
const CLOUD_ON = {
  online: true,
  onOff: 1,
  brightness: 100,
  colorTemInKelvin: 7000,
}

let accessory
let platform

function receive(source, state) {
  GoveePlatform.prototype.receiveDeviceUpdate.call(platform, accessory, { source, state })
}

function lastUpdate() {
  return accessory.control.externalUpdate.mock.lastCall?.[0]
}

beforeEach(() => {
  vi.useFakeTimers()
  platform = {
    api: {
      hap: {
        uuid: {
          generate: id => id,
        },
      },
    },
    config: { lanRefreshTime: 30 },
  }
  accessory = {
    displayName: 'Backyard',
    context: { gvDeviceId: 'AA:BB', gvModel: 'H805C' },
    control: {
      externalUpdate: vi.fn(),
    },
    logDebug: vi.fn(),
    logWarn: vi.fn(),
  }
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a light that answers over both lan and the openapi', () => {
  it('keeps the state the light gave over lan when the cloud says otherwise', () => {
    receive('LAN', LAN_OFF)
    expect(lastUpdate()).toMatchObject({ state: 'off', brightness: 97 })
    accessory.control.externalUpdate.mockClear()

    vi.advanceTimersByTime(1000)
    receive('OPENAPI', CLOUD_ON)

    const shown = lastUpdate() ?? {}
    expect(shown).not.toHaveProperty('state')
    expect(shown).not.toHaveProperty('brightness')
    expect(shown).not.toHaveProperty('kelvin')
  })

  it('still takes what only the cloud reports', () => {
    receive('LAN', LAN_OFF)
    receive('OPENAPI', {
      ...CLOUD_ON,
      toggles: { gradientToggle: true },
    })

    expect(lastUpdate()).toMatchObject({
      toggles: { gradientToggle: true },
    })
  })

  it('goes back to the cloud once the light stops answering over lan', () => {
    receive('LAN', LAN_OFF)
    vi.advanceTimersByTime(91000)
    receive('OPENAPI', CLOUD_ON)

    expect(lastUpdate()).toMatchObject({ state: 'on', brightness: 100 })
  })

  it('does not ignore the cloud for hours when lan is only refreshed every few hours', () => {
    platform.config.lanRefreshTime = 7200
    receive('LAN', LAN_OFF)
    vi.advanceTimersByTime(301000)
    receive('OPENAPI', CLOUD_ON)

    expect(lastUpdate()).toMatchObject({ state: 'on' })
  })

  it('uses the cloud for a light that never answers over lan', () => {
    receive('OPENAPI', CLOUD_ON)

    expect(lastUpdate()).toMatchObject({ state: 'on', brightness: 100 })
  })
})
