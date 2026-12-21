import { prepareGridEdits, type CellDraft } from './grid-edit'
import type { DatabaseKind, OperationResult } from './types'

/** Validate the complete proposed batch, then remove only values proven equal
 * to the loaded original. This is intentionally exact: NULL, empty strings,
 * missing BSON fields and BSON numeric types must remain distinct. */
export function changedGridDrafts(
  result: OperationResult,
  structure: OperationResult | null,
  kind: DatabaseKind,
  keys: string[],
  drafts: CellDraft[],
): CellDraft[] {
  if (!drafts.length) return []
  const prepared = prepareGridEdits(result, structure, kind, keys, drafts)
  const rowIndexes = new Map(prepared.rows.map((row, index) => [row, index]))
  const documents = prepared.mongoEdits.map(edit => ({
    before: JSON.parse(edit.original) as Record<string, unknown>,
    after: JSON.parse(edit.document) as Record<string, unknown>,
  }))
  return drafts.filter(draft => {
    const index = rowIndexes.get(draft.row)!
    if (kind === 'mongodb') {
      const { before, after } = documents[index]!
      return Object.hasOwn(before, draft.field) !== Object.hasOwn(after, draft.field)
        || JSON.stringify(before[draft.field]) !== JSON.stringify(after[draft.field])
    }
    const mixed = prepared.mixedEdits[index]
    if (mixed) {
      return draft.format === 'binary'
        ? (mixed.original.binary[draft.field] ?? null) !== mixed.binaryChanges[draft.field]
        : !Object.is(mixed.original.scalar[draft.field], mixed.changes[draft.field])
    }
    const edit = prepared.sqlEdits[index]!
    return !Object.is(edit.original[draft.field], edit.changes[draft.field])
  })
}
