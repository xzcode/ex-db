import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectExtendedSql} from '../src/main/operations/extended-sql-policy'
import {verifyOracleReadReferences} from '../src/main/operations/extended-sql-read-references'
import type {NativeMetadata} from '../src/main/operations/extended-sql-dialect'

const metadata:NativeMetadata={schema:'APP',entity:'ITEMS',tableType:'table',columns:['ID','NOTE','AMOUNT','MOMENT'].map(name=>({name,type:'VARCHAR2(200)',nullable:true,generated:false,identity:false,comment:''})),primaryKeys:['ID'],indexes:[]}
const resolve=async(schema:string,table:string)=>{assert.equal(schema,'APP');assert.equal(table,'ITEMS');return metadata}
test('B14 Oracle-family constants and native builtins on DUAL need no application DUAL table',async()=>{
 for(const kind of ['oracle','dm','yashandb'] as const)for(const sql of ['SELECT 1 FROM DUAL','SELECT 1 AS answer FROM SYS.DUAL',"SELECT LOWER('A') AS value FROM DUAL",'SELECT SYSDATE FROM DUAL',"SELECT SYS_CONTEXT('USERENV','CURRENT_SCHEMA') FROM DUAL"]){
  const checked=inspectExtendedSql(kind,sql)
  await verifyOracleReadReferences(kind,checked.sql,'APP',async()=>{throw Error('DUAL must not resolve through APP metadata')})
 }
})
test('B14 Oracle-family raw reads resolve real fields, aliases, predicates and aggregates',async()=>{
 for(const sql of [
  'SELECT NOTE FROM APP.ITEMS WHERE ID = :1 ORDER BY NOTE ASC',
  'SELECT i.NOTE AS shown FROM APP.ITEMS i WHERE i.ID = :1 ORDER BY shown',
  'SELECT SUM(AMOUNT) total, COUNT(*) n FROM APP.ITEMS GROUP BY NOTE ORDER BY total',
  'SELECT CAST(AMOUNT AS NUMBER(38,9)) value FROM APP.ITEMS',
  'SELECT EXTRACT(YEAR FROM MOMENT) yr FROM APP.ITEMS WHERE MOMENT IS NOT NULL',
  'SELECT * FROM ITEMS',
  'SELECT i.* FROM ITEMS i',
  'SELECT APP.ITEMS.NOTE FROM APP.ITEMS',
 ]){const checked=inspectExtendedSql('oracle',sql);await verifyOracleReadReferences('oracle',checked.sql,'APP',resolve)}
})
test('B14 Oracle-family rejects bare zero-argument stored functions and complex unresolved references',async()=>{
 for(const sql of [
  'SELECT APP.NEW_SAL FROM DUAL',
  'SELECT NEW_SAL FROM APP.ITEMS',
  'SELECT NEW_SAL ID FROM APP.ITEMS',
  'SELECT ID AS NEW_SAL, NEW_SAL FROM APP.ITEMS',
  'SELECT i.NEW_SAL FROM APP.ITEMS i',
  'SELECT ID FROM APP.ITEMS ORDER BY APP.NEW_SAL',
  'SELECT ID FROM APP.ITEMS, DUAL',
  'SELECT i.ID FROM APP.ITEMS i JOIN APP.ITEMS j ON i.ID=j.ID',
  'WITH x AS (SELECT ID FROM APP.ITEMS) SELECT ID FROM x',
  'SELECT ID FROM APP.ITEMS WHERE ID IN (SELECT APP.NEW_SAL FROM DUAL)',
  'SELECT FIRST FROM DUAL','SELECT LAST FROM DUAL','SELECT CURRENT FROM DUAL','SELECT FOLLOWING FROM DUAL','SELECT UNBOUNDED FROM DUAL','SELECT OVER FROM DUAL','SELECT 1+FIRST FROM DUAL','SELECT CURRENT_SCHEMA FROM DUAL','SELECT CURRENT_TIME FROM DUAL',
  'SELECT DISTINCT NEW_SAL FROM DUAL','SELECT ALL NEW_SAL FROM DUAL',
  'SELECT 1 AS NEW_SAL FROM DUAL GROUP BY NEW_SAL','SELECT 1 AS NEW_SAL FROM DUAL ORDER BY ABS(NEW_SAL)','SELECT 1 AS NEW_SAL FROM DUAL ORDER BY NEW_SAL+1',
  'SELECT ITEMS.ID FROM APP.ITEMS i','SELECT APP.ITEMS.ID FROM APP.ITEMS i',
  'SELECT CAST(1 AS UUID) FROM DUAL','SELECT CAST(1 AS TEXT) FROM DUAL',
 ])await assert.rejects(verifyOracleReadReferences('oracle',sql,'APP',resolve),/SQL_POLICY/,sql)
 for(const kind of ['oracle','dm','yashandb'] as const)for(const fn of ['GETDATE','GETUTCDATE','DB_NAME','DATE_PART','JSON_ARRAY_LENGTH'])assert.throws(()=>inspectExtendedSql(kind,'SELECT '+fn+'() FROM DUAL'),/SQL_POLICY/,kind+': '+fn)
})
