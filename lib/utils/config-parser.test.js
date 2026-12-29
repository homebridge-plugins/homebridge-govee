import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { applyUserConfig } from './config-parser.js'
import platformConsts from './constants.js'

/**
 * Config parsing had no cover at all, and it decides what every setting a user
 * types actually means. These went in when it was lifted out of the platform,
 * so the move could be shown to have changed nothing.
 */

function parse(userConfig) {
  const warnings = []
  const platform = {
    log: Object.assign(() => {}, {
      warn: (...args) => warnings.push(args.join(' ')),
    }),
    config: { ...platformConsts.defaultConfig },
    deviceConf: {},
    ignoredDevices: [],
  }
  applyUserConfig(platform, { platform: 'Govee', name: 'Govee', ...userConfig })
  return { ...platform, warnings }
}

describe('reading the account settings', () => {
  it('keeps a value that was filled in', () => {
    expect(parse({ username: 'someone@example.com' }).config.username).toBe('someone@example.com')
  })

  it.each(['', 123, null])('ignores %p rather than trying to use it', (value) => {
    const { config, warnings } = parse({ username: value })
    expect(config.username).toBe(platformConsts.defaultConfig.username)
    expect(warnings.join(' ')).toContain('username')
  })
})

describe('reading a switch that was typed as text', () => {
  it('treats the word false as off, which is what the user meant', () => {
    // Some config editors write booleans as strings, and "false" is truthy
    expect(parse({ bleDisable: 'false' }).config.bleDisable).toBe(false)
  })

  it('says it had to interpret it', () => {
    expect(parse({ bleDisable: 'false' }).warnings.join(' ')).toContain('bleDisable')
  })

  it('takes a real boolean as it is', () => {
    expect(parse({ bleDisable: true }).config.bleDisable).toBe(true)
    expect(parse({ bleDisable: false }).config.bleDisable).toBe(false)
  })

  it('parses tapToRunSwitches as a boolean (defaulting to false)', () => {
    expect(parse({}).config.tapToRunSwitches).toBe(false)
    expect(parse({ tapToRunSwitches: true }).config.tapToRunSwitches).toBe(true)
    expect(parse({ tapToRunSwitches: 'true' }).config.tapToRunSwitches).toBe(true)
    expect(parse({ tapToRunSwitches: 'false' }).config.tapToRunSwitches).toBe(false)
  })
})

describe('reading a number', () => {
  it('raises one below the minimum, rather than using it', () => {
    const { config, warnings } = parse({ httpRefreshTime: 1 })
    expect(config.httpRefreshTime).toBe(platformConsts.minValues.httpRefreshTime)
    expect(warnings.join(' ')).toContain('httpRefreshTime')
  })

  it('falls back to the default when it is not a number at all', () => {
    const { config } = parse({ httpRefreshTime: 'often' })
    expect(config.httpRefreshTime).toBe(platformConsts.defaultValues.httpRefreshTime)
  })

  it('keeps a sensible one', () => {
    expect(parse({ httpRefreshTime: 60 }).config.httpRefreshTime).toBe(60)
  })
})

describe('reading the subnets to scan', () => {
  it('keeps the ones that look like subnets', () => {
    const { config } = parse({ lanScanSubnets: '192.168.1.0/24, 10.0.0.0/8' })
    expect(config.lanScanSubnets).toEqual(['192.168.1.0/24', '10.0.0.0/8'])
  })

  it('drops anything that is not one', () => {
    const { config } = parse({ lanScanSubnets: '192.168.1.0/24, not-a-subnet' })
    expect(config.lanScanSubnets).toEqual(['192.168.1.0/24'])
  })

  it('ignores the setting when none of it makes sense', () => {
    const { warnings } = parse({ lanScanSubnets: 'nonsense' })
    expect(warnings.join(' ')).toContain('lanScanSubnets')
  })
})

