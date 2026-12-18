import { SqlDriverError } from './extended-sql-values'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import type { NativeSqlRequest, NativeSqlResult } from './extended-sql-contract'
import type { DriverConfig } from './extended-sql-worker'

/** Small private stdio bridge. Neither JDBC URLs nor credentials enter argv.
 * The Java input reader exits on EOF even while its database thread is blocked,
 * so terminating the owning Electron utility process cannot orphan the JVM. */
export class JdbcProcessClient {
  version = ''
  private next = 0
  private closed = false
  private pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>()
  private buffer = Buffer.alloc(0)
  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on('data', (chunk: Buffer) => this.receive(chunk))
    child.stderr.resume() // Vendor/JVM diagnostics can contain SQL and credentials.
    child.on('error', error => this.fail(new SqlDriverError((error as NodeJS.ErrnoException).code === 'ENOENT'
      ? 'JAVA_MISSING: Install Java 8 or later, or select its executable in the connection settings'
      : 'JDBC_MISSING: Unable to start the Java JDBC worker')))
    child.on('exit', () => this.fail(new SqlDriverError('SESSION_CLOSED: YashanDB JDBC worker stopped')))
    child.stdin.on('error', () => this.fail(new SqlDriverError('SESSION_CLOSED: YashanDB JDBC worker input closed')))
  }
  static async open(config: DriverConfig): Promise<JdbcProcessClient> {
    if (config.tls.enabled) throw new SqlDriverError('TLS_UNSUPPORTED: YashanDB JDBC hostname verification is unavailable')
    const jar = config.options.jdbcJarPath || join(config.jdbcDirectory, 'yashandb-jdbc.jar')
    if (!isAbsolute(jar) || !existsSync(jar)) throw new SqlDriverError('JDBC_MISSING: Select an existing absolute path to the official YashanDB JDBC JAR')
    if (!existsSync(join(config.jdbcDirectory, 'ExDbJdbc.class'))) throw new SqlDriverError('JDBC_MISSING: The packaged YashanDB Java bridge is missing; rebuild or reinstall EX DB')
    const executable = config.options.javaPath || 'java'
    // Java options inherited from the desktop environment may enable diagnostic
    // logs containing SQL/passwords. This worker has a fixed private launch.
    const env = { ...process.env }
    for (const key of ['JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH']) delete env[key]
    const child = spawn(executable, ['-Xms16m', '-Xmx192m', '-Dfile.encoding=UTF-8', '-cp', [config.jdbcDirectory, jar].join(delimiter), 'ExDbJdbc'], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env
    })
    const client = new JdbcProcessClient(child)
    try {
      client.version = await client.call('init', { config: { host: config.host, port: config.port,
        username: config.username, password: config.password, database: config.database,
        schema: config.options.schema, timeoutMs: config.timeoutMs } })
      return client
    } catch (error) { client.kill(); throw error }
  }
  private receive(chunk: Buffer): void {
    if (this.closed) return
    if (this.buffer.length + chunk.length > 24 * 1024 * 1024) {
      this.fail(new SqlDriverError('LIMIT_EXCEEDED: JDBC response exceeds the IPC budget')); this.kill(); return
    }
    this.buffer = Buffer.concat([this.buffer, chunk])
    let end: number
    while ((end = this.buffer.indexOf(10)) !== -1) {
      const line = this.buffer.subarray(0, end); this.buffer = this.buffer.subarray(end + 1)
      try {
        const message = JSON.parse(line.toString('utf8'))
        const request = this.pending.get(message.id)
        if (!request) continue
        this.pending.delete(message.id)
        if (message.ok) request.resolve(message.value)
        else {
          const error = new SqlDriverError(typeof message.error === 'string' ? message.error : 'DATABASE_ERROR: YashanDB')
          Object.assign(error, { code: message.code }); request.reject(error)
        }
      } catch { this.fail(new SqlDriverError('SESSION_CLOSED: Invalid JDBC worker response')); this.kill(); return }
    }
  }
  private fail(error: Error): void {
    this.closed = true
    for (const item of this.pending.values()) item.reject(error)
    this.pending.clear()
  }
  private kill(): void { this.child.stdin.destroy(); this.child.kill('SIGKILL') }
  private call<T>(kind: string, data: Record<string, unknown> = {}): Promise<T> {
    if (this.closed) return Promise.reject(new SqlDriverError('SESSION_CLOSED: YashanDB'))
    const id = ++this.next
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const line = JSON.stringify({ id, kind, ...data }) + '\n'
      if (Buffer.byteLength(line) > 4 * 1024 * 1024) { this.pending.delete(id); reject(new SqlDriverError('LIMIT_EXCEEDED: JDBC request exceeds the IPC budget')); return }
      this.child.stdin.write(line, error => { if (error) this.fail(new SqlDriverError('SESSION_CLOSED: YashanDB JDBC worker input closed')) })
    })
  }
  async query(request: NativeSqlRequest): Promise<NativeSqlResult> {
    const result = await this.call<any>('query', { request })
    result.rows = result.rows.map((row: unknown[]) => row.map(value =>
      value && typeof value === 'object' && typeof (value as { binary?: unknown }).binary === 'string'
        ? Buffer.from((value as { binary: string }).binary, 'base64') : value))
    return result
  }
  begin(readOnly: boolean): Promise<void> { return this.call('begin', { readOnly }) }
  commit(): Promise<void> { return this.call('commit') }
  rollback(): Promise<void> { return this.call('rollback') }
  async cancel(): Promise<void> { this.fail(new SqlDriverError('CANCELLED: YashanDB connection discarded')); this.kill() }
  async close(): Promise<void> {
    try { if (!this.closed) await this.call('close') }
    finally { this.fail(new SqlDriverError('SESSION_CLOSED: YashanDB')); this.kill() }
  }
}
