import { parseError } from './functions.js'
import platformLang from './lang-en.js'

/**
 * Homebridge brings back the saved tiles before this plugin can reach the
 * devices behind them. A tile without any handler accepts a tap and shows the
 * new value, while nothing was sent: a heater then says off and is still on.
 *
 * So until its device is set up, a saved tile answers a tap with an error, which
 * the Home app shows as "No Response".
 */

const REVERT_MS = 2000

// What is held back for each accessory: a characteristic, and the timer that
// puts it back after a refused tap
const heldTiles = new WeakMap()

function clearError(characteristic) {
  // A refused tap leaves the characteristic in error until its next update
  if (characteristic.value !== null && characteristic.value !== undefined) {
    characteristic.updateValue(characteristic.value)
  }
}

/**
 * Refuse taps on this accessory until `releaseTile` is called.
 */
export function holdTile(platform, accessory) {
  const { HapStatusError, Service } = platform.api.hap
  const held = new Map()
  const info = accessory.getService(Service.AccessoryInformation)

  // Homebridge itself handles the one control in the information service
  accessory.services.filter(service => service !== info).forEach((service) => {
    service.characteristics.forEach((characteristic) => {
      if (!characteristic.props?.perms?.includes('pw')) {
        return
      }
      held.set(characteristic, undefined)
      characteristic.onSet(() => {
        platform.log.warn('[%s] %s %s.', accessory.displayName, platformLang.devNotUpdated, platformLang.devNotReady)
        clearTimeout(held.get(characteristic))
        held.set(characteristic, setTimeout(() => {
          held.set(characteristic, undefined)
          clearError(characteristic)
        }, REVERT_MS))
        throw new HapStatusError(-70402)
      })
    })
  })
  heldTiles.set(accessory, held)
}

/**
 * Refuse taps on all these accessories. Never stops the start-up.
 */
export function holdTiles(platform, accessories) {
  accessories.forEach((accessory) => {
    try {
      holdTile(platform, accessory)
    } catch (err) {
      platform.log.debug('[%s] %s.', accessory.displayName, parseError(err))
    }
  })
}

/**
 * Give the accessory back, right before its device gets its own handlers.
 */
export function releaseTile(accessory) {
  heldTiles.get(accessory)?.forEach((timer, characteristic) => {
    characteristic.removeOnSet()
    if (timer) {
      clearTimeout(timer)
      clearError(characteristic)
    }
  })
  heldTiles.delete(accessory)
}
