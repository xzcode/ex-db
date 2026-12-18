import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { findJava } from './java-runtime'
import type { AdapterContext } from './adapters/types'
import type { NativeSqlConnection, NativeSqlRequest, NativeSqlResult } from './extended-sql-contract'
import { isExtendedSql, type ExtendedSqlKind } from '../../shared/extended-sql'
import { forkSqliteProcess, type SqliteProcess } from '../operations/sqlite-client'

/** Official native drivers run outside the privileged Electron main process.
 * A cancelled or timed-out connection is discarded, never automatically replayed.
 * Hard termination bounds local driver work, including DM's missing break API;
 * it does not promise that every database server stops work immediately. */
export async function openExtendedSql(context: AdapterContext): Promise<NativeSqlConnection> {
  const { config, transport } = context
  if (!isExtendedSql(config.kind)) throw new Error('INVALID_CONNECTION: Unsupported SQL engine')
  const kind = config.kind
  if (config.tls.enabled && (kind === 'dm' || kind === 'yashandb')) {
    throw new Error(`TLS_UNSUPPORTED: ${kind} driver hostname verification is not available; use a verified SSH tunnel or an explicitly configured non-TLS connection`)
  }
  const routed = config.ssh.enabled || config.proxy?.enabled === true
  if (kind === 'oracle' && config.tls.enabled && (routed || config.tls.servername && config.tls.servername !== config.host)) {
    throw new Error('TLS_UNSUPPORTED: Oracle TCPS currently requires a direct connection whose configured host matches the certificate')
  }
  if (kind === 'dm' && !config.sqlOptions?.dmDriverPath) throw new Error('DRIVER_MISSING: Select the locally installed official dmdb driver directory in connection settings')
  const java = kind === 'yashandb' ? await findJava(config.sqlOptions?.javaPath) : undefined
  if (kind === 'yashandb' && !java) throw new Error('JAVA_MISSING: Install Java 8 or later, or select its executable in the connection settings')
  const route = kind === 'oracle' && config.tls.enabled ? { host: config.host, port: config.port } : await transport.forward(config.host, config.port)
  const currentDirectory = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url))
  const base = context.sqliteModulePath ? dirname(context.sqliteModulePath) : existsSync(join(currentDirectory, 'extended-sql-worker.cjs')) ? currentDirectory : resolve(currentDirectory, '../../../dist-electron')
  const workerPath = join(base, 'extended-sql-worker.cjs')
  if (!existsSync(workerPath) && !context.sqliteProcessFactory) throw new Error('DRIVER_MISSING: Extended SQL worker has not been built')
  const process = (context.sqliteProcessFactory || forkSqliteProcess)(workerPath)
  const connection = new ExtendedSqlClient(kind, process)
  try {
    const pem = (value: unknown): string | undefined => typeof value === 'string' ? value : Buffer.isBuffer(value) ? value.toString('utf8') : undefined
    const version = await connection.initialize({
      kind, host: route.host, port: route.port, identity: config.tls.servername || config.host,
      username: config.username || '', password: config.password || '', database: config.database || '',
      options: { ...config.sqlOptions, ...(java ? { javaPath: java.executable } : {}) }, timeoutMs: config.connectTimeoutMs || 10000,
      tls: { enabled: config.tls.enabled, ca: pem(context.tls.ca), cert: pem(context.tls.cert), key: pem(context.tls.key) },
      jdbcDirectory: join(base, 'jdbc')
    }, config.connectTimeoutMs || 10000)
    connection.serverVersion = version
    return connection
  } catch (error) { await connection.close(); throw error }
}

