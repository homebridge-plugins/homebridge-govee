import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils'
import storage from 'node-persist'

import HttpClient from '../connection/http.js'
import platformConsts from '../utils/constants.js'
import { pfxToCertAndKey } from '../utils/functions.js'
import { createLanControlController } from './lan-control.js'
import { createScenePickerController, silentLog } from './scene-picker.js'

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

    const scenePicker = createScenePickerController({
      getCacheStore: () => this.getCacheStore(),
      // Reuse the main plugin's HttpClient directly so headers, appVersion,
      // User-Agent, and HAP-derived clientId are identical to the running plugin
      createHttpClient: ({ token, username }) => new HttpClient({
        config: { username },
        accountToken: token,
        log: silentLog,
      }),
    })

    const lanControl = createLanControlController({
      getCacheStore: () => this.getCacheStore(),
      loadIotCert: async (iotPass) => {
        const iotFile = this.homebridgeStoragePath
          ? join(this.homebridgeStoragePath, 'persist', 'govee.pfx')
          : ''
        if (!iotFile || !existsSync(iotFile)) {
          throw Object.assign(new Error('Saved Govee AWS certificate is missing. Restart Homebridge first.'), { status: 400 })
        }
        return pfxToCertAndKey(iotFile, iotPass)
      },
    })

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

    const wrap = fn => async (payload) => {
      try {
        return await fn(payload)
      } catch (err) {
        throw new RequestError(err?.message || String(err), { status: err?.status || 500 })
      }
    }

    this.onRequest('/getSceneLights', wrap(() => scenePicker.getLights()))
    this.onRequest('/getScenesForDevice', wrap(p => scenePicker.getScenesForDevice(p)))
    this.onRequest('/setLanControl', wrap(p => lanControl.toggleLanControl(p)))

    this.ready()
  }

  // Lazily open one read-only node-persist store with background timers stopped.
  async getCacheStore() {
    const cachePath = this.homebridgeStoragePath
      ? join(this.homebridgeStoragePath, 'bwp91_cache')
      : ''
    if (!cachePath || !existsSync(cachePath)) {
      return null
    }
    if (!this.cacheStorePromise) {
      const store = storage.create({
        dir: cachePath,
        forgiveParseErrors: true,
        expiredInterval: 0,
        writeQueue: false,
      })
      this.cacheStorePromise = store.init().then(() => {
        store.stopWriteQueueInterval?.()
        return store
      }).catch(() => {
        this.cacheStorePromise = null
        return null
      })
    }
    return this.cacheStorePromise
  }
}

(() => new PluginUiServer())()
