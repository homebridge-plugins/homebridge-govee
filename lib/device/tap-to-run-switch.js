import { parseError } from '../utils/functions.js'
import platformLang from '../utils/lang-en.js'

const DEFAULT_RESET_DELAY_MS = 1000

/**
 * A bridged momentary HomeKit Switch accessory representing one user-created
 * Govee Tap-to-Run (#1409). Turning the switch on dispatches the Tap-to-Run's
 * pre-compiled `ptReal` commands to every reachable target light in parallel
 * over LAN/AWS and then flips the switch back off.
 */
export default class {
  constructor(platform, accessory, { resolveTarget, resetDelayMs = DEFAULT_RESET_DELAY_MS } = {}) {
    this.hapChar = platform.api.hap.Characteristic
    this.hapErr = platform.api.hap.HapStatusError
    this.hapServ = platform.api.hap.Service
    this.platform = platform
    this.accessory = accessory
    this.resolveTarget = resolveTarget
    this.resetDelayMs = resetDelayMs
    this.resetTimer = null
    this.disposed = false
    this.operationId = 0
    this.inFlight = false

    this.actions = Array.isArray(accessory.context.tapToRunActions)
      ? accessory.context.tapToRunActions
      : []

    this.service = this.accessory.getService(this.hapServ.Switch)
      || this.accessory.addService(this.hapServ.Switch, accessory.displayName)
    this.service.updateCharacteristic(this.hapChar.Name, accessory.displayName)

    this.service.updateCharacteristic(this.hapChar.On, false)
    this.service
      .getCharacteristic(this.hapChar.On)
      .onSet(async value => this.internalStateUpdate(value))

    const opts = JSON.stringify({ targets: this.actions.length })
    platform.log('[%s] %s %s.', accessory.displayName, platformLang.devInitOpts, opts)
  }

  dispose() {
    this.disposed = true
    this.operationId += 1
    if (this.resetTimer) {
      clearTimeout(this.resetTimer)
      this.resetTimer = null
    }
  }

  scheduleReset(delayMs = this.resetDelayMs) {
    if (this.disposed) {
      return
    }
    if (this.resetTimer) {
      clearTimeout(this.resetTimer)
    }
    this.resetTimer = setTimeout(() => {
      this.resetTimer = null
      if (!this.disposed) {
        this.service.updateCharacteristic(this.hapChar.On, false)
      }
    }, delayMs)
    this.resetTimer.unref?.()
  }

  async internalStateUpdate(value) {
    if (!value) {
      this.operationId += 1
      if (this.resetTimer) {
        clearTimeout(this.resetTimer)
        this.resetTimer = null
      }
      return
    }

    if (this.disposed) {
      return
    }
    if (this.inFlight) {
      this.scheduleReset()
      return
    }

    if (this.resetTimer) {
      clearTimeout(this.resetTimer)
      this.resetTimer = null
    }

    const targets = []
    this.actions.forEach((action) => {
      const target = this.resolveTarget?.(action.deviceId)
      if (target && (target.context?.useLanControl || target.context?.useAwsControl)) {
        targets.push({ target, ptReal: action.ptReal })
      } else {
        this.accessory.logDebug?.(`skipping unreachable Tap-to-Run target [${action.deviceId}]`)
      }
    })

    if (targets.length === 0) {
      this.accessory.logWarn(`${platformLang.devNotUpdated} no reachable LAN/AWS target lights are available`)
      this.scheduleReset()
      throw new this.hapErr(-70402)
    }

    const opId = ++this.operationId
    this.inFlight = true
    let results
    try {
      results = await Promise.allSettled(targets.map(({ target, ptReal }) => (
        this.platform.sendDeviceUpdate(target, {
          cmd: 'rgbScene',
          value: [ptReal],
        })
      )))
    } finally {
      this.inFlight = false
    }

    let succeeded = 0
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        succeeded += 1
      } else {
        const targetName = targets[index].target.displayName || targets[index].target.context?.gvDeviceId || 'target'
        this.accessory.logWarn(`${platformLang.devNotUpdated} [${targetName}] ${parseError(result.reason)}`)
      }
    })

    if (!this.disposed) {
      // If Off ran while this send was in flight, schedule an immediate 0ms
      // reset so HAP's late commit of the older On write cannot leave the tile On
      this.scheduleReset(this.operationId === opId
        ? this.resetDelayMs
        : 0)
    }
    if (succeeded === 0) {
      throw new this.hapErr(-70402)
    }

    this.accessory.log(`${platformLang.curScene} [${this.accessory.displayName}]`)
  }
}