export class ExtendedSqlClient implements NativeSqlConnection {
  serverVersion = ''
  private next = 0
  private closed = false
  private stopping = false
  private killed = false
  private cancellationId?: number
  private cancellationTimer?: ReturnType<typeof setTimeout>
  private busy = false
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  private exit: Promise<void>
  constructor(readonly kind: ExtendedSqlKind, private readonly worker: SqliteProcess) {
    this.exit = new Promise(resolveExit => {
      worker.onExit(() => { clearTimeout(this.cancellationTimer); this.fail(new Error(`SESSION_CLOSED: ${kind}`)); resolveExit() })
      worker.onError(() => { clearTimeout(this.cancellationTimer); this.fail(new Error(`DRIVER_START_FAILED: ${kind}`)); resolveExit() })
    })
    worker.onMessage((message: any) => {
      if (this.cancellationId !== undefined && message?.id === this.cancellationId) { this.kill(); return }
      const pending = this.pending.get(message?.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.ok) pending.resolve(message.value)
      else pending.reject(new Error(typeof message.error === 'string' ? message.error : `DATABASE_ERROR: ${kind}`))
    })
  }
  private fail(error: Error): void {
    this.closed = true
    for (const request of this.pending.values()) request.reject(error)
    this.pending.clear()
  }
  private kill(): void {
    clearTimeout(this.cancellationTimer)
    if (this.killed) return
    this.killed = true
    this.worker.kill()
  }
  private discard(error: Error): void {
    if (this.stopping) return
    const alreadyClosed = this.closed
    this.stopping = true
    this.fail(error)
    // Closing a TCP socket does not interrupt a PostgreSQL backend waiting on
    // a lock. Give its authenticated cancellation channel a bounded chance to
    // interrupt the server before discarding this worker. No query is replayed.
    if (!alreadyClosed && this.kind === 'postgresql') {
      this.cancellationId = ++this.next
      this.cancellationTimer = setTimeout(() => this.kill(), 1000)
      try { this.worker.send({ id: this.cancellationId, kind: 'cancel' }) }
      catch { this.kill() }
    } else this.kill()
  }
  private async call<T>(kind: string, data: Record<string, unknown> = {}, timeoutMs = 30000, signal?: AbortSignal): Promise<T> {
    if (this.closed || this.stopping) throw new Error(`SESSION_CLOSED: ${this.kind}`)
    if (signal?.aborted) throw new Error('CANCELLED: SQL operation cancelled')
    if (this.busy) throw new Error(`SESSION_BUSY: ${this.kind}`)
    this.busy = true
    const id = ++this.next
    let timer: ReturnType<typeof setTimeout> | undefined
    const abort = () => { this.discard(new Error('CANCELLED: SQL connection discarded; committed changes are not undone')) }
    try {
      return await new Promise<T>((resolveRequest, reject) => {
        this.pending.set(id, { resolve: resolveRequest, reject })
        timer = setTimeout(() => { this.discard(new Error('TIMEOUT: SQL connection discarded; verify any write outcome before retrying')) }, timeoutMs)
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) { abort(); return }
        try { this.worker.send({ id, kind, ...data }) }
        catch { this.fail(new Error(`SESSION_CLOSED: ${this.kind}`)); this.kill() }
      })
    } finally { if (timer) clearTimeout(timer); signal?.removeEventListener('abort', abort); this.busy = false }
  }
  initialize(config: Record<string, unknown>, timeoutMs: number): Promise<string> { return this.call('init', { config }, timeoutMs + 1000) }
  async query(request: NativeSqlRequest): Promise<NativeSqlResult> {
    const { signal, ...wire } = request
    const result = await this.call<NativeSqlResult>('query', { request: wire }, request.timeoutMs || 30000, signal)
    // Electron utilityProcess structured cloning turns Buffer into Uint8Array.
    result.rows = result.rows.map(row => row.map(value => value instanceof Uint8Array ? Buffer.from(value) : value))
    return result
  }
  begin(readOnly = false): Promise<void> { return this.call('begin', { readOnly }) }
  commit(): Promise<void> { return this.call('commit') }
  rollback(): Promise<void> { return this.call('rollback') }
  disconnected(): boolean { return this.closed || this.stopping }
  async cancel(): Promise<void> { this.discard(new Error('CANCELLED: SQL connection discarded; committed changes are not undone')); await this.waitExit() }
  private async waitExit(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try { await Promise.race([this.exit, new Promise<void>(resolveWait => { timer = setTimeout(resolveWait, 1500) })]) }
    finally { if (timer) clearTimeout(timer) }
  }
  async close(): Promise<void> {
    if (this.stopping) return this.waitExit()
    if (this.busy) { this.discard(new Error(`SESSION_CLOSED: ${this.kind}`)); return this.waitExit() }
    if (!this.closed && !this.busy) {
      try { await this.call('close', {}, 1500) } catch { /* hard termination below */ }
    }
    this.stopping = true
    this.fail(new Error(`SESSION_CLOSED: ${this.kind}`))
    this.kill()
    await this.waitExit()
  }
}
