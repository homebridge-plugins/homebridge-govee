import { parseError, sleep } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'

/**
 * What every device handler needs, in one place.
 *
 * Each handler used to open with the same five assignments, build its tiles the
 * same way, and end every control with the same six-line failure block. That
 * last one was written out a hundred times over, which meant the delay before a
 * control snaps back, and the error HomeKit is given, were a hundred separate
 * decisions that happened to agree.
 */
export default class GoveeDevice {
  constructor(platform, accessory) {
    this.hapChar = platform.api.hap.Characteristic
    this.hapErr = platform.api.hap.HapStatusError
    this.hapServ = platform.api.hap.Service
    this.platform = platform
    this.accessory = accessory
  }

  /**
   * The line at startup saying which of this device's settings are not the
   * defaults.
   */
  logInitOptions(options = {}) {
    this.platform.log(
      '[%s] %s %s.',
      this.accessory.displayName,
      platformLang.devInitOpts,
      JSON.stringify(options),
    )
  }

  /**
   * Get a tile, making it if it is not there yet.
   */
  getOrAddService(serviceType, name, subtype) {
    return this.accessory.getService(name ?? serviceType)
      || this.accessory.addService(serviceType, name, subtype)
  }

  /**
   * Drop a tile if the device has one, for when a setting has changed what this
   * device should look like. Leaving the old one behind gives the owner a tile
   * that no longer does anything.
   */
  removeServiceIfPresent(serviceType) {
    const existing = this.accessory.getService(serviceType)
    if (existing) {
      this.accessory.removeService(existing)
    }
    return !!existing
  }

  updateBattery(battery) {
    if (!this.battService || !Number.isFinite(battery) || battery < 0 || battery > 100) {
      return
    }

    if (battery !== this.cacheBatt) {
      this.cacheBatt = battery
      this.battService.updateCharacteristic(this.hapChar.BatteryLevel, this.cacheBatt)
      this.accessory.log(`${platformLang.curBatt} [${this.cacheBatt}%]`)
    }

    const lowBattery = battery <= this.lowBattThreshold
      ? 1
      : 0
    const currentLowBattery = Number(this.battService
      .getCharacteristic(this.hapChar.StatusLowBattery)
      .value)

    if (lowBattery !== currentLowBattery) {
      this.battService.updateCharacteristic(this.hapChar.StatusLowBattery, lowBattery)
    }
  }

  /**
   * A filter tile, for a device whose OpenAPI listing says it reports how much
   * life its filter has left. It is linked to the main tile so the Home app
   * shows it inside the purifier rather than on its own. A device that does not
   * report it gets no tile, as one that never changes would only mislead.
   */
  setupFilterMaintenance(mainService) {
    if (!this.accessory.context.openApiCapabilities?.filterLifeTime) {
      this.removeServiceIfPresent(this.hapServ.FilterMaintenance)
      return
    }
    this.filterService = this.getOrAddService(this.hapServ.FilterMaintenance)
    mainService.addLinkedService(this.filterService)
    this.cacheFilterLife = this.filterService.getCharacteristic(this.hapChar.FilterLifeLevel).value
  }

  /**
   * Govee gives the filter life left as a percentage. HomeKit asks for a change
   * once it is down to the last tenth, which is roughly when Govee's own
   * reminder appears.
   */
  updateFilterLife(life) {
    if (!this.filterService || !Number.isFinite(life)) {
      return
    }
    const level = Math.min(Math.max(Math.round(life), 0), 100)
    if (level === this.cacheFilterLife) {
      return
    }
    this.cacheFilterLife = level
    this.filterService.updateCharacteristic(this.hapChar.FilterLifeLevel, level)
    this.filterService.updateCharacteristic(this.hapChar.FilterChangeIndication, level <= 10
      ? 1
      : 0)
    this.accessory.log(`${platformLang.curFilterLife} [${level}%]`)
  }

