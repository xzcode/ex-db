import test from 'node:test'
import assert from 'node:assert/strict'
import { changedGridDrafts } from '../src/shared/grid-draft-state'
import type { CellDraft } from '../src/shared/grid-edit'
import type { OperationResult } from '../src/shared/types'

const structure: OperationResult = {
  columns: [],
  rows: [
    { name: 'id', type: 'BIGINT', key: 'PRI', nullable: 'false' },
    { name: 'name', type: 'VARCHAR(100)', nullable: 'true' },
    { name: 'amount', type: 'DECIMAL(38,8)', nullable: 'true' },
  ],
  primaryKeys: ['id'],
}
const sql: OperationResult = {
  columns: ['id', 'name', 'amount'],
  rows: [{ id: '9007199254740993', name: '', amount: 'NULL' }],
  rawRows: [{ id: '9007199254740993', name: '', amount: null }],
}

test('grid no-op filtering keeps NULL, empty strings and exact decimal values distinct', () => {
  const filter = (drafts: CellDraft[]) => changedGridDrafts(sql, structure, 'mysql', ['id'], drafts)
  assert.deepEqual(filter([{ row: 0, field: 'name', text: '', format: 'extended' }]), [])
  assert.deepEqual(filter([{ row: 0, field: 'name', text: '', format: 'empty' }]), [])
  assert.deepEqual(filter([{ row: 0, field: 'amount', text: 'NULL', format: 'null' }]), [])
  assert.equal(filter([{ row: 0, field: 'name', text: 'NULL', format: 'null' }]).length, 1)
  const decimal: CellDraft = { row: 0, field: 'amount', text: '12345678901234567890.12345678', format: 'extended' }
  assert.deepEqual(filter([decimal]), [decimal])
  assert.throws(() => filter([{ row: 0, field: 'amount', text: 'not a number', format: 'extended' }]))
  assert.throws(() => filter([{ row: 0, field: 'id', text: '9007199254740993', format: 'extended' }]))
})

test('grid no-op filtering validates every cell before returning a partial batch', () => {
  assert.throws(() => changedGridDrafts(sql, structure, 'mysql', ['id'], [
    { row: 0, field: 'name', text: 'New name' },
    { row: 0, field: 'amount', text: 'invalid', format: 'extended' },
  ]))
  const duplicateRows: OperationResult = {
    columns: ['id', 'name'], rows: [{ id: '1', name: 'Ada' }, { id: '2', name: 'Grace' }],
    rawRows: [{ id: '1', name: 'Ada' }, { id: '2', name: 'Grace' }],
  }
  assert.deepEqual(changedGridDrafts(duplicateRows, structure, 'mysql', ['id'], [
    { row: 1, field: 'name', text: 'Grace' }, { row: 0, field: 'name', text: 'Grace' },
  ]), [{ row: 0, field: 'name', text: 'Grace' }])
})

test('grid no-op filtering preserves BSON types, missing fields and object key order', () => {
  const document = { _id: { $oid: '0123456789abcdef01234567' }, name: 'Ada', nullable: null, n: { $numberLong: '9007199254740993' }, nested: { a: 'one', b: 'two' } }
  const mongo: OperationResult = {
    columns: ['_id', 'name', 'nullable', 'missing', 'n', 'nested'],
    rows: [{ _id: 'id', name: 'Ada', nullable: 'NULL', n: '9007199254740993', nested: '{…}' }],
    documents: [JSON.stringify(document)],
    bsonTypes: [{ type: 'Document', children: { _id: 'ObjectId', name: 'String', nullable: 'Null', n: 'Int64', nested: { type: 'Document', children: { a: 'String', b: 'String' } } } }],
  }
  const filter = (draft: CellDraft) => changedGridDrafts(mongo, null, 'mongodb', [], [draft])
  assert.deepEqual(filter({ row: 0, field: 'name', text: ' "Ada" ', format: 'ejson' }), [])
  assert.deepEqual(filter({ row: 0, field: 'nullable', text: 'NULL', format: 'null' }), [])
  assert.deepEqual(filter({ row: 0, field: 'n', text: '{ "$numberLong": "9007199254740993" }', format: 'ejson' }), [])
  assert.equal(filter({ row: 0, field: 'n', text: '"9007199254740993"', format: 'ejson' }).length, 1)
  assert.equal(filter({ row: 0, field: 'nullable', text: 'MISSING', format: 'unset' }).length, 1)
  assert.equal(filter({ row: 0, field: 'missing', text: 'null', format: 'null' }).length, 1)
  assert.equal(filter({ row: 0, field: 'nested', text: '{"b":"two","a":"one"}', format: 'ejson' }).length, 1)
})

test('grid no-op filtering keeps empty binary data distinct from binary NULL', () => {
  const binaryStructure: OperationResult = {
    columns: [], rows: [{ name: 'id', type: 'BIGINT' }, { name: 'payload', type: 'BLOB', nullable: 'true' }],
    objectCapabilities: { insert: true, update: true, delete: true, import: true, transactional: true },
  }
  const binary: OperationResult = {
    columns: ['id', 'payload'], rows: [{ id: '1', payload: 'base64:' }],
    binaryRowOriginals: [{ id: '1' }], binaryCells: [{ payload: '' }],
  }
  assert.deepEqual(changedGridDrafts(binary, binaryStructure, 'mysql', ['id'], [{ row: 0, field: 'payload', text: '{"$dbexBinary":""}', format: 'binary' }]), [])
  assert.equal(changedGridDrafts(binary, binaryStructure, 'mysql', ['id'], [{ row: 0, field: 'payload', text: 'null', format: 'binary' }]).length, 1)
})
