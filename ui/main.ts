import type { Device, DeviceField } from '@bwp91/plugin-ui-kit'

import { definePluginUi, deviceFields, devicesTab, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

import logo from '../branding/Homebridge_x_Govee.png'
import ConnectionOverview from './ConnectionOverview.vue'
import { deviceConfig } from './devices.js'
import Intro from './Intro.vue'
import LanControl from './LanControl.vue'
import ScenePicker from './ScenePicker.vue'

function yesNo(value: unknown): string {
  return value
    ? 'Yes'
    : 'No'
}

/** Two rows for a way to reach the device: can it do this, and if so, is it used? */
function connection(name: string, key: string): DeviceField[] {
  return [
    {
      label: `${name} Supported`,
      value: ({ context }) => yesNo(context[`has${key}Control`]),
    },
    {
      label: `${name} Enabled`,
      show: ({ context }) => context[`has${key}Control`],
      value: ({ context }) => yesNo(context[`use${key}Control`]),
    },
  ]
}

const kelvin = ({ context }: Device) => context.supportedCmdsOpts?.colorTem?.range

export default definePluginUi({
  name: 'homebridge-govee',
  logo: { src: logo, width: '60%' },
  firstConfig: { name: 'Govee' },
  intro: Intro,
  tabs: [
    settingsTab(),
    {
      id: 'scenes',
      component: ScenePicker,
      keep: true,
      label: 'Scene Picker',
    },
    devicesTab({
      header: ConnectionOverview,
      actions: LanControl,
      // The switches for Tap-to-Run scenes are no devices
      filter: ({ context }) => !context.isTapToRunSwitch
        && context.gvModel !== 'Tap-to-Run'
        && !String(context.gvDeviceId ?? '').startsWith('ttr_'),
      fields: deviceFields({
        id: ({ context }) => context.gvDeviceId,
        model: ({ context }) => context.gvModel,
        firmware: ({ context }) => context.firmware,
        hardware: ({ context }) => context.hardware,
        ipAddress: ({ context }) => context.hasLanControl && context.useLanControl
          ? context.ipAddress
          : undefined,
        more: [
          ...connection('LAN', 'Lan'),
          ...connection('AWS', 'Aws'),
          ...connection('OpenAPI', 'OpenApi'),
          ...connection('Bluetooth', 'Ble'),
          {
            label: 'Bluetooth Address',
            show: ({ context }) => context.hasBleControl,
            value: ({ context }) => context.bleAddress,
          },
          {
            label: 'Bluetooth Name',
            show: ({ context }) => context.hasBleControl,
            value: ({ context }) => context.bleName,
          },
          {
            label: 'Supported Commands',
            show: ({ context }) => Array.isArray(context.supportedCmds),
            value: ({ context }) => context.supportedCmds.join(', '),
          },
          {
            label: 'Kelvin Range',
            show: device => !!kelvin(device)?.min,
            value: device => `${kelvin(device).min}K - ${kelvin(device).max}K`,
          },
          {
            label: 'Temperature Range',
            show: ({ context }) => !!context.maxTemp,
            value: ({ context }) => `${context.minTemp}°C - ${context.maxTemp}°C`,
          },
          {
            label: 'Humidity Range',
            show: ({ context }) => !!context.maxHumi,
            value: ({ context }) => `${context.minHumi}% - ${context.maxHumi}%`,
          },
        ],
        picture: ({ context }) => context.image || null,
      }),
      config: deviceConfig,
    }),
    supportTab(),
  ],
})
