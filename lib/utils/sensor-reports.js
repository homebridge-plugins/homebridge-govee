/**
 * Works out whether a temperature sensor can still be trusted.
 *
 * A plug shown as a heater or cooler reads a saved temperature. When the sensor
 * runs out of battery that value stays as it was, and a heater went on for ever
 * trying to warm a room that never seemed to get warmer.
 *
 * A temperature that stays the same is no reason to doubt a sensor, as some only
 * report a change. So what Govee says about the sensor counts first, and the
 * time limit is only for when nobody says anything.
 */

// How long a sensor can go without any sign of life. Turning a heater off by
// mistake corrects itself, as the room then cools and the temperature changes
const SENSOR_MAX_AGE_MS = 2 * 60 * 60 * 1000

/**
 * Remember what an update says about the device it came from.
 *
 * @param {Map} reports what is known so far, by device id
 * @param {string} id the device the update is for
 * @param {object} params the update as it was received
 */
export function noteSensorReport(reports, id, params) {
  const report = reports.get(id) || {}
  const now = Date.now()

  if (params.source === 'HTTP') {
    // The record the Govee app itself shows
    if (typeof params.online === 'boolean') {
      report.online = params.online
      report.onlineAt = params.online ? now : report.onlineAt
    }
  } else if (params.source === 'OPENAPI') {
    // Only used without the record above, as it has been wrong for sensors
    // behind a gateway (#1421)
    if (typeof params.state?.online === 'boolean') {
      report.openApiOnline = params.state.online
      report.onlineAt = params.state.online ? now : report.onlineAt
    }
  } else {
    // Anything else was sent by the device itself
    report.heardAt = now
  }

  reports.set(id, report)
}

/**
 * @param {object} [report] what `noteSensorReport` remembered about the sensor
 * @param {number} changedAt when its temperature last changed
 * @param {number} bleRefreshTime how often bluetooth is listened to, in seconds
 * @returns {boolean} whether its last temperature can still be used
 */
export function isSensorLive(report, changedAt, bleRefreshTime) {
  const now = Date.now()
  const heardAt = report?.heardAt || 0

  // Govee's cloud can show a bluetooth sensor as offline while it is heard here
  // just fine, so that counts for the same time as in the sensor's own handler
  if (now - heardAt < Math.min(bleRefreshTime * 4.5 * 1000 || 0, SENSOR_MAX_AGE_MS)) {
    return true
  }

  if ((report?.online ?? report?.openApiOnline) === false) {
    return false
  }

  return now - Math.max(heardAt, report?.onlineAt || 0, changedAt) < SENSOR_MAX_AGE_MS
}
