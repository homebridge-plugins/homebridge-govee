import type { Sample } from '@bwp91/plugin-ui-kit/testing'

const lamp = 'AA:BB:CC:DD:EE:FF:00:01'
const strip = 'AA:BB:CC:DD:EE:FF:00:02'

/** Made-up data for the tests and for `npm run ui:preview`. */
export default {
  config: {
    name: 'Govee',
    username: 'user@example.com',
    lightDevices: [
      {
        deviceId: 'aabbccddeeff0001',
        label: 'Lamp',
        sceneSelector: true,
        sceneSelectorScenes: ['Sunrise'],
        brightnessStep: 5,
      },
    ],
  },
  accessories: [
    {
      UUID: '1',
      displayName: 'Lamp',
      context: {
        bleAddress: 'AA:BB:CC:DD:EE:F1',
        bleName: 'Govee_H6008_F1',
        firmware: '1.02.03',
        gvDeviceId: lamp,
        gvModel: 'H6008',
        hardware: '3.01.01',
        hasAwsControl: true,
        hasBleControl: true,
        hasLanControl: true,
        hasOpenApiControl: true,
        ipAddress: '192.0.2.10',
        supportedCmds: ['turn', 'brightness'],
        supportedCmdsOpts: {
          colorTem: {
            range: { max: 9000, min: 2000 },
          },
        },
        useAwsControl: true,
        useBleControl: false,
        useLanControl: true,
        useOpenApiControl: true,
      },
    },
    {
      UUID: '2',
      displayName: 'Strip',
      context: {
        gvDeviceId: strip,
        gvModel: 'H6199',
        hasAwsControl: true,
        useAwsControl: true,
      },
    },
    {
      UUID: '3',
      displayName: 'Heater',
      context: {
        gvDeviceId: 'AA:BB:CC:DD:EE:FF:00:03',
        gvModel: 'H7131',
        maxHumi: 80,
        maxTemp: 30,
        minHumi: 40,
        minTemp: 5,
      },
    },
    {
      UUID: '4',
      displayName: 'Movie Night',
      context: { gvDeviceId: 'ttr_1', gvModel: 'Tap-to-Run', isTapToRunSwitch: true },
    },
  ],
  requests: {
    '/getModelMap': () => ({ H6008: 'lightDevices', H6199: 'lightDevices', H7131: 'heaterDevices' }),
    '/getScenesForDevice': ({ deviceId }) => deviceId === lamp
      ? {
          categories: ['Natural', 'Tap-to-Run'],
          fixedCounts: {
            diy: 0,
            nightlight: 0,
            snapshot: 0,
            videoMode: 0,
          },
          model: 'H6008',
          scenes: [
            { name: 'Sunrise', category: 'Natural', source: 'lightScene' },
            { name: 'Sunset', category: 'Natural', source: 'lightScene' },
            { name: 'Movie Night', category: 'Tap-to-Run', source: 'tapToRun' },
          ],
        }
      : {
          categories: ['Natural'],
          fromCache: true,
          model: 'H6199',
          scenes: [
            { name: 'Forest', category: 'Natural', source: 'lightScene' },
          ],
        },
    '/getSceneLights': () => [
      {
        canToggleLan: true,
        deviceId: lamp,
        lanDisable: false,
        model: 'H6008',
        name: 'Lamp',
      },
      {
        canToggleLan: false,
        deviceId: strip,
        lanDisable: false,
        model: 'H6199',
        name: 'Strip',
      },
    ],
    '/setLanControl': ({ enable }) => enable
      ? { message: 'LAN Control is on.', outcome: 'enabled' }
      : { message: 'LAN Control is off.', outcome: 'disabled' },
  },
} satisfies Sample
