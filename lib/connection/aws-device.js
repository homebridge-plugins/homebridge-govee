import process from 'node:process'

import { device } from 'aws-iot-device-sdk'

/**
 * Makes an AWS IoT connection without the `DEP0187` warning in the log.
 *
 * The library calls `existsSync(undefined)` for each certificate that is not a file on disk, and Node warns about that.
 * It all happens before `device()` returns, so the warnings are only off for that moment.
 */
export function iotDevice(options) {
  const { noDeprecation } = process
  process.noDeprecation = true
  try {
    return device(options)
  } finally {
    process.noDeprecation = noDeprecation
  }
}
