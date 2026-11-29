import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils'
import axios from 'axios'
import storage from 'node-persist'

import platformConsts from '../utils/constants.js'
import {
  buildGoveeHeaders,
  isPrivateLanIpv4,
  parsePtRealFrames,
  parseStoredSession,
  resolveDeviceScenes,
  sendLanPtReal,
} from './scene-picker.js'

// Which config array each model category belongs in. The platform flattens
// every array into one lookup by device id, so this only decides which set of
// options the schema editor shows next to the entry. Sensor categories without
// an array of their own sit best in thermoDevices (the general sensor bucket).
const categoryToArray = {
  rgb: 'lightDevices',
  switchSingle: 'switchDevices',
  switchDouble: 'switchDevices',
  switchTriple: 'switchDevices',
  sensorLeak: 'leakDevices',
  sensorThermo: 'thermoDevices',
  sensorThermo4: 'thermoDevices',
  sensorMonitor: 'thermoDevices',
  sensorCO2: 'thermoDevices',
  sensorPresence: 'thermoDevices',
  sensorButton: 'thermoDevices',
  sensorContact: 'thermoDevices',
  fan: 'fanDevices',
  heater1: 'heaterDevices',
  heater2: 'heaterDevices',
  humidifier: 'humidifierDevices',
  dehumidifier: 'dehumidifierDevices',
  purifier: 'purifierDevices',
  diffuser: 'diffuserDevices',
  kettle: 'kettleDevices',
  iceMaker: 'iceMakerDevices',
  template: 'lightDevices',
}

// Models whose category does not say what the device actually is, so the
// picker would file them in the wrong config section without an override
const modelOverrides = {
  H5085: 'switchDevices', // dual smart plug, in the template category
}

class PluginUiServer extends HomebridgePluginUiServer {
  constructor() {
    super()
    this.cacheStorePromise = null

    // Used by the My Devices tab to know which config array a model belongs
    // in, built from the same model lists the plugin itself uses
    this.onRequest('/getModelMap', () => {
      const modelToArray = {}
      Object.entries(categoryToArray).forEach(([category, arrayKey]) => {
        (platformConsts.models[category] || []).forEach((model) => {
          modelToArray[model] = arrayKey
        })
      })
      Object.assign(modelToArray, modelOverrides)
      return modelToArray
    })

    // Returns categorized LAN-playable scenes (Tap-to-Run + built-in) for a
    // light so the Scene Picker tab can browse, preview, and curate favorites
    this.onRequest('/getScenesForDevice', async (payload) => {
      const deviceId = typeof payload?.deviceId === 'string'
        ? payload.deviceId.trim().toUpperCase()
        : ''
      const model = typeof payload?.model === 'string'
        ? payload.model.trim()
        : ''
      if (!deviceId || !model) {
        throw new RequestError('Missing deviceId or model', { status: 400 })
      }

      const store = await this.getCacheStore()
      const rawSession = store
        ? await store.getItem('Govee_All_Devices_temp').catch(() => null)
        : null
      const { token, username } = parseStoredSession(rawSession)

      return resolveDeviceScenes({
        deviceId,
        model,
        token,
        readCache: store
          ? key => store.getItem(key)
          : undefined,
        fetchTapToRuns: async () => {
          const res = await axios({
            url: 'https://app2.govee.com/bff-app/v1/exec-plat/home',
            method: 'get',
            headers: buildGoveeHeaders(token, username),
            timeout: 10000,
          })
          return res?.data?.data?.components
        },
        fetchLightEffects: async (sku) => {
          const res = await axios({
            url: `https://app2.govee.com/appsku/v1/light-effect-libraries?sku=${encodeURIComponent(sku)}`,
            method: 'get',
            headers: buildGoveeHeaders(token, username),
            timeout: 10000,
          })
          return res?.data?.data?.categories
        },
      })
    })

    // Fires a ptReal scene command directly to a LAN-enabled light so the user
    // can preview how a scene looks live in the room without the Govee app
    this.onRequest('/previewScene', async (payload) => {
      const ipAddress = typeof payload?.ipAddress === 'string'
        ? payload.ipAddress.trim()
        : ''
      if (!isPrivateLanIpv4(ipAddress)) {
        throw new RequestError('A private LAN IPv4 address is required to preview scenes', { status: 400 })
      }
      const frames = parsePtRealFrames(payload?.ptReal)
      if (!frames) {
        throw new RequestError('Invalid ptReal scene command', { status: 400 })
      }
      try {
        await sendLanPtReal(ipAddress, frames)
        return { ok: true }
      } catch (err) {
        throw new RequestError(`Could not send LAN preview: ${err?.message || err}`, { status: 500 })
      }
    })

    this.ready()
  }

  // Open a single read-only node-persist store lazily with background expiry
  // and write-queue timers disabled so we never leak intervals or race with
  // the main plugin's bwp91_cache directory
  async getCacheStore() {
    if (!this.homebridgeStoragePath) {
      return null
    }
    if (!this.cacheStorePromise) {
      const cachePath = join(this.homebridgeStoragePath, 'bwp91_cache')
      if (!existsSync(cachePath)) {
        return null
      }
      this.cacheStorePromise = (async () => {
        try {
          const store = storage.create({
            dir: cachePath,
            forgiveParseErrors: true,
            expiredInterval: 0,
            writeQueue: false,
          })
          await store.init()
          return store
        } catch {
          this.cacheStorePromise = null
          return null
        }
      })()
    }
    return this.cacheStorePromise
  }
}

(() => new PluginUiServer())()
