import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, promises } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'

import storage from 'node-persist'
import PQueue from 'p-queue'

import awsClient from './connection/aws.js'
import httpClient from './connection/http.js'
import lanClient from './connection/lan.js'
import openApiClient from './connection/openapi.js'
import deviceSceneTv, { assignStableSceneIdentifiers, sceneSelectorOptions } from './device/scene-tv.js'
import deviceTapToRunSwitch from './device/tap-to-run-switch.js'
import eveService from './fakegato/fakegato-history.js'
import { BLE_UPDATE_TIMEOUT } from './utils/ble-protocol.js'
import { buildCommand } from './utils/command-builder.js'
import { applyUserConfig } from './utils/config-parser.js'
import platformConsts from './utils/constants.js'
import platformChars from './utils/custom-chars.js'
import { getDeviceCapabilities, ignoresLanScenes } from './utils/device-capabilities.js'
import { applyDeviceContext } from './utils/device-context.js'
import { cloudListCameBackEmpty, cloudListsWereFetched, planDeviceSetup, planRedundantAccessories } from './utils/device-merge.js'
import { resolveDeviceType } from './utils/dispatch.js'
import eveChars from './utils/eve-chars.js'
import {
  base64ToHex,
  hasProperty,
  isTemporaryFailure,
  parseError,
  pfxToCertAndKey,
  updateFailureError,
} from './utils/functions.js'
import { LAN_CONTROL_CMD, LAN_SETTLE_DELAY_MS, parseLanControlState } from './utils/lan-control.js'
import platformLang from './utils/lang-en.js'
import { hidePrivateValues, isFirstReport, logUnknownData } from './utils/report-unknown.js'
import { collectTapToRunRules, hasUnacknowledgedLeak, isCommandAcknowledgement, isIgnoredLeakOnlineState, isInformationalBroadcast, parseDeviceUpdate, parseTapToRunRule } from './utils/response-parser.js'
import { resolveLanLightScenes } from './utils/scene-encoder.js'
import { buildScenePickerTargets, TARGETS_CACHE_KEY } from './utils/scene-picker-targets.js'
import { noteSensorReport } from './utils/sensor-reports.js'
import { isTapToRunSwitchAccessory, resolveTapToRunScenes, resolveTapToRunSwitches, sanitizeTapToRunActions } from './utils/ttr-scenes.js'
import { holdTiles, releaseTile } from './utils/unconnected-tile.js'

const require = createRequire(import.meta.url)
const plugin = require('../package.json')

const DEVICE_ID_FORMAT_REGEX = /([a-z0-9]{2})(?=[a-z0-9])/gi

const devicesInHB = new Map()
const awsDevices = []
const awsDevicesToPoll = []
const httpDevices = []
const lanDevices = []
const openApiDevices = []

// What each device last reported over LAN, and when
const lanStates = new WeakMap()

// The longest a LAN report is preferred over the cloud, in seconds, for anyone
// who has set the LAN refresh time to hours
const LAN_STATE_MAX_AGE = 300

// How long to wait before each new try to reach Govee's cloud. The last one is
// repeated, and is long as Govee allows about 30 logins a day
const CLOUD_RETRY_MINUTES = [1, 2, 5, 10, 30, 60]

// Govee allows an account 10,000 OpenAPI requests in a day. Asking for states
// uses at most this many, so there are some left for taps in the Home app
const OPENAPI_STATES_PER_DAY = 9000

// How long AWS has to be away before its devices are asked for over the OpenAPI.
// Connecting takes a few seconds at every start, and a short drop repairs itself
const AWS_DOWN_MS = 120000

// How long to stop asking for states each time Govee says there were too many
// requests. The last one is repeated, as the limit can last for hours
const OPENAPI_LIMIT_MINUTES = [1, 2, 5, 10, 30, 60]

export default class {
  constructor(log, config, api) {
    if (!log || !api) {
      return
    }

    // Begin plugin initialisation
    try {
      this.api = api
      this.log = log

      // Configuration objects for accessories
      this.deviceConf = {}
      this.ignoredDevices = []

      // Periodic syncs currently running, so a slow one is not started twice
      this.syncsInFlight = new Set()

      // When each device was last known to be there, for a plug that works on
      // the temperature of one of them
      this.sensorReports = new Map()

      // When each device was last asked for a reading only the OpenAPI carries
      this.openApiReadingAsked = new Map()

      // From when the OpenAPI devices can be asked for their state again, and
      // how many times in a row Govee said there were too many requests
      this.openApiNextSync = 0
      this.openApiLimitCount = 0

      // Make sure user is running Homebridge v1.5 or above
      if (!api.versionGreaterOrEqual?.('1.5.0')) {
        throw new Error(platformLang.hbVersionFail)
      }

      // Check the user has configured the plugin
      if (!config) {
        throw new Error(platformLang.pluginNotConf)
      }

      // Log some environment info for debugging
      this.log(
        '%s v%s | System %s | Node %s | HB v%s | HAPNodeJS v%s...',
        platformLang.initialising,
        plugin.version,
        process.platform,
        process.version,
        api.serverVersion,
        api.hap.HAPLibraryVersion(),
      )

      // Apply the user's configuration
      this.config = { ...platformConsts.defaultConfig }
      applyUserConfig(this, config)
      this.isShuttingDown = false

      // Set up empty clients
      this.bleClient = false
      this.httpClient = false
      this.lanClient = false
      this.openApiClient = false

      // Set up the Homebridge events
      this.api.on('didFinishLaunching', () => this.pluginSetup())
      this.api.on('shutdown', () => this.pluginShutdown())
    } catch (err) {
      // Catch any errors during initialisation
      log.warn('***** %s [v%s]. *****', platformLang.disabling, plugin.version)
      log.warn('***** %s. *****', parseError(err, [platformLang.hbVersionFail, platformLang.pluginNotConf]))
    }
  }

