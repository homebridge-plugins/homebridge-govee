import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

/**
 * The My Devices tab shows what the devices say about themselves. A device in
 * the home network can say anything, so all of it has to be put on the page as
 * text, and never as html.
 *
 * This runs the real script of the settings page, with a small stand-in for the
 * page that keeps what was written as text apart from what was written as html.
 */

const page = readFileSync(new URL('../lib/homebridge-ui/public/index.html', import.meta.url), 'utf8')
const script = page.slice(page.lastIndexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'))

class FakeElement {
  constructor() {
    this.children = []
    this.classList = {
      add() {},
      remove() {},
      toggle() {},
    }
    this.dataset = {}
    this.html = []
    this.listeners = {}
    this.style = {}
  }

  get innerHTML() {
    return this.html.at(-1) ?? ''
  }

  set innerHTML(value) {
    this.html.push(String(value))
  }

  add(child) {
    this.children.push(child)
  }

  addEventListener(name, listener) {
    this.listeners[name] = listener
  }

  appendChild(child) {
    this.children.push(child)
  }

  setAttribute() {}
}

async function showDevice(accessory) {
  const elements = new Map()
  const byId = (id) => {
    if (!elements.has(id)) {
      elements.set(id, new FakeElement())
    }
    return elements.get(id)
  }
  const toast = {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  }
  const homebridge = {
    getCachedAccessories: async () => [accessory],
    getPluginConfig: async () => [
      { name: 'Govee' },
    ],
    hideSchemaForm() {},
    hideSpinner() {},
    request: async () => ({}),
    showSchemaForm() {},
    showSpinner() {},
    toast,
  }
  runInNewContext(script, {
    clearTimeout,
    document: {
      createElement: () => new FakeElement(),
      getElementById: byId,
    },
    homebridge,
    menuDevices: byId('menuDevices'),
    menuHome: byId('menuHome'),
    menuScenes: byId('menuScenes'),
    menuSettings: byId('menuSettings'),
    setTimeout,
  })
  await vi.waitFor(() => expect(byId('menuDevices').listeners.click).toBeDefined())
  byId('menuDevices').listeners.click()
  await vi.waitFor(() => expect(byId('configActionList').style.display).toBe('block'))
  return {
    byId,
    html: [
      ...elements.values(),
    ].flatMap(element => element.html),
  }
}

const MARK = '<img src=x onerror=alert(1)>'

describe('the device details in the settings page', () => {
  it.each([
    [
      'displayName',
      { displayName: MARK },
      {},
    ],
    [
      'deviceId',
      {},
      { gvDeviceId: MARK },
    ],
    [
      'model',
      {},
      { gvModel: MARK },
    ],
    [
      'ble_address',
      {},
      { hasBleControl: true, bleAddress: MARK },
    ],
    [
      'ble_name',
      {},
      { hasBleControl: true, bleName: MARK },
    ],
    [
      'ip_address',
      {},
      { hasLanControl: true, useLanControl: true, ipAddress: MARK },
    ],
    [
      'supported_cmds',
      {},
      {
        supportedCmds: [MARK],
      },
    ],
    [
      'firmware',
      {},
      { firmware: MARK },
    ],
    [
      'hardware',
      {},
      { hardware: MARK },
    ],
    [
      'kelvin_range',
      {},
      {
        supportedCmdsOpts: {
          colorTem: {
            range: { min: MARK, max: 1 },
          },
        },
      },
    ],
    [
      'temp_range',
      {},
      { minTemp: 0, maxTemp: MARK },
    ],
    [
      'humi_range',
      {},
      { minHumi: 0, maxHumi: MARK },
    ],
  ])('shows %s as text', async (id, accessory, context) => {
    const { byId, html } = await showDevice({
      displayName: 'Lamp',
      ...accessory,
      context: { gvDeviceId: 'AA:BB', gvModel: 'H6008', ...context },
    })

    expect(byId(id).textContent).toContain(MARK)
    expect(html.filter(value => value.includes(MARK))).toEqual([])
  })

  it('shows the picture without building html from its address', async () => {
    const { byId, html } = await showDevice({
      displayName: 'Lamp',
      context: { gvDeviceId: 'AA:BB', gvModel: 'H6008', image: `https://example.com/"${MARK}` },
    })

    expect(byId('image').children.map(child => child.src)).toEqual([`https://example.com/"${MARK}`])
    expect(html.filter(value => value.includes(MARK))).toEqual([])
  })
})
