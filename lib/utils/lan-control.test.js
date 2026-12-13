import { describe, expect, it } from 'vitest'

import {
  buildLanControlPayload,
  classifyLanControlOutcome,
  LAN_CONTROL_CMD,
  LAN_CONTROL_OFF_FRAME,
  LAN_CONTROL_ON_FRAME,
  parseLanControlState,
} from './lan-control.js'

describe('lan-control protocol helpers (#1428)', () => {
  it('builds valid ptIotOp ON and OFF payloads', () => {
    expect(buildLanControlPayload({
      enable: true,
      transaction: 'v_123',
      accountTopic: 'GA/acc',
    })).toEqual({
      msg: {
        cmd: LAN_CONTROL_CMD,
        cmdVersion: 0,
        data: {
          command: [LAN_CONTROL_ON_FRAME],
        },
        transaction: 'v_123',
        type: 1,
        accountTopic: 'GA/acc',
      },
    })

    expect(buildLanControlPayload({
      enable: false,
      transaction: 'v_124',
      accountTopic: 'GA/acc',
    }).msg.data.command).toEqual([LAN_CONTROL_OFF_FRAME])
  })

  it('strictly parses valid e3 01 frames and rejects anything else as unsupported', () => {
    expect(parseLanControlState({
      cmd: LAN_CONTROL_CMD,
      type: 2,
      state: { result: 1 },
      op: {
        command: [LAN_CONTROL_ON_FRAME],
      },
    })).toEqual({ status: 'ok', enabled: true })

    expect(parseLanControlState({
      cmd: LAN_CONTROL_CMD,
      type: 2,
      state: { result: 1 },
      op: {
        command: [LAN_CONTROL_OFF_FRAME],
      },
    })).toEqual({ status: 'ok', enabled: false })

    // Reject type -1, result 0, wrong opcode, bad checksum, wrong length, wrong cmd
    const badReplies = [
      null,
      {
        cmd: 'status',
        op: {
          command: [LAN_CONTROL_ON_FRAME],
        },
      },
      {
        cmd: LAN_CONTROL_CMD,
        type: -1,
        state: { result: 0 },
        op: {},
      },
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 0 },
        op: {
          command: [LAN_CONTROL_ON_FRAME],
        },
      },
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: { command: [] },
      },
      // e3 02 01 e0 (different sub-opcode)
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: {
          command: ['4wIB4A=='],
        },
      },
      // e3 01 01 00 (bad XOR checksum)
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: {
          command: ['4wEBAA=='],
        },
      },
      // e3 01 02 e0 (invalid state byte 0x02)
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: {
          command: ['4wEC4A=='],
        },
      },
      // standard 20-byte status frame instead of 4-byte e3 01
      {
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: {
          command: ['qgUVAAAAAAAAAAAAAAAAAAAAALo='],
        },
      },
    ]
    badReplies.forEach((reply) => {
      expect(parseLanControlState(reply)).toEqual({ status: 'unsupported' })
    })
  })

  it('classifies enabled, disabled, H2A41 firmware_disallowed, and unsupported outcomes', () => {
    const replyOn = {
      cmd: LAN_CONTROL_CMD,
      type: 2,
      state: { result: 1 },
      op: {
        command: [LAN_CONTROL_ON_FRAME],
      },
    }
    const replyOff = {
      cmd: LAN_CONTROL_CMD,
      type: 2,
      state: { result: 1 },
      op: {
        command: [LAN_CONTROL_OFF_FRAME],
      },
    }
    const replyBad = {
      cmd: LAN_CONTROL_CMD,
      type: -1,
      state: { result: 0 },
      op: {},
    }

    expect(classifyLanControlOutcome(replyOn, true)).toMatchObject({ outcome: 'enabled', enabled: true })
    expect(classifyLanControlOutcome(replyOn, false)).toMatchObject({ outcome: 'disable_failed', enabled: true })
    expect(classifyLanControlOutcome(replyOff, true)).toMatchObject({ outcome: 'firmware_disallowed', enabled: false })
    expect(classifyLanControlOutcome(replyOff, false)).toMatchObject({ outcome: 'disabled', enabled: false })
    expect(classifyLanControlOutcome(replyBad, true)).toMatchObject({ outcome: 'unsupported', enabled: null })
  })
})
