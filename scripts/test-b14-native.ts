import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { SessionManager } from '../src/main/connections/manager'
import { validateConnection } from '../src/main/connections/validation'
import { createTransport } from '../src/main/connections/transport'
import { loadConnectionTls } from '../src/main/connections/tls-material'
import { openExtendedSql } from '../src/main/connections/extended-sql-client'
import { newConnectionConfig } from '../src/shared/connection-form'
import { newBrowseFilter } from '../src/shared/browse-filter'
import { isExtendedSql } from '../src/shared/extended-sql'
import { quoteExtendedIdentifier } from '../src/main/operations/extended-sql-policy'
import { prepareGridEdits } from '../src/shared/grid-edit'
import { redactConnection, mergeConnectionSecrets } from '../src/main/connections/credentials'
import { createConnectionBackup, readConnectionBackup } from '../src/main/connections/backup'
import type { ConnectionConfig, SqlValue } from '../src/shared/types'

// This executable requires an explicitly provisioned, disposable native server.
// It fails when no fixture is supplied; it never reports a mock as a native pass.
const kind = process.env.DBEX_NATIVE_KIND
if (!isExtendedSql(kind)) throw Error('Set DBEX_NATIVE_KIND to the actual fixture engine')
const supplied = process.env.DBEX_NATIVE_CONFIG_FILE
  ? readFileSync(process.env.DBEX_NATIVE_CONFIG_FILE, 'utf8') : process.env.DBEX_NATIVE_CONFIG
