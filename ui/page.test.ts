import { flushPromises, openPage } from '@bwp91/plugin-ui-kit/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ui from './main.js'
import sample from './sample.js'

afterEach(() => {
  document.body.innerHTML = ''
})

function open(data = {}) {
  return openPage(ui, {
    ...sample,
    ...data,
  }, 'Govee')
}
const MARK = '"><img src=x onerror=alert(1)>'
const lampEntry = sample.config.lightDevices[0]

describe('the settings page', () => {
  it('keeps all settings as they were when a user looks around and saves', async () => {
    const { click, host } = await open()
    for (const { label } of [...ui.tabs, ui.tabs[0]]) {
      await click(label)
      await flushPromises()
    }
    expect(host.save()).toEqual([
      { platform: 'Govee', ...sample.config },
    ])
  })

  it('gives a new user the first settings', async () => {
    const { click, host } = await open({ config: undefined })
    await click('Continue →')
    expect(host.save()).toEqual([
      { platform: 'Govee', name: 'Govee' },
    ])
  })
})

describe('my devices', () => {
  async function openDevices(data = {}, name?: string) {
    const opened = await open(data)
    await opened.click('My Devices')
    if (name) {
      await opened.choose('Device', name)
    }
    const rows = () => Object.fromEntries(opened.page.findAll('tbody tr').filter(row => row.find('th').exists()).map(row => [
      row.find('th').text(),
      row.find('td').text(),
    ]))
    return { ...opened, rows }
  }

  it('shows the details, and only the rows that say something about this device', async () => {
    const { choose, rows, text } = await openDevices({}, 'Lamp')
    expect(rows()).toEqual({
      'AWS Enabled': 'Yes',
      'AWS Supported': 'Yes',
      'Bluetooth Address': 'AA:BB:CC:DD:EE:F1',
      'Bluetooth Enabled': 'No',
      'Bluetooth Name': 'Govee_H6008_F1',
      'Bluetooth Supported': 'Yes',
      'Firmware Version': '1.02.03',
      'Govee Device ID': 'AA:BB:CC:DD:EE:FF:00:01',
      'Govee Model': 'H6008',
      'Hardware Version': '3.01.01',
      'IP Address': '192.0.2.10',
      'Kelvin Range': '2000K - 9000K',
      'LAN Enabled': 'Yes',
      'LAN Supported': 'Yes',
      'OpenAPI Enabled': 'Yes',
      'OpenAPI Supported': 'Yes',
      'Supported Commands': 'turn, brightness',
    })
    await choose('Device', 'Heater')
    expect(rows()).toEqual({
      'AWS Supported': 'No',
      'Bluetooth Supported': 'No',
      'Firmware Version': 'N/A',
      'Govee Device ID': 'AA:BB:CC:DD:EE:FF:00:03',
      'Govee Model': 'H7131',
      'Hardware Version': 'N/A',
      'Humidity Range': '40% - 80%',
      'LAN Supported': 'No',
      'OpenAPI Supported': 'No',
      'Temperature Range': '5°C - 30°C',
    })
    expect(text()).toContain('Active connections: LAN (1), AWS (2), OpenAPI (1)')
  })

  it('leaves out the Tap-to-Run switches', async () => {
    const { page, text } = await openDevices()
    expect(page.findAll('option').map(option => option.text())).toEqual(['Heater', 'Lamp', 'Strip'])
    expect(text()).toContain('Total devices: 3')
  })

  it.each([
    { gvDeviceId: 'x', isTapToRunSwitch: true },
    { gvDeviceId: 'x', gvModel: 'Tap-to-Run' },
    { gvDeviceId: 'ttr_1' },
  ])('knows a Tap-to-Run switch by %o alone', async (context) => {
    const { page } = await openDevices({
      accessories: [
        { UUID: '1', displayName: 'Movie Night', context },
      ],
    })
    expect(page.findAll('option').map(option => option.text())).toEqual(['No Devices'])
  })

  // A device in the home network can say anything about itself
  it.each([
    { bleAddress: MARK, hasBleControl: true },
    { bleName: MARK, hasBleControl: true },
    { firmware: MARK },
    { gvDeviceId: MARK },
    { gvModel: MARK },
    { hardware: MARK },
    { hasLanControl: true, ipAddress: MARK, useLanControl: true },
    { maxHumi: MARK, minHumi: 0 },
    { maxTemp: MARK, minTemp: 0 },
    {
      supportedCmds: [MARK],
    },
    {
      supportedCmdsOpts: {
        colorTem: {
          range: { max: 1, min: MARK },
        },
      },
    },
  ])('shows what a device says as text: %o', async (context) => {
    const { page } = await openDevices({
      accessories: [
        {
          UUID: '1',
          displayName: MARK,
          context: { gvDeviceId: 'AA:BB', gvModel: 'H6008', ...context },
        },
      ],
    })
    expect(page.find('thead').text()).toContain(MARK)
    expect(page.find('tbody').text()).toContain(MARK)
    expect(page.find('img[src="x"]').exists()).toBe(false)
  })

  it('shows the picture without building html from its address', async () => {
    const image = `https://example.com/${MARK}`
    const { page } = await openDevices({
      accessories: [
        {
          UUID: '1',
          displayName: 'Lamp',
          context: { gvDeviceId: 'AA:BB', image },
        },
      ],
    })
    expect(page.findAll('tbody img').map(img => img.attributes('src'))).toEqual([image])
  })

  it('puts each device in the list for its model', async () => {
    const { click, host } = await openDevices()
    await click('Add all devices to the config')
    expect(host.save()).toEqual([
      {
        platform: 'Govee',
        ...sample.config,
        heaterDevices: [
          { deviceId: 'AA:BB:CC:DD:EE:FF:00:03', label: 'Heater' },
        ],
        lightDevices: [
          lampEntry,
          { deviceId: 'AA:BB:CC:DD:EE:FF:00:02', label: 'Strip' },
        ],
      },
    ])
  })

  it('really removes all devices', async () => {
    const { click, host } = await openDevices()
    await click('Remove all devices from the config')
    await click('Confirm: Remove all devices from the config')
    expect(host.save()).toEqual([
      { platform: 'Govee', name: 'Govee', username: 'user@example.com' },
    ])
  })

  it('turns LAN Control off and on at the light, and changes no settings', async () => {
    const setLan = vi.fn(sample.requests['/setLanControl'])
    const { choose, click, host, rows, text } = await openDevices({
      requests: { ...sample.requests, '/setLanControl': setLan },
    }, 'Lamp')
    await click('Turn Off LAN Control')
    expect(setLan).toHaveBeenLastCalledWith({ deviceId: 'AA:BB:CC:DD:EE:FF:00:01', enable: false })
    expect(text()).toContain('LAN Control is off.')
    expect(rows()).toMatchObject({ 'LAN Supported': 'No' })
    expect(rows()).not.toHaveProperty('IP Address')

    await click('Turn On LAN Control')
    expect(setLan).toHaveBeenLastCalledWith({ deviceId: 'AA:BB:CC:DD:EE:FF:00:01', enable: true })
    expect(text()).toContain('Turn Off LAN Control')
    expect(host.save()).toEqual([
      { platform: 'Govee', ...sample.config },
    ])

    // This light cannot be reached through AWS
    await choose('Device', 'Strip')
    expect(text()).not.toContain('LAN Control')
  })

  it('does not ask again when the light cannot do LAN Control', async () => {
    const { page, text } = await openDevices({
      requests: {
        ...sample.requests,
        '/setLanControl': () => ({ message: 'Not for this firmware.', outcome: 'firmware_disallowed' }),
      },
    }, 'Lamp')
    const button = page.findAll('li button').at(-1)!
    await button.trigger('click')
    await flushPromises()
    expect(text()).toContain('Not for this firmware.')
    expect(button.attributes('disabled')).toBeDefined()
  })
})

