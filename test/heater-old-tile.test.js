import { describe, expect, it } from 'vitest'

import deviceHeater1A from '../lib/device/heater1a.js'
import deviceHeater1B from '../lib/device/heater1b.js'
import deviceHeater2 from '../lib/device/heater2.js'
import { makeAccessory, makePlatform } from './harness.js'

/**
 * A heater keeps its saved accessory when its model moves to the heater2 models
 * (the H713B in #1386, the H713C in #1440). The tile it had must not stay
 * behind next to the new ones, as nothing answers it any more.
 */
function moveToHeater2(from, model) {
  const accessory = makeAccessory(model)
  accessory.control = new from(makePlatform(), accessory)
  const { UUID } = accessory

  accessory.control = new deviceHeater2(makePlatform(), accessory)

  expect(accessory.UUID).toBe(UUID)
  return accessory.services.map(service => service.type).sort()
}

// The H713C has no night light, so it gets no light tile
const HEATER2_TILES = {
  H713B: [
    'AccessoryInformation',
    'Fan',
    'HeaterCooler',
    'Lightbulb',
  ],
  H713C: ['AccessoryInformation', 'Fan', 'HeaterCooler'],
}

describe('a heater whose model moves to the heater2 models', () => {
  it.each(['H713B', 'H713C'])('loses the plain fan tile an %s had without temperature reporting', (model) => {
    expect(moveToHeater2(deviceHeater1A, model)).toEqual(HEATER2_TILES[model])
  })

  it('keeps the heater and fan tiles it had with temperature reporting', () => {
    expect(moveToHeater2(deviceHeater1B, 'H713C')).toEqual(HEATER2_TILES.H713C)
  })
})
