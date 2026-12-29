import { Buffer } from 'node:buffer'
import process from 'node:process'

import btClient from '@stoprocent/noble'

import { buildHandshake, isHandshakeFrame, parseHandshakeResponse, V2Session } from '../utils/ble-crypto.js'
import { BLE_STAGE_TIMEOUTS, describeAdapterState, UUID } from '../utils/ble-protocol.js'
import { decodeAny, decodeProbeBroadcast } from '../utils/decode.js'
import { getDeviceCapabilities } from '../utils/device-capabilities.js'
import { base64ToHex, generateCodeFromHexValues, hexToTwoItems, sleep } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { hidePrivateValues, isFirstReport } from '../utils/report-unknown.js'
import { isValidPeripheral, probeBroadcastModel } from '../utils/validation.js'

const HYPHEN_REGEX = /-/g

process.env.NOBLE_REPORT_ALL_HCI_EVENTS = '1' // needed on Linux including Raspberry Pi

const H5075_UUID = 'ec88'
const H5101_UUID = '0001'

const POWER_ON_TIMEOUT = BLE_STAGE_TIMEOUTS.powerOn
const CONNECTION_TIMEOUT = BLE_STAGE_TIMEOUTS.connect
const WRITE_TIMEOUT = BLE_STAGE_TIMEOUTS.write
const HANDSHAKE_TIMEOUT = BLE_STAGE_TIMEOUTS.handshake
const SETTLE_DELAY = BLE_STAGE_TIMEOUTS.settle

/*
  The necessary commands to send and functions are taken from and credit to:
  https://www.npmjs.com/package/govee-led-client
*/

export default class BLEConnection {
  constructor(platform) {
    this.log = platform.log
    this.platform = platform
    this.btState = 'unknown'
    this.isScanning = false
    this.isConnecting = false
    this.activeConnection = null
    this.discoverCallback = null
    this.scanTimeoutId = null
    this.isShuttingDown = false

    // The power-on failure is said once, not every few minutes - see waitForPowerOn
    this.powerOnReported = false

    // Store event handler references for cleanup
    this.eventHandlers = {
      stateChange: null,
      scanStart: null,
      scanStop: null,
      warning: null,
      discover: null,
    }

    this.setupEventListeners()
  }

  setupEventListeners() {
    try {
      // Store references to event handlers for later removal
      this.eventHandlers.stateChange = (state) => {
        if (this.isShuttingDown) {
          return
        }
        this.btState = state
        this.log.debug('[BLE] adapter state changed to: %s.', state)

        // Someone has acted on it, so a later failure is worth saying again
        if (state === 'poweredOn') {
          this.powerOnReported = false
        }

        // If adapter loses power while operations are in progress, clean up
        if (state !== 'poweredOn') {
          this.handleAdapterPowerLoss()
        }
      }

      this.eventHandlers.scanStart = () => {
        if (this.isShuttingDown) {
          return
        }
        this.isScanning = true
        this.log.debug('[BLE] scanning started.')
      }

      this.eventHandlers.scanStop = () => {
        if (this.isShuttingDown) {
          return
        }
        this.isScanning = false
        this.log.debug('[BLE] scanning stopped.')
      }

      this.eventHandlers.warning = (message) => {
        if (this.isShuttingDown) {
          return
        }
        this.log.warn('[BLE] adapter warning: %s.', message)
      }

      this.eventHandlers.discover = (peripheral) => {
        if (this.isShuttingDown) {
          return
        }
        this.handleDiscoveredPeripheral(peripheral)
      }

      // Attach event listeners with error handling
      btClient.on('stateChange', this.eventHandlers.stateChange)
      btClient.on('scanStart', this.eventHandlers.scanStart)
      btClient.on('scanStop', this.eventHandlers.scanStop)
      btClient.on('warning', this.eventHandlers.warning)
      btClient.on('discover', this.eventHandlers.discover)

      // Handle Noble-specific errors without installing global process handlers
      btClient.on('error', (err) => {
        if (err.message && (err.message.includes('BLEManager') || err.message.includes('SIGABRT'))) {
          this.log.error('[BLE] native ble crash detected, ble functionality disabled for this session.')
          this.isShuttingDown = true
        }
      })
    } catch (err) {
      this.log.warn('[BLE] failed to setup event listeners:', err.message)
      // Don't throw - allow plugin to continue without BLE
    }
  }

