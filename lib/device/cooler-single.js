import { generateRandomString, hasProperty, parseError } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { isSensorLive } from '../utils/sensor-reports.js'
import GoveeDevice from './base.js'

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)
    // Set up variables from the accessory
    this.temperatureSource = accessory.context.temperatureSource;

    // Remove any old services from simulations
    [
      'AirPurifier',
      'Lightbulb',
      'Outlet',
      'Switch',
      'Valve',
    ].forEach((service) => {
      if (this.accessory.getService(this.hapServ[service])) {
        this.accessory.removeService(this.accessory.getService(this.hapServ[service]))
      }
    })

    // Set up the accessory with default target temp when added the first time
    if (!hasProperty(this.accessory.context, 'cacheTarget')) {
      this.accessory.context.cacheTarget = 20
    }

    // Check to make sure user has not switched from cooler to heater
    if (this.accessory.context.cacheType !== 'cooler') {
      // Remove and re-setup as a HeaterCooler
      if (this.accessory.getService(this.hapServ.HeaterCooler)) {
        this.accessory.removeService(this.accessory.getService(this.hapServ.HeaterCooler))
      }
      this.accessory.context.cacheType = 'cooler'
      this.accessory.context.cacheTarget = 20
    }

    // Add the heater service if it doesn't already exist
    this.service = this.accessory.getService(this.hapServ.HeaterCooler)
      || this.accessory.addService(this.hapServ.HeaterCooler)

    // Set custom properties of the current temperature characteristic
    this.service.getCharacteristic(this.hapChar.CurrentTemperature).setProps({
      minStep: 0.1,
    })
    this.cacheTemp = this.service.getCharacteristic(this.hapChar.CurrentTemperature).value

    // Add the set handler to the heater active characteristic
    this.service
      .getCharacteristic(this.hapChar.Active)
      .onSet(async value => this.internalStateUpdate(value))

    // Add options to the target state characteristic
    this.service.getCharacteristic(this.hapChar.TargetHeaterCoolerState).setProps({
      minValue: 0,
      maxValue: 0,
      validValues: [0],
    })

    // Add the set handler to the target temperature characteristic
    this.service
      .getCharacteristic(this.hapChar.CoolingThresholdTemperature)
      .updateValue(this.accessory.context.cacheTarget)
      .setProps({ minStep: 0.5 })
      .onSet(async value => this.internalTargetTempUpdate(value))

    // Initialise these caches now since they aren't determined by the initial externalUpdate()
    this.cacheState = this.service.getCharacteristic(this.hapChar.Active).value === 1
      ? 'on'
      : 'off'
    this.cacheCool = this.cacheState === 'on'
      && this.service.getCharacteristic(this.hapChar.CurrentHeaterCoolerState).value === 3
      ? 'on'
      : 'off'

    // Whether the temperature is too old to use, which is not known until the
    // first check. Until then the plug is not turned on
    this.sensorLost = undefined
    this.tempFound = false
    this.tempChangedAt = Date.now()

    // What the plug was last told to do. The value above is only a saved one,
    // so nothing is known here until the first command since start-up
    this.sentState = undefined

    // Whether the plug, and not HomeKit, was the one that turned the tile on
    this.onByHand = false
    this.tileOffAt = 0

    // Pass the accessory to Fakegato to set up with Eve
    this.accessory.eveService = new platform.eveService('custom', this.accessory, {
      log: () => {},
    })

    // Set up an interval to get regular temperature updates
    setTimeout(() => {
      this.getTemperature()
      this.intervalPoll = setInterval(() => this.getTemperature(), 120000)
    }, 5000)

    // Stop the intervals on Homebridge shutdown
    platform.api.on('shutdown', () => {
      clearInterval(this.intervalPoll)
    })

    // Output the customised options to the log
    const opts = JSON.stringify({
      showAs: 'cooler',
      temperatureSource: this.temperatureSource,
    })
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  /**
   * Whether the room needs cooling. Never on a temperature that is no longer kept
   * up to date, as that would go on without end.
   */
  isNeeded(target) {
    return this.sensorLost === false && this.cacheTemp > target
  }

  /**
   * Check that the sensor is still there, and say so when that changes.
   */
  checkSensor() {
    const lost = !this.tempFound || !isSensorLive(
      this.platform.sensorReports?.get(this.temperatureSource),
      this.tempChangedAt,
      this.platform.config.bleRefreshTime,
    )
    if (lost && !this.sensorLost) {
      this.accessory.logWarn(platformLang.tempSourceLost)
    } else if (!lost && this.sensorLost) {
      this.accessory.log(platformLang.tempSourceBack)
    }
    this.sensorLost = lost
  }

  /**
   * Whether the plug has to be told about this state. It is skipped when it was
   * already the last command, unless the plug is on while it should be off.
   */
  needsSending(state) {
    return state !== this.sentState || (state === 'off' && this.cacheCool === 'on')
  }

  async sendPlugState(value) {
    // A command that fails may still have arrived, so nothing is known until
    // one goes through
    this.sentState = undefined
    await this.platform.sendDeviceUpdate(this.accessory, {
      cmd: 'stateOutlet',
      value,
    })
    this.sentState = value
  }

  async internalStateUpdate(value) {
    try {
      this.onByHand = false
      let newState
      let newCool
      let newValue
      if (value === 0) {
        newValue = 'off'
        newState = 'off'
        newCool = 'off'
      } else if (this.isNeeded(this.accessory.context.cacheTarget)) {
        newValue = 'on'
        newState = 'on'
        newCool = 'on'
      } else {
        newValue = 'off'
        newState = 'on'
        newCool = 'off'
      }

      // An 'off' is always sent, as the plug may be on without the plugin
      // knowing it, and the cooler must never stay on while the tile says off
      if (value === 0 || newCool === 'on' || this.needsSending(newCool)) {
        // Set up a one-minute timeout for the plugin to ignore incoming updates
        const timerKey = generateRandomString(5)
        this.updateTimeout = timerKey
        setTimeout(() => {
          if (this.updateTimeout === timerKey) {
            this.updateTimeout = false
          }
        }, 60000)

        // Send the request to the platform sender function
        await this.sendPlugState(newValue)
      }
      if (value === 0) {
        this.tileOffAt = Date.now()
      }

      // Cache and log
      if (newState !== this.cacheState) {
        this.cacheState = newState
        this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
      }
      if (newCool !== this.cacheCool) {
        this.cacheCool = newCool
        this.accessory.log(`${platformLang.curCool} [${this.cacheCool}]`)
      }
      const newOnState = this.cacheCool === 'on'
        ? 3
        : 1
      this.service.updateCharacteristic(
        this.hapChar.CurrentHeaterCoolerState,
        value === 1
          ? newOnState
          : 0,
      )
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on'
          ? 1
          : 0)
      })
    }
  }

  async internalTargetTempUpdate(value) {
    try {
      // Don't continue if the new value is the same as before
      if (value === this.accessory.context.cacheTarget) {
        return
      }
      this.accessory.context.cacheTarget = value
      this.accessory.log(`${platformLang.curTarg} [${value}°C]`)
      if (this.cacheState === 'off') {
        return
      }

      // Check to see if we need to turn on or off
      let newValue
      let newCool
      if (this.isNeeded(value)) {
        newValue = 'on'
        newCool = 'on'
      } else {
        newValue = 'off'
        newCool = 'off'
      }

      // Don't continue if no change needed to device state
      if (!this.needsSending(newCool)) {
        return
      }

      // Set up a one-minute timeout for the plugin to ignore incoming updates
      const timerKey = generateRandomString(5)
      this.updateTimeout = timerKey
      setTimeout(() => {
        if (this.updateTimeout === timerKey) {
          this.updateTimeout = false
        }
      }, 60000)

      // Send the request to the platform sender function
      await this.sendPlugState(newValue)

      // Cache and log
      if (newCool !== this.cacheCool) {
        this.cacheCool = newCool
        this.accessory.log(`${platformLang.curCool} [${this.cacheCool}]`)
      }
      this.service.updateCharacteristic(
        this.hapChar.CurrentHeaterCoolerState,
        this.cacheCool === 'on'
          ? 3
          : 1,
      )
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(
          this.hapChar.CoolingThresholdTemperature,
          this.accessory.context.cacheTarget,
        )
      })
    }
  }

  async internalCurrentTempUpdate() {
    try {
      // Don't continue if the device is off
      if (this.cacheState === 'off') {
        return
      }

      // Check to see if we need to turn on or off
      let newValue
      let newCool
      if (this.isNeeded(this.accessory.context.cacheTarget)) {
        newValue = 'on'
        newCool = 'on'
      } else {
        newValue = 'off'
        newCool = 'off'
      }

      // Don't continue if no change needed to device state
      if (!this.needsSending(newCool)) {
        return
      }

      // Set up a one-minute timeout for the plugin to ignore incoming updates
      const timerKey = generateRandomString(5)
      this.updateTimeout = timerKey
      setTimeout(() => {
        if (this.updateTimeout === timerKey) {
          this.updateTimeout = false
        }
      }, 60000)

      // Send the request to the platform sender function
      await this.sendPlugState(newValue)

      // Log and cache
      if (newCool !== this.cacheCool) {
        this.cacheCool = newCool
        this.accessory.log(`${platformLang.curCool} [${this.cacheCool}]`)
      }
      this.service.updateCharacteristic(
        this.hapChar.CurrentHeaterCoolerState,
        this.cacheCool === 'on'
          ? 3
          : 1,
      )
    } catch (err) {
      // Catch any errors during the process
      this.accessory.logWarn(parseError(err))
    }
  }

  async getTemperature() {
    try {
      // Without storage there is no temperature, which counts as a lost sensor
      const newTemp = this.platform.storageClientData
        ? await this.platform.storageData.getItem(`${this.temperatureSource}_temp`)
        : undefined
      if (newTemp) {
        this.tempFound = true
      }
      if (newTemp && newTemp !== this.cacheTemp) {
        this.cacheTemp = newTemp
        this.tempChangedAt = Date.now()
        this.service.updateCharacteristic(this.hapChar.CurrentTemperature, this.cacheTemp)
        this.accessory.eveService.addEntry({ temp: this.cacheTemp })
        this.accessory.log(`${platformLang.curTemp} [${this.cacheTemp}°C]`)
      }
    } catch (err) {
      this.accessory.logWarn(parseError(err))
    }

    // Checked every time and not only for a new temperature, so the first check
    // after a restart and a command that failed are not left waiting
    this.checkSensor()
    await this.internalCurrentTempUpdate()
  }

  externalUpdate(params) {
    if (params.state === 'off') {
      // Left alone, as somebody may have turned it off by hand and it must not
      // start cooling again by itself. If they also turned it on by hand, the tile
      // goes off with it
      if (this.onByHand && this.sentState !== 'off') {
        this.showByHand('off')
      }
      return
    }
    if (params.state !== 'on' || (this.cacheState === 'on' && this.cacheCool === 'on')) {
      return
    }

    // A plug that says it is on is always believed. The tile must not say off
    // meanwhile, and with the tile on it is turned off when the room is right
    if (this.cacheState === 'off') {
      // Said just after the tile was turned off, it can be from before that
      if (Date.now() - this.tileOffAt >= 10000) {
        this.showByHand('on')
      }
      return
    }
    this.cacheCool = 'on'
    this.accessory.log(`${platformLang.curCool} [${this.cacheCool}]`)
    this.service.updateCharacteristic(this.hapChar.CurrentHeaterCoolerState, 3)
  }

  /** The plug was turned on or off, but not from HomeKit. */
  showByHand(state) {
    this.onByHand = state === 'on'
    this.sentState = undefined
    this.cacheState = state
    this.cacheCool = state
    this.accessory.log(`${platformLang.curState} [${state}]`)
    this.service.updateCharacteristic(this.hapChar.Active, state === 'on'
      ? 1
      : 0)
    this.service.updateCharacteristic(this.hapChar.CurrentHeaterCoolerState, state === 'on'
      ? 3
      : 0)
  }
}
