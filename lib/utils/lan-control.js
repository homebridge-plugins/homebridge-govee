import { Buffer } from 'node:buffer'

export const LAN_CONTROL_CMD = 'ptIotOp'
export const LAN_CONTROL_ON_FRAME = '4wEB4w==' // e3 01 01 e3
export const LAN_CONTROL_OFF_FRAME = '4wEA4g==' // e3 01 00 e2
export const LAN_SETTLE_DELAY_MS = 3500

const BASE64_REGEX = /^[A-Z0-9+/]+={0,2}$/i

/**
 * Builds the AWS IoT `ptIotOp` payload that turns LAN Control on or off on
 * Govee Wi-Fi lights (#1428).
 *
 * @param {object} opts command parameters
 * @param {boolean} opts.enable true to turn LAN Control on, false to turn it off
 * @param {string} opts.transaction unique `v_...` transaction id
 * @param {string} opts.accountTopic AWS `GA/...` reply topic
 * @returns {object} AWS MQTT JSON payload
 */
export function buildLanControlPayload({ enable, transaction, accountTopic }) {
  return {
    msg: {
      cmd: LAN_CONTROL_CMD,
      cmdVersion: 0,
      data: {
        command: [
          enable ? LAN_CONTROL_ON_FRAME : LAN_CONTROL_OFF_FRAME,
        ],
      },
      transaction,
      type: 1,
      accountTopic,
    },
  }
}

/**
 * Strictly parses a device's `ptIotOp` reply for the 4-byte `e3 01 <00|01> <xor>`
 * LAN Control state frame. Anything else (including `type: -1`, `result: 0`,
 * bad checksums, or other opcodes) is treated as unsupported.
 *
 * @param {object} payload parsed AWS IoT reply message
 * @returns {{ status: 'ok', enabled: boolean } | { status: 'unsupported' }} parsed LAN state
 */
export function parseLanControlState(payload) {
  if (!payload || payload.cmd !== LAN_CONTROL_CMD) {
    return { status: 'unsupported' }
  }
  if (payload.type === -1 || payload.state?.result === 0) {
    return { status: 'unsupported' }
  }
  const commands = Array.isArray(payload.op?.command)
    ? payload.op.command
    : []
  for (const frame of commands) {
    if (typeof frame !== 'string') {
      continue
    }
    const trimmed = frame.trim()
    if (!trimmed || !BASE64_REGEX.test(trimmed)) {
      continue
    }
    const buf = Buffer.from(trimmed, 'base64')
    if (
      buf.length === 4
      && buf[0] === 0xE3
      && buf[1] === 0x01
      && (buf[2] === 0x00 || buf[2] === 0x01)
      && buf[3] === (buf[0] ^ buf[1] ^ buf[2])
    ) {
      return {
        status: 'ok',
        enabled: buf[2] === 0x01,
      }
    }
  }
  return { status: 'unsupported' }
}

/**
 * Maps a `ptIotOp` reply and the requested state into a user-facing outcome
 * for the Homebridge Custom UI.
 *
 * @param {object} payload parsed AWS IoT reply message
 * @param {boolean} requestedEnable true if the user clicked Turn On, false for Turn Off
 * @returns {{ outcome: string, enabled: boolean | null, message: string }} classified outcome
 */
export function classifyLanControlOutcome(payload, requestedEnable) {
  const parsed = parseLanControlState(payload)
  if (parsed.status !== 'ok') {
    return {
      outcome: 'unsupported',
      enabled: null,
      message: 'LAN Control toggle is not supported by this device.',
    }
  }
  if (parsed.enabled) {
    if (!requestedEnable) {
      return {
        outcome: 'disable_failed',
        enabled: true,
        message: 'Device reported LAN Control is still on.',
      }
    }
    return {
      outcome: 'enabled',
      enabled: true,
      message: 'LAN Control is on. Homebridge will scan for this light in a few seconds.',
    }
  }
  if (requestedEnable) {
    return {
      outcome: 'firmware_disallowed',
      enabled: false,
      message: 'This device\'s firmware doesn\'t allow LAN Control.',
    }
  }
  return {
    outcome: 'disabled',
    enabled: false,
    message: 'LAN Control is off.',
  }
}