  handleDiscoveredPeripheral(peripheral) {
    try {
      const { uuid, rssi, advertisement } = peripheral
      // Accessories keep their address in lower case, but BlueZ over D-Bus
      // reports it in upper case, and a reading that matches no accessory is
      // dropped
      const address = peripheral.address?.toLowerCase()

      // A broadcast this plugin cannot decode is worth reporting rather than
      // dropping in silence, since the hex is the one thing needed to add a
      // model and an owner has no other way to get hold of it.
      if (!isValidPeripheral(peripheral)) {
        const unknownName = advertisement?.localName
        // A device sends more than one kind of advertisement, and the ones
        // carrying only its name have no manufacturer data at all. There is
        // nothing in those to decode and nothing to be learnt from reporting
        // them, so a working sensor was warning about itself (#1338)
        if (unknownName && unknownName.toLowerCase().startsWith('govee') && advertisement.manufacturerData) {
          const raw = advertisement.manufacturerData.toString('hex')

          // A device rebroadcasts constantly, so say this once and then stay
          // quiet about it for the rest of the session. This has to come first:
          // gating it on the warning below would leave every other broadcast
          // ungoverned, and a debug log would fill with the same line.
          if (isFirstReport(`ble|${address}|${raw}`)) {
            // The name ends in the last part of the address
            const line = `[BLE] unrecognised broadcast from a govee device - please include this line if you report it: ${JSON.stringify(hidePrivateValues({
              name: unknownName.replace(/_[0-9a-f]{4}$/i, '_***'),
              address,
              source: 'BLE',
              kind: 'broadcast',
              raw,
            }))}`

            // Only one of this account's own sensors is worth putting in front
            // of someone: that is the case where the plugin should be reading
            // the broadcast and cannot. A light of theirs broadcasts just as
            // often but is driven over aws/lan/ble, and an address that is not
            // on the account at all may belong to a neighbour.
            if (this.platform.hasBleSensor(address)) {
              this.log.warn(line)
            } else {
              this.log.debug(line)
            }
          }
        }
        return
      }

      const { localName, manufacturerData } = advertisement
      if (!manufacturerData) {
        return
      }

      const streamUpdate = manufacturerData.toString('hex')
      this.log.debug('[BLE] sensor data from %s: %s.', address, streamUpdate)

      // A meat thermometer reports probes rather than one temperature (#1425)
      const probeModel = probeBroadcastModel(streamUpdate, localName)
      if (probeModel) {
        const { battery, probes } = decodeProbeBroadcast(probeModel, streamUpdate)
        if (this.discoverCallback) {
          this.discoverCallback({
            uuid,
            address,
            model: localName,
            battery,
            probes,
            rssi,
          })
        }
        return
      }

      // Decode sensor values
      const decodedValues = decodeAny(streamUpdate)

      // Pass to callback if registered
      if (this.discoverCallback) {
        this.discoverCallback({
          uuid,
          address,
          model: localName,
          battery: decodedValues.battery,
          humidity: decodedValues.humidity,
          tempInC: decodedValues.tempInC,
          tempInF: decodedValues.tempInF,
          rssi,
        })
      }
    } catch (err) {
      this.log.debug('[BLE] error processing discovered peripheral: %s.', err.message)
    }
  }

  handleAdapterPowerLoss() {
    // Clean up any active operations if adapter loses power
    if (this.isScanning) {
      this.isScanning = false
      this.discoverCallback = null
    }

    if (this.activeConnection) {
      this.activeConnection = null
      this.isConnecting = false
    }

    if (this.scanTimeoutId) {
      clearTimeout(this.scanTimeoutId)
      this.scanTimeoutId = null
    }
  }

