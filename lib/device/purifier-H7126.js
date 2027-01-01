import { getDeviceCapabilities } from '../utils/device-capabilities.js'
import {
  base64ToHex,
  generateCodeFromHexValues,
  getTwoItemPosition,
  hexToTwoItems,
  sleep,
} from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { logUnknownData } from '../utils/report-unknown.js'
import { listedModes, workModeCommand } from '../utils/work-mode.js'
import GoveeDevice from './base.js'

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)

    // Set up variables from the platform
    this.cusChar = platform.cusChar
    this.speed2Value = (speed) => {
      if (speed <= 33) {
        return 1
      }
      if (speed <= 66) {
        return 2
      }
      return 3
    }

    this.value2Speed = {
      1: 33,
      2: 66,
      3: 99,
    }

    // Speed codes
    this.value2Code = {
      1: 'MwUBAQAAAAAAAAAAAAAAAAAAADY=', // sleep
      2: 'MwUBAgAAAAAAAAAAAAAAAAAAADU=', // low
      3: 'MwUBAwAAAAAAAAAAAAAAAAAAADQ=', // high
    }

    // Lock codes
    this.lock2Code = {
      on: 'MxABAAAAAAAAAAAAAAAAAAAAACI=',
      off: 'MxAAAAAAAAAAAAAAAAAAAAAAACM=',
    }

    // Display codes
    this.display2Code = {
      on: 'MxYBAAAAAAAAAAAAAAAAAAAAACQ=',
      off: 'MxYAAAAAAAAAAAAAAAAAAAAAACU=',
    }

    // The modes next to the three speeds, with their numbers (#1441). What the
    // device lists itself comes first, as not every model here has them
    this.modes = listedModes(accessory, ['auto', 'sleep', 'turbo'])
      ?? getDeviceCapabilities(accessory.context.gvModel).purifierModes
    this.hasModes = Object.keys(this.modes).length > 0

    // Add the purifier service if it doesn't already exist
    this.service = this.accessory.getService(this.hapServ.AirPurifier)
      || this.accessory.addService(this.hapServ.AirPurifier)
    this.setupFilterMaintenance(this.service)

    // Add the set handler to the switch on/off characteristic
    this.service.getCharacteristic(this.hapChar.Active).onSet(async (value) => {
      await this.internalStateUpdate(value)
    })
    this.cacheState = this.service.getCharacteristic(this.hapChar.Active).value === 1
      ? 'on'
      : 'off'

    // Add options to the purifier target state characteristic
    if (this.modes.auto) {
      this.service
        .getCharacteristic(this.hapChar.TargetAirPurifierState)
        .setProps({
          validValues: [0, 1],
        })
        .onSet(async value => this.internalModeUpdate(value === 1
          ? 'auto'
          : 'manual'))
    } else {
      this.service
        .getCharacteristic(this.hapChar.TargetAirPurifierState)
        .setProps({
          validValues: [0],
        })
        .updateValue(0)
    }

    // Add the set handler to the fan rotation speed characteristic
    this.service
      .getCharacteristic(this.hapChar.RotationSpeed)
      .setProps({
        minStep: 33,
        validValues: [0, 33, 66, 99],
      })
      .onSet(async value => this.internalSpeedUpdate(value))
    this.cacheSpeed = this.service.getCharacteristic(this.hapChar.RotationSpeed).value || 33

    // Add the set handler to the lock controls characteristic
    this.service.getCharacteristic(this.hapChar.LockPhysicalControls).onSet(async (value) => {
      await this.internalLockUpdate(value)
    })
    this.cacheLock = this.service.getCharacteristic(this.hapChar.LockPhysicalControls).value === 1
      ? 'on'
      : 'off'

    // Add display light Eve characteristic if it doesn't exist already
    if (!this.service.testCharacteristic(this.cusChar.DisplayLight)) {
      this.service.addCharacteristic(this.cusChar.DisplayLight)
    }

    // Add the set handler to the custom display light characteristic
    this.service.getCharacteristic(this.cusChar.DisplayLight).onSet(async (value) => {
      await this.internalDisplayLightUpdate(value)
    })
    this.cacheDisplay = this.service.getCharacteristic(this.cusChar.DisplayLight).value
      ? 'on'
      : 'off'

    // Optional switches for the modes that Home has no setting for (#1441)
    const deviceConf = platform.deviceConf[accessory.context.gvDeviceId] || {}
    this.modeServices = {}
    this.setupModeSwitch('sleep', 'Sleep Mode', deviceConf.showSleepMode)
    this.setupModeSwitch('turbo', 'Turbo Mode', deviceConf.showTurboMode)

    // Outside manual mode, the tile does not show the last manual speed, so that
    // is kept apart. The mode stays undefined until it is known, and then
    // nothing is left out as "no change"
    if (this.hasModes) {
      this.cacheMode = accessory.context.cacheMode
      if (!this.inManualMode()) {
        this.cacheSpeed = accessory.context.cacheSpeed || this.cacheSpeed
      }
      if (this.cacheMode) {
        this.showMode()
      }
    }

    // Output the customised options to the log
    const opts = JSON.stringify(this.hasModes
      ? {
          showSleepMode: !!deviceConf.showSleepMode,
          showTurboMode: !!deviceConf.showTurboMode,
        }
      : {})
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  setupModeSwitch(mode, name, isWanted) {
    if (!isWanted || !this.modes[mode]) {
      this.removeServiceIfPresent(name)
      return
    }
    let service = this.accessory.getService(name)
    if (!service) {
      service = this.accessory.addService(this.hapServ.Switch, name, `${mode}Mode`)
      service.addCharacteristic(this.hapChar.ConfiguredName)
      service.updateCharacteristic(this.hapChar.ConfiguredName, name)
    }
    service
      .getCharacteristic(this.hapChar.On)
      .onSet(async value => this.internalModeSwitchUpdate(mode, value))
    this.modeServices[mode] = service
    this.service.setPrimaryService(true)
  }

  /** Whether the reported speed is the one in use. True until a mode is known. */
  inManualMode() {
    return !this.cacheMode || this.cacheMode === 'manual'
  }

  /**
   * The speed for the tile. In sleep and turbo mode the device runs at a level
   * below low and above high (4 and 5 in its own status), so the nearest speed
   * is shown. In auto mode it does not say how fast it runs, so the last manual
   * speed stays, which is also the one that manual mode goes back to.
   */
  shownSpeed() {
    return { sleep: 33, turbo: 99 }[this.cacheMode] ?? this.cacheSpeed
  }

  /** Put the tile and the switches in step with the mode. */
  showMode() {
    if (this.modes.auto) {
      this.service.updateCharacteristic(this.hapChar.TargetAirPurifierState, this.cacheMode === 'auto'
        ? 1
        : 0)
    }
    Object.entries(this.modeServices).forEach(([mode, service]) => {
      service.updateCharacteristic(this.hapChar.On, this.cacheMode === mode)
    })
    this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.shownSpeed())
  }

  updateMode(newMode) {
    if (this.cacheMode === newMode) {
      return
    }
    this.cacheMode = newMode

    // Saved for after a restart, as the tile cannot show all of this
    this.accessory.context.cacheMode = newMode
    this.accessory.context.cacheSpeed = this.cacheSpeed

    this.showMode()
    this.accessory.log(`${platformLang.curMode} [${newMode}]`)
  }

  /**
   * The name of a mode number the device reports. 01 is the three speeds and 02
   * is custom, as on the other purifiers and the humidifiers.
   */
  modeName(number) {
    return Object.keys(this.modes).find(name => this.modes[name] === number)
      ?? { 1: 'manual', 2: 'custom' }[number]
  }

  /**
   * A scene can set the mode, the switches and the speed at once, and each comes
   * in here as its own change. Sent one by one, the last would win, so a speed
   * saved in a scene would end its auto mode. This waits a moment and gives all
   * of them back as one wish, where a real mode wins over manual.
   */
  async collectWishes(wish) {
    this.wishes ??= {}
    const wishes = this.wishes
    if (wish.speed) {
      wishes.speed = wish.speed
    }
    if (wish.mode && (wish.mode !== 'manual' || !wishes.mode)) {
      wishes.mode = wish.mode
    }
    await sleep(50)
    if (this.wishes === wishes) {
      this.wishes = undefined
    }
    return wishes
  }

  async internalModeSwitchUpdate(mode, value) {
    // Turning off a switch of a mode that is not in use changes nothing
    if (!value && this.cacheMode !== mode) {
      return
    }
    await this.internalModeUpdate(value ? mode : 'manual')
  }

  async internalModeUpdate(newMode) {
    try {
      // Another mode, or a speed that means manual, was asked for as well, and
      // that one is sent
      const wishes = await this.collectWishes({ mode: newMode })
      if (wishes.mode !== newMode || (newMode === 'manual' && wishes.speed)) {
        return
      }

      // Don't continue if the new value is the same as before
      if (this.cacheMode === newMode) {
        return
      }

      // Manual mode goes back to the last speed
      const workMode = newMode === 'manual'
        ? {
            workMode: 1,
            modeValue: this.speed2Value(this.cacheSpeed),
          }
        : { workMode: this.modes[newMode], modeValue: 0 }

      // Send the request to the platform sender function. The two numbers are
      // also the bytes after 33 05, as in the speed codes above
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: generateCodeFromHexValues([
          0x33,
          0x05,
          workMode.workMode,
          workMode.modeValue,
        ]),
        openApi: workModeCommand(this.accessory, workMode),
      })

      // Cache the new state and log if appropriate
      this.updateMode(newMode)
    } catch (err) {
      this.failUpdate(err, () => this.showMode())
    }
  }

  async internalStateUpdate(value) {
    try {
      const newValue = value === 1
        ? 'on'
        : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheState === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'statePuri',
        value: value ? 1 : 0,
      })

      // Update the current state characteristic
      this.service.updateCharacteristic(this.hapChar.CurrentAirPurifierState, value === 1
        ? 2
        : 0)

      // Cache the new state and log if appropriate
      this.cacheState = newValue
      this.accessory.log(`${platformLang.curState} [${newValue}]`)
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on'
          ? 1
          : 0)
      })
    }
  }

  async internalSpeedUpdate(value) {
    try {
      // Don't continue if the speed is 0
      if (value === 0) {
        return
      }

      // Get the single Govee value {1, 2, 3}
      const newValue = this.speed2Value(value)
      const newSpeed = this.value2Speed[newValue]

      if (this.hasModes) {
        // A mode that was asked for together with this speed wins. Home still
        // shows the unused speed once this is done, so that is put right after
        const wishes = await this.collectWishes({ speed: newSpeed })
        if (wishes.speed !== newSpeed || (wishes.mode && wishes.mode !== 'manual')) {
          setTimeout(() => this.showMode(), 2000)
          return
        }
      }

      // Don't continue if the speed value won't have effect. Outside manual mode
      // the same speed still has to be sent, to go back to manual
      if (newSpeed === this.cacheSpeed && (!this.hasModes || this.cacheMode === 'manual')) {
        return
      }

      // Get the scene code for this value
      const newCode = this.value2Code[newValue]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: newCode,
        openApi: this.accessory.context.openApiCapabilities?.workMode
          ? {
              instance: 'workMode',
              capabilityType: 'devices.capabilities.work_mode',
              value: { workMode: 1, modeValue: newValue },
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.cacheSpeed = newSpeed
      this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
      this.accessory.log(`${platformLang.curSpeed} [${this.cacheSpeed}%]`)

      // A speed takes the purifier out of any other mode
      if (this.hasModes) {
        this.updateMode('manual')
      }
    } catch (err) {
      this.failUpdate(err, () => this.showMode())
    }
  }

  async internalLockUpdate(value) {
    try {
      const newValue = value === 1
        ? 'on'
        : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheLock === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: this.lock2Code[newValue],
        openApi: this.accessory.context.openApiCapabilities?.lockToggle
          ? {
              instance: 'lockToggle',
              capabilityType: 'devices.capabilities.toggle',
              value: newValue === 'on'
                ? 1
                : 0,
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.cacheLock = newValue
      this.accessory.log(`${platformLang.curLock} [${newValue}]`)
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(
          this.hapChar.LockPhysicalControls,
          this.cacheLock === 'on'
            ? 1
            : 0,
        )
      })
    }
  }

  async internalDisplayLightUpdate(value) {
    try {
      const newValue = value ? 'on' : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheDisplay === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'ptReal',
        value: this.display2Code[newValue],
        openApi: this.accessory.context.openApiCapabilities?.displayToggle
          ? {
              instance: 'displayToggle',
              capabilityType: 'devices.capabilities.toggle',
              value: newValue === 'on'
                ? 1
                : 0,
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.cacheDisplay = newValue
      this.accessory.log(`${platformLang.curDisplay} [${newValue}]`)
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.cusChar.DisplayLight, this.cacheDisplay === 'on')
      })
    }
  }

  externalUpdate(params) {
    this.updateFilterLife(params.filterLife)

    // Check for an ON/OFF change
    if (params.state && params.state !== this.cacheState) {
      this.cacheState = params.state
      this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on')
      this.service.updateCharacteristic(this.hapChar.CurrentAirPurifierState, this.cacheState === 'on'
        ? 2
        : 0)

      // Log the change
      this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
    }

    // Handle OpenAPI workMode (speed/mode)
    if (params.workMode) {
      const newMode = this.hasModes && this.modeName(params.workMode.workMode)
      if (newMode) {
        this.updateMode(newMode)
      }
      const speed = params.workMode.modeValue
      if (this.inManualMode() && speed >= 1 && speed <= 3) {
        const newSpeed = this.value2Speed[speed]
        if (newSpeed && newSpeed !== this.cacheSpeed) {
          this.cacheSpeed = newSpeed
          this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
          this.accessory.log(`${platformLang.curSpeed} [${this.cacheSpeed}%]`)
        }
      }
    }

    // Handle OpenAPI toggles
    if (params.toggles) {
      if (params.toggles.lockToggle !== undefined) {
        const newLock = params.toggles.lockToggle ? 'on' : 'off'
        if (newLock !== this.cacheLock) {
          this.cacheLock = newLock
          this.service.updateCharacteristic(this.hapChar.LockPhysicalControls, this.cacheLock === 'on'
            ? 1
            : 0)
          this.accessory.log(`${platformLang.curLock} [${this.cacheLock}]`)
        }
      }
      if (params.toggles.displayToggle !== undefined) {
        const newDisplay = params.toggles.displayToggle ? 'on' : 'off'
        if (newDisplay !== this.cacheDisplay) {
          this.cacheDisplay = newDisplay
          this.service.updateCharacteristic(this.cusChar.DisplayLight, this.cacheDisplay === 'on')
          this.accessory.log(`${platformLang.curDisplay} [${this.cacheDisplay}]`)
        }
      }
    }

    // The mode comes in a frame of its own. It is read first, as it says whether
    // the speed in the other frame counts, whichever of the two comes first
    if (this.hasModes) {
      const modeFrame = (params.commands || [])
        .map(command => base64ToHex(command))
        .findLast(hexString => hexString.startsWith('aa0500'))
      const newMode = modeFrame && this.modeName(Number.parseInt(modeFrame.slice(6, 8), 16))
      if (newMode) {
        this.updateMode(newMode)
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

      // Return now if this is the mode, which was read above
      if (
        deviceFunction === '0500'
        && this.hasModes
        && this.modeName(Number.parseInt(getTwoItemPosition(hexParts, 4), 16))
      ) {
        return
      }

      switch (deviceFunction) {
        case '0501': {
          // Manual speed. In the other modes this frame comes too, with a level
          // that is not the manual speed (#1441)
          if (!this.inManualMode()) {
            break
          }
          const newSpeedRaw = getTwoItemPosition(hexParts, 4)
          const newSpeedValue = Number.parseInt(newSpeedRaw, 16)

          if ([1, 2, 3].includes(newSpeedValue)) {
            const newSpeed = this.value2Speed[newSpeedValue]

            if (newSpeed !== this.cacheSpeed) {
              this.cacheSpeedRaw = newSpeedRaw
              this.cacheSpeed = newSpeed
              this.service.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
              this.accessory.log(`${platformLang.curSpeed} [${this.cacheSpeed}%]`)
            }
          }
          break
        }
        case '1000':
        case '1001': { // lock
          const newLock = deviceFunction === '1001'
            ? 'on'
            : 'off'
          if (newLock !== this.cacheLock) {
            this.cacheLock = newLock
            this.service.updateCharacteristic(this.hapChar.LockPhysicalControls, this.cacheLock === 'on'
              ? 1
              : 0)
            this.accessory.log(`${platformLang.curLock} [${this.cacheLock}]`)
          }
          break
        }
        case '1600':
        case '1601': { // display light
          const newDisplay = deviceFunction === '1601'
            ? 'on'
            : 'off'
          if (newDisplay === 'on') {
            this.accessory.context.cacheDisplayCode = hexString
          }
          if (newDisplay !== this.cacheDisplay) {
            this.cacheDisplay = newDisplay
            this.service.updateCharacteristic(this.cusChar.DisplayLight, this.cacheDisplay === 'on')

            // Log the change
            this.accessory.log(`${platformLang.curDisplay} [${this.cacheDisplay}]`)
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
