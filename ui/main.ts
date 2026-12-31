import type { Device, DeviceField } from '@bwp91/plugin-ui-kit'

import { definePluginUi, devicesTab, settingsTab, supportTab } from '@bwp91/plugin-ui-kit'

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
    devicesTab({
      header: ConnectionOverview,
      actions: LanControl,
      // The switches for Tap-to-Run scenes are no devices
      filter: ({ context }) => !context.isTapToRunSwitch
        && context.gvModel !== 'Tap-to-Run'
        && !String(context.gvDeviceId ?? '').startsWith('ttr_'),
      fields: [
        {
          label: 'Govee Device ID',
          value: ({ context }) => context.gvDeviceId,
        },
        {
          label: 'Govee Model',
          value: ({ context }) => context.gvModel,
        },
        ...connection('AWS', 'Aws'),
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
        ...connection('OpenAPI', 'OpenApi'),
        ...connection('LAN', 'Lan'),
        {
          label: 'IP Address',
          show: ({ context }) => context.hasLanControl && context.useLanControl && context.ipAddress,
          value: ({ context }) => context.ipAddress,
        },
        {
          label: 'Supported Commands',
          show: ({ context }) => Array.isArray(context.supportedCmds),
          value: ({ context }) => context.supportedCmds.join(', '),
        },
        {
          label: 'Firmware Version',
          value: ({ context }) => context.firmware,
        },
        {
          label: 'Hardware Version',
          value: ({ context }) => context.hardware,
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
        {
          label: 'Picture',
          picture: ({ context }) => context.image || null,
        },
      ],
      config: deviceConfig,
    }),
    {
      id: 'scenes',
      component: ScenePicker,
      keep: true,
      label: 'Scene Picker',
    },
    supportTab(),
  ],
})