  async pluginSetup() {
    // Plugin has finished initialising so now onto setup
    try {
      // Log that the plugin initialisation has been successful
      this.log('%s.', platformLang.initialised)

      // Until a saved tile has its device, it has to refuse taps. This is done
      // before any waiting, as the Home app can use the tiles right after it
      holdTiles(this, devicesInHB)

      // Homebridge already decides whether debug lines are shown, and it gets it
      // right in a child bridge too. This used to work it out for itself by
      // looking for `-D` in the plugin's own process arguments, which a child
      // bridge does not receive unless that bridge has its own debug setting
      // turned on - so debug logging silently disappeared for anyone running the
      // plugin in a child bridge with debug enabled globally.
      //
      // `debugWarn` has no equivalent on Homebridge's logger, so it goes out as
      // a debug line too rather than being invented here.
      this.log.debugWarn = (...args) => this.log.debug(...args)

      // Require any libraries that the plugin uses
      this.cusChar = new platformChars(this.api)
      this.eveChar = new eveChars(this.api)
      this.eveService = eveService(this.api)

      const cachePath = join(this.api.user.storagePath(), '/bwp91_cache')
      const persistPath = join(this.api.user.storagePath(), '/persist')

      // Create folders if they don't exist
      if (!existsSync(cachePath)) {
        mkdirSync(cachePath)
      }
      if (!existsSync(persistPath)) {
        mkdirSync(persistPath)
      }

      // Persist files are used to store device info that can be used by my other plugins
      try {
        this.storageData = storage.create({
          dir: cachePath,
          forgiveParseErrors: true,
          // Nothing is saved with an end date. Without this, the folder is read
          // every two minutes, and an error there would stop Homebridge
          expiredInterval: 0,
        })
        await this.storageData.init()
        this.storageClientData = true
      } catch (err) {
        this.log.debugWarn('%s %s.', platformLang.storageSetupErr, parseError(err))
      }

      // Set up the LAN client and perform an initial scan for devices
      try {
        if (this.config.lanDisable) {
          throw new Error(platformLang.disabledInConfig)
        }
        this.lanClient = new lanClient(this)
        const devices = await this.lanClient.getDevices()
        devices.forEach(device => lanDevices.push(device))
        this.log('[LAN] %s.', platformLang.availableWithDevices(devices.length))
      } catch (err) {
        this.log.warn('[LAN] %s %s.', platformLang.disableClient, parseError(err, [
          platformLang.disabledInConfig,
        ]))
        this.lanClient = false
        Object.keys(this.deviceConf).forEach((id) => {
          delete this.deviceConf[id].customIPAddress
        })
      }

      // Set up the clients for Govee's cloud. One that cannot reach it now, for
      // example as the internet is not back yet after a power cut, is tried
      // again later
      this.cloudRetry = {
        count: 0,
        openApi: await this.setupOpenApiClient(),
        http: await this.setupHttpClient(),
      }

      // Set up the BLE client, if enabled
      try {
        if (this.config.bleDisable) {
          throw new Error(platformLang.disabledInConfig)
        }

        // See if the bluetooth client is available
        /*
          Noble sends the plugin into a crash loop if there is no bluetooth adapter available
          This if statement follows the logic of Noble up to the offending socket.bindRaw(device)
          Put inside a try/catch now to check for error and disable ble control for rest of plugin
        */
        if (['linux', 'freebsd', 'win32'].includes(process.platform)) {
          const { default: BluetoothHciSocket } = await import('@stoprocent/bluetooth-hci-socket')
          const socket = new BluetoothHciSocket()
          const device = process.env.NOBLE_HCI_DEVICE_ID
            ? Number.parseInt(process.env.NOBLE_HCI_DEVICE_ID, 10)
            : undefined
          socket.bindRaw(device)
        }
        try {
          await import('@stoprocent/noble')
        } catch (err) {
          throw new Error(platformLang.bleNoPackage)
        }
        const { default: BLEConnection } = await import('./connection/ble.js')
        this.bleClient = new BLEConnection(this)
        this.log('[BLE] %s.', platformLang.available)
      } catch (err) {
        // This error thrown from bluetooth-hci-socket does not contain an 'err.message'
        if (err.code === 'ERR_DLOPEN_FAILED') {
          err.message = 'ERR_DLOPEN_FAILED'
        }
        this.log.warn('[BLE] %s %s.', platformLang.disableClient, parseError(err, [
          platformLang.bleNoPackage,
          platformLang.disabledInConfig,
          'ENODEV, No such device',
          'ERR_DLOPEN_FAILED',
        ]))
        this.bleClient = false
        Object.keys(this.deviceConf).forEach((id) => {
          delete this.deviceConf[id].customAddress
        })
      }

      // Config changed from milliseconds to seconds, so convert if needed
      this.config.bleControlInterval = this.config.bleControlInterval >= 500
        ? this.config.bleControlInterval / 1000
        : this.config.bleControlInterval

      this.queue = new PQueue({
        concurrency: 1,
        interval: this.config.bleControlInterval * 1000,
        intervalCap: 1,
        // Sized from the BLE stage timeouts so the two cannot drift apart. This
        // is a backstop for a hung task, and must stay longer than the stages
        // it wraps - see BLE_UPDATE_TIMEOUT.
        timeout: BLE_UPDATE_TIMEOUT,
        throwOnTimeout: true,
      })

      // Work out what to set up. Govee describes the same device through up to
      // three lists, and how they combine is decided away from here so it can
      // be tested rather than hoped about
      const plan = planDeviceSetup({
        httpDevices,
        lanDevices,
        openApiDevices,
        ignoredDevices: this.ignoredDevices,
        ignoreMatter: this.config.ignoreMatter,
        deviceConf: this.deviceConf,
      })

      plan.skippedGroups.forEach(name => this.log.debug('[%s] %s.', name, platformLang.devIsGroup))
      const [, tapToRunResult] = await Promise.all([
        this.loadLanLightScenes(plan.devices),
        this.loadTapToRunScenes(plan.devices),
        this.loadSceneSelectorIds(plan.devices),
      ])
      plan.devices.forEach(device => this.initialiseDevice(device))

      const {
        bleSyncNeeded,
        httpSyncNeeded,
        httpDevicesWereInitialised,
        openApiDevicesWereInitialised,
      } = plan

      if (!plan.anyInitialised) {
        // Reconcile cached Tap-to-Run switches even when no physical devices
        // were initialised so disabling the feature or deleting the last
        // Tap-to-Run does not leave stale switch tiles behind (#1409)
        const cachedSwitches = [
          ...devicesInHB.values(),
        ].filter(a => this.isTapToRunSwitchAccessory(a))
        if (cachedSwitches.length > 0) {
          const emptyPlanSwitchResult = this.config.tapToRunSwitches
            ? await this.loadTapToRunSwitches(tapToRunResult)
            : null
          if (!this.isShuttingDown) {
            planRedundantAccessories({
              accessories: cachedSwitches,
              tapToRunSwitchesEnabled: Boolean(this.config.tapToRunSwitches),
              tapToRunSwitchIds: (emptyPlanSwitchResult?.switches || []).map(entry => `ttr_${entry.id}`),
              tapToRunSwitchesFetched: Boolean(emptyPlanSwitchResult?.fetched),
            }).forEach(accessory => this.removeAccessory(accessory))
          }
        }

        // With the LAN client on, nothing found may only mean the network was
        // not ready yet, for example after a power cut. Keep scanning instead
        // of giving up until a restart (#1432). Cached tiles are left alone.
        if (this.lanClient && !this.isShuttingDown) {
          this.log.warn('[LAN] %s.', platformLang.lanWaitingForDevices)
          this.startLanPolling()
          this.watchForNewLanDevices()
        }
        this.scheduleCloudRetry()
        if (this.lanClient || this.cloudRetryTimer) {
          return
        }
        throw new Error(platformLang.noDevs)
      }

      const tapToRunSwitchResult = await this.loadTapToRunSwitches(tapToRunResult)
      if (this.isShuttingDown) {
        return
      }
      if (this.config.tapToRunSwitches) {
        this.applyTapToRunSwitches(tapToRunSwitchResult)
      }

      // Let go of any cached accessory that no longer belongs. Removing one
      // destroys the HomeKit scenes and automations it is part of, so the rules
      // for this live next to their tests
      const cleanUp = {
        accessories: [
          ...devicesInHB.values(),
        ],
        httpDevices,
        lanDevices,
        openApiDevices,
        ignoredDevices: this.ignoredDevices,
        ignoreMatter: this.config.ignoreMatter,
        cloudListsFetched: cloudListsWereFetched(this.config, this),
        tapToRunSwitchesEnabled: Boolean(this.config.tapToRunSwitches),
        tapToRunSwitchIds: (tapToRunSwitchResult?.switches || []).map(entry => `ttr_${entry.id}`),
        tapToRunSwitchesFetched: Boolean(tapToRunSwitchResult?.fetched),
      }
      const cloudListEmpty = cloudListCameBackEmpty(this, { httpDevices, openApiDevices })
      const redundant = planRedundantAccessories({ ...cleanUp, cloudListEmpty })
      const keptCount = planRedundantAccessories(cleanUp).length - redundant.length
      if (keptCount > 0) {
        this.log.warn('%s.', platformLang.cloudListEmpty(keptCount))
      }
      redundant.forEach(accessory => this.removeAccessory(accessory))

      // Set up the ble client sync needed for thermo sensor devices
      if (bleSyncNeeded) {
        this.setupBLESync()
      }

      // Set up the http client sync needed for leak and thermo sensor devices
      if (this.httpClient && httpSyncNeeded) {
        this.setupHTTPSync()
      }

      this.scheduleCloudRetry()

      // Not waited for, as connecting to AWS can take for ever, and the LAN
      // updates below work without it
      this.startCloudSync({
        openApiNeeded: openApiDevicesWereInitialised || httpDevicesWereInitialised,
        awsNeeded: awsDevices.length > 0,
      }).catch(err => this.log.warn('[AWS] %s.', parseError(err)))

      // Set up the LAN client device scanning and device status polling
      this.startLanPolling()
      this.watchForNewLanDevices()
      this.persistScenePickerTargets()

      // Access a list of scene codes from the HTTP client (reusing the startup
      // fetch when loadTapToRunScenes or loadTapToRunSwitches already retrieved it)
      const ttrFetchedResult = tapToRunResult?.fetched
        ? tapToRunResult
        : (tapToRunSwitchResult?.fetched ? tapToRunSwitchResult : null)
      const ttrErrorResult = tapToRunResult?.fetchError
        ? tapToRunResult
        : (tapToRunSwitchResult?.fetchError ? tapToRunSwitchResult : null)
      const ttrAlreadyWarned = Boolean(tapToRunResult?.warned || tapToRunSwitchResult?.warned)
      if (ttrFetchedResult) {
        try {
          this.logTapToRunCodes(ttrFetchedResult.components)
        } catch (err) {
          this.log.warn('%s %s.', 'Could not retrieve TTRs as', parseError(err))
        }
      } else if (ttrErrorResult) {
        if (!ttrAlreadyWarned) {
          this.log.warn('%s %s.', 'Could not retrieve TTRs as', parseError(ttrErrorResult.fetchError))
        }
      } else if (this.httpClient) {
        try {
          const scenes = await this.httpClient.getTapToRuns()
          this.logTapToRunCodes(scenes)
        } catch (err) {
          this.log.warn('%s %s.', 'Could not retrieve TTRs as', parseError(err))
        }
      } else {
        this.log.debug('Skipping TTR retrieval as HTTP client not available')
      }

      // Log connection summary
      this.logConnectionSummary()

      // Setup successful
      this.log('%s.', platformLang.complete)
    } catch (err) {
      // Catch any errors during setup
      this.log.warn('***** %s [v%s]. *****', platformLang.disabling, plugin.version)
      this.log.warn('***** %s. *****', parseError(err, [platformLang.noDevs]))
      this.pluginShutdown()
    }
  }

  /**
   * Set up the OpenAPI client if an API key has been provided and not disabled.
   *
   * @returns {Promise<boolean>} whether it is worth trying again later
   */
  async setupOpenApiClient() {
    try {
      if (this.config.openApiDisable) {
        throw new Error(platformLang.disabledInConfig)
      }
      if (!this.config.apiKey) {
        throw new Error(platformLang.openApiNoKey)
      }
      const client = new openApiClient(this)
      const devices = await client.getDevices()
      this.openApiClient = client
      devices.forEach(device => openApiDevices.push(device))
      this.log('[OPENAPI] %s.', platformLang.availableWithDevices(devices.length))
      return false
    } catch (err) {
      this.log.warn('[OPENAPI] %s %s.', platformLang.disableClient, parseError(err, [
        platformLang.openApiNoKey,
        platformLang.disabledInConfig,
      ]))
      this.openApiClient = false
      return isTemporaryFailure(err)
    }
  }

  /**
   * Set up the HTTP client if a Govee username and password have been provided,
   * and the AWS client that needs it.
   *
   * @param {boolean} isRetry whether this is a later try than the one at startup
   * @returns {Promise<boolean>} whether it is worth trying again later
   */
  async setupHttpClient(isRetry = false) {
    try {
      if (!this.config.username || !this.config.password) {
        throw new Error(platformLang.noCreds)
      }
      const iotFile = join(this.api.user.storagePath(), '/persist', 'govee.pfx')

      const getDevices = async () => {
        const devices = await this.httpClient.getDevices()
        devices.forEach(device => httpDevices.push(device))
        this.log('[HTTP] %s.', platformLang.availableWithDevices(devices.length))
      }

      // Try and get access token from the cache to get a device list
      try {
        const storedData = await this.storageData.getItem('Govee_All_Devices_temp')
        const splitData = storedData?.split(':::')
        if (!Array.isArray(splitData) || splitData.length !== 7) {
          throw new Error(platformLang.accTokenNoExist)
        }
        if (splitData[2] !== this.config.username) {
          // Username has changed so throw error to generate new token
          throw new Error(platformLang.accTokenUserChange)
        }

        try {
          await promises.access(iotFile, 0)
        } catch (err) {
          throw new Error(platformLang.iotFileNoExist)
        }

        [
          this.accountTopic,
          this.accountToken,,
          this.accountId,
          this.iotEndpoint,
          this.iotPass,
          // The last field held a separate tap-to-run token, no longer used
        ] = splitData

        this.log.debug('[HTTP] %s.', platformLang.accTokenFromCache)

        this.httpClient = new httpClient(this)
        await getDevices()
      } catch (err) {
        // The saved token may still be fine when Govee could not be reached,
        // and it only allows so many logins in a day
        if (isRetry && isTemporaryFailure(err)) {
          throw err
        }

        this.log.warn('[HTTP] %s %s.', platformLang.accTokenFail, parseError(err, [
          platformLang.accTokenUserChange,
          platformLang.accTokenNoExist,
          platformLang.iotFileNoExist,
        ]))

        this.httpClient = new httpClient(this)
        const data = await this.httpClient.login()

        this.accountId = data.accountId
        this.accountTopic = data.topic
        this.accountToken = data.token
        this.clientId = data.client
        this.iotEndpoint = data.endpoint
        this.iotPass = data.iotPass

        // Save this to a file, for this user only as it holds the account's key
        await promises.writeFile(iotFile, Buffer.from(data.iot, 'base64'), { mode: 0o600 })

        // Try and save these to the cache for future reference
        await this.persistAccountCache()
        await getDevices()
      }

      // The mode above only counts for a new file, so close off an older one
      // too. Not every disk supports this, and the file works either way
      await promises.chmod(iotFile, 0o600).catch(() => {})

      const iotFileData = await pfxToCertAndKey(iotFile, this.iotPass)
      if (this.config.awsDisable) {
        this.log.warn('[AWS] %s %s.', platformLang.disableClient, platformLang.disabledInConfig)
      } else if (!this.isShuttingDown) {
        this.awsClient = new awsClient(this, iotFileData)
        this.log('[AWS] %s.', platformLang.available)
      }
      return false
    } catch (err) {
      if (err.message.includes('abnormal')) {
        err.message = platformLang.abnormalMessage
      }
      this.log.warn('[HTTP] %s %s.', platformLang.disableClient, parseError(err, [
        platformLang.abnormalMessage,
        platformLang.noCreds,
        platformLang.twoFARequired,
        platformLang.twoFACodeInvalid,
      ]))
      if (err.message.includes('Could not find openssl')) {
        this.log.warn(platformLang.noOpenssl)
      }
      this.log.warn('[AWS] %s %s.', platformLang.disableClient, platformLang.needHTTPClient)
      this.httpClient = false
      this.awsClient = false
      return isTemporaryFailure(err)
    }
  }

  /**
   * Try Govee's cloud again later, for the clients that could not reach it.
   */
  scheduleCloudRetry() {
    if (this.isShuttingDown || (!this.cloudRetry.http && !this.cloudRetry.openApi)) {
      return
    }
    const minutes = CLOUD_RETRY_MINUTES[Math.min(this.cloudRetry.count, CLOUD_RETRY_MINUTES.length - 1)]
    this.cloudRetry.count += 1
    this.log.warn('%s.', platformLang.cloudRetry(minutes))
    this.cloudRetryTimer = setTimeout(() => this.retryCloud(), minutes * 60000)
  }

