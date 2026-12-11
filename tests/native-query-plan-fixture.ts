import assert from 'node:assert/strict'
import {explainStatement,parseQueryPlan} from '../src/shared/query-plan'
import type {OperationResult} from '../src/shared/types'

type NativeKind='mysql'|'mariadb'
type Query=(sql:string,parameters:string[])=>Promise<OperationResult>

/** Use only fixture tables seeded by the calling integration test. */
export async function verifyNativeQueryPlan(kind:NativeKind,query:Query,table:'records'|'items',id:string){
 const sql='SELECT id FROM '+table+' WHERE id=?'
 const before=await query(sql,[id])
 assert.equal(before.rawRows?.[0]?.id,id)
 const prepared=explainStatement(kind,sql,[id])
 const result=await query(prepared.sql,prepared.parameters as string[])
 const plan=parseQueryPlan(kind,result)
 assert.equal(plan.truncated,false)
 assert.doesNotThrow(()=>JSON.parse(plan.native))
 assert(plan.nodes.some(node=>node.details.some(detail=>detail.name==='table_name'&&detail.value===table)))
 assert(plan.nodes.some(node=>node.details.some(detail=>detail.name==='key'&&detail.value==='PRIMARY')))
 assert.throws(()=>explainStatement(kind,'SELECT id FROM '+table+'; DELETE FROM '+table,[]),/QUERY_PLAN/)
 const after=await query(sql,[id])
 assert.deepEqual(after.rawRows,before.rawRows)
}
