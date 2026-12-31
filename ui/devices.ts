/** How the devices are kept in the settings. The My Devices and Scene Picker tabs both use this. */

import type { DeviceConfig } from '@bwp91/plugin-ui-kit'

import { request } from '@bwp91/plugin-ui-kit'

let modelMap: Record<string, string> = {}

/** The list for a model, from the model lists of the plugin itself. */
async function listForModel(model: string): Promise<string> {
  if (!Object.keys(modelMap).length) {
    try {
      modelMap = await request('/getModelMap') ?? {}
    } catch {
      // Every new device goes to lightDevices then. That works too, as the platform puts all lists together
      modelMap = {}
    }
  }
  return modelMap[model] ?? 'lightDevices'
}

export const deviceConfig: DeviceConfig = {
  lists: [
    'lightDevices',
    'switchDevices',
    'leakDevices',
    'thermoDevices',
    'fanDevices',
    'heaterDevices',
    'dehumidifierDevices',
    'humidifierDevices',
    'purifierDevices',
    'diffuserDevices',
    'kettleDevices',
    'iceMakerDevices',
  ],
  idKey: 'deviceId',
  idOf: device => device.context.gvDeviceId,
  // The platform cleans up entries with nothing but an id, so the label is needed too
  newEntry: device => ({ deviceId: device.context.gvDeviceId, label: device.displayName }),
  listFor: device => listForModel(device.context.gvModel),
  hideKey: 'ignoreDevice',
}