  /**
   * A water tank tile, for a device whose OpenAPI listing says it reports
   * running out of water. A contact sensor, like the kettle's extra tiles, so
   * it can notify and drive automations: closed while there is water, open
   * once the tank is empty.
   */
  setupWaterTank() {
    if (!this.accessory.context.openApiCapabilities?.lackWaterEvent) {
      this.removeServiceIfPresent('Water Tank')
      return
    }
    this.waterTankService = this.getOrAddService(this.hapServ.ContactSensor, 'Water Tank', 'waterTank')
    this.cacheTankEmpty = this.waterTankService.getCharacteristic(this.hapChar.ContactSensorState).value
      === this.hapChar.ContactSensorState.CONTACT_NOT_DETECTED
  }

  /**
   * Govee says when the tank has run dry, but never when it has been filled
   * again. A humidifier switches itself off once it is dry, so being switched
   * back on is taken as the refill. Called before the handler reads the power
   * state, as it needs to see the device going from off to on.
   */
  updateWaterTank(params) {
    if (!this.waterTankService) {
      return
    }
    let empty = this.cacheTankEmpty
    if (params.tankMissing !== undefined) {
      empty = params.tankMissing
    } else if (params.waterShortage) {
      empty = true
    } else if (params.state === 'on' && this.cacheState === 'off') {
      empty = false
    }
    if (empty === this.cacheTankEmpty) {
      return
    }
    this.cacheTankEmpty = empty
    this.waterTankService.updateCharacteristic(this.hapChar.ContactSensorState, empty
      ? this.hapChar.ContactSensorState.CONTACT_NOT_DETECTED
      : this.hapChar.ContactSensorState.CONTACT_DETECTED)
    this.accessory.log(`${platformLang.curWaterTank} [${empty ? 'empty' : 'ok'}]`)
  }

  /**
   * The on/off state this device is in, or is about to be in while a change is
   * still on its way. A new tap is compared with this: compared with the last
   * confirmed state, an on tapped while an off was still waiting looked like no
   * change and was dropped, leaving the light off and the tile on.
   */
  get expectedState() {
    return this.stateRequest?.value ?? this.cacheState
  }

  /**
   * Send an on/off change, so that the newest one always wins.
   *
   * They are sent one at a time, as two at once could arrive in the wrong order.
   * One that has not been sent yet is dropped as soon as a newer one comes in.
   * `cacheState` only changes once the device has been told, so it is always
   * right for putting the tile back when the newest one fails.
   *
   * @param {string} cmd the platform command
   * @param {'on'|'off'} value the state to send
   * @param {number} [wait] how long to hold it back first, in milliseconds
   * @returns {Promise<boolean>} whether the device was told
   */
  async sendNewestState(cmd, value, wait = 0) {
    const previous = this.stateRequest
    const request = { value }
    const replaced = new Promise((resolve) => {
      request.replace = resolve
    })
    request.finished = new Promise((resolve) => {
      request.finish = resolve
    })
    this.stateRequest = request
    previous?.replace()

    try {
      if (wait > 0) {
        await Promise.race([
          sleep(wait),
          replaced,
        ])
      }
      await previous?.finished
      if (this.stateRequest !== request) {
        return false
      }

      await this.platform.sendDeviceUpdate(this.accessory, { cmd, value })

      // Cache the new state and log if appropriate
      if (this.cacheState !== value) {
        this.cacheState = value
        this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
      }
      return true
    } catch (err) {
      // A newer change has taken over, so it is the one that decides the tile
      if (this.stateRequest !== request) {
        return false
      }
      throw err
    } finally {
      if (this.stateRequest === request) {
        this.stateRequest = undefined
      }
      request.finish()
    }
  }

  /**
   * Give up on a control, put it back the way it was, and tell HomeKit.
   *
   * The three parts matter together: the log line says what went wrong, the
   * revert stops the tile showing a state the device is not in, and the error
   * is what makes HomeKit show it as not responding rather than quietly
   * accepting a change that never happened.
   *
   * `revert` is a function rather than a value so it is read when it runs, two
   * seconds later, which is the behaviour this replaced.
   *
   * @param {Error} err whatever went wrong
   * @param {Function} [revert] puts the control back
   * @throws {object} always - the caller is expected to let this bubble up
   */
  failUpdate(err, revert) {
    this.accessory.logWarn(`${platformLang.devNotUpdated} ${parseError(err)}`)

    if (revert) {
      setTimeout(revert, 2000)
    }

    throw new this.hapErr(-70402)
  }
}
