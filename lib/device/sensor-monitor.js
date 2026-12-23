import {
  base64ToHex,
  cenToFar,
  getTwoItemPosition,
  hasProperty,
  hexToDecimal,
  hexToTwoItems,
  parseError,
} from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import GoveeDevice from './base.js'

// HomeKit's air quality rating for a PM2.5 reading: each rating covers
// readings below the limit in µg/m³. 35, 75 and 115 are the limits of the
// green, blue and yellow lights in the Govee manual; the limit of 12 is the
// plugin's own, to give HomeKit its fifth rating.
// Source: GoveeLife Smart Air Quality Monitor H5106 User Manual, "Indicator
// Status" table, page 04 - green 0≤PM2.5<35µg/m³, blue 35≤PM2.5<75µg/m³,
// yellow 75≤PM2.5<115µg/m³, red 115µg/m³≤PM2.5
// https://m.media-amazon.com/images/I/C1keT0RvEiL.pdf
const AIR_QUALITY_BANDS = [
  { below: 12, value: 1, label: 'excellent' },
  { below: 35, value: 2, label: 'good' },
  { below: 75, value: 3, label: 'fair' },
  { below: 115, value: 4, label: 'inferior' },
  { below: Infinity, value: 5, label: 'poor' },
]

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)

    // Add the temperature service if it doesn't already exist
    this.tempService = this.accessory.getService(this.hapServ.TemperatureSensor)
      || this.accessory.addService(this.hapServ.TemperatureSensor)
    // Mark it as the primary service so the HomeKit tile shows the temperature
    this.tempService.setPrimaryService(true)
    this.cacheTemp = this.tempService.getCharacteristic(this.hapChar.CurrentTemperature).value
    this.updateCache()

    // The H5106 runs on USB power and has no battery at all (#1296).
    // v11.39.0 wrongly gave it a battery tile, and with no reading ever
    // arriving its empty 0% surfaced in the home app as a permanent Battery
    // Low - so remove the service from any accessory that already carries
    // it, and never add one again
    const battService = this.accessory.getService(this.hapServ.Battery)
    if (battService) {
      this.accessory.removeService(battService)
    }

    // Add the humidity service if it doesn't already exist
    this.humiService = this.accessory.getService(this.hapServ.HumiditySensor)
      || this.accessory.addService(this.hapServ.HumiditySensor)
    this.cacheHumi = this.humiService.getCharacteristic(this.hapChar.CurrentRelativeHumidity).value

    // Add the air quality service if it doesn't already exist
    this.airService = this.accessory.getService(this.hapServ.AirQualitySensor)

    if (!this.airService) {
      this.airService = this.accessory.addService(this.hapServ.AirQualitySensor)
      this.airService.addCharacteristic(this.hapChar.PM2_5Density)
    }
    this.cacheAir = this.airService.getCharacteristic(this.hapChar.PM2_5Density).value

    // Pass the accessory to Fakegato to set up with Eve
    this.accessory.eveService = new platform.eveService('custom', this.accessory, {
      log: () => {},
    })

    // Output the customised options to the log
    const opts = JSON.stringify({})
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  async externalUpdate(params) {
    // The calibration offsets only come from the HTTP device list, which needs
    // the owner's Govee username and password. With just an OpenAPI key they
    // are undefined, and `reading + undefined` is NaN - so every reading was
    // silently dropped and the tiles sat at 0°C / 0%
    const offTemp = this.accessory.context.offTemp || 0
    const offHumi = this.accessory.context.offHumi || 0

    // Readings can also arrive from the HTTP device list (#1322), for accounts
    // where the AWS channel never delivers for this model. The fields use the
    // same semantics as the thermo-hygrometer sensors: hundredths of a degree
    // and hundredths of a percent
    if (hasProperty(params, 'temperature')) {
      let newTemp = Number.parseInt(params.temperature + offTemp, 10)
      newTemp /= 100
      if (Number.isFinite(newTemp) && newTemp !== this.cacheTemp) {
        this.cacheTemp = newTemp
        this.tempService.updateCharacteristic(this.hapChar.CurrentTemperature, this.cacheTemp)
        this.accessory.eveService.addEntry({ temp: this.cacheTemp })

        // Log the change
        this.accessory.log(`${platformLang.curTemp} [${this.cacheTemp}°C / ${cenToFar(this.cacheTemp)}°F]`)

        // Update the cache file with the new temperature
        this.updateCache()
      }
    }
    if (hasProperty(params, 'humidity')) {
      let newHumi = Number.parseInt(params.humidity + offHumi, 10)
      newHumi /= 100
      newHumi = Math.max(Math.min(newHumi, 100), 0)
      if (Number.isFinite(newHumi) && newHumi !== this.cacheHumi) {
        this.cacheHumi = newHumi
        this.humiService.updateCharacteristic(this.hapChar.CurrentRelativeHumidity, this.cacheHumi)
        this.accessory.eveService.addEntry({ humidity: this.cacheHumi })

        // Log the change
        this.accessory.log(`${platformLang.curHumi} [${this.cacheHumi}%]`)
      }
    }

    // The OpenAPI sends the PM2.5 reading as `airQuality`, in µg/m³ - the same
    // figure the monitor's screen and the Govee app show
    if (hasProperty(params, 'pm25')) {
      const pm25 = Number(params.pm25)
      if (Number.isFinite(pm25) && pm25 >= 0) {
        this.updateAirQuality(pm25)
      }
    }

    // Check the status frames for anything else that changed
    (params.commands || []).forEach((command) => {
      const hexString = base64ToHex(command)
      const hexParts = hexToTwoItems(hexString)

      const deviceFunction = `${getTwoItemPosition(hexParts, 1)}${getTwoItemPosition(hexParts, 2)}`

      switch (deviceFunction) {
        case '0000':
        case '0003':
        case '0100':
        case '0101':
        case '0102':
        case '0103':
        case '331a':
        case '3315':
        case 'aa0d':
        case 'aa0e':
          break
        default: {
          if (hexParts.length < 20) {
            break
          }
          const tempInCen = Math.round((hexToDecimal(`0x${deviceFunction}`) + (offTemp / 100)) / 10) / 10

          // A frame whose leading bytes decode outside any plausible room
          // reading is not a status report at all - the `33 18` command ack
          // landed here and became 130.8°C (#1296). Skip the whole frame:
          // its other byte positions are not readings either
          if (tempInCen < -30 || tempInCen > 80) {
            break
          }

          // Check to see if the provided temperature is different from the cached state
          if (tempInCen !== this.cacheTemp) {
            // Temperature is different so update Homebridge with new values
            this.cacheTemp = tempInCen
            this.tempService.updateCharacteristic(this.hapChar.CurrentTemperature, this.cacheTemp)
            this.accessory.eveService.addEntry({ temp: this.cacheTemp })

            // Log the change
            this.accessory.log(`${platformLang.curTemp} [${this.cacheTemp}°C / ${cenToFar(tempInCen)}°F]`)

            // Update the cache file with the new temperature
            this.updateCache()
          }

          // Check to see if the provided humidity is different from the cached state
          const humiHex = `${getTwoItemPosition(hexParts, 10)}${getTwoItemPosition(hexParts, 11)}`
          const humiDec = Math.round(`0x${humiHex}` / 100) + (offHumi / 100)
          if (humiDec !== this.cacheHumi) {
            // Humidity is different so update Homebridge with new values
            this.cacheHumi = humiDec
            this.humiService.updateCharacteristic(this.hapChar.CurrentRelativeHumidity, this.cacheHumi)
            this.accessory.eveService.addEntry({ humidity: this.cacheHumi })

            // Log the change
            this.accessory.log(`${platformLang.curHumi} [${this.cacheHumi}%]`)
          }

          // Check air quality reading
          const qualHex = `${getTwoItemPosition(hexParts, 19)}${getTwoItemPosition(hexParts, 20)}`
          this.updateAirQuality(hexToDecimal(`0x${qualHex}`))
          break
        }
      }
    })
  }

  /**
   * Show a PM2.5 reading, and the HomeKit air quality rating that goes with it.
   *
   * PM2.5 has a range of 0-1000µg/m³ and HomeKit's rating runs from 1 to 5.
   * The Govee manual colours the monitor's light green under 35µg/m³, blue
   * from 35, yellow from 75 and red from 115 - so those three limits are
   * Govee's, and a limit itself belongs to the higher band. The split of the
   * green range at 12 into excellent and good is the plugin's own, as HomeKit
   * has five ratings to the manual's four colours
   *
   * @param {number} reading - The reading in µg/m³
   */
  updateAirQuality(reading) {
    // HomeKit allows no more than 1000µg/m³
    const pm25 = Math.min(reading, 1000)
    if (pm25 !== this.cacheAir) {
      this.cacheAir = pm25
      this.airService.updateCharacteristic(this.hapChar.PM2_5Density, this.cacheAir)
      this.accessory.log(`${platformLang.curPM25} [${pm25}µg/m³]`)
    }

    const band = AIR_QUALITY_BANDS.find(entry => pm25 < entry.below)
    if (this.cacheAirQual !== band.label) {
      this.cacheAirQual = band.label
      this.airService.updateCharacteristic(this.hapChar.AirQuality, band.value)
      this.accessory.log(`${platformLang.curAirQual} [${band.label}]`)
    }
  }

  async updateCache() {
    // Don't continue if the storage client hasn't initialised properly
    if (!this.platform.storageClientData) {
      return
    }

    // Attempt to save the new temperature to the cache
    try {
      await this.platform.storageData.setItem(
        `${this.accessory.context.gvDeviceId}_temp`,
        this.cacheTemp,
      )
    } catch (err) {
      this.accessory.logWarn(`${platformLang.storageWriteErr} ${parseError(err)}`)
    }
  }
}