describe('reading the per-device settings', () => {
  it('files them under the device id', () => {
    const { deviceConf } = parse({
      lightDevices: [
        { deviceId: 'AA:BB:CC:DD', label: 'Hallway' },
      ],
    })
    expect(deviceConf['AA:BB:CC:DD'].label).toBe('Hallway')
  })

  it('skips an entry with no device id, since there is nothing to attach it to', () => {
    const { deviceConf, warnings } = parse({
      lightDevices: [
        { label: 'Nowhere' },
      ],
    })
    expect(Object.keys(deviceConf)).toHaveLength(0)
    expect(warnings.join(' ')).toContain('lightDevices')
  })

  it('remembers a device the owner asked to ignore', () => {
    const { ignoredDevices } = parse({
      lightDevices: [
        { deviceId: 'AA:BB:CC:DD', ignoreDevice: true },
      ],
    })
    expect(ignoredDevices).toHaveLength(1)
  })

  it('only accepts a choice that is one of the offered ones', () => {
    const good = parse({
      switchDevices: [
        { deviceId: 'AA:BB', showAs: 'switch' },
      ],
    })
    expect(good.deviceConf['AA:BB'].showAs).toBe('switch')

    const bad = parse({
      switchDevices: [
        { deviceId: 'AA:BB', showAs: 'teapot' },
      ],
    })
    expect(bad.deviceConf['AA:BB'].showAs).toBeUndefined()
    expect(bad.warnings.join(' ')).toContain('showAs')
  })

  it('keeps the ask-for-status setting on an outlet (#1379)', () => {
    const { deviceConf, warnings } = parse({
      switchDevices: [
        { deviceId: 'AA:BB', awsPolling: true },
      ],
    })
    expect(deviceConf['AA:BB'].awsPolling).toBe(true)
    expect(warnings.join(' ')).not.toContain('awsPolling')
  })

  it('strips spaces out of an address someone pasted', () => {
    const { deviceConf } = parse({
      lightDevices: [
        { deviceId: 'AA:BB', customIPAddress: ' 192.168.1.50 ' },
      ],
    })
    expect(deviceConf['AA:BB'].customIPAddress).toBe('192.168.1.50')
  })

  it('keeps the sensor of a plug that is shown as a heater', () => {
    // It was read as a scene, so the plug was removed from homekit at the next start
    const read = (temperatureSource) => {
      const { deviceConf, warnings } = parse({
        switchDevices: [
          { deviceId: 'AA:BB:CC:DD:EE:FF:00:11', showAs: 'heater', temperatureSource },
        ],
      })
      return { sensor: deviceConf['AA:BB:CC:DD:EE:FF:00:11'].temperatureSource, warnings }
    }

    expect(read('11:22:33:44:55:66:77:8A')).toEqual({ sensor: '11:22:33:44:55:66:77:8A', warnings: [] })
    expect(read(' 11:22:33:44:55:66:77:8a ').sensor).toBe('11:22:33:44:55:66:77:8A')
    // An ewelink id
    expect(read('a48000abcd').sensor).toBe('a48000abcd')
    expect(read('').sensor).toBeUndefined()
    expect(read({ sceneCode: '1' }).warnings.join()).toContain('temperatureSource')
  })

  it('parses sceneSelectorScenes as a deduplicated list of scene names', () => {
    const { deviceConf, warnings } = parse({
      lightDevices: [
        {
          deviceId: 'AA:BB',
          sceneSelectorScenes: [' Forest ', 'forest', '', 'Sunset', 42],
        },
      ],
    })
    expect(deviceConf['AA:BB'].sceneSelectorScenes).toEqual(['Forest', 'Sunset'])
    expect(warnings).toEqual([])

    const bad = parse({
      lightDevices: [
        { deviceId: 'AA:BB', sceneSelectorScenes: 'Forest' },
      ],
    })
    expect(bad.deviceConf['AA:BB'].sceneSelectorScenes).toBeUndefined()
    expect(bad.warnings.join(' ')).toContain('sceneSelectorScenes')
  })

  it('parses sceneSelectorVideoModes as a light-device boolean option', () => {
    const enabled = parse({
      lightDevices: [
        { deviceId: 'AA:BB', sceneSelectorVideoModes: true },
      ],
    })
    expect(enabled.deviceConf['AA:BB'].sceneSelectorVideoModes).toBe(true)
    expect(enabled.warnings).toEqual([])

    const quoted = parse({
      lightDevices: [
        { deviceId: 'AA:BB', sceneSelectorVideoModes: 'false' },
      ],
    })
    expect(quoted.deviceConf['AA:BB'].sceneSelectorVideoModes).toBe(false)
    expect(quoted.warnings.join(' ')).toContain('sceneSelectorVideoModes')

    const unset = parse({
      lightDevices: [
        { deviceId: 'AA:BB', sceneSelector: true },
      ],
    })
    expect(unset.deviceConf['AA:BB'].sceneSelectorVideoModes).toBeUndefined()
    expect(unset.warnings).toEqual([])
  })
})

