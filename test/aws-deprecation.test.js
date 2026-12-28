import { spawnSync } from 'node:child_process'
import process from 'node:process'

import { afterEach, describe, expect, it, vi } from 'vitest'

const { device } = vi.hoisted(() => ({
  device: vi.fn(),
}))
vi.mock('aws-iot-device-sdk', () => ({ device }))

const { iotDevice } = await import('../lib/connection/aws-device.js')

// Connects with the real library in a new process, as Node only gives this warning once in each process. The library
// needs a real key and certificate, or it stops before it connects
function errorOutput(create) {
  const script = `
    import { Buffer } from 'node:buffer'
    import forge from 'node-forge'
    import { device } from 'aws-iot-device-sdk'
    import { iotDevice } from './lib/connection/aws-device.js'
    const keys = forge.pki.rsa.generateKeyPair(2048)
    const certificate = forge.pki.createCertificate()
    certificate.publicKey = keys.publicKey
    certificate.sign(keys.privateKey, forge.md.sha256.create())
    const cert = Buffer.from(forge.pki.certificateToPem(certificate))
    const client = ${create}({
      privateKey: Buffer.from(forge.pki.privateKeyToPem(keys.privateKey)),
      clientCert: cert,
      caCert: cert,
      host: 'localhost',
      port: 1,
      enableMetrics: false,
    })
    client.on('error', () => {})
    client.end(true)
    console.log('connected')
  `
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  expect(stdout).toContain('connected')
  return stderr
}

describe('the deprecation warning of the aws library', () => {
  afterEach(() => {
    device.mockReset()
  })

  // Node 22 does not have this warning yet
  it.skipIf(Number.parseInt(process.versions.node) < 24)('is given when the library is used directly', () => {
    expect(errorOutput('device')).toContain('DEP0187')
  })

  it('is not in the log when the plugin connects', () => {
    expect(errorOutput('iotDevice')).not.toContain('DEP0187')
  })

  it('is only off while the connection is made', () => {
    const before = process.noDeprecation
    device.mockImplementation(() => process.noDeprecation)
    expect(iotDevice({})).toBe(true)
    expect(process.noDeprecation).toBe(before)
  })

  it('is on again when the library throws', () => {
    const before = process.noDeprecation
    device.mockImplementation(() => {
      throw new Error('no host')
    })
    expect(() => iotDevice({})).toThrow('no host')
    expect(process.noDeprecation).toBe(before)
  })
})
