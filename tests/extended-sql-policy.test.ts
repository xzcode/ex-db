import test from 'node:test'
import assert from 'node:assert/strict'
import { extendedSqlKinds } from '../src/shared/extended-sql'
import { bindExtendedSql, inspectExtendedSql, nativePlaceholder, quoteExtendedIdentifier } from '../src/main/operations/extended-sql-policy'
import { compileExtendedFilter, paginateSql, scalarEditableType } from '../src/main/operations/extended-sql-dialect'

test('B14 native SQL refuses stacked, disguised write and external-access reads for every engine',()=>{
  const forbidden=["SELECT 1; DELETE FROM users",'WITH changed AS (DELETE FROM users RETURNING id) SELECT * FROM changed','SELECT 1 INTO copy_table','SELECT pg_catalog.setval(\'s\', 4)','SELECT schema_name.unknown_fn(1)','SELECT "ABS"(1)','SELECT seq.NEXTVAL FROM dual','SELECT * FROM OPENROWSET(\'x\')','SELECT * FROM t FOR UPDATE','SELECT /*+ unsafe */ 1','SELECT /* nested /* x */ DELETE */ 1','SELECT 1 AS x; COMMIT','COPY t TO PROGRAM \'anything\'','EXEC xp_cmdshell \'anything\'','SET ROLE admin']
  for(const kind of extendedSqlKinds)for(const sql of forbidden)assert.throws(()=>inspectExtendedSql(kind,sql),/SQL_POLICY/,kind+': '+sql)
})
test('B14 native SQL lexing keeps string content inert and qualifies PostgreSQL builtins',()=>{
  const pg=inspectExtendedSql('postgresql',"SELECT lower('DELETE; NEXTVAL'), $1::numeric /* safe */;")
  assert.equal(pg.mode,'read');assert.match(pg.sql,/pg_catalog\.lower/);assert.doesNotMatch(pg.sql,/;\s*$/)
  assert.equal(inspectExtendedSql('oracle',"SELECT 'quote'';drop table x' FROM dual").mode,'read')
  assert.equal(inspectExtendedSql('sqlserver','SELECT [a]]b] FROM [dbo].[t] ORDER BY [a]]b] OFFSET 0 ROWS FETCH NEXT 100 ROWS ONLY').mode,'read')
  assert.throws(()=>inspectExtendedSql('postgresql','SELECT 1::custom_type'),/自定义类型/)
  assert.throws(()=>inspectExtendedSql('postgresql',"SELECT E'\\x'"),/SQL_POLICY/)
  assert.throws(()=>inspectExtendedSql('postgresql','SELECT $$hidden; select$$'),/SQL_POLICY/)
})
test('B14 write statements stay native, scoped and single-statement',()=>{
  assert.equal(inspectExtendedSql('sqlserver','CREATE TABLE [dbo].[dbex_b14_x] ([id] BIGINT PRIMARY KEY, [amount] DECIMAL(38,9), [note] NVARCHAR(100), [moment] DATETIME2(7))').mode,'write')
  assert.equal(inspectExtendedSql('sqlserver','UPDATE [dbo].[dbex_b14_x] SET [note]=? OUTPUT INSERTED.[id] WHERE [id] IN (1,2,3)').mode,'write')
  assert.equal(inspectExtendedSql('oracle','CREATE TABLE APP.T (ID NUMBER(19), NOTE VARCHAR2(100), MOMENT TIMESTAMP(6))').mode,'write')
  assert.throws(()=>inspectExtendedSql('sqlserver','UPDATE dbo.t SET value=DATETIME2(7)'),/SQL_POLICY/)
  assert.throws(()=>inspectExtendedSql('sqlserver','UPDATE dbo.t SET value=dbo.DATETIME2(7)'),/SQL_POLICY/)
  assert.equal(inspectExtendedSql('sqlserver','SELECT CAST(1 AS DECIMAL(38,9)), CONVERT(DATETIME2(7),?)').mode,'read')
  for(const kind of extendedSqlKinds){
    assert.equal(inspectExtendedSql(kind,'CREATE TABLE app.records (id INTEGER PRIMARY KEY, value VARCHAR(100))').ddl,true)
    assert.equal(inspectExtendedSql(kind,'INSERT INTO app.records (id,value) VALUES (?,?)').mode,'write')
    assert.equal(inspectExtendedSql(kind,'UPDATE app.records SET value = UPPER(?) WHERE id = ?').mode,'write')
    assert.throws(()=>inspectExtendedSql(kind,'UPDATE sys.records SET value = 1'),/系统模式/)
    assert.throws(()=>inspectExtendedSql(kind,'CREATE FUNCTION foo() RETURNS INTEGER'),/SQL_POLICY/)
    assert.throws(()=>inspectExtendedSql(kind,'INSERT INTO app.records (id) VALUES (malicious_fn())'),/SQL_POLICY/)
  }
})
test('B14 binding distinguishes native ordinals from inert strings/comments and refuses ambiguity',()=>{
  for(const kind of extendedSqlKinds){
    const bound=bindExtendedSql(kind,"SELECT ? AS a, '?' AS b, ? AS c -- ?",['9007199254740993',null])
    assert.equal(bound.sql,`SELECT ${nativePlaceholder(kind,1)} AS a, '?' AS b, ${nativePlaceholder(kind,2)} AS c -- ?`)
    assert.deepEqual(bound.parameters,['9007199254740993',null])
    assert.throws(()=>bindExtendedSql(kind,'SELECT ?',[]),/不匹配/)
    assert.throws(()=>bindExtendedSql(kind,'SELECT ?', [9007199254740992]),/INVALID_INPUT/)
  }
  assert.deepEqual(bindExtendedSql('postgresql','SELECT $1, $1, $2',[1,'a']).parameters,[1,'a'])
  assert.throws(()=>bindExtendedSql('postgresql','SELECT $2',[1]),/编号/)
  assert.throws(()=>bindExtendedSql('oracle','SELECT $1',[1]),/方言/)
  assert.throws(()=>bindExtendedSql('sqlserver','SELECT @p1, ?',[1,2]),/混用/)
})
test('B14 native identifiers and pagination preserve quoting and dialect',()=>{
  assert.equal(quoteExtendedIdentifier('sqlserver','a]b'),'[a]]b]')
  assert.equal(quoteExtendedIdentifier('oracle','a"b'),'"a""b"')
  assert.match(paginateSql('postgresql','SELECT * FROM t',100,20),/LIMIT 20 OFFSET 100$/)
  assert.match(paginateSql('sqlserver','SELECT * FROM t',100,20),/ORDER BY \(SELECT NULL\) OFFSET 100 ROWS FETCH NEXT 20 ROWS ONLY$/)
  assert.match(paginateSql('oracle','SELECT * FROM t',100,20),/OFFSET 100 ROWS FETCH NEXT 20 ROWS ONLY$/)
  assert.throws(()=>paginateSql('dm','SELECT * FROM t',-1,20),/INVALID_INPUT/)
})
test('B14 visual filter uses native binds, field validation and literal wildcard escaping',()=>{
  const filter={join:'and',groups:[{join:'and',rules:[{field:'name',operator:'contains',type:'String',value:'10%_[x]'},{field:'id',operator:'gte',type:'Long',value:'9007199254740993'}]}],sort:[{field:'id',direction:-1}]}
  const pg=compileExtendedFilter('postgresql','public','t',filter,new Set(['id','name']))
  assert.match(pg.sql,/"name" LIKE \$1 ESCAPE '!'/);assert.match(pg.sql,/"id" >= \$2/);assert.match(pg.sql,/ORDER BY "id" DESC$/)
  assert.deepEqual(pg.parameters,['%10!%!_[x]%','9007199254740993'])
  const ms=compileExtendedFilter('sqlserver','dbo','t',filter)
  assert.match(ms.sql,/\[name\] LIKE @p1/);assert.equal(ms.parameters[0],'%10!%!_![x]%')
  assert.throws(()=>compileExtendedFilter('dm','A','T',filter,new Set(['id'])),/INVALID_FILTER/)
  assert.throws(()=>compileExtendedFilter('oracle','A','T',{join:'and',groups:[],sort:[],raw:{text:'1=1; delete from t',parameters:[]}}),/INVALID_FILTER/)
})
test('B14 filters keep OR/AND grouping and numeric precision',()=>{
  const plan=compileExtendedFilter('oracle','APP','T',{join:'or',groups:[{join:'or',rules:[{field:'N',operator:'eq',type:'Decimal128',value:'12345678901234567890.123456789'}]},{join:'and',rules:[{field:'S',operator:'null',type:'String',value:''},{field:'S',operator:'notEmpty',type:'String',value:''}]}],sort:[]})
  assert.deepEqual(plan.parameters,['12345678901234567890.123456789']);assert.match(plan.sql,/ OR /);assert.match(plan.sql,/IS NULL AND "S" IS NOT NULL/)
  assert.match(plan.countSql,/FETCH NEXT 10001 ROWS ONLY/)
})
test('B14 scalar editing explicitly excludes binary, arrays, LOB and engine-specific custom types',()=>{
  for(const type of ['bigint','numeric(38,10)','VARCHAR2(200)','timestamp with time zone','datetimeoffset(7)','uuid'])assert.equal(scalarEditableType(type),true,type)
  for(const type of ['BLOB','CLOB','JSONB','bytea','ARRAY _int8','USER-DEFINED custom','integer[]','rowversion','binary(8)','geometry'])assert.equal(scalarEditableType(type),false,type)
})
test('B14 rejects semicolonless T-SQL command stacking and disguised custom casts or builtins',()=>{
  for(const ending of ['\r','\n','\r\n','\u0085','\u2028','\u2029'])assert.throws(()=>inspectExtendedSql('sqlserver','SELECT 1 -- ignored'+ending+'DELETE FROM dbo.t'),/SQL_POLICY/)
  assert.throws(()=>inspectExtendedSql('sqlserver',"SELECT 1 SETUSER 'dbo'"),/SQL_POLICY/)
  for(const sql of ['SELECT 1 KILL 53','SELECT 1 DBCC FREEPROCCACHE','SELECT 1 SHUTDOWN','SELECT 1 DENY SELECT ON dbo.t TO public','SELECT 1 WAITFOR DELAY \'00:00:01\'','SELECT 1 FETCH NEXT FROM x','UPDATE dbo.t SET n=1 UPDATE dbo.t SET n=2','UPDATE dbo.t SET n=dbo.ABS(1)','SELECT CAST(\'x\' AS public.side_effect_type)','SELECT CONVERT(dbo.custom_type,1)'])assert.throws(()=>inspectExtendedSql('sqlserver',sql),/SQL_POLICY/,sql)
  for(const kind of extendedSqlKinds){assert.throws(()=>inspectExtendedSql(kind,"SELECT CAST('x' AS public.side_effect_type)"),/SQL_POLICY/);assert.equal(inspectExtendedSql(kind,'SELECT CAST(1 AS DECIMAL(20,2))').mode,'read')}
  assert.equal(scalarEditableType('BIT','sqlserver'),true)
  assert.equal(scalarEditableType('BIT(8)','postgresql'),false)
  assert.equal(scalarEditableType('VARBIT','gaussdb'),false)
  assert.equal(inspectExtendedSql('dm','UPDATE SYSDBA.business_rows SET value=1').mode,'write')
})