  async retryCloud() {
    const { http, openApi } = this.cloudRetry
    try {
      if (openApi) {
        this.cloudRetry.openApi = await this.setupOpenApiClient()
      }
      if (http && !this.isShuttingDown) {
        this.cloudRetry.http = await this.setupHttpClient(true)
      }
      const httpIsBack = http && !!this.httpClient
      if (httpIsBack || (openApi && this.openApiClient)) {
        await this.setupCloudDevices(httpIsBack)
      }
    } catch (err) {
      this.log.warn('%s %s.', platformLang.cloudSetupFail, parseError(err))
    }
    this.scheduleCloudRetry()
  }

  /**
   * Set up what start-up would have, had Govee's cloud been there. A device that
   * is already running, for example over LAN, only gets its new connections.
   */
  async setupCloudDevices(httpIsBack) {
    const plan = planDeviceSetup({
      httpDevices,
      lanDevices: this.lanClient
        ? this.lanClient.lanDevices
        : [],
      openApiDevices,
      ignoredDevices: this.ignoredDevices,
      ignoreMatter: this.config.ignoreMatter,
      deviceConf: this.deviceConf,
    })
    const devices = plan.devices.filter(device => device.httpInfo || device.openApiInfo)

    const [, tapToRunResult] = await Promise.all([
      this.loadLanLightScenes(devices),
      this.loadTapToRunScenes(devices),
      this.loadSceneSelectorIds(devices),
    ])
    if (this.isShuttingDown) {
      return
    }
    devices.forEach((device) => {
      const accessory = devicesInHB.get(this.api.hap.uuid.generate(device.device))
      if (accessory?.control) {
        this.addCloudControl(device, accessory)
      } else {
        this.initialiseDevice(device)
      }
    })

    if (httpIsBack && this.config.tapToRunSwitches) {
      const tapToRunSwitchResult = await this.loadTapToRunSwitches(tapToRunResult)
      if (this.isShuttingDown) {
        return
      }
      this.applyTapToRunSwitches(tapToRunSwitchResult)
    }

    if (plan.bleSyncNeeded && !this.refreshBLEInterval) {
      this.setupBLESync()
    }
    if (this.httpClient && plan.httpSyncNeeded && !this.refreshHTTPInterval) {
      this.setupHTTPSync()
    }

    // Not waited for, as connecting to AWS can take for ever and the other
    // client may still need another try
    this.startCloudSync({
      openApiNeeded: plan.openApiDevicesWereInitialised || plan.httpDevicesWereInitialised,
      awsNeeded: awsDevices.length > 0,
    }).catch(err => this.log.warn('[AWS] %s.', parseError(err)))

    this.persistScenePickerTargets()
    this.logConnectionSummary()
    this.log('%s.', platformLang.complete)
  }

  /**
   * Let a device that is already set up use the cloud as well.
   */
  addCloudControl(device, accessory) {
    try {
      const deviceConf = this.deviceConf[device.device.toUpperCase()] || {}
      const route = resolveDeviceType(device, deviceConf, accessory.context)

      // Its LAN connection is up to date, and may be turned off since start-up
      const { hasLanControl, useLanControl } = accessory.context
      applyDeviceContext(this, accessory, device, deviceConf, {
        awsDevices,
        awsDevicesToPoll,
        doAWSPolling: route?.awsPolling,
      })
      Object.assign(accessory.context, { hasLanControl, useLanControl })
      if (!accessory.context.isExternal) {
        this.api.updatePlatformAccessories([accessory])
      }

      if (!devicesInHB.get(this.api.hap.uuid.generate(`${device.device}_scenes`))?.control) {
        this.initialiseSceneSelector(device, deviceConf, accessory)
      }
    } catch (err) {
      this.log.warn('[%s] %s %s.', device.deviceName, platformLang.devNotInit, parseError(err))
    }
  }

  logConnectionSummary() {
    const connections = []
    const realtime = []
    const polling = []

    if (this.lanClient) {
      connections.push('LAN')
    }
    if (this.awsClient) {
      connections.push('AWS')
    }
    if (this.openApiClient) {
      connections.push('OpenAPI')
    }
    if (this.bleClient) {
      connections.push('BLE')
    }

    if (connections.length === 0) {
      return
    }

    // Count devices per connection type
    let lanCount = 0
    let awsCount = 0
    let openApiCount = 0
    let bleCount = 0
    let openApiPollCount = 0

    devicesInHB.forEach((accessory) => {
      if (accessory.context.useLanControl) {
        lanCount++
      }
      if (accessory.context.useAwsControl) {
        awsCount++
      }
      if (accessory.context.useOpenApiControl) {
        openApiCount++
      }
      if (accessory.context.useBleControl) {
        bleCount++
      }
      // OpenAPI polling only for devices without AWS
      if (this.needsOpenApiState(accessory)) {
        openApiPollCount++
      }
    })

    // Real-time channels
    if (this.awsClient) {
      realtime.push(`AWS IoT MQTT (${awsCount} device(s))`)
    }
    if (this.openApiClient?.mqttConnected) {
      realtime.push(`OpenAPI MQTT (${openApiCount} device(s))`)
    }
    if (this.lanClient && lanCount > 0) {
      realtime.push(`LAN UDP (${lanCount} device(s))`)
    }

    // Polling intervals
    if (this.awsSyncStarted) {
      polling.push(`AWS every 60s (${awsCount} device(s))`)
    }
    if (this.refreshHTTPInterval) {
      polling.push(`HTTP every ${this.config.httpRefreshTime}s (sensors)`)
    }
    if (this.refreshBLEInterval) {
      polling.push(`BLE every ${this.config.bleRefreshTime}s (${bleCount} sensors)`)
    }
    if (this.refreshOpenApiInterval && openApiPollCount > 0) {
      const openApiRefresh = this.openApiInterval(openApiPollCount)
      const dailyEstimate = Math.round((86400 / openApiRefresh) * openApiPollCount)
      polling.push(`OpenAPI every ${openApiRefresh}s (${openApiPollCount} devices without AWS) ~${dailyEstimate} req/day`)
    }

    this.log('---- Connection Summary ----')
    this.log('Configured: %s', connections.join(', '))
    this.log('Send priority: %s', connections.join(' > '))
    if (realtime.length > 0) {
      this.log('Incoming (real-time): %s', realtime.join(', '))
    }
    if (polling.length > 0) {
      this.log('Incoming (polling): %s', polling.join(', '))
    }
    this.log('----------------------------')
  }

  async persistAccountCache() {
    // Persist the account details to the cache for future startups, so we can
    // skip a full login. The last field once held a separate tap-to-run token
    // and is kept empty so the seven-field format stays readable by any version.
    try {
      await this.storageData.setItem(
        'Govee_All_Devices_temp',
        `${this.accountTopic}:::${this.accountToken}:::${this.config.username}:::${this.accountId}:::${this.iotEndpoint}:::${this.iotPass}:::`,
      )
    } catch (err) {
      this.log.warn('[HTTP] %s %s.', platformLang.accTokenStoreErr, parseError(err))
    }
  }

  pluginShutdown() {
    // A function that is called when the plugin fails to load or Homebridge restarts
    this.isShuttingDown = true
    clearTimeout(this.cloudRetryTimer)
    try {
      devicesInHB.forEach(accessory => accessory.control?.dispose?.())
      // Stop the refresh intervals
      if (this.refreshBLEInterval) {
        clearInterval(this.refreshBLEInterval)
        this.log('[BLE] refresh interval stopped.')
      }
      if (this.refreshHTTPInterval) {
        clearInterval(this.refreshHTTPInterval)
        this.log('[HTTP] refresh interval stopped.')

        // No need to await this since it catches its own errors
        this.httpClient.logout()
        this.log('[HTTP] logged out from session.')
      }
      if (this.refreshOpenApiInterval) {
        clearInterval(this.refreshOpenApiInterval)
        this.log('[OPENAPI] refresh interval stopped.')
      }
      if (this.openApiClient?.disconnectMQTT) {
        this.openApiClient.disconnectMQTT()
        this.log('[OPENAPI MQTT] disconnected.')
      }
      if (this.refreshAWSInterval) {
        clearInterval(this.refreshAWSInterval)
        this.log('[AWS] refresh interval stopped.')
      }

      // Close the LAN client
      if (this.lanScanTimers) {
        this.lanScanTimers.forEach(timer => clearTimeout(timer))
        this.lanScanTimers.clear()
      }
      if (this.lanClient?.close) {
        this.lanClient.close()
        this.log('[LAN] client closed.')
      }

      // Stop BLE operations immediately if the BLE client is running
      if (this.bleClient) {
        this.bleClient.shutdown()
        this.log('[BLE] stopped all BLE operations.')
      }
    } catch (err) {
      this.log.error('***** %s. *****', parseError(err))
    }
  }

  applyAccessoryLogging(accessory) {
    // Debug lines always go to Homebridge's debug logger, which prints them only
    // when debug is on - so there is nothing to decide here. Working it out from
    // the process arguments instead is what lost debug logging entirely for
    // anyone running the plugin in a child bridge.
    accessory.logDebug = msg => this.log.debug('[%s] %s.', accessory.displayName, msg)
    accessory.logDebugWarn = accessory.logDebug

    if (this.config.disableDeviceLogging) {
      accessory.log = () => {}
      accessory.logWarn = () => {}
      return
    }

    accessory.log = msg => this.log('[%s] %s.', accessory.displayName, msg)
    accessory.logWarn = msg => this.log.warn('[%s] %s.', accessory.displayName, msg)
  }

  initialiseDevice(device) {
    // Get the correct device type instance for the device
    try {
      const deviceConf = this.deviceConf[device.device.toUpperCase()] || {}
      const uuid = this.api.hap.uuid.generate(device.device)
      const cached = devicesInHB.get(uuid)

      // Which handler this device gets is decided by the dispatch table, so
      // adding a device type does not mean editing this file
      const route = resolveDeviceType(device, deviceConf, cached?.context)

      if (!route) {
        // Not in any supported model list, but it could be added to the plugin
        this.log.warn(
          '[%s] %s:\n%s',
          device.deviceName,
          platformLang.devMaySupp,
          JSON.stringify(hidePrivateValues(device)),
        )

        // Still needed by an owner who wants to ignore the device in the config
        this.log.debug('[%s] device id [%s].', device.deviceName, device.device)
        return
      }

      if (route.skip === 'needsTemperatureSource') {
        // Standing in for a heater or cooler needs a temperature from somewhere
        // else, and without one there is nothing to show
        this.log.warn('[%s] %s.', device.deviceName, platformLang.heaterSimNoSensor)
        if (cached) {
          this.removeAccessory(cached)
        }
        return
      }

      const devInstance = route.handler

      let accessory
      if (route.externalCategory) {
        // A television has to be published as its own accessory rather than as
        // a tile on the bridge, so any tile from a previous setting goes first
        if (cached) {
          this.removeAccessory(cached)
        }
        accessory = this.addExternalAccessory(device, route.externalCategory)
      } else {
        accessory = cached || this.addAccessory(device)
      }

      // Final check the accessory now exists in Homebridge
      if (!accessory) {
        throw new Error(platformLang.accNotFound)
      }

      // Set the logging level for this device
      this.applyAccessoryLogging(accessory)

      applyDeviceContext(this, accessory, device, deviceConf, {
        awsDevices,
        awsDevicesToPoll,
        doAWSPolling: route.awsPolling,
      })

      releaseTile(accessory)
      accessory.control = new devInstance(this, accessory)

      // Log the device initialisation
      this.log(
        '[%s] %s [%s] [%s].',
        accessory.displayName,
        platformLang.devInit,
        device.device,
        device.model,
      )

      // Update any changes to the accessory to the platform
      if (!accessory.context.isExternal) {
        this.api.updatePlatformAccessories([accessory])
      }
      devicesInHB.set(accessory.UUID, accessory)

      // A device can opt into a scene selector - an extra television-style
      // accessory whose input list is the device's own scene list (#1360)
      this.initialiseSceneSelector(device, deviceConf, accessory)
    } catch (err) {
      // Catch any errors during device initialisation
      this.log.warn('[%s] %s %s.', device.deviceName, platformLang.devNotInit, parseError(err, [
        platformLang.accNotFound,
      ]))
    }
  }

