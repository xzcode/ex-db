import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {SqliteOperations} from '../src/main/operations/sqlite'
import {inspectSql} from '../src/main/operations/sql-policy'
import {explainStatement,parseQueryPlan,orderedPlanNodes} from '../src/shared/query-plan'
import {queryResultName,resultTabLabel} from '../src/shared/query-result-names'
import {sqlFunctionContext} from '../src/shared/sql-function-context'
import {planReadBatch,planScriptBatch,recoverableReadBatchError} from '../src/main/operations/query-batch'
import {queryExecution} from '../src/shared/query-history'
import {SessionManager} from '../src/main/connections/manager'
test('B4 explain builds a single parameterized estimate and remains under native read policy',()=>{
 const query=explainStatement('mysql','-- NAME: Orders\nSELECT * FROM orders WHERE id = ?;',['9007199254740993'])
 assert.equal(inspectSql(query.sql,false).mode,'read')
 assert.deepEqual(query.parameters,['9007199254740993'])
 assert.throws(()=>explainStatement('mysql','SELECT 1; DELETE FROM orders',[]))
 assert.throws(()=>explainStatement('mysql','EXPLAIN ANALYZE SELECT 1',[]))
 assert.throws(()=>explainStatement('mysql','SELECT ?',[]))
 assert.throws(()=>explainStatement('mysql','SELECT ?',[9007199254740993]))
 assert.throws(()=>inspectSql(explainStatement('mysql','SELECT custom_function()',[]).sql,false))
 assert.throws(()=>inspectSql(explainStatement('mysql','SELECT 1 INTO OUTFILE "a"',[]).sql,false))
})
test('B4 native JSON plan preserves exact original and nested estimates, bounds visual traversal',()=>{
 const native='{"query_block":{"select_id":1,"nested_loop":[{"table":{"table_name":"orders","access_type":"ALL","rows_examined_per_scan":9007199254740993}},{"table":{"table_name":"items","access_type":"ref","key":"ix_id"}}]}}'
 const plan=parseQueryPlan('mysql',{columns:['EXPLAIN'],rows:[{EXPLAIN:'preview'}],rawRows:[{EXPLAIN:native}]})
 assert.equal(plan.native,native);assert.equal(plan.truncated,false)
 assert(plan.nodes.some(n=>n.label.includes('orders')&&n.warning==='scan'))
 assert(plan.nodes.some(n=>n.details.some(d=>d.name==='rows_examined_per_scan'&&d.value.startsWith('≈'))))
 assert(orderedPlanNodes(plan.nodes).some(n=>n.depth>1))
 assert(parseQueryPlan('mysql',{columns:['EXPLAIN'],rows:[{EXPLAIN:'incomplete'}]}).truncated)
 const many=JSON.stringify({query_block:Array.from({length:310},()=>({table:{table_name:'x'}}))})
 assert.equal(parseQueryPlan('mariadb',{columns:['EXPLAIN'],rows:[{EXPLAIN:many}]}).nodes.length,300)
})
test('B4 SQLite reads actual native plan without changing records',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dbex-b4-plan-')),path=join(dir,'fixture.sqlite')
 const seed=new DatabaseSync(path)
 seed.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, label TEXT); CREATE INDEX ix_label ON items(label); INSERT INTO items VALUES (1,'one'),(2,'two')");seed.close()
 const db=new SqliteOperations(path),read={writable:false,confirmed:false}
 try{
  const result=db.execute({action:'mysql.query',database:'main',...explainStatement('sqlite','SELECT id FROM items WHERE label=?',['one'])},read)
  const plan=parseQueryPlan('sqlite',result)
  assert(plan.nodes.some(n=>n.label.includes('ix_label')))
  assert.equal(db.execute({action:'mysql.query',sql:'SELECT COUNT(*) AS n FROM items'},read).rows[0]?.n,'2')
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
test('B4 leading names and signature hints ignore literal contents and nested argument separators',()=>{
 assert.equal(queryResultName('-- NAME: Orders\nSELECT 1'),'Orders')
 assert.equal(queryResultName('/*NAME: Revenue */ SELECT 2'),'Revenue')
 assert.equal(queryResultName("SELECT '-- NAME: not a label'"),undefined)
 assert.equal(queryResultName('-- NAME: '+ 'x'.repeat(81)+'\nSELECT 1'),undefined)
 assert.equal(resultTabLabel('SELECT 1',2,'Result'),'Result 2')
 assert.deepEqual(sqlFunctionContext("SELECT CONCAT('a,b', COALESCE(x, 0), ",'mysql','8.0.36'),{name:'CONCAT',args:['string','string'],activeParameter:1})
 assert.equal(sqlFunctionContext("SELECT ROUND(ABS(1), ",'mysql')?.activeParameter,1)
 assert.equal(sqlFunctionContext("SELECT JSON_EXTRACT('a,b', '$.",'mysql'),undefined)
 assert.equal(sqlFunctionContext("SELECT REGEXP_REPLACE(",'mysql','5.7.44'),undefined)
})
test('B4 read continuation preflights policy and tracks successful and failed ordinals, never ignores cancellation',async()=>{
 const m=new SessionManager(),session={info:{id:'fixture',kind:'mysql',transaction:false}}
 ;(m as any).sessions.set('fixture',session)
 const values=['SELECT 1 AS n','SELECT missing FROM absent','SELECT 3 AS n']
 const called:string[]=[]
 ;(m as any).executeQuery=async(_id:string,op:any)=>{called.push(op.sql);if(op.sql.includes('absent'))throw Error('DATABASE_ERROR: 数据库操作失败（ER_NO_SUCH_TABLE）。请检查语法、权限、字段类型和约束');return {columns:['n'],rows:[{n:op.sql.includes('3')?'3':'1'}]}}
 const request={database:'app',text:values.join('; '),parameters:[],limit:100,continueOnError:true}
 const batch=await m.executeReadBatch('fixture',request)
 assert.deepEqual(batch.items.map(i=>i.statement),[1,3]);assert.deepEqual(batch.errors?.map(e=>e.statement),[2]);assert.equal(called.length,3)
 assert.equal(queryExecution(new Date().toISOString(),10,undefined,undefined,batch).status,'failed')
 called.length=0
 await assert.rejects(m.executeReadBatch('fixture',{...request,text:'SELECT 1; DELETE FROM absent'}),/SQL_POLICY|READ_ONLY/)
 assert.equal(called.length,0)
 assert.throws(()=>planReadBatch('mysql',{...request,continueOnError:'yes'}))
 assert.throws(()=>planScriptBatch('mysql',{...request,text:'SELECT 1; UPDATE t SET a=1'},true))
 assert.throws(()=>planReadBatch('mysql',{...request,text:Array(101).fill('SELECT 1').join(';')}))
 assert(recoverableReadBatchError('DATABASE_ERROR: 数据库操作失败（ERR_SQLITE_ERROR）。'))
 assert(!recoverableReadBatchError('CANCELLED: 查询已停止'))
 assert(!recoverableReadBatchError('DATABASE_ERROR: 数据库操作失败（ECONNRESET）。'))
 ;(m as any).executeQuery=async(_id:string,op:any)=>{called.push(op.sql);throw Error('CANCELLED: 查询已停止')}
 const stopped=await m.executeReadBatch('fixture',request);assert.equal(stopped.failedAt,1);assert.equal(called.length,1)
})
