import type {Document} from 'mongodb'
import {normalizeMaintenance,maintenanceWrites,mysqlMaintenanceSql,sqliteMaintenanceSql,supportsMysqlMaintenance,mongoMaintenanceCommand,type MysqlMaintenance,type SqliteMaintenance,type MongoMaintenance,type MaintenanceReport,type MaintenanceItem} from '../../shared/database-maintenance'
import type {OperationResult,SqlRow} from '../../shared/types'
import {requireWrite,checkAborted,emptyResult,type OperationContext} from './common'
const fail=()=>Error('MAINTENANCE: 无法完整读取维护结果')
const msg=(v:unknown)=>typeof v==='string'?v.slice(0,512):''
export function maintenanceResult(report:MaintenanceReport):OperationResult{return {...emptyResult(''),maintenance:report,queryReadOnly:true}}
function gate(op:MysqlMaintenance|SqliteMaintenance|MongoMaintenance,ctx:OperationContext){if(maintenanceWrites(op))requireWrite(ctx);else if(!ctx.confirmed)throw Error('CONFIRMATION_REQUIRED: 维护操作需要明确确认')}
async function batch(op:MysqlMaintenance|MongoMaintenance,targets:string[],ctx:OperationContext,run:(target:string)=>Promise<MaintenanceItem>){
 const report:MaintenanceReport={mode:op.mode,total:targets.length,items:[],remaining:[]}
 for(const [i,target] of targets.entries()){
  if(ctx.signal?.aborted){report.remaining=targets.slice(i);break}
  let item:MaintenanceItem
  try{item=await run(target)}catch(e){const code=String((e as {code?:unknown;codeName?:unknown})?.codeName??(e as {code?:unknown})?.code??'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80);item={target,state:maintenanceWrites(op)||ctx.signal?.aborted?'uncertain':'failed',messages:['MAINTENANCE: '+code]}}
  report.items.push(item)
  if(item.state==='failed'||item.state==='uncertain'){report.remaining=targets.slice(i+1);break}
 }
 return maintenanceResult(report)
}
export interface MysqlMaintenanceDriver{transactionActive:boolean;query:(sql:string,params:string[],limit:number,prepared:boolean)=>Promise<{rows:SqlRow[];truncated?:boolean}>}
export async function executeMysqlMaintenance(kind:'mysql'|'mariadb',input:MysqlMaintenance,ctx:OperationContext,driver:MysqlMaintenanceDriver){
 const op=normalizeMaintenance(input);if(op.action!=='mysql.maintenance')throw fail()
 if(driver.transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 gate(op,ctx)
 for(const table of op.tables){
  checkAborted(ctx.signal)
  const r=await driver.query('SELECT TABLE_NAME,TABLE_TYPE,ENGINE FROM information_schema.TABLES WHERE BINARY TABLE_SCHEMA=BINARY ? AND BINARY TABLE_NAME=BINARY ? LIMIT 2',[op.database,table],2,true),row=r.rows[0]
  if(r.truncated||r.rows.length!==1||row?.TABLE_NAME!==table||row.TABLE_TYPE!=='BASE TABLE'||typeof row.ENGINE!=='string'||!supportsMysqlMaintenance(kind,op.mode,row.ENGINE))throw Error('MAINTENANCE: 对象不存在或存储引擎不支持所选维护操作')
 }
 return batch(op,op.tables,ctx,async target=>{
  const r=await driver.query(mysqlMaintenanceSql(op,target),[],100,false)
  if(r.truncated||!r.rows.length)throw fail()
  const types=r.rows.map(x=>msg(x.Msg_type).toLowerCase()),messages=r.rows.slice(0,20).map(x=>msg(x.Msg_type)+': '+msg(x.Msg_text))
  if(r.rows.length>20)messages.push('…')
  const ok=r.rows.some(x=>msg(x.Msg_type).toLowerCase()==='status'&&msg(x.Msg_text).toUpperCase()==='OK')
  return {target,state:types.includes('error')?'failed':!ok||types.includes('warning')||types.includes('note')?'warning':'ok',messages}
 })
}
export function executeSqliteMaintenance(input:SqliteMaintenance,ctx:OperationContext,driver:{transactionActive:boolean;read:(sql:string)=>OperationResult;write:(sql:string)=>void}){
 const op=normalizeMaintenance(input);if(op.action!=='sqlite.maintenance')throw fail()
 if(driver.transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 gate(op,ctx)
 const item:MaintenanceItem={target:'main',state:'ok',messages:[]},writing=maintenanceWrites(op),sql=sqliteMaintenanceSql(op)
 try{
  if(writing){driver.write(sql);item.messages=['OK']}
  else{
   const r=driver.read(sql),values=r.rows.map(row=>op.mode==='foreignKeyCheck'?JSON.stringify(row):Object.values(row).join(' '))
   item.state=r.truncated||(op.mode==='foreignKeyCheck'?values.length!==0:values.length!==1||values[0]!=='ok')?'failed':'ok'
   item.messages=values.slice(0,20).map(x=>x.slice(0,512))
   if(!item.messages.length&&item.state==='ok')item.messages=['OK']
   if(r.truncated||values.length>20)item.messages.push('…')
  }
 }catch{item.state=writing?'uncertain':'failed';item.messages=['MAINTENANCE: SQLite native operation failed']}
 return maintenanceResult({mode:op.mode,total:1,items:[item],remaining:[]})
}
export async function executeMongoMaintenance(input:MongoMaintenance,ctx:OperationContext,driver:{exists:(db:string,collection:string)=>Promise<boolean>;command:(db:string,command:Document)=>Promise<Document>}){
 const op=normalizeMaintenance(input);if(op.action!=='mongo.maintenance')throw fail();gate(op,ctx)
 for(const c of op.collections){checkAborted(ctx.signal);if(!await driver.exists(op.database,c))throw Error('MAINTENANCE: 对象不存在或不支持所选维护操作')}
 return batch(op,op.collections,ctx,async target=>{
  const r=await driver.command(op.database,mongoMaintenanceCommand(op,target));if(r.ok!==1||r.writeConcernError)throw fail()
  if(op.mode==='compact')return {target,state:'ok',messages:[r.bytesFreed!==undefined?'bytesFreed: '+String(r.bytesFreed).slice(0,100):'compact: OK']}
  if(typeof r.valid!=='boolean')throw fail()
  const messages=['valid: '+String(r.valid)]
  for(const k of ['warnings','errors'] as const){const list=r[k];if(Array.isArray(list)){messages.push(...list.slice(0,9).map(x=>k+': '+msg(x)));if(list.length>9)messages.push(k+': …')}}
  return {target,state:r.valid?(Array.isArray(r.warnings)&&r.warnings.length?'warning':'ok'):'failed',messages}
 })
}
