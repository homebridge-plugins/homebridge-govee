import { describe, expect, it } from 'vitest'

import GoveePlatform from '../lib/platform.js'
import { makePlatform } from './harness.js'

/**
 * The owner of a model the plugin does not know is asked to post its record on
 * GitHub, where everybody can read it.
 */
describe('a model that is not supported', () => {
  it('is logged without the private values, which only debug mode shows', () => {
    const instance = new GoveePlatform()
    const { log } = Object.assign(instance, makePlatform())

    instance.initialiseDevice({
      device: '11:22:AA:BB:CC:DD:EE:FF',
      deviceName: 'New Device',
      model: 'H9999',
      httpInfo: {
        deviceExt: {
          deviceSettings: JSON.stringify({ topic: 'GD/0123456789abcdef', wifiName: 'Home Wifi' }),
        },
        versionSoft: '1.00.21',
      },
    })

    const lines = level => log.entries
      .filter(entry => entry.level === level)
      .map(entry => entry.args.join(' '))
      .join('\n')
    const normal = `${lines('warn')}${lines('info')}`
    expect(normal).toContain('H9999')
    expect(normal).toContain('1.00.21')
    expect(normal).not.toContain('AA:BB')
    expect(normal).not.toContain('GD/')
    expect(normal).not.toContain('Home Wifi')
    expect(lines('debug')).toContain('11:22:AA:BB:CC:DD:EE:FF')
  })
})
