import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import dns from 'node:dns/promises'
import net, { type AddressInfo, type Socket } from 'node:net'
import test from 'node:test'
import { SessionManager } from '../src/main/connections/manager'
import type { ConnectionConfig } from '../src/shared/types'

function dnsName(value: string): Buffer {
  return Buffer.concat([...value.split('.').map(label => {
    const bytes = Buffer.from(label, 'ascii')
    assert.ok(bytes.length > 0 && bytes.length <= 63)
    return Buffer.concat([Buffer.from([bytes.length]), bytes])
  }), Buffer.from([0])])
}

/** Actual DNS packets and the installed driver exercise the SRV trust boundary.
 * No driver, resolver, TLS check or socket connector is replaced by a mock. */
test('MongoDB driver rejects malicious SRV DNS records before opening any target socket', { timeout: 15_000 }, async () => {
  const previousServers = dns.getServers()
  const resolver = dgram.createSocket('udp4')
  const sockets = new Set<Socket>()
  let connections = 0
  const trap = net.createServer(socket => {
    connections++
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    socket.destroy()
  })
  const manager = new SessionManager()
  const fixtureErrors: Error[] = []
  const questions: Array<{ name: string; type: number }> = []
  let target = ''
  let targetPort = 0
  resolver.on('message', (request, remote) => {
    try {
      assert.ok(request.length >= 17 && request.length <= 512)
      assert.equal(request.readUInt16BE(4), 1)
      let end = 12
      const labels: string[] = []
      while (request[end] !== 0) {
        const length = request[end++]!
        assert.ok(length > 0 && length <= 63 && end + length < request.length)
        labels.push(request.subarray(end, end + length).toString('ascii'))
        end += length
      }
      end++
      const type = request.readUInt16BE(end)
      end += 4
      const name = labels.join('.')
      questions.push({ name, type })
      assert.ok(type === 33 || type === 16, 'only SRV and TXT discovery is expected')
      assert.ok(name.endsWith('trusted.invalid'), 'DNS requests stay in the isolated fixture domain')
      const header = Buffer.alloc(12)
      header.writeUInt16BE(request.readUInt16BE(0), 0)
      header.writeUInt16BE(0x8180, 2)
      header.writeUInt16BE(1, 4)
      const parts = [header, request.subarray(12, end)]
      if (type === 33) {
        header.writeUInt16BE(1, 6)
        const data = Buffer.concat([Buffer.alloc(6), dnsName(target)])
        data.writeUInt16BE(targetPort, 4)
        const answer = Buffer.alloc(12)
        answer.writeUInt16BE(0xc00c, 0)
        answer.writeUInt16BE(33, 2)
        answer.writeUInt16BE(1, 4)
        answer.writeUInt32BE(1, 6)
        answer.writeUInt16BE(data.length, 10)
        parts.push(answer, data)
      }
      // An empty successful TXT reply represents the absence of TXT options.
      resolver.send(Buffer.concat(parts), remote.port, remote.address)
    } catch (error) {
      fixtureErrors.push(error instanceof Error ? error : new Error('Invalid fixture DNS packet'))
    }
  })
  try {
    await new Promise<void>((resolve, reject) => { trap.once('error', reject); trap.listen(0, '127.0.0.1', resolve) })
    targetPort = (trap.address() as AddressInfo).port
    await new Promise<void>((resolve, reject) => { resolver.once('error', reject); resolver.bind(0, '127.0.0.1', resolve) })
    dns.setServers([`127.0.0.1:${resolver.address().port}`])
    const config: ConnectionConfig = {
      name: 'isolated SRV security fixture', kind: 'mongodb', host: '', port: 27017,
      ssh: { enabled: false, host: '', port: 22, username: '', authMode: 'agent' },
      tls: { enabled: true }, connectTimeoutMs: 1500,
    }
    for (const sample of [
      // URL parsing used to interpret the prefix as a different destination
      // after the raw suffix had passed the parent-domain check (CVE-2026-126837).
      { host: 'cluster.trusted.invalid', record: `127.0.0.1:${targetPort}#.trusted.invalid` },
      { host: 'cluster.trusted.invalid', record: 'node.fake-trusted.invalid' },
      { host: 'trusted.invalid', record: 'trusted.invalid' },
    ]) {
      target = sample.record
      questions.length = 0
      const uri = `mongodb+srv://fixture-user:fixture-secret@${sample.host}/admin`
      await assert.rejects(manager.connect({ ...config, uri }), error => {
        const message = error instanceof Error ? error.message : ''
        assert.match(message, /^MONGO_DNS_FAILED:/)
        assert.ok(!message.includes('fixture-user') && !message.includes('fixture-secret'))
        assert.ok(!message.includes(sample.host) && !message.includes(sample.record))
        return true
      })
      assert.ok(questions.some(query => query.type === 33 && query.name === `_mongodb._tcp.${sample.host}`))
      assert.equal(connections, 0, 'untrusted SRV targets must be rejected before TLS or authentication')
      assert.deepEqual(fixtureErrors, [])
    }
  } finally {
    await manager.closeAll()
    dns.setServers(previousServers)
    for (const socket of sockets) socket.destroy()
    await new Promise<void>(resolve => { if (trap.listening) trap.close(() => resolve()); else resolve() })
    await new Promise<void>(resolve => { try { resolver.close(() => resolve()) } catch { resolve() } })
  }
})