  async waitForPowerOn(timeout = POWER_ON_TIMEOUT) {
    if (this.btState === 'poweredOn') {
      return true
    }

    try {
      // noble applies the timeout itself and removes its own state listener when
      // it expires. Racing it against a second, shorter timer here just meant
      // noble kept waiting - and holding its listener - for another five seconds
      // after we had already given up.
      await btClient.waitForPoweredOnAsync(timeout)
      return true
    } catch (err) {
      // Say what to do about it, from the state noble reported, rather than
      // repeating its "timed out" message for every possible cause (#1344).
      const advice = describeAdapterState(this.btState, platformLang)
      const message = advice
        ? `${advice} [${this.btState}]`
        : err.message

      // The retry runs every few minutes, so say it once and then keep quiet -
      // nothing changes until someone acts on it
      if (this.powerOnReported) {
        this.log.debug('[BLE] failed to power on adapter: %s.', message)
      } else {
        this.powerOnReported = true
        this.log.warn('[BLE] failed to power on adapter: %s.', message)
      }
      return false
    }
  }

  async updateDevice(accessory, params) {
    accessory.logDebug(`starting ble update with params [${JSON.stringify(params)}]`)

    // Ensure adapter is ready
    if (!(await this.waitForPowerOn())) {
      throw new Error(`${platformLang.bleWrongState} [${this.btState}]`)
    }

    // Pause sensor scanning if active
    const wasScanning = this.isScanning
    const savedDiscoverCallback = this.discoverCallback
    if (wasScanning) {
      accessory.logDebug('pausing sensor scan for device update')
      await this.stopDiscovery()
    }

    this.isConnecting = true
    let peripheral = null

    try {
      // Reset adapter to clear any stale connections
      btClient.reset()

      // Connect with timeout
      accessory.logDebug(`connecting to device at ${accessory.context.bleAddress}`)
      peripheral = await this.connectWithTimeout(accessory.context.bleAddress, CONNECTION_TIMEOUT)
      this.activeConnection = peripheral
      accessory.logDebug('connected successfully')

      // Discover services and characteristics
      accessory.logDebug('discovering services and characteristics')
      const { characteristics } = await peripheral.discoverAllServicesAndCharacteristicsAsync()

      // Find control characteristic
      const writeUuid = accessory.context.bleWriteUuid || UUID.WRITE_DEFAULT
      const characteristic = Object.values(characteristics).find(
        char => char.uuid.replace(HYPHEN_REGEX, '') === writeUuid,
      )

      if (!characteristic) {
        const discoveredUuids = Object.values(characteristics).map(c => c.uuid)
        accessory.logDebug(`discovered characteristics: ${JSON.stringify(discoveredUuids)}`)
        throw new Error('Control characteristic not found')
      }
      accessory.logDebug('found control characteristic')

      // Prepare command buffer
      const finalBuffer = this.prepareCommandBuffer(params)
      accessory.logDebug(`sending command: ${finalBuffer.toString('hex')}`)

      // Encrypted models refuse the plain frame. Because writes are
      // unacknowledged, they refuse it silently, so the handshake has to happen
      // here rather than being discovered by a failed write. It is per
      // connection: the frame counter resets with the link.
      let payload = finalBuffer
      if (getDeviceCapabilities(accessory.context.gvModel).bleEncryption === 'v2') {
        const session = await this.negotiateSession(accessory, characteristic, characteristics)
        payload = session.seal(finalBuffer)
        accessory.logDebug(`encrypted as: ${payload.toString('hex')}`)
      }

      // Write without response then allow time for the BLE controller to transmit before disconnecting
      await this.writeWithTimeout(characteristic, payload, WRITE_TIMEOUT)
      accessory.logDebug('command sent successfully')
      await sleep(SETTLE_DELAY)
    } catch (err) {
      accessory.logWarn(`BLE update failed: ${err.message}`)
      throw err
    } finally {
      // Always cleanup
      this.isConnecting = false
      this.activeConnection = null

      // Disconnect if connected
      if (peripheral) {
        try {
          accessory.logDebug('disconnecting from device')
          await peripheral.disconnectAsync()
          accessory.logDebug('disconnected')
        } catch (err) {
          accessory.logDebug(`disconnect error (non-critical): ${err.message}`)
        }
      }

      // Resume scanning if it was active before
      if (wasScanning && savedDiscoverCallback) {
        setTimeout(() => {
          this.startDiscovery(savedDiscoverCallback).catch(err =>
            this.log.debug('[BLE] failed to resume scanning: %s.', err.message),
          )
        }, 1000)
      }
    }
  }

