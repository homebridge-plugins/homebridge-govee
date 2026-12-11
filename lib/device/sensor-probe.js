import platformConsts from '../utils/constants.js'
import { getDeviceCapabilities } from '../utils/device-capabilities.js'
import { base64ToHex } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'
import { logUnknownData } from '../utils/report-unknown.js'
import GoveeDevice from './base.js'

/**
 * A meat thermometer: one or more probes, each reading its own temperature.
 *
 * The H5191, H5192, H5194, H5196, H5198, H5199 and H5610 send their probe
 * readings in a bluetooth broadcast (#1425). Each gets one temperature tile per
 * probe, added the first time that probe is seen plugged in, and a battery tile
 * for the base unit. The H5198 was once given a single ordinary thermometer
 * tile and it went badly - owners saw one probe out of four, stuck at its
 * starting value (#338) - which is why every probe has its own tile here.
 *
 * The other models have not had their readings worked out yet. A tile showing
 * a number that never changes is worse than no tile, because there is no way to
 * tell it apart from a real reading. So those offer nothing, and instead report
 * what the device sends in the form that can be pasted into an issue.
 */
export default class extends GoveeDevice {
  constructor(platform, accessory) {
    super(platform, accessory)

    this.decodesProbes = getDeviceCapabilities(accessory.context.gvModel).probeBroadcast

    // No meat thermometer measures humidity
    this.removeServiceIfPresent(this.hapServ.HumiditySensor)

    if (!this.decodesProbes) {
      // Clear the tiles a previous version gave this device, which never updated
      this.removeServiceIfPresent(this.hapServ.TemperatureSensor)
      this.removeServiceIfPresent(this.hapServ.Battery)

      this.logInitOptions({})
      this.accessory.log('this thermometer\'s readings are not understood yet, so it has no tiles - the lines below are what is needed to add them')
      return
    }

    const deviceConf = platform.deviceConf[accessory.context.gvDeviceId]
    this.lowBattThreshold = deviceConf && deviceConf.lowBattThreshold
      ? Math.min(deviceConf.lowBattThreshold, 100)
      : platformConsts.defaultValues.lowBattThreshold

    // The single temperature tile a previous version gave this device never
    // updated. It has no subtype, which is what tells it apart from a probe's
    const oldTempService = this.accessory.getServiceById(this.hapServ.TemperatureSensor, undefined)
    if (oldTempService) {
      this.accessory.removeService(oldTempService)
    }

    this.battService = this.getOrAddService(this.hapServ.Battery)
    this.cacheBatt = this.battService.getCharacteristic(this.hapChar.BatteryLevel).value

    // The probe tiles from a previous run, so their readings carry on
    this.probeServices = new Map()
    this.probeTemps = new Map()
    this.accessory.services
      .filter(service => String(service.subtype || '').startsWith('probe'))
      .forEach((service) => {
        const probe = Number(service.subtype.slice(5))
        this.probeServices.set(probe, service)
        this.probeTemps.set(probe, service.getCharacteristic(this.hapChar.CurrentTemperature).value)
      })

    this.logInitOptions({ lowBattThreshold: this.lowBattThreshold })
  }

  externalUpdate(params) {
    if (this.decodesProbes) {
      this.updateBattery(params.battery)
      ;(params.probes || []).forEach(reading => this.updateProbe(reading))
      return
    }

    // The probe readings could arrive as raw commands or as fields on the
    // update itself, and which is not known yet - so both are reported
    ;(params.commands || []).forEach((command) => {
      logUnknownData(this.accessory, {
        kind: 'probe reading',
        source: params.source,
        raw: command,
        hex: base64ToHex(command),
      })
    })

    const fields = Object.keys(params).filter(key => !['commands', 'source'].includes(key))
    if (fields.length > 0) {
      logUnknownData(this.accessory, {
        kind: 'probe update',
        source: params.source,
        raw: JSON.stringify(Object.fromEntries(fields.map(key => [key, params[key]]))),
      })
    }
  }

  /**
   * One probe's reading. A probe gets its tile the first time it is plugged in,
   * so an owner with two probes is not shown six. A tile stays once it is there,
   * since probes come and go during a cook, and it shows as not active while
   * its probe is unplugged or has no reading.
   */
  updateProbe({ probe, connected, tempInC }) {
    if (!Number.isInteger(probe) || probe < 1 || probe > 6) {
      return
    }
    let service = this.probeServices.get(probe)
    if (!connected && !service) {
      return
    }
    if (!service) {
      const name = `Probe ${probe}`
      service = this.accessory.addService(this.hapServ.TemperatureSensor, name, `probe${probe}`)
      service.addCharacteristic(this.hapChar.ConfiguredName)
      service.updateCharacteristic(this.hapChar.ConfiguredName, name)
      this.probeServices.set(probe, service)
    }

    // HomeKit stops a temperature at 100°C unless told otherwise, and a probe
    // in a smoker or an oven goes well past that
    service.getCharacteristic(this.hapChar.CurrentTemperature).setProps({ minValue: -50, maxValue: 300 })
    if (probe === 1) {
      service.setPrimaryService(true)
    }

    const active = connected && Number.isFinite(tempInC)
    service.updateCharacteristic(this.hapChar.StatusActive, active)
    if (!active) {
      return
    }

    const temp = Math.round(tempInC * 10) / 10
    if (temp !== this.probeTemps.get(probe)) {
      this.probeTemps.set(probe, temp)
      service.updateCharacteristic(this.hapChar.CurrentTemperature, temp)
      this.accessory.log(`[Probe ${probe}] ${platformLang.curTemp} [${temp}°C]`)
    }
  }
}
