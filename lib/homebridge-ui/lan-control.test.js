import { Buffer } from 'node:buffer'
import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import {
  LAN_CONTROL_CMD,
  LAN_CONTROL_OFF_FRAME,
  LAN_CONTROL_ON_FRAME,
} from '../utils/lan-control.js'
import { TARGETS_CACHE_KEY } from '../utils/scene-picker-targets.js'
import {
  createLanControlController,
  parseStoredAwsSession,
  sendAwsPtIotOp,
} from './lan-control.js'

const DEV_A = 'AA:BB:CC:DD:EE:FF:00:01'
const DEV_H2A41 = 'AA:BB:CC:DD:EE:FF:00:41'
const sessionStr = (user = 'user@example.com') => `GA/acc_topic:::tok123:::${user}:::99999:::iot.example.com:::pfxpass:::`

function makeCtrl({ targets, cache = {}, sendPtIotOp, loadIotCert } = {}) {
  const storeMap = new Map(Object.entries(cache))
  if (targets !== undefined) {
    storeMap.set(TARGETS_CACHE_KEY, targets)
  }
  const send = sendPtIotOp || vi.fn(async ({ enable }) => ({
    cmd: LAN_CONTROL_CMD,
    type: 2,
    state: { result: 1 },
    op: {
      command: [
        enable ? LAN_CONTROL_ON_FRAME : LAN_CONTROL_OFF_FRAME,
      ],
    },
  }))
  const cert = loadIotCert || vi.fn(async () => ({ key: 'KEY', cert: 'CERT' }))
  const ctrl = createLanControlController({
    getCacheStore: async () => ({
      getDatumValue: async k => storeMap.get(k),
    }),
    loadIotCert: cert,
    sendPtIotOp: send,
  })
  return { ctrl, send, cert }
}

