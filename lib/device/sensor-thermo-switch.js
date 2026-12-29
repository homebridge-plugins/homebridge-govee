import platformConsts from '../utils/constants.js'
import { getDeviceCapabilities } from '../utils/device-capabilities.js'
import {
  cenToFar,
  generateRandomString,
  hasProperty,
  parseError,
} from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import GoveeDevice from './base.js'

export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)

    // Set up variables from the platform
    this.httpTimeout = platform.config.bleRefreshTime * 4.5 * 1000
    // Set up custom variables for this device type
    const deviceConf = platform.deviceConf[accessory.context.gvDeviceId]
    this.lowBattThreshold = deviceConf && deviceConf.lowBattThreshold
      ? Math.min(deviceConf.lowBattThreshold, 100)
      : platformConsts.defaultValues.lowBattThreshold

    // Remove temperature sensor service if it exists
    if (this.accessory.getService(this.hapServ.TemperatureSensor)) {
      this.accessory.removeService(this.accessory.getService(this.hapServ.TemperatureSensor))
    }

    // Add the thermostat service if it doesn't already exist
    this.thermoService = this.accessory.getService(this.hapServ.Thermostat)
      || this.accessory.addService(this.hapServ.Thermostat)

    // The whole point of this handler is to lead with the temperature. Without
    // saying which service leads, the Home app picks one of the three for the
    // tile and lands on humidity - so an owner sees a percentage and has to
    // open the accessory to find the temperature they turned this on for.
    // The plain thermo handler next door has always said so; this one never
    // did (#1354)
    this.thermoService.setPrimaryService(true)

    // Add the battery service if it doesn't already exist
    this.battService = this.accessory.getService(this.hapServ.Battery)
      || this.accessory.addService(this.hapServ.Battery)
    this.cacheBatt = this.battService.getCharacteristic(this.hapChar.BatteryLevel).value

    // Add the humidity service if it doesn't already exist, unless this model
    // has no humidity sensor, when any old one is removed (#1423)
    if (getDeviceCapabilities(accessory.context.gvModel).reportsHumidity) {
      this.humiService = this.getOrAddService(this.hapServ.HumiditySensor)
      this.cacheHumi = this.humiService.getCharacteristic(this.hapChar.CurrentRelativeHumidity).value
    } else {
      this.removeServiceIfPresent(this.hapServ.HumiditySensor)
    }

    // Set up thermostat characteristics
    this.cacheTemp = this.thermoService.getCharacteristic(this.hapChar.CurrentTemperature).value || 20

    // Configure thermostat to be read-only (sensor only)
    this.thermoService.getCharacteristic(this.hapChar.TargetTemperature)
      .updateValue(this.cacheTemp)
      .onGet(() => {
        return this.cacheTemp
      })

    // Set heating/cooling state to OFF (0)
    this.thermoService.getCharacteristic(this.hapChar.CurrentHeatingCoolingState)
      .updateValue(0) // 0 = OFF
      .setProps({
        validValues: [0], // Only allow OFF state
      })

    this.thermoService.getCharacteristic(this.hapChar.TargetHeatingCoolingState)
      .updateValue(0) // 0 = OFF
      .setProps({
        validValues: [0], // Only allow OFF state
      })

    // Set temperature display units to Celsius (0)
    this.thermoService.getCharacteristic(this.hapChar.TemperatureDisplayUnits)
      .updateValue(0)

    this.updateCache()

    // Pass the accessory to Fakegato to set up with Eve
    this.accessory.eveService = new platform.eveService('custom', this.accessory, {
      log: () => {},
    })

    // Output the customised options to the log
    const opts = JSON.stringify({
      lowBattThreshold: this.lowBattThreshold,
      showExtraSwitch: true,
    })
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  async externalUpdate(params) {
    // Check to see if the provided online status is different from the cache value
    if (hasProperty(params, 'online') && this.cacheOnline !== params.online) {
      this.cacheOnline = params.online
      this.platform.updateAccessoryStatus(this.accessory, this.cacheOnline)
    }

    if (params.source === 'BLE') {
      // If we have a BLE update then we should ignore HTTP updates for the next 4 BLE refresh cycles
      // Since BLE will be more accurate and may not have updated with the cloud yet
      // Generate a random key
      const bleKey = generateRandomString(5)
      this.bleKey = bleKey
      setTimeout(() => {
        if (this.bleKey === bleKey) {
          this.bleKey = false
        }
      }, this.httpTimeout)
    }
    if (params.source === 'HTTP' && this.bleKey) {
      return
    }

    this.updateBattery(params.battery)

    // The correction values only come from the Govee account login. With just an
    // API key there are none, and adding nothing to a reading made it unusable
    const offTemp = this.accessory.context.offTemp || 0
    const offHumi = this.accessory.context.offHumi || 0

    // Check to see if the provided temperature is different from the cached state
    if (hasProperty(params, 'temperature')) {
      let newTemp = Number.parseInt(params.temperature + offTemp, 10)
      newTemp /= 100
      if (Number.isFinite(newTemp) && newTemp !== this.cacheTemp) {
        // Temperature is different so update Homebridge with new values
        this.cacheTemp = newTemp
        this.thermoService.updateCharacteristic(this.hapChar.CurrentTemperature, this.cacheTemp)
        this.thermoService.updateCharacteristic(this.hapChar.TargetTemperature, this.cacheTemp)
        this.accessory.eveService.addEntry({ temp: this.cacheTemp })

        // Log the change
        this.accessory.log(`${platformLang.curTemp} [${this.cacheTemp}°C / ${cenToFar(this.cacheTemp)}°F]`)

        // Update the cache file with the new temperature
        this.updateCache()
      }
    }

    // Check to see if the provided humidity is different from the cached state
    if (this.humiService && hasProperty(params, 'humidity')) {
      let newHumi = Number.parseInt(params.humidity + offHumi, 10)
      newHumi /= 100
      newHumi = Math.max(Math.min(newHumi, 100), 0)
      if (Number.isFinite(newHumi) && newHumi !== this.cacheHumi) {
        // Humidity is different so update Homebridge with new values
        this.cacheHumi = newHumi
        this.humiService.updateCharacteristic(this.hapChar.CurrentRelativeHumidity, this.cacheHumi)
        this.accessory.eveService.addEntry({ humidity: this.cacheHumi })

        // Log the change
        this.accessory.log(`${platformLang.curHumi} [${this.cacheHumi}%]`)
      }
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