  async loadLanLightScenes(devices) {
    // When an OpenAPI key is configured (and not disabled), OpenAPI still owns
    // the scene catalog and InputSource IDs so a transient outage never rebuilds
    // a key user's selector from the LAN list. When LAN is not disabled, we
    // still load matching ptReal frames for devices that have openApiInfo so
    // matched scenes can run LAN-first (falling back to AWS -> OpenAPI).
    const useOpenApiOwnership = Boolean(this.config?.apiKey && !this.config?.openApiDisable)
    if (useOpenApiOwnership && this.config?.lanDisable) {
      return
    }

    const skusToLoad = new Set()
    devices.forEach((device) => {
      const deviceConf = this.deviceConf[device.device] || {}
      const eligible = useOpenApiOwnership
        ? Boolean(device.openApiInfo) && !ignoresLanScenes(device.model)
        : !device.openApiInfo
      if (deviceConf.sceneSelector && eligible && platformConsts.models.rgb.includes(device.model)) {
        skusToLoad.add(device.model)
      }
    })
    if (skusToLoad.size === 0) {
      return
    }

    const scenesBySku = await resolveLanLightScenes({
      skus: skusToLoad,
      fetchCategories: this.httpClient
        ? sku => this.httpClient.getLightEffects(sku)
        : undefined,
      readCache: this.storageClientData
        ? key => this.storageData.getItem(key)
        : undefined,
      writeCache: this.storageClientData
        ? (key, value) => this.storageData.setItem(key, value)
        : undefined,
      onDebugWarn: message => this.log.debugWarn('[HTTP] %s.', message),
      onWarn: useOpenApiOwnership
        ? message => this.log.debugWarn('[HTTP] %s.', message)
        : message => this.log.warn('[HTTP] %s.', message),
    })

    devices.forEach((device) => {
      const scenes = scenesBySku.get(device.model)
      if (scenes && (!useOpenApiOwnership || Boolean(device.openApiInfo))) {
        device.lanLightScenes = scenes
      }
    })
  }

  logTapToRunCodes(scenes) {
    (Array.isArray(scenes)
      ? scenes
      : []).forEach((scene) => {
      (Array.isArray(scene?.oneClicks)
        ? scene.oneClicks
        : []).forEach((oneClick) => {
        collectTapToRunRules(oneClick).forEach(({ deviceName, sku, rule }) => {
          if (!sku || !platformConsts.models.rgb.includes(sku)) {
            return
          }
          const { awsCmd, bleType, awsCode, bleCode } = parseTapToRunRule(rule)
          this.log.debugWarn('[%s] [%s] ttr rule debug: aws [%s] ble [%s].', deviceName, oneClick.name, awsCmd || 'none', bleType || 'none')
          if (awsCode) {
            this.log('[%s] [%s] [AWS] %s', deviceName, oneClick.name, awsCode)
          }
          if (bleCode) {
            this.log('[%s] [%s] [BLE] %s', deviceName, oneClick.name, bleCode)
          }
        })
      })
    })
  }

  async loadTapToRunScenes(devices) {
    const deviceIdsToLoad = new Set()
    const deviceNames = new Map()
    devices.forEach((device) => {
      const deviceId = String(device.device || '').toUpperCase()
      const deviceConf = this.deviceConf[deviceId] || this.deviceConf[device.device] || {}
      if (deviceConf.sceneSelectorTapToRun && platformConsts.models.rgb.includes(device.model)) {
        deviceIdsToLoad.add(device.device)
        if (device.deviceName) {
          deviceNames.set(device.device, device.deviceName)
        }
      }
    })
    if (deviceIdsToLoad.size === 0) {
      return null
    }

    const result = await resolveTapToRunScenes({
      deviceIds: deviceIdsToLoad,
      deviceNames,
      fetchTapToRuns: this.httpClient
        ? () => this.httpClient.getTapToRuns()
        : undefined,
      readCache: this.storageClientData
        ? key => this.storageData.getItem(key)
        : undefined,
      writeCache: this.storageClientData
        ? (key, value) => this.storageData.setItem(key, value)
        : undefined,
      onDebugWarn: message => this.log.debugWarn('[HTTP] %s.', message),
      onWarn: message => this.log.warn('[HTTP] %s.', message),
    })

    devices.forEach((device) => {
      const scenes = result.scenesByDevice.get(device.device)
      if (scenes) {
        device.tapToRunScenes = scenes
      }
    })

    return result
  }

  isTapToRunSwitchAccessory(accessory) {
    return isTapToRunSwitchAccessory(accessory)
  }

  async loadTapToRunSwitches(existingFetch) {
    if (!this.config?.tapToRunSwitches) {
      return null
    }

    const hasCachedAccessories = [
      ...devicesInHB.values(),
    ].some(
      accessory => this.isTapToRunSwitchAccessory(accessory),
    )

    return resolveTapToRunSwitches({
      existingFetch,
      hasCachedAccessories,
      fetchTapToRuns: this.httpClient
        ? () => this.httpClient.getTapToRuns()
        : undefined,
      readCache: this.storageClientData
        ? key => this.storageData.getItem(key)
        : undefined,
      writeCache: this.storageClientData
        ? (key, value) => this.storageData.setItem(key, value)
        : undefined,
      onDebugWarn: message => this.log.debugWarn('[HTTP] %s.', message),
      onWarn: message => this.log.warn('[HTTP] %s.', message),
    })
  }

  applyTapToRunSwitches(tapToRunSwitchResult) {
    if (tapToRunSwitchResult?.fetched) {
      (tapToRunSwitchResult.switches || []).forEach(entry => this.initialiseTapToRunSwitch(entry))
      return
    }

    // Fetch failed or HTTP client unavailable: never create brand-new switch
    // accessories from a potentially stale disk cache, but re-hydrate every
    // cached Homebridge switch accessory so its HomeKit tile remains functional
    // even if node-persist storage is missing or unreadable (#1409)
    const cachedById = new Map(
      (tapToRunSwitchResult?.switches || []).map(entry => [entry.id, entry]),
    )
    devicesInHB.forEach((accessory) => {
      if (!this.isTapToRunSwitchAccessory(accessory)) {
        return
      }
      const id = String(
        accessory.context?.tapToRunId
        || String(accessory.context?.gvDeviceId || '').replace(/^ttr_/, ''),
      ).trim()
      if (!id) {
        return
      }
      const fromCache = cachedById.get(id)
      const persistedActions = sanitizeTapToRunActions(accessory.context?.tapToRunActions)
      const actions = persistedActions.length > 0
        ? persistedActions
        : (fromCache?.actions || [])
      this.initialiseTapToRunSwitch({
        id,
        name: accessory.displayName || fromCache?.name,
        actions,
      })
    })
  }

  findTapToRunTarget(deviceId) {
    const normalized = String(deviceId || '').trim().toUpperCase()
    if (!normalized) {
      return null
    }
    for (const accessory of devicesInHB.values()) {
      if (
        accessory.control
        && !this.isTapToRunSwitchAccessory(accessory)
        && !accessory.context?.sceneOptions
        && String(accessory.context?.gvDeviceId || '').trim().toUpperCase() === normalized
      ) {
        return accessory
      }
    }
    return null
  }

  initialiseTapToRunSwitch(entry) {
    try {
      const deviceId = `ttr_${entry.id}`
      const uuid = this.api.hap.uuid.generate(deviceId)
      const cached = devicesInHB.get(uuid)
      const accessory = cached || this.addAccessory({
        device: deviceId,
        deviceName: entry.name,
        model: 'Tap-to-Run',
      })
      if (!accessory) {
        return
      }

      if (entry.name && accessory.displayName !== entry.name) {
        this.log('[%s] %s [%s].', accessory.displayName, platformLang.devRenamed, entry.name)
        if (typeof accessory.updateDisplayName === 'function') {
          accessory.updateDisplayName(entry.name)
        } else {
          accessory.displayName = entry.name
        }
        const info = accessory.getService?.(this.api.hap.Service.AccessoryInformation)
        if (info) {
          info.updateCharacteristic(this.api.hap.Characteristic.Name, entry.name)
          info.updateCharacteristic(this.api.hap.Characteristic.ConfiguredName, entry.name)
        }
      }

      accessory.control?.dispose?.()
      accessory.context.gvDeviceId = deviceId
      accessory.context.gvModel = 'Tap-to-Run'
      accessory.context.isTapToRunSwitch = true
      accessory.context.tapToRunId = entry.id
      accessory.context.tapToRunActions = entry.actions

      this.applyAccessoryLogging(accessory)
      releaseTile(accessory)
      accessory.control = new deviceTapToRunSwitch(this, accessory, {
        resolveTarget: targetId => this.findTapToRunTarget(targetId),
      })
      this.api.updatePlatformAccessories([accessory])
      devicesInHB.set(accessory.UUID, accessory)
    } catch (err) {
      this.log.warn('[%s] %s %s.', entry.name, platformLang.devNotInit, parseError(err))
    }
  }