describe('the scene picker', () => {
  async function openScenes(data = {}) {
    const opened = await open(data)
    const go = async (label: string) => {
      await opened.click(label)
      await flushPromises()
    }
    await go('Scene Picker')
    const rows = () => opened.page.findAll('.scenes label')
    const row = (name: string) => rows().find(x => x.text().includes(name))!
    return {
      ...opened,
      go,
      names: () => rows().map(x => x.find('.switch').text()),
      ticked: () => rows().filter(x => x.find('input').element.checked).map(x => x.find('.switch').text()),
      tick: async (name: string, on = true) => {
        await row(name).find('input').setValue(on)
        await flushPromises()
      },
    }
  }

  it('shows the scenes of the light, with the chosen ones ticked', async () => {
    const { names, text, ticked } = await openScenes()
    expect(names()).toEqual(['Sunrise', 'Sunset', 'Movie Night'])
    expect(ticked()).toEqual(['Sunrise'])
    expect(text()).toContain('Model: H6008 · 3 scenes loaded')
    expect(text()).toContain('Selected: 1 of 3 scenes')
  })

  it('shows which scenes go over the home network, and finds them with a search for lan', async () => {
    const { names, page, text } = await openScenes({
      requests: {
        ...sample.requests,
        '/getScenesForDevice': () => ({
          categories: ['Natural', 'OpenAPI'],
          lanLightCount: 1,
          model: 'H6008',
          openApiLightCount: 2,
          scenes: [
            {
              name: 'Sunrise',
              category: 'Natural',
              source: 'lightScene',
              transport: 'lan',
            },
            {
              name: 'Aurora',
              category: 'OpenAPI',
              source: 'lightScene',
              transport: 'openApi',
            },
          ],
          usesOpenApi: true,
        }),
      },
    })
    expect(text()).toContain('2 scenes (1 LAN-first, 1 OpenAPI-only)')
    expect(page.findAll('.scenes label').map(row => row.findAll('.badge').map(x => x.text()))).toEqual([
      ['LAN', 'Natural'],
      ['OpenAPI'],
    ])
    await page.find('input[type=search]').setValue('lan')
    expect(names()).toEqual(['Sunrise'])
  })

  it('puts a ticked scene in the settings of the light, and keeps its other settings', async () => {
    const { host, tick, ticked } = await openScenes()
    await tick('Sunset')
    await tick('Movie Night')
    expect(ticked()).toEqual(['Sunrise', 'Sunset', 'Movie Night'])
    expect(host.save()[0].lightDevices).toEqual([
      {
        ...lampEntry,
        sceneSelectorScenes: ['Sunrise', 'Sunset', 'Movie Night'],
        sceneSelectorTapToRun: true,
      },
    ])
  })

  it('keeps every tick when a user ticks fast', async () => {
    const { host, page } = await openScenes()
    const boxes = page.findAll('.scenes input')
    await Promise.all([
      boxes[1].setValue(true),
      boxes[2].setValue(true),
    ])
    await flushPromises()
    expect(host.save()[0].lightDevices[0].sceneSelectorScenes).toEqual(['Sunrise', 'Sunset', 'Movie Night'])
  })

  it('adds a light that has no settings yet, and takes it out again with Clear, also after another tab (#1420)', async () => {
    const { choose, click, go, host, tick } = await openScenes()
    await choose('Light', 'Strip')
    await flushPromises()
    await tick('Forest')
    expect(host.save()[0].lightDevices).toEqual([
      lampEntry,
      {
        deviceId: 'AA:BB:CC:DD:EE:FF:00:02',
        label: 'Strip',
        sceneSelector: true,
        sceneSelectorScenes: ['Forest'],
      },
    ])
    await go('Support')
    await go('Scene Picker')
    await click('Clear')
    await flushPromises()
    expect(host.save()).toEqual([
      { platform: 'Govee', ...sample.config },
    ])
  })

  it('selects only what the filter shows', async () => {
    const { choose, click, host, names, page } = await openScenes()
    await page.find('input[type="search"]').setValue('sun')
    expect(names()).toEqual(['Sunrise', 'Sunset'])
    await choose('Filter by category', 'Tap-to-Run')
    expect(names()).toEqual([])
    await choose('Filter by category', 'All categories')
    await click('Select Visible')
    await flushPromises()
    expect(host.save()[0].lightDevices[0].sceneSelectorScenes).toEqual(['Sunrise', 'Sunset'])
  })

  it('shows what the settings say when a change fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, tick, ticked } = await openScenes()
    vi.spyOn(host, 'updatePluginConfig').mockRejectedValueOnce(new Error('Disconnected'))
    await tick('Sunset')
    expect(host.toasts.at(-1)).toMatchObject({ message: 'Disconnected', type: 'error' })
    expect(ticked()).toEqual(['Sunrise'])
    await tick('Sunset')
    expect(ticked()).toEqual(['Sunrise', 'Sunset'])
  })

  it('keeps the chosen scenes when they cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, text, tick, ticked } = await openScenes({
      requests: {
        ...sample.requests,
        '/getScenesForDevice': () => {
          throw new Error('Offline')
        },
      },
    })
    expect(text()).toContain('Could not load scenes (showing saved selections only)')
    expect(ticked()).toEqual(['Sunrise'])
    await tick('Sunrise', false)
    expect(host.save()[0].lightDevices).toEqual([
      {
        deviceId: 'aabbccddeeff0001',
        label: 'Lamp',
        sceneSelector: true,
        brightnessStep: 5,
      },
    ])
  })

  it('does not show a late answer for another light', async () => {
    let answerLate!: (answer: unknown) => void
    const { choose, names } = await openScenes({
      requests: {
        ...sample.requests,
        '/getScenesForDevice': (payload: any) => payload.deviceId.endsWith('01')
          ? new Promise(resolve => answerLate = resolve)
          : sample.requests['/getScenesForDevice'](payload),
      },
    })
    await choose('Light', 'Strip')
    await flushPromises()
    answerLate({
      scenes: [
        { name: 'Late', category: 'Natural', source: 'lightScene' },
      ],
    })
    await flushPromises()
    expect(names()).toEqual(['Forest'])
  })

  it('says so when there is no light with scenes', async () => {
    const { text } = await openScenes({
      requests: {
        '/getSceneLights': () => [],
      },
    })
    expect(text()).toContain('No scene-capable lights found.')
  })
})
