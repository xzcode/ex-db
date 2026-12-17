import { readFileSync } from 'node:fs'
import { SessionManager } from '../src/main/connections/manager'
import { newConnectionConfig } from '../src/shared/connection-form'
import { isExtendedSql } from '../src/shared/extended-sql'

const kind = process.env.DBEX_NATIVE_KIND, path = process.env.DBEX_NATIVE_CONFIG_FILE
if (!isExtendedSql(kind) || !path) throw Error('Native fixture configuration is required')
const config = { ...newConnectionConfig(kind), ...JSON.parse(readFileSync(path, 'utf8')), kind }
const deadline = Date.now() + 300000
let ready = false, last = ''
while (Date.now() < deadline) {
  const manager = new SessionManager()
  try { await manager.connect(config); ready = true; break }
  catch (error) { last = manager.redact(error instanceof Error ? error.message : 'Connection failed', config) }
  finally { await manager.closeAll() }
  await new Promise(resolve => setTimeout(resolve, 2000))
}
if (!ready) throw Error('Native fixture startup failed: ' + last)
console.log(kind + ': isolated native fixture is ready')