if (!supplied) throw Error('Set DBEX_NATIVE_CONFIG_FILE or DBEX_NATIVE_CONFIG for an isolated database')
const config: ConnectionConfig = validateConnection({ ...newConnectionConfig(kind), ...JSON.parse(supplied), kind, name: 'B14 isolated native fixture' })
const schema = config.sqlOptions?.schema || (kind === 'postgresql' || kind === 'gaussdb' ? 'public' : kind === 'sqlserver' ? 'dbo' : config.username?.toUpperCase())
if (!schema) throw Error('The native test schema must be specified')
const table = 'dbex_b14_' + randomBytes(5).toString('hex')
const quote = (name: string) => quoteExtendedIdentifier(kind, name)
const target = { database: schema, entity: table }
const qualified = quote(schema) + '.' + quote(table)
const family = kind === 'oracle' || kind === 'dm' || kind === 'yashandb'
const manager = new SessionManager()
const proxyTransport = await createTransport({ ssh: config.ssh })
let sessionId: string | undefined, created = false
const sql = (text: string, parameters: SqlValue[] = [], confirmed = false) => manager.executeQuery(sessionId!, { action: 'mysql.query', database: schema, sql: text, parameters, confirmed })
const browse = (offset = 0, limit = 100) => manager.execute(sessionId!, { action: 'mysql.browse', ...target, filter: newBrowseFilter(), offset, limit })
const insert = (values: Record<string, SqlValue>) => manager.execute(sessionId!, { action: 'mysql.insert', ...target, values, confirmed: true })
try {
  const redacted = redactConnection(config)
  if (config.password) assert(!JSON.stringify(redacted.config).includes(config.password))
  assert.equal(mergeConnectionSecrets(redacted.config, config).password, config.password)
  const restored = readConnectionBackup(createConnectionBackup([config]))
  assert.equal(restored[0]?.kind, kind)
  const portableOptions = { ...config.sqlOptions }
  delete portableOptions.javaPath; delete portableOptions.jdbcJarPath; delete portableOptions.dmDriverPath
  assert.deepEqual(restored[0]?.sqlOptions, portableOptions)
  const endpoint = await proxyTransport.socks()
  const session = await manager.connect({ ...config, proxy: { enabled: true, type: 'socks5', ...endpoint } })
  sessionId = session.id
  assert.equal(session.kind, kind); assert.equal(session.writable, false)
  console.log(`${kind}: native connection and authenticated SOCKS route passed; ${session.serverVersion}`)
  if (config.password) await assert.rejects(manager.connect({ ...config, password: randomBytes(18).toString('hex') }))
  await assert.rejects(sql('DELETE FROM ' + qualified, [], true), /READ_ONLY|WRITE_CONFIRMATION_REQUIRED/)
  await manager.setWriteAccess(sessionId, true)
  await assert.rejects(sql('DELETE FROM ' + qualified), /CONFIRMATION_REQUIRED/)
  const idType = family ? 'NUMBER(19)' : 'BIGINT'
  const noteType = family ? 'VARCHAR2(100)' : kind === 'sqlserver' ? 'NVARCHAR(100)' : 'VARCHAR(100)'
  const momentType = kind === 'sqlserver' ? 'DATETIME2(7)' : 'TIMESTAMP(6)'
  await sql(`CREATE TABLE ${qualified} (${quote('id')} ${idType} PRIMARY KEY, ${quote('amount')} DECIMAL(38,9), ${quote('note')} ${noteType}, ${quote('moment')} ${momentType})`, [], true)
  created = true
  const initialRoots = await manager.roots(sessionId)
  assert.equal(initialRoots[0]?.database, schema)
  if (kind === 'postgresql' || kind === 'sqlserver') {
    // Provision a disposable second schema through the trusted fixture client.
    // The application must discover it even when a default schema is configured.
    const alternate = 'dbex_schema_' + randomBytes(5).toString('hex')
    const fixture = await openExtendedSql({ config, transport: proxyTransport, tls: await loadConnectionTls(config) })
    const fixtureSql = (sql: string) => fixture.query({ sql, maxRows: 1, maxBytes: 4096, timeoutMs: 30000 })
    let schemaCreated = false, tableCreated = false
    try {
      await fixtureSql('CREATE SCHEMA ' + quote(alternate)); schemaCreated = true
      await fixtureSql(`CREATE TABLE ${quote(alternate)}.${quote(table)} (${quote('id')} INTEGER PRIMARY KEY)`); tableCreated = true
      await fixtureSql(`INSERT INTO ${quote(alternate)}.${quote(table)} (${quote('id')}) VALUES (42)`)
      const roots = await manager.roots(sessionId)
      assert.equal(roots[0]?.database, schema)
      assert(roots.some(node => node.database === alternate))
      assert((await manager.children(sessionId, alternate)).some(node => node.entity === table))
      const other = await manager.execute(sessionId, { action: 'mysql.browse', database: alternate, entity: table, filter: newBrowseFilter(), offset: 0, limit: 1 })
      assert.equal(String(other.rawRows?.[0]?.id), '42')
      console.log(`${kind}: configured default preserves other visible schemas and browses their actual objects`)
    } finally {
      try {
        if (tableCreated) await fixtureSql('DROP TABLE ' + quote(alternate) + '.' + quote(table))
        if (schemaCreated) await fixtureSql('DROP SCHEMA ' + quote(alternate))
      } finally { await fixture.close() }
    }
  }
  assert((await manager.children(sessionId, schema)).some(node => node.entity === table && node.kind === 'table'))
  const structure = await manager.execute(sessionId, { action: 'mysql.structure', ...target })
  assert.deepEqual(structure.primaryKeys, ['id'])
  assert.equal(structure.objectCapabilities?.update, true)
  const definition = await manager.execute(sessionId, { action: 'mysql.inspect', ...target })
  assert.match(definition.inspection?.definition || '', /CREATE TABLE/i)
  const exactId = '9223372036854775807', amount = '12345678901234567890.123456789'
  const note = "原生 ' ; % _", moment = kind === 'sqlserver' ? '2026-12-17 12:34:56.1234567' : family ? '2026-12-17 12:34:56.123456000' : '2026-12-17 12:34:56.123456'
  assert.equal((await insert({ id: exactId, amount, note, moment })).affectedRows, 1)
  let snapshot = await browse()
  assert(snapshot.rawRows?.[0]); assert.equal(String(snapshot.rawRows[0].id), exactId)
  assert.equal(snapshot.rawRows[0].amount, amount)
  assert.equal(snapshot.rawRows[0].note, note)
  assert.equal(snapshot.rawRows[0].moment, moment)
  if (kind === 'oracle') {
    const temporal = await openExtendedSql({ config, transport: proxyTransport, tls: await loadConnectionTls(config) })
    const functionName = 'DBEX_B14_FN_' + randomBytes(5).toString('hex').toUpperCase()
    const functionTarget = quote(schema) + '.' + quote(functionName)
    let functionCreated = false
    try {
      // Exercise the actual native TTC values, including offsets and LTZ;
      // preformatting with TO_CHAR would hide lossy driver conversion.
      const values = await temporal.query({ sql: `SELECT
        TO_DATE('2026-12-17 12:34:56','YYYY-MM-DD HH24:MI:SS') AS d,
        TO_TIMESTAMP('2026-12-17 12:34:56.123456789','YYYY-MM-DD HH24:MI:SS.FF9') AS ts,
        TO_TIMESTAMP_TZ('2026-12-17 12:34:56.123456789 +08:00','YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM') AS tz,
        TO_TIMESTAMP_TZ('2026-12-17 00:01:02.987654321 -03:30','YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM') AS negative_tz,
        CAST(TO_TIMESTAMP_TZ('2026-12-17 12:34:56.123456789 +08:00','YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM') AS TIMESTAMP(9) WITH LOCAL TIME ZONE) AS ltz
        FROM DUAL`, maxRows: 1 })
      assert.deepEqual(values.rows[0], ['2026-12-17 12:34:56', '2026-12-17 12:34:56.123456789',
        '2026-12-17 12:34:56.123456789 +08:00', '2026-12-17 00:01:02.987654321 -03:30', '2026-12-17 04:34:56.123456789'])
      console.log('oracle: native DATE, nanosecond TIMESTAMP, positive/negative timezone offsets and LOCAL TIME ZONE preserved')

      // This function belongs only to the disposable fixture. Oracle can call
      // it without parentheses, including inside a READ ONLY transaction.
      await temporal.query({ sql: `CREATE FUNCTION ${functionTarget} RETURN NUMBER IS
        PRAGMA AUTONOMOUS_TRANSACTION;
        BEGIN INSERT INTO ${qualified} (${quote('id')}, ${quote('note')}) VALUES (901, 'autonomous fixture'); COMMIT; RETURN 7; END;` })
      functionCreated = true
      for (const statement of [`SELECT ${quote(functionName)} FROM DUAL`,
        `SELECT DISTINCT ${quote(functionName)} FROM DUAL`,
        `SELECT ${functionTarget} FROM DUAL`,
        `SELECT 1 AS ${quote(functionName)} FROM DUAL ORDER BY ABS(${quote(functionName)})`]) {
        await assert.rejects(sql(statement), /SQL_POLICY/)
      }
      const rows = async () => Number((await temporal.query({ sql: `SELECT COUNT(*) FROM ${qualified} WHERE ${quote('id')}=901` })).rows[0]?.[0])
      assert.equal(await rows(), 0)
      // Verify that the fixture really has side effects and is not merely an
      // unknown identifier that Oracle itself would reject.
      await temporal.begin(true)
      assert.equal((await temporal.query({ sql: `SELECT ${functionTarget} FROM DUAL` })).rows[0]?.[0], '7')
      await temporal.rollback()
      assert.equal(await rows(), 1)
      await temporal.query({ sql: `DELETE FROM ${qualified} WHERE ${quote('id')}=901` })
      console.log('oracle: actual autonomous no-parentheses function is blocked before dispatch; native READ ONLY alone was proven insufficient')
    } finally {
      await temporal.rollback().catch(() => {})
      if (functionCreated) await temporal.query({ sql: `DROP FUNCTION ${functionTarget}` })
      await temporal.close()
    }
  }
  const read = await sql(`SELECT ${quote('note')} FROM ${qualified} WHERE ${quote('id')} = ?`, [exactId])
  assert.equal(read.rows[0]?.note, note)
  await assert.rejects(sql(`SELECT ${quote('note')} FROM ${qualified} WHERE ${quote('id')} = ?`, []), /SQL_POLICY/)
  console.log(`${kind}: schema/catalog/DDL inspection, exact int64/decimal/time and bound queries passed`)
  await manager.execute(sessionId, { action: 'mysql.insertBatch', ...target, rows: [1, 2, 3].map(id => ({ values: { id: String(id), amount: '1.000000001', note: 'row-' + id, moment: null }, binaryValues: {} })), confirmed: true })
  const first = await browse(0, 2), second = await browse(first.nextOffset!, 2)
  assert.deepEqual(first.rawRows?.map(row => String(row.id)), ['1', '2'])
  assert.deepEqual(second.rawRows?.map(row => String(row.id)), ['3', exactId])
  assert(first.truncated); assert.equal(first.nextOffset, 2)
  const filtered = await manager.execute(sessionId, { action: 'mysql.browse', ...target, filter: { join: 'and', sort: [], groups: [{ join: 'and', rules: [{ field: 'note', type: 'String', operator: 'contains', value: '% _' }] }] } })
  assert.equal(filtered.rows.length, 1); assert.equal(filtered.rows[0]?.note, note)
  const count = await manager.execute(sessionId, { action: 'mysql.browse', ...target, filter: newBrowseFilter(), countOnly: true })
  assert.equal(count.totalRows, '4')
  snapshot = await browse()
  const edits = prepareGridEdits(snapshot, structure, kind, ['id'], [{ row: 0, field: 'note', text: 'edited' }, { row: 1, field: 'note', text: 'edited' }]).sqlEdits
  assert.equal((await manager.execute(sessionId, { action: 'mysql.updateBatch', ...target, edits, confirmed: true })).affectedRows, 2)
  await assert.rejects(manager.execute(sessionId, { action: 'mysql.updateBatch', ...target, edits, confirmed: true }), /EDIT_CONFLICT/)
  snapshot = await browse()
  const stale = prepareGridEdits(snapshot, structure, kind, ['id'], [{ row: 0, field: 'note', text: 'must rollback' }, { row: 1, field: 'note', text: 'must rollback' }]).sqlEdits
  await sql(`UPDATE ${qualified} SET ${quote('note')} = ? WHERE ${quote('id')} = ?`, ['external', '2'], true)
  await assert.rejects(manager.execute(sessionId, { action: 'mysql.updateBatch', ...target, edits: stale, confirmed: true }), /EDIT_CONFLICT/)
  assert.deepEqual((await browse()).rows.slice(0, 2).map(row => row.note), ['edited', 'external'])
  await manager.execute(sessionId, { action: 'mysql.begin', confirmed: true })
  await insert({ id: '5', note: 'rollback' })
  assert.equal(manager.info(sessionId).transaction, true)
  await manager.setWriteAccess(sessionId, false)
  assert.equal(manager.info(sessionId).transaction, false)
  assert.equal((await browse()).rows.length, 4)
  await manager.setWriteAccess(sessionId, true)
  await manager.execute(sessionId, { action: 'mysql.begin', confirmed: true })
  await insert({ id: '6', note: 'commit' })
  await manager.execute(sessionId, { action: 'mysql.commit', confirmed: true })
  const batch = await manager.executeReadBatch(sessionId, { database: schema, text: `SELECT ${quote('note')} FROM ${qualified} WHERE ${quote('id')}=?; SELECT ${quote('note')} FROM ${qualified} WHERE ${quote('id')}=?`, parameters: ['1', '2'], limit: 100 })
  assert.equal(batch.error, undefined); assert.equal(batch.items.length, 2)
  assert.deepEqual(batch.items.map(item => item.result.rows[0]?.note), ['edited', 'external'])
  if (kind === 'sqlserver') {
    const output = await manager.executeQuery(sessionId, { action: 'mysql.query', database: schema,
      sql: `UPDATE ${qualified} SET ${quote('note')} = ? OUTPUT INSERTED.${quote('id')} WHERE ${quote('id')} IN (1,2,3)`,
      parameters: ['output preview completed'], confirmed: true, limit: 1 })
    assert.equal(output.rows.length, 1)
    assert.equal(output.truncated, true)
    assert.equal(output.affectedRows, 3)
    assert.deepEqual((await browse()).rows.slice(0, 3).map(row => row.note), Array(3).fill('output preview completed'))
    console.log('sqlserver: truncated OUTPUT preview still completed and committed all affected rows')
  }
  snapshot = await browse()
  const remove = snapshot.rawRows!.filter(row => ['3', '6'].includes(String(row.id))).map(original => ({ key: { id: original.id! }, original }))
  assert.equal((await manager.execute(sessionId, { action: 'mysql.deleteBatch', ...target, edits: remove, confirmed: true })).affectedRows, 2)
  assert.equal((await browse()).rows.length, 3)
  console.log(`${kind}: native paging/filter/count, batch CRUD, exact CAS conflicts, atomic rollback, commit and multi-query execution passed`)
} finally {
  if (created && sessionId) {
    await manager.execute(sessionId, { action: 'mysql.rollback' }).catch(() => {})
    await manager.setWriteAccess(sessionId, true)
    await sql('DROP TABLE ' + qualified, [], true)
  }
  await manager.closeAll()
  await proxyTransport.close()
}
console.log(`B14 native acceptance passed: ${kind}`)
