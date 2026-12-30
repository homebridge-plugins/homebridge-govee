import { describeSources, resolveControls } from '../utils/capabilities.js'
import { hs2rgb, rgb2hs } from '../utils/colour.js'
import {
  base64ToHex,
  farToCen,
  generateCodeFromHexValues,
  generateRandomString,
  getTwoItemPosition,
  hasProperty,
  hexToDecimal,
  hexToTwoItems,
  nearestHalf,
  sleep,
} from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { logUnknownData } from '../utils/report-unknown.js'
import { getWorkMode, readWorkMode, workModeCommand } from '../utils/work-mode.js'
import GoveeDevice from './base.js'

/*
  H7131, H7132, H7133, H7134, H7135, H713B and H713C

  The modes that an H7131 and an H7132 list:
  {
    "mode": {
      "options": [
        {
          "name": "Low",
          "value": "1"
        },
        {
          "name": "Medium",
          "value": "2"
        },
        {
          "name": "High",
          "value": "3"
        },
        {
          "name": "Fan",
          "value": "4"
        },
        {
          "name": "Auto",
          "value": "5"
        }
      ]
    }
  }
*/
export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)
    // Set up objects
    this.speedCode = {
      25: 'OgUJAAAAAAAAAAAAAAAAAAAAADY=',
      50: 'OgUBAQAAAAAAAAAAAAAAAAAAAD8=',
      75: 'OgUBAgAAAAAAAAAAAAAAAAAAADw=',
      100: 'OgUBAwAAAAAAAAAAAAAAAAAAAD0=',
    }

    // The same modes over the official api, where the device does not list its own.
    // The numbers are the two bytes after 05 in the codes above
    this.openApiModes = {
      fan: { workMode: 9, modeValue: 0 },
      low: { workMode: 1, modeValue: 1 },
      medium: { workMode: 1, modeValue: 2 },
      high: { workMode: 1, modeValue: 3 },
      auto: { workMode: 3, modeValue: 0 },
    }
    this.openApiModeSpeed = {
      fan: 25,
      low: 50,
      medium: 75,
      high: 100,
    }

    this.speedCodeLabel = {
      0: 'auto',
      25: 'fan-only',
      50: 'low',
      75: 'medium',
      100: 'high',
    }

    this.tempCodeAuto = {
      5: 'MwUDAZAEAAAAAAAAAAAAAAAAAKA=',
      6: 'MwUDAZBoAAAAAAAAAAAAAAAAAMw=',
      7: 'MwUDAZEwAAAAAAAAAAAAAAAAAJU=',
      8: 'MwUDAZH4AAAAAAAAAAAAAAAAAF0=',
      9: 'MwUDAZLAAAAAAAAAAAAAAAAAAGY=',
      10: 'MwUDAZOIAAAAAAAAAAAAAAAAAC8=',
      11: 'MwUDAZPsAAAAAAAAAAAAAAAAAEs=',
      12: 'MwUDAZS0AAAAAAAAAAAAAAAAABQ=',
      13: 'MwUDAZV8AAAAAAAAAAAAAAAAAN0=',
      14: 'MwUDAZZEAAAAAAAAAAAAAAAAAOY=',
      15: 'MwUDAZcMAAAAAAAAAAAAAAAAAK8=',
      16: 'MwUDAZdwAAAAAAAAAAAAAAAAANM=',
      17: 'MwUDAZg4AAAAAAAAAAAAAAAAAJQ=',
      18: 'MwUDAZkAAAAAAAAAAAAAAAAAAK0=',
      19: 'MwUDAZnIAAAAAAAAAAAAAAAAAGU=',
      20: 'MwUDAZqQAAAAAAAAAAAAAAAAAD4=',
      21: 'MwUDAZr0AAAAAAAAAAAAAAAAAFo=',
      22: 'MwUDAZu8AAAAAAAAAAAAAAAAABM=',
      23: 'MwUDAZyEAAAAAAAAAAAAAAAAACw=',
      24: 'MwUDAZ1MAAAAAAAAAAAAAAAAAOU=',
      25: 'MwUDAZ4UAAAAAAAAAAAAAAAAAL4=',
      26: 'MwUDAZ54AAAAAAAAAAAAAAAAANI=',
      27: 'MwUDAZ9AAAAAAAAAAAAAAAAAAOs=',
      28: 'MwUDAaAIAAAAAAAAAAAAAAAAAJw=',
      29: 'MwUDAaDQAAAAAAAAAAAAAAAAAEQ=',
      30: 'MwUDAaGYAAAAAAAAAAAAAAAAAA0=',
    }

    this.tempCodeAutoTurn = {
      5: 'OgUDAZAEAAAAAAAAAAAAAAAAAKk=',
      6: 'OgUDAZBoAAAAAAAAAAAAAAAAAMU=',
      7: 'OgUDAZEwAAAAAAAAAAAAAAAAAJw=',
      8: 'OgUDAZH4AAAAAAAAAAAAAAAAAFQ=',
      9: 'OgUDAZLAAAAAAAAAAAAAAAAAAG8=',
      10: 'OgUDAZOIAAAAAAAAAAAAAAAAACY=',
      11: 'OgUDAZPsAAAAAAAAAAAAAAAAAEI=',
      12: 'OgUDAZS0AAAAAAAAAAAAAAAAAB0=',
      13: 'OgUDAZV8AAAAAAAAAAAAAAAAANQ=',
      14: 'OgUDAZZEAAAAAAAAAAAAAAAAAO8=',
      15: 'OgUDAZcMAAAAAAAAAAAAAAAAAKY=',
      16: 'OgUDAZdwAAAAAAAAAAAAAAAAANo=',
      17: 'OgUDAZg4AAAAAAAAAAAAAAAAAJ0=',
      18: 'OgUDAZkAAAAAAAAAAAAAAAAAAKQ=',
      19: 'OgUDAZnIAAAAAAAAAAAAAAAAAGw=',
      20: 'OgUDAZqQAAAAAAAAAAAAAAAAADc=',
      21: 'OgUDAZr0AAAAAAAAAAAAAAAAAFM=',
      22: 'OgUDAZu8AAAAAAAAAAAAAAAAABo=',
      23: 'OgUDAZyEAAAAAAAAAAAAAAAAACU=',
      24: 'OgUDAZ1MAAAAAAAAAAAAAAAAAOw=',
      25: 'OgUDAZ4UAAAAAAAAAAAAAAAAALc=',
      26: 'OgUDAZ54AAAAAAAAAAAAAAAAANs=',
      27: 'OgUDAZ9AAAAAAAAAAAAAAAAAAOI=',
      28: 'OgUDAaAIAAAAAAAAAAAAAAAAAJU=',
      29: 'OgUDAaDQAAAAAAAAAAAAAAAAAE0=',
      30: 'OgUDAaGYAAAAAAAAAAAAAAAAAAQ=',
    }

    // Fix v9.4.0 -> v9.4.1 bug
    // Remove any light service if it exists
    if (this.accessory.getService(this.hapServ.Lightbulb)) {
      this.accessory.removeService(this.accessory.getService(this.hapServ.Lightbulb))
    }

    // Remove the tile of a heater that was set up without temperature reporting,
    // from before its model was moved here. Nothing would answer it any more
    this.removeServiceIfPresent(this.hapServ.Fanv2)

    // Add the heater service if it doesn't already exist
    this.service = this.accessory.getService(this.hapServ.HeaterCooler)
    if (!this.service) {
      this.service = this.accessory.addService(this.hapServ.HeaterCooler)
      this.service.updateCharacteristic(this.hapChar.CurrentTemperature, 20)
      this.service.updateCharacteristic(this.hapChar.HeatingThresholdTemperature, 20)
    }

    // Add the fan service if it doesn't already exist
    this.fanService = this.accessory.getService(this.hapServ.Fan)
      || this.accessory.addService(this.hapServ.Fan)

    // Add the set handler to the heater active characteristic
    this.service
      .getCharacteristic(this.hapChar.Active)
      .onSet(async value => this.internalStateUpdate(value))
    this.cacheState = this.service.getCharacteristic(this.hapChar.Active).value === 1
      ? 'on'
      : 'off'

    // HomeKit is only offered heat. Its auto means holding a temperature between
    // a heating and a cooling threshold, and with no cooling threshold the Home
    // app shows the tile with no controls at all (#618). The heater's own auto
    // holds a heating target, which is what HomeKit's heat means, so the heater
    // shows as heat in every mode and its level is chosen on the fan tile
    this.service
      .getCharacteristic(this.hapChar.TargetHeaterCoolerState)
      .setProps({
        minValue: 1,
        maxValue: 1,
        validValues: [1],
      })
      .onSet(async value => this.internalModeUpdate(value))
    if (this.service.getCharacteristic(this.hapChar.TargetHeaterCoolerState).value !== 1) {
      this.service.updateCharacteristic(this.hapChar.TargetHeaterCoolerState, 1)
    }

    this.cacheTemp = this.service.getCharacteristic(this.hapChar.CurrentTemperature).value

    // Add the set handler and a range to the heater target temperature characteristic
    this.service
      .getCharacteristic(this.hapChar.HeatingThresholdTemperature)
      .setProps({
        minValue: 5,
        maxValue: 30,
        minStep: 1,
      })
      .onSet(async value => this.internalTempUpdate(value))
    this.cacheTarg = this.service.getCharacteristic(this.hapChar.HeatingThresholdTemperature).value

    // Add the set handler to the heater swing mode characteristic (for oscillation)
    this.service
      .getCharacteristic(this.hapChar.SwingMode)
      .onSet(async value => this.internalSwingUpdate(value))
    this.cacheSwing = this.service.getCharacteristic(this.hapChar.SwingMode).value === 1
      ? 'on'
      : 'off'

    // Add the set handler to the heater lock characteristic (for oscillation)
    this.service
      .getCharacteristic(this.hapChar.LockPhysicalControls)
      .onSet(async value => this.internalLockUpdate(value))
    this.cacheLock = this.service.getCharacteristic(this.hapChar.LockPhysicalControls).value === 1
      ? 'on'
      : 'off'

    // Add the set handler to the fan on/off characteristic
    this.fanService
      .getCharacteristic(this.hapChar.On)
      .onSet(async value => this.internalFanStateUpdate(value))
    this.cacheFanState = this.fanService.getCharacteristic(this.hapChar.On).value
      ? 'on'
      : 'off'

    // Add the set handler to the fan rotation speed characteristic
    this.fanService
      .getCharacteristic(this.hapChar.RotationSpeed)
      .setProps({
        minStep: 25,
        validValues: [0, 25, 50, 75, 100],
      })
      .onSet(async value => this.internalSpeedUpdate(value))
    this.cacheSpeed = this.fanService.getCharacteristic(this.hapChar.RotationSpeed).value

    // Obtain the current mode
    this.cacheMode = this.speedCodeLabel[this.cacheSpeed]

    // Only offer a night light on a heater that may have one, so an H713C does
    // not get a light tile that does nothing (#1440). Any old light service was
    // removed above
    const resolved = resolveControls({
      model: this.accessory.context.gvModel,
      family: 'heater2',
      firmware: this.accessory.context.firmware,
      openApiCapabilities: this.accessory.context.openApiCapabilities,
      deviceConf: platform.deviceConf?.[this.accessory.context.gvDeviceId],
    })
    this.features = resolved.controls
    this.accessory.logDebug(`controls: ${describeSources(resolved.sources)}`)

    if (this.features.light) {
      // Add the night light service if it doesn't already exist
      this.lightService = this.accessory.getService(this.hapServ.Lightbulb)
        || this.accessory.addService(this.hapServ.Lightbulb)

      // Add the set handler to the lightbulb on/off characteristic
      this.lightService.getCharacteristic(this.hapChar.On).onSet(async (value) => {
        await this.internalLightStateUpdate(value)
      })
      this.cacheLightState = this.lightService.getCharacteristic(this.hapChar.On).value
        ? 'on'
        : 'off'

      // Add the set handler to the lightbulb brightness characteristic
      this.lightService
        .getCharacteristic(this.hapChar.Brightness)
        .onSet(async (value) => {
          await this.internalBrightnessUpdate(value)
        })
      this.cacheBright = this.lightService.getCharacteristic(this.hapChar.Brightness).value

      // Add the set handler to the lightbulb hue characteristic. The pending
      // values remember exactly what HomeKit sent. HAP-NodeJS runs the Hue and
      // Saturation handlers at the same time, and only stores a characteristic's
      // new value once its own handler has finished. So reading .value from the
      // other handler gave the PREVIOUS colour, and a scene setting hue and
      // saturation together sent the old colour, or nothing at all
      this.lightService.getCharacteristic(this.hapChar.Hue).onSet(async (value) => {
        this.pendingHue = value
        await this.internalColourUpdate()
      })
      // Saturation needs a handler of its own. HomeKit writes hue and saturation
      // separately, so with only hue listened for, dragging saturation alone -
      // the same colour made paler or richer - reached nothing and the light
      // never changed. Both handlers share one update, and the debounce inside
      // it collapses a hue-and-saturation pair into a single command.
      this.lightService.getCharacteristic(this.hapChar.Saturation).onSet(async (value) => {
        this.pendingSat = value
        await this.internalColourUpdate()
      })
      this.cacheHue = this.lightService.getCharacteristic(this.hapChar.Hue).value
      this.cacheSat = this.lightService.getCharacteristic(this.hapChar.Saturation).value
      this.pendingHue = this.cacheHue
      this.pendingSat = this.cacheSat
    }

    // Output the customised options to the log
    const opts = JSON.stringify({})
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  async internalStateUpdate(value) {
    const newValue = value === 1
      ? 'on'
      : 'off'

    // Don't continue if the new value is the same as before
    if (this.cacheState === newValue) {
      return
    }

    // HomeKit hands every characteristic of one write to its handler at once, so
    // "turn off" from Siri or a scene can reach the fan tile's handlers while this
    // is still sending. The new state is cached before sending so they see it:
    // otherwise fan off would send auto, and a level would be sent, and either
    // would switch the heater straight back on. A level still waiting from a drag
    // is dropped for the same reason
    const previousState = this.cacheState
    this.cacheState = newValue
    if (newValue === 'off') {
      this.offRequestedAt = Date.now()
      this.updateKeySpeed = undefined
    }

    try {
      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'stateHeat',
        value: value === 1,
      })

      // Log the new state
      this.accessory.log(`${platformLang.curState} [${newValue}]`)

      // Show the fan tile off with the heater, or back at its level when it
      // comes back on
      this.syncFanTile()
    } catch (err) {
      this.cacheState = previousState
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on'
          ? 1
          : 0)
        this.syncFanTile()
      })
    }
  }

  /**
   * Whether the heater has just been turned off from HomeKit, in the same write
   * as a fan tile change or a moment before it. Such a change must not switch
   * the heater back on.
   */
  justTurnedOff() {
    return this.cacheState === 'off' && Date.now() - (this.offRequestedAt || 0) < 1000
  }

  /**
   * Shows the fan tile as the heater actually is: off while the heater is off or
   * on auto, and on at the heat level otherwise. The tile used to change only
   * when the mode did, so it kept a level while the heater was off, and stayed
   * off after the heater came back on at the level it had before.
   */
  syncFanTile() {
    const showsLevel = this.cacheState === 'on' && !!this.cacheMode && this.cacheMode !== 'auto'
    this.cacheFanState = showsLevel ? 'on' : 'off'
    this.fanService.updateCharacteristic(this.hapChar.On, showsLevel)

    // Only a level the tile offers. A speed from elsewhere (an old openapi
    // mapping) is left alone rather than shown as a value the tile rejects
    if (showsLevel && this.speedCode[this.cacheSpeed]) {
      this.fanService.updateCharacteristic(this.hapChar.RotationSpeed, this.cacheSpeed)
    }
  }

  /**
   * The command that puts the heater on auto, holding the target temperature.
   * It uses the turn version of the code, as the heater is changing into this
   * mode. Shared by the heater's mode control and the fan tile being turned off.
   */
  autoModeParams() {
    // A model whose auto has a number of its own takes the temperature there. It
    // is 0 on a model that does not
    const mode = getWorkMode(this.accessory, 'auto', this.openApiModes.auto)
    if (mode?.modeValue) {
      mode.modeValue = this.cacheTarg
    }
    return {
      cmd: 'multiSync',
      value: this.tempCodeAutoTurn[this.cacheTarg],
      openApi: workModeCommand(this.accessory, mode),
    }
  }

  async internalModeUpdate(value) {
    // HomeKit only offers heat (see the TargetHeaterCoolerState props), so heat
    // changes nothing: power is on the heater tile and the level is on the fan
    // tile. Sending the cached level here would switch an off heater back on,
    // as when a Shortcut, Eve or a scene writes off and heat together, and the
    // heater tile would still show it off
    if (value !== 0) {
      return
    }

    // HomeKit no longer sends 0 (auto), as the props only offer heat (#618), and
    // the fan tile being turned off is now the way onto auto. This is kept so the
    // two stay one command, through autoModeParams(), should auto be offered again
    try {
      await this.platform.sendDeviceUpdate(this.accessory, this.autoModeParams())
      this.fanService.updateCharacteristic(this.hapChar.On, false)
      if (this.cacheMode !== 'auto') {
        this.cacheMode = 'auto'
        this.accessory.log(`${platformLang.curMode} [${this.cacheMode}]`)
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.TargetHeaterCoolerState, 1)
      })
    }
  }

  async internalTempUpdate(value) {
    try {
      // Don't continue if the new value is the same as before
      if (this.cacheTarg === value) {
        return
      }

      // If the current mode is not auto then we need to change it to auto and use the turn version of the code
      const codeToSend = this.cacheMode === 'auto'
        ? this.tempCodeAuto[value]
        : this.tempCodeAutoTurn[value]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: codeToSend,
        openApi: this.accessory.context.openApiCapabilities?.targetTemperature
          ? {
              instance: 'targetTemperature',
              capabilityType: 'devices.capabilities.temperature_setting',
              value: { temperature: value, unit: 'Celsius' },
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      this.cacheMode = 'auto'
      if (this.cacheTarg !== value) {
        this.cacheTarg = value
        this.accessory.log(`${platformLang.curTarg} [${this.cacheTarg}°C]`)
      }

      // The heater is on auto now, so the fan tile shows no level
      this.syncFanTile()
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(this.hapChar.HeatingThresholdTemperature, this.cacheTarg)
      })
    }
  }

  async internalSwingUpdate(value) {
    try {
      // value === 0 -> swing mode OFF
      // value === 1 -> swing mode ON
      const newValue = value === 1
        ? 'on'
        : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheSwing === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: value === 1
          ? 'Mx8BAQAAAAAAAAAAAAAAAAAAACw='
          : 'Mx8BAAAAAAAAAAAAAAAAAAAAAC0=',
        openApi: this.accessory.context.openApiCapabilities?.oscillationToggle
          ? {
              instance: 'oscillationToggle',
              capabilityType: 'devices.capabilities.toggle',
              value: value === 1
                ? 1
                : 0,
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      if (this.cacheSwing !== newValue) {
        this.cacheSwing = newValue
        this.accessory.log(`${platformLang.curSwing} [${newValue}]`)
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.service.updateCharacteristic(
          this.hapChar.SwingMode,
          this.cacheSwing === 'on'
            ? 1
            : 0,
        )
      })
    }
  }

  async internalLockUpdate(value) {
    try {
      // value === 0 -> child lock OFF
      // value === 1 -> child lock ON
      const newValue = value === 1
        ? 'on'
        : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheLock === newValue) {
        return
      }

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: value === 1
          ? 'Mx8CAQAAAAAAAAAAAAAAAAAAAC8='
          : 'Mx8CAAAAAAAAAAAAAAAAAAAAAC4=',
        openApi: this.accessory.context.openApiCapabilities?.lockToggle
          ? {
              instance: 'lockToggle',
              capabilityType: 'devices.capabilities.toggle',
              value: value === 1
                ? 1
                : 0,
            }
          : undefined,
      })

      // Cache the new state and log if appropriate
      if (this.cacheLock !== newValue) {
        this.cacheLock = newValue
        this.accessory.log(`${platformLang.curLock} [${newValue}]`)
      }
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

  async internalFanStateUpdate(value) {
    try {
      const newValue = value ? 'on' : 'off'

      // The fan is used for the following modes:
      //  - 0%__: Auto
      //  - 25%_: Fan Only Mode
      //  - 50%_: Low Mode
      //  - 75%_: Medium Mode
      //  - 100%: High Mode
      // If the main heater is turned off then this fan should be turned off too
      // If the main heater is turned on then this fan speed should revert to the current mode

      // Don't continue if the new value is the same as before
      if (this.cacheFanState === newValue) {
        return
      }

      // Turning fan on
      if (newValue === 'on') {
        // Turned on in the same write as the heater was turned off: the heater
        // stays off, and the tile goes back to showing that
        if (this.justTurnedOff()) {
          setTimeout(() => this.syncFanTile(), 2000)
          return
        }

        // Already running at a level, so there is nothing to send
        if (this.cacheState === 'on' && this.cacheMode !== 'auto') {
          this.cacheFanState = 'on'
          return
        }

        // Off or on auto: switch the heater on at its last level, or at low if it
        // has none. Nothing used to be sent here - the speed handler was relied on,
        // but Home only sends a speed when it changes, so the heater stayed off
        // while both tiles showed it on until the next status report.
        // A drag writes the tile on along with a level. Whichever handler runs
        // first, only the dragged level is sent: a level already waiting is left
        // to switch the heater on, and one arriving after this replaces it in the
        // speed handler's wait
        if (this.updateKeySpeed) {
          return
        }
        const level = this.speedCode[this.cacheSpeed]
          ? this.cacheSpeed
          : 50

        // Not awaited here, so a failure is reported once, by the speed handler
        return this.internalSpeedUpdate(level)
      }

      // Turning fan off: put the heater back on auto, holding its target
      // temperature. Only the HomeKit side used to change, so the heater kept
      // running in the mode it was in. When the heater itself is off there is
      // nothing to change, and the auto command would switch it back on.
      // A level still waiting from a drag down to off is dropped, so it can't
      // land after the auto command and take the heater off auto again
      this.updateKeySpeed = undefined
      if (this.cacheState === 'on' && this.cacheMode !== 'auto') {
        await this.platform.sendDeviceUpdate(this.accessory, this.autoModeParams())
        this.cacheMode = 'auto'
        this.accessory.log(`${platformLang.curMode} [${this.cacheMode}]`)
      }
      this.cacheFanState = 'off'
    } catch (err) {
      this.failUpdate(err, () => {
        this.fanService.updateCharacteristic(this.hapChar.On, this.cacheFanState === 'on')
      })
    }
  }

  async internalSpeedUpdate(value) {
    try {
      // A level in the same write as the heater was turned off would switch it
      // straight back on, so the heater stays off and the tile is put back
      if (this.justTurnedOff()) {
        setTimeout(() => this.syncFanTile(), 2000)
        return
      }

      // This acts like a debounce function when sliding the heat level, as the
      // brightness and colour do. A drag passes every level on the way, and each
      // one sent made the heater report it back after the next had gone out, so
      // the tile jumped back to a level it had only passed through. The wait is
      // longer than theirs: the Home app sends a dragged level about every 0.4 to
      // 0.5 seconds, so at 350ms an ordinary drag still sent the levels it passed
      // (checked on an H7131). A second's delay matters little to a heater
      const updateKeySpeed = generateRandomString(5)
      this.updateKeySpeed = updateKeySpeed
      await sleep(1000)
      if (updateKeySpeed !== this.updateKeySpeed) {
        return
      }

      // No longer waiting, so status reports may move the fan tile again
      this.updateKeySpeed = undefined

      // Don't continue if the heater is already running at this level. The same
      // level as last time still has to be sent when the heater is off or on
      // auto, as choosing it is what switches the heater on at that level
      if (value === 0 || (this.cacheSpeed === value && this.cacheState === 'on' && this.cacheMode === this.speedCodeLabel[value])) {
        return
      }

      // Value should be one of 25, 50, 75, 100
      const codeToSend = this.speedCode[value]
      const mode = Object.keys(this.openApiModeSpeed).find(name => this.openApiModeSpeed[name] === value)

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: codeToSend,
        openApi: workModeCommand(this.accessory, getWorkMode(this.accessory, mode, this.openApiModes[mode])),
      })

      // Cache the new state and log if appropriate. A level also switches the
      // heater on
      this.cacheFanState = 'on'
      if (this.cacheState !== 'on') {
        this.cacheState = 'on'
        this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
      }
      this.service.updateCharacteristic(this.hapChar.Active, 1)
      this.service.updateCharacteristic(this.hapChar.TargetHeaterCoolerState, 1)
      if (this.cacheSpeed !== value || this.cacheMode !== this.speedCodeLabel[value]) {
        this.cacheSpeed = value
        this.cacheMode = this.speedCodeLabel[value]
        this.accessory.log(`${platformLang.curMode} [${this.cacheMode}]`)
      }

      // A status report read while this was waiting may have shown the old level
      // or the heater off, so show the level that has just been sent
      this.syncFanTile()
    } catch (err) {
      this.failUpdate(err, () => {
        this.syncFanTile()

        // That leaves the level alone while the heater is off or on auto, but
        // the level only loses its error once it is written again
        this.fanService.updateCharacteristic(
          this.hapChar.RotationSpeed,
          this.fanService.getCharacteristic(this.hapChar.RotationSpeed).value,
        )
      })
    }
  }

  async internalLightStateUpdate(value) {
    try {
      const newValue = value ? 'on' : 'off'

      // Don't continue if the new value is the same as before
      if (this.cacheLightState === newValue) {
        return
      }

      // Generate the hex values for the code
      const hexValues = [
        0x3A,
        0x1B,
        0x01,
        0x01,
        value ? 0x01 : 0x00,
      ]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: generateCodeFromHexValues(hexValues),
      })

      // Cache the new state and log if appropriate
      if (this.cacheLightState !== newValue) {
        this.cacheLightState = newValue
        this.accessory.log(`${platformLang.curLight} [${newValue}]`)
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.lightService.updateCharacteristic(this.hapChar.On, this.cacheLightState === 'on')
      })
    }
  }

  async internalBrightnessUpdate(value) {
    try {
      // This acts like a debounce function when endlessly sliding the brightness scale
      const updateKeyBright = generateRandomString(5)
      this.updateKeyBright = updateKeyBright
      await sleep(350)
      if (updateKeyBright !== this.updateKeyBright) {
        return
      }

      // Don't continue if the new value is the same as before
      if (value === this.cacheBright) {
        return
      }

      // Generate the hex values for the code
      const hexValues = [0x3A, 0x1B, 0x01, 0x02, value]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: generateCodeFromHexValues(hexValues),
      })

      // Govee considers 0% brightness to be off
      if (value === 0) {
        setTimeout(() => {
          this.cacheLightState = 'off'
          if (this.lightService.getCharacteristic(this.hapChar.On).value) {
            this.lightService.updateCharacteristic(this.hapChar.On, false)
            this.accessory.log(`${platformLang.curLight} [${this.cacheLightState}]`)
          }
          this.lightService.updateCharacteristic(this.hapChar.Brightness, this.cacheBright)
        }, 1500)
        return
      }

      // Cache the new state and log if appropriate
      if (this.cacheBright !== value) {
        this.cacheBright = value
        this.accessory.log(`${platformLang.curBright} [${value}%]`)
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.lightService.updateCharacteristic(this.hapChar.Brightness, this.cacheBright)
      })
    }
  }

  async internalColourUpdate() {
    try {
      // This acts like a debounce function when endlessly sliding the colour wheel
      const updateKeyColour = generateRandomString(5)
      this.updateKeyColour = updateKeyColour
      await sleep(300)
      if (updateKeyColour !== this.updateKeyColour) {
        return
      }

      // Don't continue if the new colour is the same as before. Saturation is
      // part of that question: comparing hue alone meant a change of saturation
      // at the same hue looked like no change at all, and nothing was sent.
      // The colour comes from what HomeKit sent, not the characteristics, which
      // still hold the previous colour until both handlers have finished
      const value = this.pendingHue
      const currentSat = this.pendingSat
      if (value === this.cacheHue && currentSat === this.cacheSat) {
        return
      }

      // Calculate RGB values
      const newRGB = hs2rgb(value, currentSat)

      // Generate the hex values for the code
      const hexValues = [0x3A, 0x1B, 0x05, 0x0D, ...newRGB]

      // Send the request to the platform sender function
      await this.platform.sendDeviceUpdate(this.accessory, {
        cmd: 'multiSync',
        value: generateCodeFromHexValues(hexValues),
      })

      // Cache the new state and log if appropriate. Saturation is cached on
      // every send, not only when the hue moved, or a change of saturation at
      // the same hue would be sent once and then look unchanged ever after.
      this.cacheSat = currentSat
      if (this.cacheHue !== value) {
        this.cacheHue = value
        this.accessory.log(`${platformLang.curColour} [rgb ${newRGB.join(' ')}]`)
      }
    } catch (err) {
      this.failUpdate(err, () => {
        this.pendingHue = this.cacheHue
        this.pendingSat = this.cacheSat
        this.lightService.updateCharacteristic(this.hapChar.Hue, this.cacheHue)
      })
    }
  }

  /**
   * The mode a status report says the heater is in, as the third byte of that
   * mode's own message: 01 a heat level, 03 auto, 09 fan only.
   *
   * Some heaters (an H713C, #1440) answer with three messages together: the
   * active mode (0500), the saved heat level (0501) and the saved auto setting
   * (0503). The saved settings are sent whichever mode is in use. An H7131 or
   * H7132 only sends the message of the mode it is in, and no 0500, so this is
   * undefined for those.
   */
  activeModeIn(commands) {
    return commands
      .map(command => base64ToHex(command))
      .findLast(hexString => hexString.startsWith('aa0500'))
      ?.slice(6, 8)
  }

  /**
   * Show the mode the heater reports, by its level on the fan tile, where 0 is
   * auto.
   */
  externalModeUpdate(speed) {
    const newMode = this.speedCodeLabel[speed]
    if (this.cacheMode === newMode) {
      return
    }
    this.cacheMode = newMode
    this.cacheFanState = speed > 0
      ? 'on'
      : 'off'
    this.cacheSpeed = speed
    this.fanService.updateCharacteristic(this.hapChar.On, speed > 0)
    this.fanService.updateCharacteristic(this.hapChar.RotationSpeed, speed)
    this.service.updateCharacteristic(this.hapChar.TargetHeaterCoolerState, 1)
    this.accessory.log(`${platformLang.curMode} [${this.cacheMode}]`)
  }

  externalUpdate(params) {
    const commands = params.commands || []
    const activeMode = this.activeModeIn(commands)

    // Update the active characteristic
    if (params.state && params.state !== this.cacheState) {
      this.cacheState = params.state
      this.service.updateCharacteristic(this.hapChar.Active, this.cacheState === 'on'
        ? 1
        : 0)
      this.accessory.log(`${platformLang.curState} [${this.cacheState}]`)
    }

    // Update the current temperature characteristic
    if (hasProperty(params, 'temperature')) {
      const newTemp = nearestHalf(farToCen(params.temperature / 100))
      if (newTemp !== this.cacheTemp) {
        this.cacheTemp = newTemp
        this.service.updateCharacteristic(this.hapChar.CurrentTemperature, this.cacheTemp)
        this.accessory.log(`${platformLang.curTemp} [${this.cacheTemp}°C]`)
      }
    }

    // Update the target temperature characteristic
    if (hasProperty(params, 'setTemperature')) {
      const newTemp = Math.round(farToCen(params.setTemperature / 100))
      if (newTemp !== this.cacheTarg) {
        this.cacheTarg = newTemp

        // A change in target temperature would suggest the device is in auto mode
        // If incorrect, the code change will pick this up later. There is no need
        // to guess when the report says which mode is active
        if (!activeMode) {
          this.cacheFanState = 'off'
          this.cacheSpeed = 0
          this.cacheMode = 'auto'
        }
        this.service.updateCharacteristic(this.hapChar.HeatingThresholdTemperature, this.cacheTarg)
        this.accessory.log(`${platformLang.curTarg} [${this.cacheTarg}°C]`)
      }
    }

    // Handle OpenAPI workMode
    if (params.workMode) {
      const mode = readWorkMode(this.accessory, params.workMode, this.openApiModes)
      const modeValue = params.workMode.modeValue
      if (mode === 'auto') {
        // Auto/thermostat mode
        if (this.cacheMode !== 'auto') {
          this.cacheMode = 'auto'
          this.cacheFanState = 'off'
          this.accessory.log(`${platformLang.curMode} [auto]`)
        }
        // Many models say 0 here, which is no temperature
        if (modeValue >= 5 && modeValue <= 30 && modeValue !== this.cacheTarg) {
          this.cacheTarg = modeValue
          this.service.updateCharacteristic(this.hapChar.HeatingThresholdTemperature, this.cacheTarg)
          this.accessory.log(`${platformLang.curTarg} [${this.cacheTarg}°C]`)
        }
      } else if (mode) {
        // Speed-based mode
        const newSpeed = this.openApiModeSpeed[mode]
        if (this.cacheSpeed !== newSpeed || this.cacheMode !== this.speedCodeLabel[newSpeed]) {
          this.cacheSpeed = newSpeed
          this.cacheMode = this.speedCodeLabel[newSpeed]
          this.accessory.log(`${platformLang.curMode} [${this.cacheMode}]`)
        }
      }
    }

    // Handle OpenAPI toggles
    if (params.toggles) {
      if (params.toggles.oscillationToggle !== undefined) {
        const newSwing = params.toggles.oscillationToggle ? 'on' : 'off'
        if (this.cacheSwing !== newSwing) {
          this.cacheSwing = newSwing
          this.service.updateCharacteristic(this.hapChar.SwingMode, this.cacheSwing === 'on'
            ? 1
            : 0)
          this.accessory.log(`${platformLang.curSwing} [${this.cacheSwing}]`)
        }
      }
      if (params.toggles.lockToggle !== undefined) {
        const newLock = params.toggles.lockToggle ? 'on' : 'off'
        if (this.cacheLock !== newLock) {
          this.cacheLock = newLock
          this.service.updateCharacteristic(this.hapChar.LockPhysicalControls, this.cacheLock === 'on'
            ? 1
            : 0)
          this.accessory.log(`${platformLang.curLock} [${this.cacheLock}]`)
        }
      }
    }

    // Handle OpenAPI target temperature
    if (params.targetTemperature) {
      const temp = params.targetTemperature.temperature || params.targetTemperature
      if (Number.isFinite(temp) && temp !== this.cacheTarg) {
        this.cacheTarg = temp
        this.cacheMode = 'auto'
        this.service.updateCharacteristic(this.hapChar.HeatingThresholdTemperature, this.cacheTarg)
        this.accessory.log(`${platformLang.curTarg} [${this.cacheTarg}°C]`)
      }
    }

    // Check the status frames for anything else that changed
    commands.forEach((command) => {
      const hexString = base64ToHex(command)
      const hexParts = hexToTwoItems(hexString)

      // Return now if not a device query update code
      if (getTwoItemPosition(hexParts, 1) !== 'aa') {
        return
      }

      const deviceFunction = `${getTwoItemPosition(hexParts, 2)}${getTwoItemPosition(hexParts, 3)}`

      // The saved setting of a mode that is not the active one
      if (activeMode && ['0501', '0503', '0509'].includes(deviceFunction) && deviceFunction !== `05${activeMode}`) {
        return
      }

      switch (deviceFunction) {
        case '1b01': {
          // Night light on/off and brightness
          if (!this.features.light) {
            break
          }
          const newLightState = getTwoItemPosition(hexParts, 4) === '01'
            ? 'on'
            : 'off'
          if (this.cacheLightState !== newLightState) {
            this.cacheLightState = newLightState
            this.lightService.updateCharacteristic(this.hapChar.On, this.cacheLightState === 'on')
            this.accessory.log(`${platformLang.curLight} [${this.cacheLightState}]`)
          }
          const newBrightness = hexToDecimal(getTwoItemPosition(hexParts, 5))
          if (this.cacheBright !== newBrightness) {
            this.cacheBright = newBrightness
            this.lightService.updateCharacteristic(this.hapChar.Brightness, this.cacheBright)
            this.accessory.log(`${platformLang.curBright} [${this.cacheBright}%]`)
          }
          break
        }
        case '1b05': {
          // Night light colour
          if (!this.features.light) {
            break
          }
          const newR = hexToDecimal(getTwoItemPosition(hexParts, 5))
          const newG = hexToDecimal(getTwoItemPosition(hexParts, 6))
          const newB = hexToDecimal(getTwoItemPosition(hexParts, 7))

          const hs = rgb2hs(newR, newG, newB)

          // Check for a colour change. Saturation counts as much as hue, or a
          // change of saturation made in the Govee app is reported back and
          // ignored, leaving the tile showing the old colour.
          if (hs[0] !== this.cacheHue || hs[1] !== this.cacheSat) {
            // Colour is different so update Homebridge with new values
            this.lightService.updateCharacteristic(this.hapChar.Hue, hs[0])
            this.lightService.updateCharacteristic(this.hapChar.Saturation, hs[1]);
            [this.cacheHue, this.cacheSat] = hs;

            // Keep the pending colour in step, so a later change of saturation
            // alone is paired with the hue the light now has
            [this.pendingHue, this.pendingSat] = hs

            // Log the change
            this.accessory.log(`${platformLang.curColour} [rgb ${newR} ${newG} ${newB}]`)
          }
          break
        }
        case '1f00':
        case '1f01': {
          // Swing Mode
          const newSwing = getTwoItemPosition(hexParts, 3) === '01'
            ? 'on'
            : 'off'
          if (this.cacheSwing !== newSwing) {
            this.cacheSwing = newSwing
            this.service.updateCharacteristic(this.hapChar.SwingMode, this.cacheSwing === 'on'
              ? 1
              : 0)
            this.accessory.log(`${platformLang.curSwing} [${this.cacheSwing}]`)
          }

          // Child Lock
          const newLock = getTwoItemPosition(hexParts, 4) === '01'
            ? 'on'
            : 'off'
          if (this.cacheLock !== newLock) {
            this.cacheLock = newLock
            this.service.updateCharacteristic(this.hapChar.LockPhysicalControls, this.cacheLock === 'on'
              ? 1
              : 0)
            this.accessory.log(`${platformLang.curLock} [${this.cacheLock}]`)
          }
          break
        }
        case '0500': // The active mode
          // A heat level (01) has nothing to show here, as the level itself is
          // in the 0501 message
          if (activeMode === '03') {
            this.externalModeUpdate(0)
          } else if (activeMode === '09') {
            this.externalModeUpdate(25)
          } else if (activeMode !== '01') {
            logUnknownData(this.accessory, {
              kind: 'status',
              source: params.source,
              raw: command,
              hex: hexString,
            })
          }
          break
        case '0501': { // Heat level
          const newSpeed = { '01': 50, '02': 75, '03': 100 }[getTwoItemPosition(hexParts, 4)]
          if (newSpeed) {
            this.externalModeUpdate(newSpeed)
          }
          break
        }
        case '0503': // Auto, holding the target temperature
          this.externalModeUpdate(0)
          break
        case '0509': // Fan only
          this.externalModeUpdate(25)
          break
        case '1a00': // Target temperature (thermostat mode off)
        case '1100': // Timer off
        case '1101': // Timer on
        case '1600': // Display mode off
        case '1601': // Display mode on
          // We do not need to do anything for these
          break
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

    // The mode cases above only touch the fan tile when the mode changes, and
    // the power state can change on its own - from the govee app or the
    // heater's buttons. So settle the fan tile once everything is read - unless
    // a level chosen in HomeKit is still waiting to be sent, as the report would
    // put the tile back to the level being changed away from
    if (!this.updateKeySpeed) {
      this.syncFanTile()
    }
  }
}