  /**
   * Exchange a session key with an encrypted model.
   *
   * Unlike every other path in this client we need a reply, which arrives as a
   * notification on UUID.NOTIFY. Note that we deliberately do NOT subscribe:
   * these lights push notifications without the client ever writing the client
   * characteristic configuration descriptor.
   * Calling subscribeAsync() here makes the descriptor write hang and the light
   * then drops the connection, so listening is both sufficient and required.
   *
   * The reply is authenticated - parseHandshakeResponse throws if the GCM tag
   * does not verify - which turns a wrong key into a real error rather than a
   * light that silently ignores every command.
   *
   * Returns a V2Session that wraps outgoing frames.
   */
  async negotiateSession(accessory, writeCharacteristic, characteristics) {
    const notifyCharacteristic = Object.values(characteristics).find(
      char => char.uuid.replace(HYPHEN_REGEX, '') === UUID.NOTIFY,
    )
    if (!notifyCharacteristic) {
      throw new Error('Notify characteristic not found, cannot negotiate encryption')
    }

    let resolveReply
    let rejectReply
    const reply = new Promise((resolve, reject) => {
      resolveReply = resolve
      rejectReply = reject
    })
    // Attach a handler immediately: if the write below throws, the timeout would
    // otherwise reject an unawaited promise and crash the process.
    reply.catch(() => {})

    const onData = (data) => {
      // The light also pushes state frames here; take only the handshake.
      if (isHandshakeFrame(data)) {
        resolveReply(data)
      }
    }
    notifyCharacteristic.on('data', onData)
    const timer = setTimeout(
      () => rejectReply(new Error('Encryption handshake timeout')),
      HANDSHAKE_TIMEOUT,
    )

    try {
      const { frame, txIvKey } = buildHandshake()
      accessory.logDebug(`sending handshake: ${frame.toString('hex')}`)
      await this.writeWithTimeout(writeCharacteristic, frame, WRITE_TIMEOUT)

      const response = await reply
      accessory.logDebug(`handshake reply: ${response.toString('hex')}`)

      const { devInfo, sku, mac } = parseHandshakeResponse(response)
      accessory.logDebug(`handshake verified for ${sku} at ${mac}`)

      return new V2Session({ txIvKey, devInfo })
    } finally {
      clearTimeout(timer)
      notifyCharacteristic.removeListener('data', onData)
    }
  }

