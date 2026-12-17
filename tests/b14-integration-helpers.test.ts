import test from 'node:test'
import assert from 'node:assert/strict'
import { extendedSqlKinds } from '../src/shared/extended-sql'
import { newConnectionConfig } from '../src/shared/connection-form'
import { createConnectionBackup, readConnectionBackup } from '../src/main/connections/backup'
import { seal } from '../src/main/storage/app-cipher'
import { planAutomationBatch, planReadBatch, planScriptBatch } from '../src/main/operations/query-batch'
import { sqlStatements } from '../src/shared/sql-statements'
import { backupFormat } from '../src/shared/backup-history'
import { nativeSqlCellValue, nativeSqlScalarType } from '../src/shared/extended-sql-values'

test('B14 portable profiles cannot supply local executable/module/JAR paths, including crafted encrypted imports', () => {
  for (const kind of ['dm', 'yashandb'] as const) {
    const config = { ...newConnectionConfig(kind), name: 'Native fixture', sqlOptions: { schema: 'EXDB', javaPath: '/local/java', jdbcJarPath: '/local/driver.jar', dmDriverPath: '/local/dmdb' } }
    for (const input of [createConnectionBackup([config]), { format: 'db-ex-connections', version: 2, encrypted: seal([config], 'connections-export') }]) {
      const restored = readConnectionBackup(input)[0]!
      assert.equal(restored.kind, kind); assert.deepEqual(restored.sqlOptions, { schema: 'EXDB' })
    }
    assert.equal(config.sqlOptions.dmDriverPath, '/local/dmdb', 'export must not change the locally selected installation')
  }
})

test('B14 native batches and automation bind per statement without letting mixed writes bypass preflight', () => {
  for (const kind of extendedSqlKinds) {
    const mark = kind === 'postgresql' || kind === 'gaussdb' ? '$1' : kind === 'oracle' ? ':1' : kind === 'sqlserver' ? '@p1' : '?'
    const text = `SELECT ${mark} AS result; SELECT ${mark} AS result`
    const request = { database: 'business', text, parameters: ['9223372036854775807', '12345678901234567890.123456789'], limit: 100 }
    assert.deepEqual(sqlStatements(text, kind).map(span => span.parameters), [1, 1])
    const batch = planReadBatch(kind, request)
    assert.equal(batch.length, 2)
    assert.deepEqual(batch.map(op => 'parameters' in op ? op.parameters : undefined), request.parameters.map(value => [value]))
    assert.equal(planAutomationBatch(kind, { ...request, text: `UPDATE items SET note=${mark}`, parameters: ['value'] }, true)[0]?.write, true)
    assert.throws(() => planReadBatch(kind, { ...request, text: 'SELECT 1; DELETE FROM items', parameters: [] }), /SQL_POLICY/)
    assert.throws(() => planScriptBatch(kind, { ...request, text: 'UPDATE items SET note=?; DROP DATABASE private_data', parameters: ['value'] }, true), /SQL_POLICY/)
    assert.throws(() => backupFormat(kind), /BACKUP|备份/)
  }
})

test('B14 bit strings remain distinct from SQL Server booleans and native decimals stay exact', () => {
  for (const kind of extendedSqlKinds) {
    assert.equal(nativeSqlScalarType(kind, 'BIT'), kind === 'sqlserver')
    assert.equal(nativeSqlCellValue(kind, 'DECIMAL(38,9)', '12345678901234567890.123456789'), '12345678901234567890.123456789')
    assert.equal(nativeSqlCellValue(kind, kind === 'oracle' ? 'NUMBER(19)' : 'BIGINT', '9223372036854775807'), '9223372036854775807')
  }
  assert.equal(nativeSqlCellValue('sqlserver', 'BIT', 'false'), false)
  assert.throws(() => nativeSqlCellValue('postgresql', 'BIT(8)', '10101010'), /INVALID_INPUT/)
})