  async loadSceneSelectorIds(devices) {
    if (!this.storageClientData) {
      return
    }
    await Promise.allSettled(devices.map(async (device) => {
      const deviceId = String(device.device || '').toUpperCase()
      const deviceConf = this.deviceConf[deviceId] || this.deviceConf[device.device] || {}
      if (
        !deviceConf.sceneSelector
        && !deviceConf.sceneSelectorSnapshots
        && !deviceConf.sceneSelectorDiy
        && !deviceConf.sceneSelectorTapToRun
        && !deviceConf.sceneSelectorVideoModes
      ) {
        return
      }
      const safeId = deviceId.replace(/[^\w-]/g, '_')
      try {
        const stored = await this.storageData.getItem(`Govee_SceneSelectorIds_v1_${safeId}`)
        if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
          device.sceneIdMap = stored
        }
      } catch (err) {
        device.sceneIdMapReadFailed = true
        this.log.debugWarn('[%s] could not read cached scene selector IDs: %s.', device.deviceName, parseError(err))
      }
    }))
  }

  initialiseSceneSelector(device, deviceConf, mainAccessory) {
    try {
      const canSendPtReal = Boolean(mainAccessory.context.useLanControl || mainAccessory.context.useAwsControl)
      const canSendVideoModes = Boolean(mainAccessory.context.useAwsControl)
      const modelVideoModes = getDeviceCapabilities(device.model, mainAccessory.context.firmware).videoModes
      const hasModelVideoModes = Array.isArray(modelVideoModes) && modelVideoModes.length > 0
      if (deviceConf.sceneSelectorVideoModes) {
        if (!hasModelVideoModes) {
          this.log.warn('[%s] sceneSelectorVideoModes is not supported for model [%s] yet.', device.deviceName, device.model)
        } else if (!canSendVideoModes) {
          const savedKeys = device.sceneIdMap
            ? Object.keys(device.sceneIdMap)
            : []
          const hadSavedVideoMode = savedKeys.some(key => key.startsWith('videoMode:'))
          if (!this.config?.awsDisable && hadSavedVideoMode) {
            this.log.warn('[%s] skipping partial scene selector while AWS TV Sync modes are unavailable.', device.deviceName)
            return
          }
          this.log.warn('[%s] sceneSelectorVideoModes requires AWS control (Govee account login).', device.deviceName)
        }
      }
      const useOpenApiOwnership = Boolean(this.config?.apiKey && !this.config?.openApiDisable)
      const canAttachLanScenes = useOpenApiOwnership
        ? (!this.config?.lanDisable && Boolean(device.openApiInfo) && !ignoresLanScenes(device.model))
        : canSendPtReal
      const selectorDevice = {
        ...device,
        lanLightScenes: canAttachLanScenes
          ? device.lanLightScenes
          : undefined,
        tapToRunScenes: canSendPtReal
          ? device.tapToRunScenes
          : undefined,
        videoModes: canSendVideoModes
          ? modelVideoModes
          : undefined,
      }
      const options = sceneSelectorOptions(
        selectorDevice,
        deviceConf,
        (kept, total) => {
          this.log.warn('[%s] %s.', device.deviceName, platformLang.sceneCap(kept, total))
        },
        (total) => {
          this.log.warn('[%s] %s.', device.deviceName, platformLang.sceneAllowlistEmpty(total))
        },
      )
      if (!options || options.length === 0) {
        return
      }
      const hasOpenApiOnly = options.some(option => !option.ptReal)
      const hasOpenApiHybrid = options.some(option => Boolean(option.ptReal) && Object.hasOwn(option, 'value'))
      const hasPtRealOnly = options.some(option => Boolean(option.ptReal) && !Object.hasOwn(option, 'value'))
      const canUseOpenApi = Boolean(mainAccessory.context.useOpenApiControl)
      const canControl = (!hasOpenApiOnly || canUseOpenApi)
        && (!hasOpenApiHybrid || canUseOpenApi || Boolean(mainAccessory.context.useLanControl))
        && (!hasPtRealOnly || canSendPtReal)
      if (!canControl) {
        return
      }

      // When only Tap-to-Run and/or TV Sync Video Mode options remain, check
      // whether any enabled preset source (OpenAPI when a key is active, or
      // LAN scenes when no key is active) is degraded this boot. Skip
      // publishing a partial replacement selector so paired inputs and IDs
      // stay intact during a transient outage.
      if (options.every(option => option.instance === 'tapToRun' || option.instance === 'videoMode')) {
        const hasTapToRun = options.some(option => option.instance === 'tapToRun')
        const hasVideoMode = options.some(option => option.instance === 'videoMode')
        const partialLabel = hasTapToRun && hasVideoMode
          ? 'partial'
          : (hasVideoMode
              ? 'video-mode-only'
              : 'tap-to-run-only')
        const isUnseededOrUnreadable = !device.sceneIdMap || Boolean(device.sceneIdMapReadFailed)
        const savedKeys = device.sceneIdMap
          ? Object.keys(device.sceneIdMap)
          : []

        if (useOpenApiOwnership) {
          const enabledSources = [
            deviceConf.sceneSelector && ['lightScene', 'nightlightScene'],
            deviceConf.sceneSelectorSnapshots && ['snapshot'],
            deviceConf.sceneSelectorDiy && ['diyScene'],
          ].filter(Boolean)
          const degradedInstances = enabledSources.flat().filter((inst) => {
            if (!this.openApiClient || !device.openApiInfo) {
              return true
            }
            const cap = device.openApiInfo.byInstance?.[inst]
            return Boolean(cap && !Array.isArray(cap.parameters?.options))
          })
          if (degradedInstances.length > 0) {
            const hadDegradedSavedScene = degradedInstances.some(
              inst => savedKeys.some(key => key.startsWith(`${inst}:`)),
            )
            if (isUnseededOrUnreadable || hadDegradedSavedScene) {
              this.log.warn(`[%s] skipping ${partialLabel} scene selector while OpenAPI scenes are unavailable.`, device.deviceName)
              return
            }
          }
        } else if (
          deviceConf.sceneSelector
          && platformConsts.models.rgb.includes(device.model)
          && (!Array.isArray(device.lanLightScenes) || device.lanLightScenes.length === 0)
        ) {
          const hadSavedLanScene = savedKeys.some(key => key.startsWith('lightScene:'))
          if (isUnseededOrUnreadable || hadSavedLanScene) {
            this.log.warn(`[%s] skipping ${partialLabel} scene selector while LAN scenes are unavailable.`, device.deviceName)
            return
          }
        }
      }

      const { options: identifiedOptions, idMap } = assignStableSceneIdentifiers(options, device.sceneIdMap)

      // Its own device id, so the selector never collides with the light
      const accessory = this.addExternalAccessory({
        ...device,
        device: `${device.device}_scenes`,
        deviceName: `${device.deviceName} Scenes`,
      }, this.api.hap.Categories.TELEVISION)
      if (!accessory) {
        return
      }
      this.applyAccessoryLogging(accessory)

      // Copy the transport context needed to address the device - LAN/AWS for
      // ptReal scenes, OpenAPI for official-API scenes
      accessory.context.gvDeviceId = device.device
      accessory.context.gvModel = device.model
      accessory.context.useLanControl = mainAccessory.context.useLanControl
      accessory.context.useAwsControl = mainAccessory.context.useAwsControl
      accessory.context.awsTopic = mainAccessory.context.awsTopic
      accessory.context.awsAnswersCommands = mainAccessory.context.awsAnswersCommands
      accessory.context.useOpenApiControl = mainAccessory.context.useOpenApiControl
      accessory.context.openApiCapabilities = mainAccessory.context.openApiCapabilities
      accessory.context.sceneOptions = identifiedOptions
      accessory.context.sceneIdMap = idMap

      accessory.control = new deviceSceneTv(this, accessory)
      devicesInHB.set(accessory.UUID, accessory)

      // Persist updated ID map only after accessory construction succeeds,
      // skipping writes when the initial read failed or nothing changed
      if (this.storageClientData && !device.sceneIdMapReadFailed) {
        const prevMap = device.sceneIdMap || {}
        const prevKeys = Object.keys(prevMap)
        const nextKeys = Object.keys(idMap)
        const unchanged = prevKeys.length === nextKeys.length
          && nextKeys.every(k => Object.hasOwn(prevMap, k) && prevMap[k] === idMap[k])
        if (!unchanged) {
          const safeId = String(device.device || '').toUpperCase().replace(/[^\w-]/g, '_')
          Promise.resolve(this.storageData.setItem(`Govee_SceneSelectorIds_v1_${safeId}`, idMap)).catch((err) => {
            this.log.debugWarn('[%s] could not cache scene selector IDs: %s.', device.deviceName, parseError(err))
          })
        }
      }
    } catch (err) {
      this.log.warn('[%s] %s %s.', device.deviceName, platformLang.devNotInit, parseError(err))
    }
  }

  /**
   * Run a periodic sync, skipping this run if the previous one is still going.
   *
   * The intervals fire on a timer regardless of how long a sync takes, and the
   * http request timeout and the default refresh interval are both thirty
   * seconds. A single slow response therefore guaranteed the next sync started
   * before the last had finished, and those stacked up - piling more requests
   * onto an endpoint that was already struggling (#1256).
   */
  async runPeriodicSync(name, sync) {
    if (this.syncsInFlight.has(name)) {
      this.log.debugWarn('[%s] %s', name, platformLang.syncStillRunning)
      return
    }
    this.syncsInFlight.add(name)
    try {
      await sync()
    } finally {
      this.syncsInFlight.delete(name)
    }
  }

  setupBLESync() {
    try {
      // Check BLE is available
      if (!this.bleClient) {
        throw new Error(platformLang.bleNoPackage)
      }

      this.log('[BLE] enabling sync for thermo sensor devices.')

      this.refreshBLEInterval = setInterval(async () => {
        try {
          await this.runPeriodicSync('BLE', () => this.goveeBLESync())
        } catch (err) {
          this.log.warn('[BLE] sync failed: %s', parseError(err))
        }
      }, this.config.bleRefreshTime * 1000)
    } catch (err) {
      this.log.warn('[BLE] %s %s.', platformLang.bleScanDisabled, parseError(err, [platformLang.bleNoPackage]))
    }
  }

  setupHTTPSync() {
    this.runPeriodicSync('HTTP', () => this.goveeHTTPSync())
    this.refreshHTTPInterval = setInterval(
      () => this.runPeriodicSync('HTTP', () => this.goveeHTTPSync()),
      this.config.httpRefreshTime * 1000,
    )
  }

  async goveeAWSSync(allDevices = false) {
    const pollList = allDevices ? awsDevices : awsDevicesToPoll
    if (pollList.length === 0) {
      return
    }
    try {
      for (const deviceId of pollList) {
        // Generate the UUID from which we can match our Homebridge accessory
        const accessory = devicesInHB.get(this.api.hap.uuid.generate(deviceId))
        try {
          await this.awsClient.requestUpdate(accessory)
        } catch (err) {
          accessory.logDebugWarn(`[LAN] ${platformLang.syncFail} ${parseError(err)}`)
        }
      }
    } catch (err) {
      this.log.warn('[LAN] %s %s.', platformLang.syncFail, parseError(err))
    }
  }

  async goveeBLESync() {
    try {
      // Check if BLE client is ready before attempting discovery
      if (!this.bleClient) {
        throw new Error('BLE client not initialized')
      }

      await this.bleClient.startDiscovery((goveeReading) => {
        try {
          const accessory = [
            ...devicesInHB.values(),
          ].find(acc => acc.context.bleAddress === goveeReading.address)
          if (accessory && Array.isArray(goveeReading.probes)) {
            // A meat thermometer's probes (#1425)
            this.receiveDeviceUpdate(accessory, {
              probes: goveeReading.probes,
              battery: goveeReading.battery,
              source: 'BLE',
            })
          } else if (accessory && !platformConsts.models.sensorMonitor.includes(accessory.context.gvModel)) {
            this.receiveDeviceUpdate(accessory, {
              temperature: goveeReading.tempInC * 100,
              temperatureF: goveeReading.tempInF * 100,
              humidity: goveeReading.humidity * 100,
              battery: goveeReading.battery,
              source: 'BLE',
            })
          } else if (accessory) {
            // A monitor's readings arrive over its own connection, so there is
            // nothing to do with this one and nothing for the owner to act on
            accessory.logDebug(`[BLE] ${platformLang.bleScanUnknown}`)
          } else if (isFirstReport(`ble-reading|${goveeReading.address}`)) {
            // A sensor broadcasts every few seconds, so say this once per session
            // rather than on every advertisement. Only an address that belongs to
            // this account is worth a warning - anything else may be a neighbour's
            // device, which the owner cannot do anything about.
            const line = `[BLE] ${platformLang.bleScanUnknown} [${goveeReading.address}].`
            if (this.hasBleSensor(goveeReading.address)) {
              this.log.warn(line)
            } else {
              this.log.debug(line)
            }
          }
        } catch (err) {
          this.log.warn('[BLE] error processing reading: %s', parseError(err))
        }
      })

      // Stop scanning after 5 seconds
      setTimeout(async () => {
        try {
          await this.bleClient.stopDiscovery()
        } catch (err) {
          this.log.warn('[BLE] %s %s.', platformLang.bleScanNoStop, parseError(err))
        }
      }, 5000)
    } catch (err) {
      this.log.warn('[BLE] %s %s.', platformLang.bleScanNoStart, parseError(err))
    }
  }

  async goveeHTTPSync() {
    try {
      // Obtain a refreshed device list
      const devices = await this.httpClient.getDevices(true)

      // A refused token means the client logged in again on the way - keep the
      // new token, or the next startup tries the dead one first
      if (this.httpClient.tokenRefreshed) {
        this.httpClient.tokenRefreshed = false
        this.accountToken = this.httpClient.token
        await this.persistAccountCache()
      }

      // A stalled leak-warning request must not hold every water sensor behind
      // it. Queue only those cloud requests so thermometer and monitor updates
      // still arrive immediately, while a poll stays gentle on Govee's API.
      const leakWarningQueue = new PQueue({ concurrency: 2 })
      await Promise.all(devices
        .filter(device => [
          ...platformConsts.models.sensorLeak,
          ...platformConsts.models.sensorThermo,
          ...platformConsts.models.sensorMonitor,
        ].includes(device.sku))
        .map(async (device1) => {
          try {
            // Reformat the device id
            if (!device1.device.includes(':')) {
              // Eg converts abcd1234abcd1234 to AB:CD:12:34:AB:CD:12:34
              // For sensors with an add-on sensor like H5178
              // Eg converts abcd1234abcd1234_1 to AB:CD:12:34:AB:CD:12:34_1
              device1.device = device1.device.replace(DEVICE_ID_FORMAT_REGEX, '$&:').toUpperCase()
            }

            // Generate the UIID from which we can match our Homebridge accessory
            const uiid = this.api.hap.uuid.generate(device1.device)

            // Don't continue if the accessory doesn't exist
            if (!devicesInHB.has(uiid)) {
              return
            }

            // Retrieve the Homebridge accessory
            const accessory = devicesInHB.get(uiid)

            // Make sure the data we need for the device exists
            if (!device1.deviceExt || !device1.deviceExt.deviceSettings || !device1.deviceExt.lastDeviceData) {
              return
            }

            // Parse the data received
            let parsedSettings
            let parsedData
            try {
              parsedSettings = JSON.parse(device1.deviceExt.deviceSettings)
              parsedData = JSON.parse(device1.deviceExt.lastDeviceData)
            } catch {
              return
            }

            const toReturn = { source: 'HTTP' }
            if (platformConsts.models.sensorLeak.includes(device1.sku)) {
              accessory.logDebug(`raw data: ${JSON.stringify({
                ...parsedData,
                ...parsedSettings,
              })}`)

              // Keep the gateway details up to date for matching real-time leak
              // events relayed by the gateway over AWS (#1276)
              if (hasProperty(parsedSettings, 'sno') && parsedSettings.gatewayInfo?.device) {
                accessory.context.gatewaySno = parsedSettings.sno
                accessory.context.gatewayDevice = parsedSettings.gatewayInfo.device
              }

              // Leak Sensors - check to see of any warnings if the lastTime is above 0
              let hasUnreadLeak = false
              if (parsedData.lastTime > 0) {
                // Obtain the leak warning messages for this device
                const msgs = await leakWarningQueue.add(
                  () => this.httpClient.getLeakDeviceWarning(device1.device, device1.sku),
                )

                accessory.logDebug(`raw messages: ${JSON.stringify(msgs)}`)

                // An unread message means a leak; so does an unread record on a
                // sensor behind a gateway - see hasUnacknowledgedLeak (#1356)
                hasUnreadLeak = hasUnacknowledgedLeak(parsedData, msgs, {
                  behindGateway: !!accessory.context.gatewayDevice,
                  model: device1.sku,
                })
              }

              // Generate the params to return
              toReturn.battery = parsedSettings.battery
              toReturn.leakDetected = hasUnreadLeak
              toReturn.online = parsedData.gwonline && parsedData.online
            } else if (platformConsts.models.sensorThermo.includes(device1.sku)) {
              // Some accounts report `tem` in hundredths of a degree Fahrenheit
              // rather than Celsius, which lands in HomeKit as a reading roughly
              // 90 degrees too high (#1269). The unit is not stated anywhere in
              // the response, so log the raw payload to work out what
              // distinguishes those accounts before converting anything.
              accessory.logDebug(`[HTTP] raw sensor data: ${JSON.stringify(parsedData)}`)

              if (hasProperty(parsedSettings, 'battery')) {
                toReturn.battery = parsedSettings.battery
              }
              if (hasProperty(parsedData, 'tem')) {
                toReturn.temperature = parsedData.tem
              }
              if (hasProperty(parsedData, 'hum')) {
                toReturn.humidity = parsedData.hum
              }
              if (hasProperty(parsedData, 'online')) {
                // A sensor behind a gateway is out of reach without it
                toReturn.online = parsedData.online && parsedData.gwonline !== false
              }
            } else if (platformConsts.models.sensorMonitor.includes(device1.sku)) {
              // The H5106 normally reports over AWS, but some accounts never
              // receive those messages, leaving the readings at zero (#1322).
              // The HTTP device list carries the same readings, so use it as a
              // second source. Every field is guarded and the raw payload is
              // logged, since the format for this model is not confirmed on
              // every account
              accessory.logDebug(`[HTTP] raw sensor data: ${JSON.stringify(parsedData)}`)

              if (hasProperty(parsedSettings, 'battery')) {
                toReturn.battery = parsedSettings.battery
              }
              if (hasProperty(parsedData, 'tem')) {
                toReturn.temperature = parsedData.tem
              }
              if (hasProperty(parsedData, 'hum')) {
                toReturn.humidity = parsedData.hum
              }
              if (hasProperty(parsedData, 'online')) {
                toReturn.online = parsedData.online
              }
            }

            // Send the information to the update receiver function
            this.receiveDeviceUpdate(accessory, toReturn)
          } catch (err) {
            this.log.warn('[%s] %s %s.', device1.deviceName, platformLang.devNotRef, parseError(err))
          }
        }))
    } catch (err) {
      this.log.warn('[HTTP] %s %s.', platformLang.syncFail, parseError(err))
    }
  }

  openApiOnlyReadingDue(accessory) {
    if (!accessory.context.openApiCapabilities?.filterLifeTime) {
      return false
    }
    const lastAsked = this.openApiReadingAsked.get(accessory.UUID) || 0
    if (Date.now() - lastAsked < 3600000) {
      return false
    }
    this.openApiReadingAsked.set(accessory.UUID, Date.now())
    return true
  }

  /**
   * Whether the OpenAPI has to be asked for the state of this device.
   *
   * Devices that have AWS already get real-time updates and 60s polling there,
   * so they are only asked for here while that connection is down. Not a double
   * socket: this plugin reads a power value of 1 as the second socket being off,
   * and it is not known what the OpenAPI gives when both are on.
   */
  needsOpenApiState({ context }) {
    if (!context?.useOpenApiControl) {
      return false
    }
    if (!context.useAwsControl) {
      return true
    }
    const awayFor = Date.now() - (this.awsClient?.disconnectedAt ?? Date.now())
    return awayFor >= AWS_DOWN_MS && !platformConsts.models.switchDouble.includes(context.gvModel)
  }

  /**
   * How often the devices without AWS are asked for their state, in seconds.
   *
   * It is the setting of the user, unless so many devices would go over what
   * Govee allows in a day. Then it is the next time the timer comes round.
   */
  openApiInterval(deviceCount) {
    const refresh = this.config.openApiRefreshTime || this.config.httpRefreshTime
    const needed = (86400 / OPENAPI_STATES_PER_DAY) * deviceCount
    return refresh * Math.max(Math.ceil(needed / refresh), 1)
  }

  async goveeOpenApiSync() {
    if (Date.now() < this.openApiNextSync) {
      return
    }
    const needState = [
      ...devicesInHB.values(),
    ].filter(accessory => this.needsOpenApiState(accessory))
    // Half a turn of the timer early, as it can be a few milliseconds off
    const refresh = this.openApiInterval(0)
    this.openApiNextSync = Date.now() + (this.openApiInterval(needState.length) - refresh / 2) * 1000
    try {
      for (const [, accessory] of devicesInHB) {
        // Only poll devices that have OpenAPI control enabled
        if (!accessory?.context?.useOpenApiControl) {
          continue
        }
        // Skip the devices that were not counted above, so a round never asks for
        // more than its waiting time is based on. The exception is a reading only
        // the OpenAPI carries, like a purifier's filter life, which is asked for
        // once an hour as it changes over weeks
        if (!needState.includes(accessory) && !this.openApiOnlyReadingDue(accessory)) {
          continue
        }
        try {
          await this.openApiClient.requestUpdate(accessory)
        } catch (err) {
          // Not with the accessory's own log functions, as a saved accessory only
          // gets those once its device is set up, and the loop has to go on
          this.log.debug('[%s] [OPENAPI] %s %s.', accessory.displayName, platformLang.syncFail, parseError(err))
          if (err.status === 429) {
            // Asking on would use up what is left for the taps in the Home app
            const step = Math.min(this.openApiLimitCount, OPENAPI_LIMIT_MINUTES.length - 1)
            const minutes = OPENAPI_LIMIT_MINUTES[step]
            this.openApiLimitCount += 1
            this.openApiNextSync = Date.now() + minutes * 60000
            this.log.warn('[OPENAPI] %s.', platformLang.openApiLimit(minutes))
            return
          }
        }
      }
      this.openApiLimitCount = 0
    } catch (err) {
      this.log.warn('[OPENAPI] %s %s.', platformLang.syncFail, parseError(err))
    }
  }

  addAccessory(device) {
    // Add an accessory to Homebridge
    try {
      const uuid = this.api.hap.uuid.generate(device.device)
      const accessory = new this.api.platformAccessory(device.deviceName, uuid)
      accessory
        .getService(this.api.hap.Service.AccessoryInformation)
        .setCharacteristic(this.api.hap.Characteristic.Name, device.deviceName)
        .setCharacteristic(this.api.hap.Characteristic.ConfiguredName, device.deviceName)
        .setCharacteristic(this.api.hap.Characteristic.Manufacturer, platformLang.brand)
        .setCharacteristic(this.api.hap.Characteristic.SerialNumber, device.device)
        .setCharacteristic(this.api.hap.Characteristic.Model, device.model)
        .setCharacteristic(this.api.hap.Characteristic.Identify, true)
      accessory.context.gvDeviceId = device.device
      accessory.context.gvModel = device.model
      this.api.registerPlatformAccessories(plugin.name, plugin.alias, [accessory])
      this.configureAccessory(accessory)
      this.log('[%s] %s.', device.deviceName, platformLang.devAdd)
      return accessory
    } catch (err) {
      // Catch any errors during add
      this.log.warn('[%s] %s %s.', device.deviceName, platformLang.devNotAdd, parseError(err))
      return false
    }
  }

  addExternalAccessory(device, category) {
    try {
      // Add the new accessory to Homebridge
      const accessory = new this.api.platformAccessory(
        device.deviceName,
        this.api.hap.uuid.generate(device.device),
        category,
      )

      // Set the accessory characteristics
      accessory
        .getService(this.api.hap.Service.AccessoryInformation)
        .setCharacteristic(this.api.hap.Characteristic.Name, device.deviceName)
        .setCharacteristic(this.api.hap.Characteristic.ConfiguredName, device.deviceName)
        .setCharacteristic(this.api.hap.Characteristic.Manufacturer, platformLang.brand)
        .setCharacteristic(this.api.hap.Characteristic.SerialNumber, device.device)
        .setCharacteristic(this.api.hap.Characteristic.Model, device.model)
        .setCharacteristic(this.api.hap.Characteristic.Identify, true)

      // Mark the accessory as external so it is never passed to
      // updatePlatformAccessories, since Homebridge 2 adds any accessory passed
      // there to its cached list, and an external accessory has no associated
      // platform so every cache save then fails to serialize it
      accessory.context.isExternal = true

      // Register the accessory
      this.api.publishExternalAccessories(plugin.name, [accessory])
      this.log('[%s] %s.', device.deviceName, platformLang.devAdd)

      // Return the new accessory
      this.configureAccessory(accessory)
      return accessory
    } catch (err) {
      // Catch any errors during add
      this.log.warn('[%s] %s %s.', device.deviceName, platformLang.devNotAdd, parseError(err))
      return false
    }
  }

  /**
   * Whether a bluetooth address belongs to one of this account's sensors.
   *
   * An undecodable broadcast is only worth putting in front of someone when it
   * came from a sensor of theirs, because a sensor is the one kind of device
   * whose readings arrive this way and so the one kind the plugin is failing.
   * The two cases this deliberately leaves quiet:
   *
   * - a light or appliance of theirs, which also broadcasts constantly but is
   *   controlled over aws/lan/ble and has nothing to gain from being decoded
   * - an address that is not on this account at all, which may be a neighbour's
   *   device and is not something the owner can act on
   */
  hasBleSensor(address) {
    if (!address) {
      return false
    }
    const wanted = String(address).toLowerCase()
    // Any list named sensor* counts, so a new sensor type is covered on the day
    // it is added rather than needing this list updated too
    const sensorModels = Object.keys(platformConsts.models)
      .filter(key => key.startsWith('sensor'))
      .flatMap(key => platformConsts.models[key])
    return [
      ...devicesInHB.values(),
    ].some(
      accessory => String(accessory.context.bleAddress || '').toLowerCase() === wanted
        && sensorModels.includes(accessory.context.gvModel),
    )
  }

  configureAccessory(accessory) {
    // Set the correct firmware version if we can
    if (this.api && accessory.context.firmware) {
      accessory
        .getService(this.api.hap.Service.AccessoryInformation)
        .updateCharacteristic(
          this.api.hap.Characteristic.FirmwareRevision,
          accessory.context.firmware,
        )
    }

    // Add the configured accessory to our global map
    devicesInHB.set(accessory.UUID, accessory)
  }

  updateAccessoryStatus(accessory, newStatus) {
    // Log the change, at a warning level if the device is reported offline
    if (newStatus) {
      accessory.log(platformLang.onlineHTTP)
    } else {
      accessory.logWarn(platformLang.offlineHTTP)
    }

    // Update the context item for the plugin UI
    accessory.context.isOnline = newStatus ? 'yes' : 'no'

    // Update any changes to the accessory to the platform
    if (!accessory.context.isExternal) {
      this.api.updatePlatformAccessories([accessory])
    }
    devicesInHB.set(accessory.UUID, accessory)
  }

  removeAccessory(accessory) {
    // Remove an accessory from Homebridge
    try {
      accessory.control?.dispose?.()
      this.api.unregisterPlatformAccessories(plugin.name, plugin.alias, [accessory])
      devicesInHB.delete(accessory.UUID)
      this.log('[%s] %s.', accessory.displayName, platformLang.devRemove)
    } catch (err) {
      // Catch any errors during remove
      this.log.warn('[%s] %s %s.', accessory.displayName, platformLang.devNotRemove, parseError(err))
    }
  }

  async sendDeviceUpdate(accessory, params) {
    const data = buildCommand(params, accessory.context)
    let attempted = false
    let lastError

    // *********************************** //
    // ********* CONNECTION: LAN ********* //
    // *********************************** //
    // Check to see if we have the option to use LAN.
    if (accessory.context.useLanControl && data.lanParams) {
      attempted = true
      try {
        await this.lanClient.updateDevice(accessory, data.lanParams)
        return true
      } catch (err) {
        lastError = err
        accessory.logWarn(`${platformLang.notLANSent} ${parseError(err, [platformLang.lanDevNotFound])}`)
      }
    }

    // *********************************** //
    // ********* CONNECTION: AWS ********* //
    // *********************************** //
    // Check to see if we have the option to use AWS
    if (accessory.context.useAwsControl && data.awsParams) {
      attempted = true
      try {
        await this.awsClient.updateDevice(accessory, data.awsParams)
        return true
      } catch (err) {
        lastError = err
        // Print the reason to the log if in debug mode, it's not always necessarily an error
        accessory.logWarn(`${platformLang.notAWSSent} ${parseError(err, [platformLang.notAWSConn, platformLang.awsNotSent])}`)
      }
    }

    // *************************************** //
    // ********* CONNECTION: OPENAPI ********* //
    // *************************************** //
    // Check to see if we have the option to use OpenAPI
    if (accessory.context.useOpenApiControl && data.openApiParams) {
      attempted = true
      try {
        await this.openApiClient.updateDevice(accessory, data.openApiParams)
        return true
      } catch (err) {
        lastError = err
        // A refusal Govee reported about the device itself ("Device is offline")
        // is a state to relay, not a fault to debug, so drop the stack line -
        // the same treatment the LAN and AWS branches already give their own
        // expected conditions.
        accessory.logWarn(`[OPENAPI] ${platformLang.devNotUpdated} ${parseError(err, err.deviceRefusal
          ? [err.message]
          : [])}`)
      }
    }

    // No BLE fallback for this command — surface any earlier failure so HAP reverts
    if (!data.bleParams) {
      if (attempted) {
        throw updateFailureError(lastError, platformLang.noConnMethod)
      }

      // Nothing was tried, because every connection this command can travel on
      // is switched off for this device. Returning true here would tell HomeKit
      // the command worked, leaving the tile showing a state the device was
      // never asked for - the failure looks exactly like a device that ignored
      // us. An OpenAPI-only command reaches this on an account with no api key,
      // which is how it was found (#1352)
      if (data.lanParams || data.awsParams || data.openApiParams) {
        const routes = [
          data.lanParams && 'lan',
          data.awsParams && 'aws',
          data.openApiParams && 'openapi',
        ].filter(Boolean).join(', ')
        accessory.logWarn(`${platformLang.devNotUpdated} ${platformLang.noConnMethod} [${routes}]`)
        throw updateFailureError(lastError, platformLang.noConnMethod)
      }

      return true
    }

    // We use a queue for BLE connections for different reasons
    // BLE: We don't want to send multiple commands at once, as it can cause issues
    return this.queue.add(async () => {
      // *********************************** //
      // ********* CONNECTION: BLE ********* //
      // *********************************** //
      // Try bluetooth if enabled, and we have the option to use it
      if (accessory.context.useBleControl && data.bleParams) {
        try {
          // Send the command to the bluetooth client to send
          await this.bleClient.updateDevice(accessory, data.bleParams)
          return true
        } catch (err) {
          // Bluetooth didn't work or not enabled
          lastError = err
          accessory.logDebugWarn(`${platformLang.notBLESent} ${parseError(err)}`)
        }
      }

      // Every method available for this command has now been tried and failed.
      // Report the last real reason rather than "no connection method
      // available" - there WAS one, it was tried, and something specific went
      // wrong. Saying otherwise sends the user to the connection-method docs
      // when the answer was "the device is offline" (#1324).
      throw updateFailureError(lastError, platformLang.noConnMethod)
    })
  }

  /**
   * Start the scan that repeats and the status requests, whether or not the
   * first scan found anything.
   *
   * The first scan is a single request that is given two seconds to be answered,
   * so a device that is slow to reply, or a network that is not ready yet, makes
   * it find nothing. Starting the repeat only after a find meant a missed first
   * scan was permanent: the device never got another chance to be seen, and
   * `receiveUpdateLAN`, which switches LAN control on for a device that turns up
   * later, was never going to be called.
   */
  /**
   * Start the OpenAPI and AWS syncs.
   *
   * The OpenAPI's real-time connection is not waited for. The MQTT library
   * keeps retrying until the broker answers, so while it could not be reached
   * the wait never ended, and AWS - with every power reading and presence
   * update that comes through it - was never set up (#1383).
   */
  async startCloudSync({ openApiNeeded, awsNeeded }) {
    if (this.openApiClient && openApiNeeded && !this.refreshOpenApiInterval) {
      const openApiRefresh = (this.config.openApiRefreshTime || this.config.httpRefreshTime) * 1000
      this.goveeOpenApiSync()
      this.refreshOpenApiInterval = setInterval(
        () => this.runPeriodicSync('OPENAPI', () => this.goveeOpenApiSync()),
        openApiRefresh,
      )

      // Connect to OpenAPI MQTT for real-time event push
      Promise.resolve()
        .then(() => this.openApiClient.connectMQTT())
        .catch(err => this.log.warn('[OPENAPI MQTT] %s.', parseError(err)))
    }

    // Set up the AWS client sync if there are any compatible devices
    if (this.awsClient && awsNeeded && !this.awsSyncStarted) {
      this.awsSyncStarted = true

      // Set up the AWS client
      await this.awsClient.connect()
      if (this.isShuttingDown) {
        return
      }

      // No need for await as catches its own errors, we poll specific models that need it
      this.goveeAWSSync(true)
      this.refreshAWSInterval = setInterval(
        () => this.runPeriodicSync('AWS', () => this.goveeAWSSync()),
        60000,
      )
    }
  }

  startLanPolling() {
    if (!this.lanClient) {
      return
    }
    this.lanClient.startDevicesPolling()
    this.lanClient.startStatusPolling()
  }

  /**
   * From here on, a device that first answers a LAN scan is set up there and
   * then (#1432).
   *
   * Before this, only devices in the first scan were ever set up. A device that
   * answered later, say because Wi-Fi came back after Homebridge did, got no
   * tile until a restart. The status polling already reads the LAN client's
   * live list, so it covers these devices without any change.
   */
  watchForNewLanDevices() {
    if (!this.lanClient) {
      return
    }

    // Start-up already planned everything in its own scan. Remembering those
    // means a device it skipped (ignored, or not supported) is not tried again
    this.lanSetupIds = new Set(lanDevices.map(device => device.device))

    // A device can answer between the first scan ending and now
    this.lanClient.lanDevices.forEach(device => this.initialiseNewLanDevice(device))
  }

  /**
   * Set up a device first seen in a LAN scan after start-up, the same way
   * start-up would have. A cached tile for it is reused, never duplicated.
   */
  async initialiseNewLanDevice(lanDevice) {
    try {
      const id = lanDevice?.device
      // Not ready until start-up has finished, which picks up anything found
      // before then. A manual address that has not answered yet is not a find
      if (!this.lanSetupIds || this.isShuttingDown || !id || lanDevice.isPendingDiscovery) {
        return
      }
      if (this.lanSetupIds.has(id)) {
        return
      }

      // Marked before any waiting, so a second scan answer cannot set it up twice
      this.lanSetupIds.add(id)

      // A device set up at start-up another way gets LAN control from
      // receiveUpdateLAN instead
      if (devicesInHB.get(this.api.hap.uuid.generate(id))?.control) {
        return
      }

      // Same planning as start-up, so ignored and Matter devices are still
      // skipped, and any cloud details for this device are merged in
      const devices = planDeviceSetup({
        httpDevices,
        lanDevices: [lanDevice],
        openApiDevices,
        ignoredDevices: this.ignoredDevices,
        ignoreMatter: this.config.ignoreMatter,
        deviceConf: this.deviceConf,
      }).devices.filter(device => device.device === id)
      if (devices.length === 0) {
        return
      }

      await Promise.all([
        this.loadLanLightScenes(devices),
        this.loadTapToRunScenes(devices),
        this.loadSceneSelectorIds(devices),
      ])
      // The cloud may have come back and set it up in the meantime
      if (this.isShuttingDown || devicesInHB.get(this.api.hap.uuid.generate(id))?.control) {
        return
      }
      devices.forEach(device => this.initialiseDevice(device))
      this.persistScenePickerTargets()
    } catch (err) {
      this.log.warn('[%s] %s %s.', lanDevice?.device, platformLang.devNotInit, parseError(err))
    }
  }

  // Publish the running plugin's authoritative RGB light list for the custom UI
  // Scene Picker (#1420).
  persistScenePickerTargets() {
    if (!this.storageData) {
      return
    }
    const snapshot = buildScenePickerTargets({
      accessories: devicesInHB,
      config: this.config,
    })
    this.storageData.setItem(TARGETS_CACHE_KEY, snapshot).catch(() => {})
  }

  receiveUpdateLAN(accessoryId, params, ipAddress) {
    let lanEnabledChanged = false
    devicesInHB.forEach((accessory) => {
      if (accessory.context.gvDeviceId === accessoryId) {
        let update = false

        // Is LAN enabled for this accessory already?
        if (!accessory.context.useLanControl) {
          accessory.context.hasLanControl = true
          accessory.context.useLanControl = true
          update = true
          lanEnabledChanged = true
        }

        // If we have an IP address, update the IP address
        if (accessory.context.ipAddress !== ipAddress) {
          accessory.context.ipAddress = ipAddress
          if (accessory.log) {
            accessory.log(`[LAN] ${platformLang.curIP} [${ipAddress}]`)
          }
          update = true
        }

        if (update) {
          if (!accessory.context.isExternal) {
            this.api.updatePlatformAccessories([accessory])
          }
          devicesInHB.set(accessory.UUID, accessory)
        }

        if (Object.keys(params).length > 0) {
          this.receiveDeviceUpdate(accessory, {
            source: 'LAN',
            state: params, // matches the structure of the AWS payload
          })
        }
      }
    })
    if (lanEnabledChanged) {
      this.persistScenePickerTargets?.()
    }
  }

  receiveUpdateOpenAPI(accessoryId, params) {
    devicesInHB.forEach((accessory) => {
      if (accessory.context.gvDeviceId === accessoryId) {
        this.receiveDeviceUpdate(accessory, {
          source: 'OPENAPI',
          state: params,
        })
      }
    })
  }

  receiveUpdateAWS(payload) {
    if (payload?.cmd === LAN_CONTROL_CMD) {
      const parsedLan = parseLanControlState(payload)
      if (parsedLan.status === 'ok') {
        this.receiveLanControlUpdate(payload, parsedLan)
        return
      }
    }
    const accessoryUUID = this.api.hap.uuid.generate(payload.device)
    const accessory = devicesInHB.get(accessoryUUID)
    if (accessory) {
      this.receiveDeviceUpdate(accessory, {
        source: 'AWS',
        ...payload,
      })
      return
    }

    // No matching accessory - the message may be from a wifi gateway (e.g. H5044)
    // relaying an update for one of its subdevices, such as a leak sensor (#1276)
    this.receiveUpdateAWSGateway(payload)
  }

  // Keep LAN discovery and cached routing in sync when LAN Control is toggled
  // over AWS (from the Custom UI button or the Govee app) (#1428).
  receiveLanControlUpdate(payload, parsed = parseLanControlState(payload)) {
    const deviceId = payload?.device
    if (parsed.status !== 'ok' || !deviceId) {
      return
    }
    this.lanScanTimers = this.lanScanTimers || new Map()
    this.lanControlStates = this.lanControlStates || new Map()
    clearTimeout(this.lanScanTimers.get(deviceId))
    this.lanScanTimers.delete(deviceId)

    const prevState = this.lanControlStates.get(deviceId)
    this.lanControlStates.set(deviceId, parsed.enabled)

    if (parsed.enabled) {
      const canScan = Boolean(this.lanClient && !this.config?.lanDisable)
      const mainAccessory = devicesInHB.get(this.api.hap.uuid.generate(deviceId))
      const alreadyEnabled = prevState === true || Boolean(mainAccessory?.context?.useLanControl)
      if (mainAccessory?.log && !mainAccessory.context?.sceneOptions && !alreadyEnabled) {
        mainAccessory.log(
          canScan
            ? '[LAN] LAN Control enabled via AWS; scanning for device.'
            : '[LAN] LAN Control enabled via AWS.',
        )
      }
      if (canScan && !mainAccessory?.context?.useLanControl) {
        const timer = setTimeout(() => {
          this.lanScanTimers.delete(deviceId)
          if (!this.isShuttingDown) {
            this.lanClient?.sendScanCommand()
          }
        }, LAN_SETTLE_DELAY_MS)
        timer.unref?.()
        this.lanScanTimers.set(deviceId, timer)
      }
      return
    }

    this.lanClient?.disableDevice?.(deviceId)
    let loggedDisable = false
    devicesInHB.forEach((accessory) => {
      if (accessory.context.gvDeviceId !== deviceId) {
        return
      }
      const hadLanState = Boolean(
        accessory.context.useLanControl
        || accessory.context.hasLanControl
        || accessory.context.ipAddress,
      )
      if (hadLanState) {
        accessory.context.useLanControl = false
        accessory.context.hasLanControl = false
        delete accessory.context.ipAddress
        if (!accessory.context.isExternal) {
          this.api.updatePlatformAccessories([accessory])
        }
        devicesInHB.set(accessory.UUID, accessory)
      }
      if (
        !loggedDisable
        && accessory.log
        && !accessory.context.sceneOptions
        && (hadLanState || prevState === true)
      ) {
        loggedDisable = true
        accessory.log('[LAN] LAN Control disabled via AWS.')
      }
    })
  }

  saveAnswersCommands(deviceId) {
    const accessory = devicesInHB.get(this.api.hap.uuid.generate(deviceId))
    if (!accessory || accessory.context.awsAnswersCommands) {
      return
    }
    accessory.context.awsAnswersCommands = true

    // Saved now rather than at the next shutdown, which may not be a clean one
    if (!accessory.context.isExternal) {
      this.api.updatePlatformAccessories([accessory])
    }
  }

  receiveUpdateAWSGateway(payload) {
    (payload?.op?.command || []).forEach((command) => {
      let hexString
      try {
        hexString = base64ToHex(command)
      } catch {
        return
      }

      // 0xEE34 is a gateway subdevice record, laid out as:
      // ee 34 [subdevice number] 02 00 64 1e 14 [seq] [unix time x4] [leak flags x4] 80 00 [checksum]
      if (!hexString.startsWith('ee34') || hexString.length < 36) {
        return
      }

      // The gateway also sends batches of other ee34 records, e.g. during its
      // periodic sync, whose flag bytes are not live leak states (#1314), so
      // only accept the real-time status type (0x02) with a current timestamp
      if (hexString.substring(6, 8) !== '02') {
        this.log.debug('[AWS] %s [%s].', platformLang.gwRecordType, hexString)
        return
      }
      const recordTime = Number.parseInt(hexString.substring(18, 26), 16)
      if (Math.abs(Math.round(Date.now() / 1000) - recordTime) > 600) {
        this.log.debug('[AWS] %s [%s].', platformLang.gwRecordStale, hexString)
        return
      }

      const subdeviceNo = Number.parseInt(hexString.substring(4, 6), 16)
      const leakDetected = hexString.substring(26, 34) !== '00000000'

      // Match the update to the leak sensor with this gateway and slot number
      devicesInHB.forEach((accessory) => {
        if (
          accessory.context.gatewayDevice === payload.device
          && accessory.context.gatewaySno === subdeviceNo
          && platformConsts.models.sensorLeak.includes(accessory.context.gvModel)
        ) {
          this.receiveDeviceUpdate(accessory, { source: 'AWS', leakDetected })
        }
      })
    })
  }

  receiveDeviceUpdate(accessory, params) {
    if (!accessory?.control?.externalUpdate) {
      return
    }

    accessory.logDebug(`[${params.source}] ${platformLang.receivingUpdate} ${JSON.stringify(params)}`)

    if (this.sensorReports) {
      noteSensorReport(this.sensorReports, accessory.context.gvDeviceId, params)
    }

    // Govee's cloud can go on repeating an old state for hours after a command
    // was sent over LAN, so while the device itself is answering, what it says
    // is what counts. Taking both in turn flipped the tile on and off (#1438)
    if (params.source === 'LAN' && params.state) {
      lanStates.set(accessory, {
        fields: Object.keys(params.state),
        time: Date.now(),
      })
    } else if (params.source === 'OPENAPI' && params.state) {
      const lanState = lanStates.get(accessory)
      const maxAge = Math.min(this.config.lanRefreshTime * 3, LAN_STATE_MAX_AGE) * 1000
      if (lanState && Date.now() - lanState.time < maxAge) {
        params = {
          ...params,
          state: Object.fromEntries(Object.entries(params.state).filter(([field]) => !lanState.fields.includes(field))),
        }
      }
    }

    const data = parseDeviceUpdate(params, accessory.context)

    // The payload above logs the device's own status codes as base64 buried in
    // a large JSON blob, which is unreadable when working out what a device can
    // do. Decode them so a code like `aa 36 01 01` can be spotted by eye, and
    // matched to the `33 36 01 01` needed to set it. Codes with no handler yet
    // are exactly the ones worth seeing, so log them all rather than guessing
    // which are already understood
    const statusCodes = (Array.isArray(data.commands)
      ? data.commands
      : [])
      .map((command) => {
        try {
          return base64ToHex(command)
        } catch {
          return ''
        }
      })
      .filter(hexString => hexString.startsWith('aa'))
      .map(hexString => hexString.replace(/../g, '$& ').trim())
    if (statusCodes.length > 0) {
      accessory.logDebug(`[${params.source}] ${platformLang.statusCodes}:\n  ${statusCodes.join('\n  ')}`)
    }

    // Log if kelvin was out of range before clamping
    if (data.kelvinOutOfRange) {
      accessory.logDebug(`govee provided a kelvin out of range [${params.state?.colorTemInKelvin}]`)
      delete data.kelvinOutOfRange
    }

    // Skip the reading if we can't tell whether govee sent celsius or fahrenheit
    if (data.temperatureUnitUnknown) {
      accessory.logDebugWarn(platformLang.openApiTempUnitUnknown)
      delete data.temperatureUnitUnknown
    }

    // Check if we actually parsed anything useful (more than just the source property)
    if (Object.keys(data).length > 1) {
      try {
        accessory.control.externalUpdate(data)
      } catch (err) {
        this.log.warn('[%s] %s %s.', accessory.displayName, platformLang.devNotUpdated, parseError(err))
      }

      // A scene selector companion mirrors the light's power state, so the
      // dropdown is usable whenever the light is on (#1360). Updates route by
      // the device's own id, so the companion never receives them directly
      if (!accessory.context.sceneOptions) {
        const companion = devicesInHB.get(this.api.hap.uuid.generate(`${accessory.context.gvDeviceId}_scenes`))
        if (companion?.control?.externalUpdate) {
          try {
            companion.control.externalUpdate(data)
          } catch (err) {
            this.log.warn('[%s] %s %s.', companion.displayName, platformLang.devNotUpdated, parseError(err))
          }
        }
      }
    } else if (isCommandAcknowledgement(params)) {
      // Govee answers a command with a receipt carrying nothing but whether it
      // worked. There is no status in it to miss, so reporting it as a payload
      // nobody understood buries the ones that are worth reading (#1352)
      accessory.logDebug(`[${params.source}] ${platformLang.cmdAcknowledged} [${params.cmd}]`)
    } else if (isInformationalBroadcast(params)) {
      // The device talking about itself, with nothing a tile could show - see
      // informationalCommands in the response parser (#1363)
      accessory.logDebug(`[${params.source}] ${platformLang.infoBroadcast} [${params.cmd}] ${JSON.stringify(params.state ?? {})}`)
    } else if (isIgnoredLeakOnlineState(params, accessory.context)) {
      // Ignored on purpose, as the app's own record is used instead (#1421)
      accessory.logDebug(`[${params.source}] ${platformLang.leakOnlineIgnored} ${JSON.stringify(params.state)}`)
    } else {
      // Nothing in the payload was understood. This is the most useful thing a
      // user can send in when asking for a device or a function to be added, so
      // it is reported in full rather than hidden behind debug logging.
      logUnknownData(accessory, {
        kind: 'payload',
        source: params.source,
        raw: params,
      })
    }
  }
}