  async connectWithTimeout(address, timeout) {
    const attempt = { peripheral: null, timedOut: false }
    let timeoutId
    try {
      return await Promise.race([
        process.platform === 'darwin'
          ? this.connectByNameDarwin(address, timeout, attempt)
          : this.connectAfterScan(address, timeout, attempt),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            attempt.timedOut = true
            reject(new Error('Connection timeout'))
            this.cancelAttempt(attempt)
          }, timeout)
        }),
      ])
    } finally {
      clearTimeout(timeoutId)
    }
  }

  // A connect request never gives up by itself, and noble ignores a new one while
  // the last is still waiting. So if we stop waiting, the request has to be
  // cancelled too, or the device cannot be reached again until a restart (#1434)
  cancelAttempt({ peripheral }) {
    try {
      peripheral?.cancelConnect?.()
    } catch (err) {
      this.log.debug('[BLE] could not cancel the connection: %s.', err.message)
    }
  }

  async connectPeripheral(peripheral, attempt) {
    // The wait can end during the scan, before there is anything to cancel
    if (attempt.timedOut) {
      throw new Error('Connection timeout')
    }
    attempt.peripheral = peripheral
    await peripheral.connectAsync()
  }

  // macOS: CoreBluetooth never exposes MAC addresses, so connect-by-address can
  // never resolve. Govee devices advertise a local name whose suffix is the last
  // two bytes of their MAC (e.g. Govee_H617A_325A for ...:32:5A), so scan and
  // match on that instead, then connect to the discovered peripheral directly.
  // Linux: noble only sends LE Create Connection for a peripheral it has seen
  // in a scan since the last reset, so connecting by address alone never
  // reaches the controller. Wait for the adapter after the reset in
  // updateDevice(), scan until the device advertises, then connect to it.
  async connectAfterScan(address, timeout, attempt = {}) {
    const wanted = address.toLowerCase()
    await btClient.waitForPoweredOnAsync(5000).catch(() => {})
    let peripheral
    try {
      peripheral = await this.scanFor(wanted, 2500)
    } catch {
      // Some adapters (seen on a Realtek RTL8821C) stop delivering advertising
      // reports after an LE connection, even though scanning is reported as
      // enabled. btClient.reset() is a no-op on the hci-socket bindings, so
      // send a real HCI reset and scan once more.
      this.log.debug('[BLE] %s not seen, resetting the adapter and scanning again.', address)
      btClient._bindings?._hci?.reset?.()
      await new Promise(r => setTimeout(r, 1000))
      await btClient.waitForPoweredOnAsync(2000).catch(() => {})
      peripheral = await this.scanFor(wanted, Math.max(timeout - 6000, 3000))
    }
    // With a weak signal the link can drop with 0x3e (connection failed to be
    // established) a few hundred ms after LE Connection Complete. Give it a
    // moment to settle and try again if it did not hold.
    for (let tries = 1; ; tries += 1) {
      await this.connectPeripheral(peripheral, attempt)
      await new Promise(r => setTimeout(r, 500))
      if (peripheral.state === 'connected' || tries >= 3) {
        return peripheral
      }
      this.log.debug('[BLE] %s dropped right after connecting, retrying (%s/3).', address, tries + 1)
    }
  }

  scanFor(wanted, scanTimeout) {
    return new Promise((resolve, reject) => {
      let done = false
      let scanTimeoutId
      function onDiscover(p) {
        if (p.address?.toLowerCase() === wanted) {
          finish(resolve, p)
        }
      }
      function finish(fn, value) {
        if (done) {
          return
        }
        done = true
        clearTimeout(scanTimeoutId)
        btClient.removeListener('discover', onDiscover)
        btClient.stopScanningAsync().catch(() => {})
        fn(value)
      }
      btClient.on('discover', onDiscover)
      btClient.startScanningAsync([], true).catch(err => finish(reject, err))
      scanTimeoutId = setTimeout(() => finish(reject, new Error(`no advertisement from ${wanted} during scan`)), scanTimeout)
    })
  }

  async connectByNameDarwin(address, timeout, attempt = {}) {
    const suffix = address.replace(/:/g, '').slice(-4).toLowerCase()
    this.darwinPeripheralCache = this.darwinPeripheralCache ?? new Map()
    const cached = this.darwinPeripheralCache.get(suffix)
    if (cached) {
      try {
        await this.connectPeripheral(cached, attempt)
        return cached
      } catch (err) {
        this.darwinPeripheralCache.delete(suffix)
        if (attempt.timedOut) {
          throw err
        }
        this.log.debug('[BLE] cached peripheral for %s failed (%s), rescanning.', suffix, err.message)
      }
    }
    const peripheral = await new Promise((resolve, reject) => {
      let done = false
      let scanTimeoutId
      function onDiscover(p) {
        const name = (p.advertisement?.localName ?? '').toLowerCase()
        if (name.endsWith(suffix) && (name.startsWith('govee') || name.startsWith('ihoment'))) {
          finish(resolve, p)
        }
      }
      function finish(fn, value) {
        if (done) {
          return
        }
        done = true
        // The device is usually found in well under a second, so without this
        // the timer stays live for the rest of its window and holds the event
        // loop open. The two timeouts above clear theirs the same way.
        clearTimeout(scanTimeoutId)
        btClient.removeListener('discover', onDiscover)
        btClient.stopScanningAsync().catch(() => {})
        fn(value)
      }
      btClient.on('discover', onDiscover)
      btClient.startScanningAsync([], true).catch(err => finish(reject, err))
      scanTimeoutId = setTimeout(() => finish(reject, new Error(`no peripheral advertising name suffix ${suffix} found in scan`)), Math.max(timeout - 1000, 4000))
    })
    await this.connectPeripheral(peripheral, attempt)
    this.darwinPeripheralCache.set(suffix, peripheral)
    return peripheral
  }

  async writeWithTimeout(characteristic, buffer, timeout) {
    let timeoutId
    try {
      return await Promise.race([
        characteristic.writeAsync(buffer, true),
        new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Write timeout')), timeout)
        }),
      ])
    } finally {
      clearTimeout(timeoutId)
    }
  }

  prepareCommandBuffer(params) {
    if (params.cmd === 'ptReal') {
      // Base64 action code
      return Buffer.from(
        hexToTwoItems(base64ToHex(params.data)).map(byte => `0x${byte}`),
      )
    }
    // Array of hex values
    return generateCodeFromHexValues([0x33, params.cmd, params.data], true)
  }

  async startDiscovery(callback) {
    // Skip if already connecting to a device
    if (this.isConnecting) {
      this.log.debug('[BLE] skipping sensor scan - device connection in progress.')
      return
    }

    // Skip if already scanning
    if (this.isScanning) {
      this.log.debug('[BLE] already scanning.')
      return
    }

    // Ensure adapter is ready
    if (!(await this.waitForPowerOn())) {
      throw new Error('bluetooth adapter not ready')
    }

    this.discoverCallback = callback

    try {
      // Wrap in additional try-catch for native crashes
      await btClient.startScanningAsync([H5075_UUID, H5101_UUID], true)
      this.log.debug('[BLE] started scanning for sensors.')
    } catch (err) {
      this.discoverCallback = null
      // Check for native BLE crashes
      if (err.message && (err.message.includes('BLEManager') || err.message.includes('SIGABRT'))) {
        this.log.error('[BLE] native ble crash detected, ble functionality disabled for this session.')
        this.isShuttingDown = true // Prevent further BLE operations
      }
      throw err
    }
  }

  async stopDiscovery() {
    this.discoverCallback = null

    if (this.scanTimeoutId) {
      clearTimeout(this.scanTimeoutId)
      this.scanTimeoutId = null
    }

    if (this.isScanning) {
      try {
        await btClient.stopScanningAsync()
        this.log.debug('[BLE] stopped scanning.')
      } catch (err) {
        this.log.debug('[BLE] error stopping scan: %s.', err.message)
      }
    }
  }

  // Comprehensive shutdown for clean termination
  shutdown() {
    this.log('[BLE] shutting down.')
    this.isShuttingDown = true

    // Remove all event listeners first to prevent any more events
    try {
      if (this.eventHandlers.stateChange) {
        btClient.removeListener('stateChange', this.eventHandlers.stateChange)
      }
      if (this.eventHandlers.scanStart) {
        btClient.removeListener('scanStart', this.eventHandlers.scanStart)
      }
      if (this.eventHandlers.scanStop) {
        btClient.removeListener('scanStop', this.eventHandlers.scanStop)
      }
      if (this.eventHandlers.warning) {
        btClient.removeListener('warning', this.eventHandlers.warning)
      }
      if (this.eventHandlers.discover) {
        btClient.removeListener('discover', this.eventHandlers.discover)
      }

      // Clear all event handler references
      this.eventHandlers = {}
    } catch (err) {
      this.log('[BLE] error removing event listeners: %s.', err.message)
    }

    // Clear any timeouts
    if (this.scanTimeoutId) {
      clearTimeout(this.scanTimeoutId)
      this.scanTimeoutId = null
    }

    // Stop scanning immediately (synchronous)
    try {
      if (btClient) {
        btClient.stopScanning()
      }
    } catch (err) {
      this.log('[BLE] error stopping scan during shutdown: %s.', err.message)
    }

    // Clear all state
    this.discoverCallback = null
    this.isScanning = false
    this.isConnecting = false
    this.activeConnection = null

    // Reset adapter to disconnect any connections
    try {
      btClient.reset()
    } catch (err) {
      this.log('[BLE] error resetting adapter during shutdown: %s.', err.message)
    }

    // Try to remove all listeners from Noble completely
    try {
      if (btClient.removeAllListeners) {
        btClient.removeAllListeners()
      }
    } catch (err) {
      this.log('[BLE] error removing all listeners during shutdown: %s.', err.message)
    }

    this.log('[BLE] shutdown complete.')
  }
}
