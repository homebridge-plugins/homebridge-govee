import { generateRandomString } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import GoveeDevice from './base.js'

// How long to wait before each new try to turn the valve off when its time is
// over, in seconds. The last one is repeated
const OFF_RETRY_SECONDS = [10, 30, 60, 120, 300]

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)
    // Remove any old services from simulations
    ;[
      'AirPurifier',
      'HeaterCooler',
      'Lightbulb',
      'Outlet',
      'Switch',
    ].forEach((service) => {
      if (this.accessory.getService(this.hapServ[service])) {
        this.accessory.removeService(this.accessory.getService(this.hapServ[service]))
      }
    })

    // Make sure this wasn't setup as a valve
    if (
      this.accessory.getService(this.hapServ.Valve)
      && this.accessory.context.valveType !== 'valve'
    ) {
      this.accessory.removeService(this.accessory.getService(this.hapServ.Valve))
    }

    // Add the tap service if it doesn't already exist
    this.service = this.accessory.getService(this.hapServ.Valve)
    if (!this.service) {
      this.service = this.accessory.addService(this.hapServ.Valve)
      this.service.updateCharacteristic(this.hapChar.Active, 0)
      this.service.updateCharacteristic(this.hapChar.InUse, 0)
      this.service.updateCharacteristic(this.hapChar.ValveType, 1)
      this.service.updateCharacteristic(this.hapChar.SetDuration, 120)
      this.service.addCharacteristic(this.hapChar.RemainingDuration)
      this.accessory.context.valveType = 'valve'
    }

    // Add the set handler to the switch on/off characteristic
    this.service.getCharacteristic(this.hapChar.Active).onSet(async (value) => {
      await this.internalStateUpdate(value)
    })

    // Add the set handler to the valve set duration characteristic
    this.service.getCharacteristic(this.hapChar.SetDuration).onSet((value) => {
      // Check if the valve is currently active
      if (this.service.getCharacteristic(this.hapChar.InUse).value === 1) {
        // Update the remaining duration characteristic with the new value
        this.service.updateCharacteristic(this.hapChar.RemainingDuration, value)

        // Replace any running timer with one for the new time amount
        this.armTimer(value)
      }
    })

    // Stop the timer on Homebridge shutdown
    platform.api.on('shutdown', () => this.clearTimer())

    // Output the customised options to the log
    const opts = JSON.stringify({
      showAs: 'valve',
    })
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  async internalStateUpdate(value) {
    try {
      const newValue = value === 1
        ? 'on'
        : 'off'

      // Don't continue if the new value is the same as before. Asked to turn on
      // while its time is over but it is still running, it starts a new time
      if (newValue === this.cacheState && !(value === 1 && this.timeIsOver)) {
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
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'stateOutlet',
        value: newValue,
      })

      // Cache the new state and log if appropriate
      if (this.cacheState !== newValue) {
        this.cacheState = newValue
        this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
      }

      // Update the InUse characteristic
      this.service.updateCharacteristic(this.hapChar.InUse, value)
      switch (value) {
        case 0:
          this.service.updateCharacteristic(this.hapChar.RemainingDuration, 0)
          this.clearTimer()
          break
        case 1: {
          const timer = this.service.getCharacteristic(this.hapChar.SetDuration).value
          this.service.updateCharacteristic(this.hapChar.RemainingDuration, timer)
          this.armTimer(timer)
          break
        }
        default:
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on'
          ? 1
          : 0)
      })
    }
  }

  armTimer(duration) {
    // Only ever one timer, so an old one can't turn the valve off early
    this.clearTimer()
    this.timer = setTimeout(() => this.endOfTime(), duration * 1000)
  }

  clearTimer() {
    clearTimeout(this.timer)
    this.timer = null
    this.timeIsOver = false
  }

  /**
   * The time is over, so turn the valve off, and keep trying until that worked.
   * Otherwise one failed command would leave the water running for ever.
   */
  async endOfTime(tries = 0) {
    this.timeIsOver = true
    const { timer } = this
    try {
      await this.internalStateUpdate(0)
      this.service.updateCharacteristic(this.hapChar.Active, 0)
    } catch {
      // The reason is already in the log. A different timer, or none, means the
      // valve was turned off or on in the meantime, or Homebridge is stopping
      if (this.timer !== timer) {
        return
      }
      const seconds = OFF_RETRY_SECONDS[Math.min(tries, OFF_RETRY_SECONDS.length - 1)]
      this.accessory.logWarn(platformLang.valveOffRetry(seconds))
      this.timer = setTimeout(() => this.endOfTime(tries + 1), seconds * 1000)
    }
  }

  externalUpdate(params) {
    // Check to see if the provided state is different from the cached state
    if (params.state && params.state !== this.cacheState) {
      // State is different so update Homebridge with new values
      this.cacheState = params.state
      if (this.cacheState === 'on') {
        const wasActive = this.service.getCharacteristic(this.hapChar.Active).value === 1
        if (!wasActive) {
          this.service.updateCharacteristic(this.hapChar.Active, 1)
          this.service.updateCharacteristic(this.hapChar.InUse, 1)
          this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
        }

        // A valve restored as on after a restart has lost its timer, so the
        // first report that it is on starts a fresh one (#1387)
        if (!wasActive || !this.timer) {
          const timer = this.service.getCharacteristic(this.hapChar.SetDuration).value
          this.service.updateCharacteristic(this.hapChar.RemainingDuration, timer)
          this.armTimer(timer)
        }
      } else {
        this.service.updateCharacteristic(this.hapChar.Active, 0)
        this.service.updateCharacteristic(this.hapChar.InUse, 0)
        this.service.updateCharacteristic(this.hapChar.RemainingDuration, 0)
        this.clearTimer()
      }
    }
  }
}