describe('reading the openapi settings', () => {
  // These two were in the schema and read by the platform, but had no case here,
  // so the user was told to remove them and the values never took effect
  it('turns openapi off when the box is ticked', () => {
    const { config, warnings } = parse({ openApiDisable: true })
    expect(config.openApiDisable).toBe(true)
    expect(warnings.join(' ')).not.toContain('openApiDisable')
  })

  it('keeps the refresh interval that was asked for', () => {
    const { config, warnings } = parse({ openApiRefreshTime: 300 })
    expect(config.openApiRefreshTime).toBe(300)
    expect(warnings.join(' ')).not.toContain('openApiRefreshTime')
  })

  it('raises a refresh interval below the minimum', () => {
    expect(parse({ openApiRefreshTime: 5 }).config.openApiRefreshTime)
      .toBe(platformConsts.minValues.openApiRefreshTime)
  })
})

describe('settings it should not comment on', () => {
  it('says nothing about the two Homebridge adds itself', () => {
    expect(parse({}).warnings).toEqual([])
  })

  it('warns about one it does not recognise, so a typo is visible', () => {
    expect(parse({ nonsenseSetting: true }).warnings.join(' ')).toContain('nonsenseSetting')
  })
})

describe('reading the password from a file (passwordFile)', () => {
  const dirs = []
  afterAll(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))

  function secretFile(content) {
    const dir = mkdtempSync(join(tmpdir(), 'govee-test-'))
    dirs.push(dir)
    const file = join(dir, 'password')
    writeFileSync(file, content, { mode: 0o600 })
    return file
  }

  // parse() with error lines captured too
  function parseWithErrors(userConfig) {
    const errors = []
    const warnings = []
    const platform = {
      log: Object.assign(() => {}, {
        warn: (...args) => warnings.push(args.join(' ')),
        error: (...args) => errors.push(args.join(' ')),
      }),
      config: { ...platformConsts.defaultConfig },
      deviceConf: {},
      ignoredDevices: [],
    }
    applyUserConfig(platform, { platform: 'Govee', name: 'Govee', ...userConfig })
    return { ...platform, errors, warnings }
  }

  it('changes nothing when it is not set', () => {
    const { config, errors, warnings } = parseWithErrors({ username: 'me@example.com', password: 'inline' })
    expect(config.password).toBe('inline')
    expect([
      ...errors,
      ...warnings,
    ]).toEqual([])
  })

  it('keeps spaces that are part of the password, as the password setting does', () => {
    expect(parseWithErrors({
      passwordFile: secretFile(' pass word \n'),
    }).config.password).toBe(' pass word ')
    expect(parseWithErrors({
      passwordFile: secretFile('from-file\r\n'),
    }).config.password).toBe('from-file')
  })

  it('uses the file, not the password setting, and drops a final line ending', () => {
    const { config, errors, warnings } = parseWithErrors({
      password: 'inline',
      passwordFile: secretFile('from-file\n'),
    })
    expect(config.password).toBe('from-file')
    expect([
      ...errors,
      ...warnings,
    ]).toEqual([])
  })

  it.each([
    [
      'missing',
      () => join(mkdtempSync(join(tmpdir(), 'govee-test-')), 'no-such-file'),
      'can not be read (no such file)',
    ],
    [
      'empty',
      () => secretFile('\n'),
      'is empty',
    ],
    [
      'blank',
      () => secretFile('   \n'),
      'is empty',
    ],
    [
      'not a full path',
      () => 'relative/password',
      'must be the full path of a file',
    ],
  ])('a %s file turns the login off instead of falling back to the password setting', (_, file, why) => {
    const { config, errors } = parseWithErrors({
      username: 'me@example.com',
      password: 'inline',
      passwordFile: file(),
    })
    expect(config.password).toBe('')
    expect(errors.join(' ')).toContain(why)
    expect(errors.join(' ')).toContain('the password setting is not used instead')
  })

  it('never repeats a value that is not a path, in case a password was pasted there', () => {
    const { errors } = parseWithErrors({ passwordFile: 'hunter2' })
    expect(errors.join(' ')).not.toContain('hunter2')
  })

  it('expands ~/ to the home folder of the user Homebridge runs as', () => {
    const { errors } = parseWithErrors({ passwordFile: '~/govee-test-surely-missing' })
    expect(errors.join(' ')).toContain(join(homedir(), 'govee-test-surely-missing'))
  })

  it('ignores a passwordFile that is not text, like the other account settings', () => {
    const { config, warnings } = parseWithErrors({ password: 'inline', passwordFile: 42 })
    expect(config.password).toBe('inline')
    expect(warnings.join(' ')).toContain('passwordFile')
  })
})
