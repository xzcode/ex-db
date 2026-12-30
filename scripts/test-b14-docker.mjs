import { randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const kind = process.argv[2]
const fixtures = {
  postgresql: { image: 'postgres:18', port: 5432, username: 'dbex_b14', database: 'postgres', schema: 'public' },
  oracle: { image: 'gvenzl/oracle-free:23.26.4-slim-faststart', port: 1521, username: 'DBEX_B14', database: 'FREEPDB1', schema: 'DBEX_B14' },
  sqlserver: { image: 'mcr.microsoft.com/mssql/server:2022-latest', port: 1433, username: 'sa', database: 'tempdb', schema: 'dbo' }
}
const fixture = fixtures[kind]
if (!fixture) throw Error('Choose postgresql, oracle or sqlserver; other native instances use test-b14-native.ts with an authorized fixture')
const directory = await mkdtemp(join(tmpdir(), 'exdb-b14-native-'))
const name = 'exdb-b14-' + kind + '-' + randomBytes(5).toString('hex')
const password = 'ExDb!B14_' + randomBytes(20).toString('hex')
let container = false
const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: 'inherit', ...options })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolve() : reject(Error(command + ' exited with ' + code)))
})
try {
  const variables = kind === 'postgresql' ? { POSTGRES_USER: fixture.username, POSTGRES_PASSWORD: password, POSTGRES_DB: fixture.database }
    : kind === 'oracle' ? { ORACLE_PASSWORD: password, APP_USER: fixture.username, APP_USER_PASSWORD: password }
      : { ACCEPT_EULA: 'Y', MSSQL_PID: 'Developer', MSSQL_SA_PASSWORD: password, MSSQL_MEMORY_LIMIT_MB: '2048' }
  const environmentFile = join(directory, 'container.env')
  await writeFile(environmentFile, Object.entries(variables).map(([key, value]) => key + '=' + value).join('\n') + '\n', { mode: 0o600 })
  await run('docker', ['pull', fixture.image])
  execFileSync('docker', ['run', '-d', '--rm', '--name', name, '--env-file', environmentFile, '-p', '127.0.0.1::' + fixture.port, fixture.image], { stdio: ['ignore', 'ignore', 'pipe'] })
  container = true
  const binding = execFileSync('docker', ['port', name, fixture.port + '/tcp'], { encoding: 'utf8' }).trim()
  const port = Number(binding.split(':').at(-1))
  if (!Number.isInteger(port) || port < 1) throw Error('Container did not expose its isolated local port')
  const config = { host: '127.0.0.1', port, username: fixture.username, password, database: fixture.database, connectTimeoutMs: 5000,
    sqlOptions: { schema: fixture.schema, ...(kind === 'oracle' ? { serviceName: fixture.database } : {}) } }
  const configFile = join(directory, 'connection.json')
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 })
  const env = { ...process.env, DBEX_NATIVE_KIND: kind, DBEX_NATIVE_CONFIG_FILE: configFile }
  await run(process.execPath, ['--import', 'tsx', 'scripts/wait-b14-native.ts'], { env })
  await run(process.execPath, ['--import', 'tsx', 'scripts/test-b14-native.ts'], { env })
  await run(process.execPath, ['--import', 'tsx', 'scripts/test-b23-native-review.ts'], { env })
  if (kind === 'postgresql') {
    await run(process.execPath, ['--import', 'tsx', 'scripts/test-b14-postgres-transfer.ts'], { env })
    await run(process.execPath, ['--import', 'tsx', 'scripts/test-b14-postgres-cancel.ts'], { env })
  }
  console.log('Native fixture image: ' + execFileSync('docker', ['image', 'inspect', '--format', '{{join .RepoDigests ", "}}', fixture.image], { encoding: 'utf8' }).trim())
} finally {
  if (container) execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
  await rm(directory, { recursive: true, force: true })
}
