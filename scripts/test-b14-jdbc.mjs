// Real-JRE bridge tests. Run after `npm run build:jdbc`:
// node --test scripts/test-b14-jdbc.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { dirname, resolve, join, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const directory = join(root, 'dist-electron/jdbc')
const secret = 'exdb-private-jdbc-stdio-test'

function launch(withVendor = true) {
  const env = { ...process.env }
  for (const name of ['JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH']) delete env[name]
  const child = spawn(process.env.EX_DB_JAVA || 'java', ['-Xms16m', '-Xmx192m', '-Dfile.encoding=UTF-8', '-cp',
    withVendor ? [directory, join(directory, 'yashandb-jdbc.jar')].join(delimiter) : directory, 'ExDbJdbc'], { stdio: ['pipe', 'pipe', 'pipe'], env })
  let output = '', diagnostics = '', buffer = ''
  const waiting = new Map()
  const exit = new Promise((resolveExit, reject) => {
    child.once('error', reject)
    child.once('exit', code => { for (const pending of waiting.values()) pending.reject(new Error('JDBC worker exited before responding')); waiting.clear(); resolveExit(code) })
  })
  child.stdout.on('data', chunk => {
    output += chunk; buffer += chunk
    for (;;) {
      const end = buffer.indexOf('\n'); if (end < 0) break
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1)
      const message = JSON.parse(line), pending = waiting.get(message.id)
      if (pending) { waiting.delete(message.id); pending.resolve(message) }
    }
  })
  child.stderr.on('data', chunk => { diagnostics += chunk })
  return {
    child, exit,
    send(message) { return new Promise((resolve, reject) => { waiting.set(message.id, { resolve, reject }); child.stdin.write(JSON.stringify(message) + '\n') }) },
    inspect() { assert(!output.includes(secret)); assert(!diagnostics.includes(secret)); assert.equal(diagnostics, '', 'JVM/vendor diagnostics must stay private') },
    async close() { child.stdin.end(); try { await deadline(exit, 2000) } finally { child.kill('SIGKILL') } }
  }
}
async function deadline(promise, milliseconds) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('JDBC bridge deadline exceeded')), milliseconds) })]) }
  finally { clearTimeout(timer) }
}
const config = port => ({ host: '127.0.0.1', port, username: secret, password: secret, database: 'yashan', timeoutMs: 5000 })

test('real JRE starts the packaged Java 8 bridge and reports a missing vendor class safely', { timeout: 10000 }, async () => {
  const worker = launch(false)
  try {
    const message = await deadline(worker.send({ id: 1, kind: 'init', config: config(1) }), 8000)
    assert.equal(message.ok, false)
    assert.match(message.error, /^JDBC_MISSING:/)
    worker.inspect()
  } finally { await worker.close() }
})

test('official pinned Yashan JDBC JAR loads on the real JRE and returns a sanitized connection failure', { timeout: 12000 }, async () => {
  const worker = launch()
  // Obtain a closed ephemeral local port without probing a database instance.
  const server = createServer(); await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const port = server.address().port; await new Promise(resolveClose => server.close(resolveClose))
  try {
    const message = await deadline(worker.send({ id: 2, kind: 'init', config: config(port) }), 10000)
    assert.equal(message.ok, false)
    assert.match(message.error, /^DATABASE_ERROR:/)
    assert.match(message.code, /^-?\d+$/, 'vendor SQLException proves the driver loaded and attempted its native protocol')
    worker.inspect()
  } finally { await worker.close() }
})

test('closing parent stdin terminates the JVM during a blocked native JDBC handshake', { timeout: 15000 }, async () => {
  const sockets = new Set()
  let connected
  const accepted = new Promise(resolveAccepted => { connected = resolveAccepted })
  const server = createServer(socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); connected() })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const worker = launch()
  try {
    const pending = worker.send({ id: 3, kind: 'init', config: config(server.address().port) }).catch(() => {})
    await deadline(accepted, 10000)
    const start = performance.now()
    worker.child.stdin.end()
    assert.equal(await deadline(worker.exit, 2000), 0)
    assert(performance.now() - start < 2000)
    await pending
    worker.inspect()
  } finally {
    worker.child.kill('SIGKILL')
    for (const socket of sockets) socket.destroy()
    await new Promise(resolveClose => server.close(resolveClose))
  }
})
