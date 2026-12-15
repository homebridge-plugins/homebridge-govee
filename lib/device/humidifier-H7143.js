import { getDeviceCapabilities } from '../utils/device-capabilities.js'
import {
  base64ToHex,
  getTwoItemPosition,
  hexToTwoItems,
} from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { logUnknownData } from '../utils/report-unknown.js'
import GoveeDevice from './base.js'

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)
    // Speed codes
    this.value2Code = {
      1: 'MwUBAQAAAAAAAAAAAAAAAAAAADY=',
      2: 'MwUBAgAAAAAAAAAAAAAAAAAAADU=',
      3: 'MwUBAwAAAAAAAAAAAAAAAAAAADQ=',
      4: 'MwUBBAAAAAAAAAAAAAAAAAAAADM=',
      5: 'MwUBBQAAAAAAAAAAAAAAAAAAADI=',
      6: 'MwUBBgAAAAAAAAAAAAAAAAAAADE=',
      7: 'MwUBBwAAAAAAAAAAAAAAAAAAADA=',
      8: 'MwUBCAAAAAAAAAAAAAAAAAAAAD8=',
      9: 'MwUBCQAAAAAAAAAAAAAAAAAAAD4=',
    }

    // How many mist levels this model has: nine on most, eight on some (#1414)
    this.maxSpeed = getDeviceCapabilities(accessory.context.gvModel).mistLevels

    // Auto mode, 33 05 03 00, as the Govee app sends it from a Tap-to-Run
    this.autoModeCode = 'MwUDAAAAAAAAAAAAAAAAAAAAADU='

    // Rebuild the fan service if it was cached as a % speed or with a different
    // number of mist levels, as Home keeps the old props until the service
    // itself is replaced (#1414)
    const existingFanService = this.accessory.getService(this.hapServ.Fan)
    if (existingFanService) {
      const { props } = existingFanService.getCharacteristic(this.hapChar.RotationSpeed)
      if (props.unit === 'percentage' || props.maxValue !== this.maxSpeed) {
        this.accessory.removeService(existingFanService)
      }
    }

    // Add the fan service if it doesn't already exist
    this.service = this.accessory.getService(this.hapServ.Fan) || this.accessory.addService(this.hapServ.Fan)
    this.service.setPrimaryService(true)
    this.setupWaterTank()

    // Add the set handler to the fan on/off characteristic
    this.service
      .getCharacteristic(this.hapChar.On)
      .onSet(async value => this.internalStateUpdate(value))
    this.cacheState = this.service.getCharacteristic(this.hapChar.On).value
      ? 'on'
      : 'off'

    // Add the set handler to the fan rotation speed characteristic
    this.service
      .getCharacteristic(this.hapChar.RotationSpeed)
      .setProps({
        maxValue: this.maxSpeed,
        minStep: 1,
        minValue: 0,
        unit: 'unitless',
      })
      .onSet(async value => this.internalSpeedUpdate(value))
    this.cacheSpeed = this.service.getCharacteristic(this.hapChar.RotationSpeed).value

    // An optional switch for auto mode, as Home has no auto setting for a fan (#1414)
    const deviceConf = platform.deviceConf[accessory.context.gvDeviceId] || {}
    this.autoService = this.accessory.getService('Auto Mode')
    if (deviceConf.showAutoMode) {
      if (!this.autoService) {
        this.autoService = this.accessory.addService(this.hapServ.Switch, 'Auto Mode', 'autoMode')
        this.autoService.addCharacteristic(this.hapChar.ConfiguredName)
        this.autoService.updateCharacteristic(this.hapChar.ConfiguredName, 'Auto Mode')
      }
      this.autoService
        .getCharacteristic(this.hapChar.On)
        .onSet(async value => this.internalAutoModeUpdate(value))
      this.cacheMode = this.autoService.getCharacteristic(this.hapChar.On).value
        ? 'auto'
        : 'manual'
    } else if (this.autoService) {
      this.accessory.removeService(this.autoService)
      this.autoService = undefined
    }

    // Output the customised options to the log
    const opts = JSON.stringify({
      showAutoMode: !!deviceConf.showAutoMode,
    })
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  async internalStateUpdate(value) {
    try {
      const newValue = value ? 'on' : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheState === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'stateHumi',
        value: value ? 1 : 0,
      })

      // Cache the new state and log if appropriate
      this.cacheState = newValue
      this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.On, this.cacheState === 'on')
      })
    }
  }

  async internalSpeedUpdate(value) {
    try {
      // Don't continue if the speed is 0
      if (value === 0) {
        return
      }

      // Don't continue if the speed value won't have effect. In auto mode the
      // same level still has to be sent, to go back to that manual level
      if (value === this.cacheSpeed && this.cacheMode !== 'auto') {
        return
      }

      // Get the scene code for this value
      const newCode = this.value2Code[value]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: newCode,
        openApi: this.accessory.context.openApiCapabilities?.workMode
          ? {
              instance: 'workMode',
              capabilityType: 'devices.capabilities.work_mode',
              value: { workMode: 1, modeValue: value },
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.cacheSpeed = value
      this.accessory.log(`${platformLang.curSpeed} [${value}]`)

      // A mist level takes the humidifier out of auto mode
      this.updateMode('manual')
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
      })
    }
  }

  async internalAutoModeUpdate(value) {
    try {
      const newMode = value ? 'auto' : 'manual'

      // Don't continue if the new value is the same as before
      if (this.cacheMode === newMode) {
        return
      }

      // Turning auto mode off goes back to the last mist level
      const speed = this.cacheSpeed >= 1 && this.cacheSpeed <= this.maxSpeed
        ? this.cacheSpeed
        : 1

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: value ? this.autoModeCode : this.value2Code[speed],
        openApi: this.accessory.context.openApiCapabilities?.workMode
          ? {
              instance: 'workMode',
              capabilityType: 'devices.capabilities.work_mode',
              value: value
                ? { workMode: 3, modeValue: 0 }
                : { workMode: 1, modeValue: speed },
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.updateMode(newMode)
    } catch (err) {
      this.failUpdate(err, () => {
        this.autoService.updateCharacteristic(this.hapChar.On, this.cacheMode === 'auto')
      })
    }
  }

  updateMode(newMode) {
    if (this.cacheMode === newMode) {
      return
    }
    this.cacheMode = newMode
    this.autoService?.updateCharacteristic(this.hapChar.On, newMode === 'auto')
    this.accessory.log(`${platformLang.curMode} [${newMode}]`)
  }

  externalUpdate(params) {
    this.updateWaterTank(params)

    // Check for an ON/OFF change
    if (params.state && params.state !== this.cacheState) {
      this.cacheState = params.state
      this.service.updateCharacteristic(this.hapChar.On, this.cacheState === 'on')

      // Log the change
      this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
    }

    // Handle OpenAPI workMode (speed)
    if (params.workMode) {
      if (params.workMode.workMode === 1) {
        this.updateMode('manual')
      } else if (params.workMode.workMode === 3) {
        this.updateMode('auto')
      }
      const speed = params.workMode.modeValue
      if (speed >= 1 && speed <= this.maxSpeed) {
        this.cacheSpeed = speed
        this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
      }
    }

    // Check the status frames for anything else that changed
    (params.commands || []).forEach((command) => {
      const hexString = base64ToHex(command)
      const hexParts = hexToTwoItems(hexString)

      // Return now if not a device query update code
      if (getTwoItemPosition(hexParts, 1) !== 'aa') {
        return
      }

      const deviceFunction = `${getTwoItemPosition(hexParts, 2)}${getTwoItemPosition(hexParts, 3)}`

      switch (deviceFunction) {
        case '0500': {
          // Mode: 01 manual, 02 custom, 03 auto
          const newModeRaw = getTwoItemPosition(hexParts, 4)
          const newMode = { '01': 'manual', '02': 'custom', '03': 'auto' }[newModeRaw]
          if (newMode) {
            this.updateMode(newMode)
          }
          break
        }
        case '0503': // the settings of auto mode
          break
        case '1700':
        case '1701': {
          // Warning flags. 0x01 is set when the tank runs dry, and 0x20 while
          // the tank is lifted off the base (#1414). Lifting a dry tank swaps
          // 0x01 for 0x20, and both clear once a filled tank is back. The byte
          // before the flags is 01 while the humidifier runs and 00 once it
          // stops, which it does as the tank empties or comes off, so both are
          // read. Only a change is acted on, so the usual all-clear frame cannot
          // undo a dry tank reported through the api. Any other flag is not
          // known yet, so it is logged
          const flags = Number.parseInt(getTwoItemPosition(hexParts, 4), 16)
          if (Number.isNaN(flags)) {
            break
          }
          const needsWater = (flags & 0x21) !== 0
          if (this.cacheNeedsWater !== undefined && needsWater !== this.cacheNeedsWater) {
            this.updateWaterTank({ tankMissing: needsWater })
          } else if (this.cacheNeedsWater === undefined && needsWater) {
            this.updateWaterTank({ tankMissing: true })
          }
          this.cacheNeedsWater = needsWater
          if (flags & ~0x21) {
            logUnknownData(this.accessory, {
              kind: 'status',
              source: params.source,
              raw: command,
              hex: hexString,
            })
          }
          break
        }
        case '0501':
        case '0502': {
          // Speed update
          const newSpeedRaw = getTwoItemPosition(hexParts, 4)
          const newSpeedValue = Number.parseInt(newSpeedRaw, 16)
          if (newSpeedValue >= 1 && newSpeedValue <= this.maxSpeed) {
            if (newSpeedValue !== this.cacheSpeed) {
              this.cacheSpeed = newSpeedValue
              this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
              this.accessory.log(`${platformLang.curSpeed} [${this.cacheSpeed}]`)
            }
          }
          break
        }
        default:
          logUnknownData(this.accessory, {
            kind: 'status',
            source: params.source,
            raw: command,
            hex: hexString,
          })
          break
      }
    })
  }
}