describe('lan-control UI controller (#1428)', () => {
  it('parses Govee_All_Devices_temp AWS fields only on exact username match', () => {
    expect(parseStoredAwsSession(sessionStr('User@Example.com'), 'User@Example.com')).toEqual({
      accountTopic: 'GA/acc_topic',
      accountId: '99999',
      iotEndpoint: 'iot.example.com',
      iotPass: 'pfxpass',
    })
    expect(parseStoredAwsSession(sessionStr('User@Example.com'), 'user@example.com')).toBeNull()
    expect(parseStoredAwsSession('bad:::parts', 'User@Example.com')).toBeNull()
  })

  it('uses an ephemeral distinct clientId, publishes once, waits for end(true, cb), and ignores stray replies', async () => {
    const created = []
    const client = new EventEmitter()
    let finishEnd
    client.end = vi.fn((_force, cb) => {
      finishEnd = cb
    })
    client.subscribe = vi.fn((topic, cb) => {
      cb(null)
    })
    client.publish = vi.fn((topic, raw, _opts, cb) => {
      cb(null)
      const sent = JSON.parse(raw)
      queueMicrotask(() => {
        // Re-emitting connect must not re-publish
        client.emit('connect')
        // Transactionless stale reply for same device must be ignored
        client.emit('message', 'GA/acc_topic', Buffer.from(JSON.stringify({
          cmd: LAN_CONTROL_CMD,
          device: DEV_A,
          type: 2,
          state: { result: 1 },
          op: {
            command: [LAN_CONTROL_OFF_FRAME],
          },
        })))
        // Matching transaction from a different device must be ignored
        client.emit('message', 'GA/acc_topic', Buffer.from(JSON.stringify({
          cmd: LAN_CONTROL_CMD,
          device: DEV_H2A41,
          type: 2,
          transaction: sent.msg.transaction,
          state: { result: 1 },
          op: {
            command: [LAN_CONTROL_OFF_FRAME],
          },
        })))
        // Matching transaction + device (wrapped in an object msg envelope) settles
        client.emit('message', 'GA/acc_topic', Buffer.from(JSON.stringify({
          msg: {
            cmd: LAN_CONTROL_CMD,
            device: DEV_A,
            type: 2,
            transaction: sent.msg.transaction,
            state: { result: 1 },
            op: {
              command: [LAN_CONTROL_ON_FRAME],
            },
          },
        })))
      })
    })

    let resolved = false
    const pending = sendAwsPtIotOp({
      accountTopic: 'GA/acc_topic',
      accountId: '99999',
      iotEndpoint: 'iot.example.com',
      iotCert: { key: 'K', cert: 'C' },
      caCert: Buffer.from('CA'),
      deviceTopic: 'GD/dev_topic',
      deviceId: DEV_A,
      enable: true,
      createClient: (opts) => {
        created.push(opts)
        queueMicrotask(() => client.emit('connect'))
        return client
      },
    }).then((res) => {
      resolved = true
      return res
    })

    // Wait until client.end(true, cb) is invoked, verifying the promise stays
    // pending until teardown completes
    await vi.waitFor(() => {
      expect(client.end).toHaveBeenCalledTimes(1)
    })
    expect(resolved).toBe(false)
    finishEnd()
    const reply = await pending

    expect(created[0].clientId).toMatch(/^AP\/99999\/ui_[0-9a-f]{12}$/)
    expect(created[0]).toMatchObject({
      autoResubscribe: false,
      offlineQueueing: false,
    })
    expect(client.subscribe).toHaveBeenCalledTimes(1)
    expect(client.subscribe.mock.calls[0][0]).toBe('GA/acc_topic')
    expect(client.publish).toHaveBeenCalledTimes(1)
    expect(client.publish.mock.calls[0][0]).toBe('GD/dev_topic')
    expect(reply.op.command).toEqual([LAN_CONTROL_ON_FRAME])
    expect(client.end).toHaveBeenCalledWith(true, expect.any(Function))
  })

  it('rejects promptly if AWS closes before a reply arrives', async () => {
    const client = new EventEmitter()
    client.end = vi.fn((_force, cb) => cb?.())
    await expect(sendAwsPtIotOp({
      accountTopic: 'GA/acc_topic',
      accountId: '99999',
      iotEndpoint: 'iot.example.com',
      iotCert: { key: 'K', cert: 'C' },
      caCert: Buffer.from('CA'),
      deviceTopic: 'GD/dev_topic',
      deviceId: DEV_A,
      enable: true,
      createClient: () => {
        queueMicrotask(() => client.emit('close'))
        return client
      },
    })).rejects.toThrow('AWS connection closed before a reply was received.')
  })

  it('enforces RGB-light, AWS, lanDisable, and in-flight guards and classifies all outcomes', async () => {
    const baseTargets = {
      username: 'user@example.com',
      lanDisable: false,
      lights: [
        {
          deviceId: DEV_A,
          name: 'Prism',
          model: 'R707A',
          useAwsControl: true,
          awsTopic: 'GD/dev_a',
        },
        {
          deviceId: DEV_H2A41,
          name: 'TV Backlight 3',
          model: 'H2A41',
          useAwsControl: true,
          awsTopic: 'GD/dev_b',
        },
        {
          deviceId: 'AA:BB:CC:DD:EE:FF:00:02',
          name: 'No AWS',
          model: 'H607C',
          useAwsControl: false,
          awsTopic: '',
        },
      ],
    }

    // Turn ON and Turn OFF succeed on R707A
    const { ctrl, send } = makeCtrl({
      targets: baseTargets,
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
    })
    await expect(ctrl.toggleLanControl({ deviceId: DEV_A, enable: true })).resolves.toMatchObject({ outcome: 'enabled', enabled: true })
    await expect(ctrl.toggleLanControl({ deviceId: DEV_A, enable: false })).resolves.toMatchObject({ outcome: 'disabled', enabled: false })
    expect(send).toHaveBeenCalledTimes(2)

    // Validation guards: missing enable, non-RGB/unknown device, missing AWS
    await expect(ctrl.toggleLanControl({ deviceId: DEV_A })).rejects.toMatchObject({ status: 400 })
    await expect(ctrl.toggleLanControl({ deviceId: '11:22:33:44:55:66:77:88', enable: true })).rejects.toMatchObject({ status: 400 })
    await expect(ctrl.toggleLanControl({ deviceId: 'AA:BB:CC:DD:EE:FF:00:02', enable: true })).rejects.toMatchObject({ status: 400 })

    // H2A41 echoing OFF when ON was requested -> firmware_disallowed
    const fwEnv = makeCtrl({
      targets: baseTargets,
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      sendPtIotOp: vi.fn(async () => ({
        cmd: LAN_CONTROL_CMD,
        type: 2,
        state: { result: 1 },
        op: {
          command: [LAN_CONTROL_OFF_FRAME],
        },
      })),
    })
    await expect(fwEnv.ctrl.toggleLanControl({ deviceId: DEV_H2A41, enable: true })).resolves.toMatchObject({
      outcome: 'firmware_disallowed',
      enabled: false,
    })

    // Timeout returns clean timeout outcome
    const toEnv = makeCtrl({
      targets: baseTargets,
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      sendPtIotOp: vi.fn(async () => null),
    })
    await expect(toEnv.ctrl.toggleLanControl({ deviceId: DEV_A, enable: true })).resolves.toMatchObject({
      outcome: 'timeout',
      enabled: null,
    })

    // lanDisable blocks enabling LAN but still allows turning LAN off
    const disEnv = makeCtrl({
      targets: { ...baseTargets, lanDisable: true },
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
    })
    await expect(disEnv.ctrl.toggleLanControl({ deviceId: DEV_A, enable: true })).rejects.toMatchObject({ status: 400 })
    await expect(disEnv.ctrl.toggleLanControl({ deviceId: DEV_A, enable: false })).resolves.toMatchObject({ outcome: 'disabled' })

    // Overlapping toggle (same device OR another device) returns 409 so never
    // more than one extra AWS connection is open at a time
    let release
    const slowEnv = makeCtrl({
      targets: baseTargets,
      cache: {
        Govee_All_Devices_temp: sessionStr(),
      },
      sendPtIotOp: vi.fn(() => new Promise((resolve) => {
        release = () => resolve({
          cmd: LAN_CONTROL_CMD,
          type: 2,
          state: { result: 1 },
          op: {
            command: [LAN_CONTROL_ON_FRAME],
          },
        })
      })),
    })
    const first = slowEnv.ctrl.toggleLanControl({ deviceId: DEV_A, enable: true })
    await Promise.resolve()
    await expect(slowEnv.ctrl.toggleLanControl({ deviceId: DEV_A, enable: true })).rejects.toMatchObject({ status: 409 })
    await expect(slowEnv.ctrl.toggleLanControl({ deviceId: DEV_H2A41, enable: true })).rejects.toMatchObject({ status: 409 })
    release()
    await expect(first).resolves.toMatchObject({ outcome: 'enabled' })
  })
})
