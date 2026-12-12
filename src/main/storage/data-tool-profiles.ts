import {randomUUID} from 'node:crypto'
import {normalizeDataTool,type DataToolProfile,type DataToolScope} from '../../shared/data-tool-profile'
type IO={read():Promise<DataToolProfile[]>;write(values:DataToolProfile[]):Promise<void>}
const matches=(p:DataToolProfile,s:DataToolScope)=>p.connectionId===s.connectionId&&p.kind===s.kind&&p.database===s.database&&p.entity===s.entity&&p.tool===s.tool
export class DataToolProfileStore{
 private pending:Promise<unknown>=Promise.resolve()
 constructor(private readonly io:IO){}
 private run<T>(fn:()=>Promise<T>):Promise<T>{const next=this.pending.then(fn,fn);this.pending=next.catch(()=>{});return next}
 private async read(){const values=await this.io.read();if(!Array.isArray(values))throw Error('INVALID_PROFILE: 数据工具配置无效');return values}
 list(scope:DataToolScope){return this.run(async()=>structuredClone((await this.read()).filter(p=>matches(p,scope))))}
 save(scope:DataToolScope,draft:unknown,id?:string){return this.run(async()=>{
  const normalized=normalizeDataTool(scope,draft),values=await this.read(),old=id===undefined?undefined:values.find(p=>p.id===id&&matches(p,scope))
  if(id!==undefined&&!old)throw Error('INVALID_PROFILE: 数据工具配置不存在')
  if(values.some(p=>matches(p,scope)&&p.id!==id&&p.name.toLowerCase()===normalized.name.toLowerCase()))throw Error('INVALID_PROFILE: 数据工具配置名称已存在')
  const entry:DataToolProfile={...scope,...normalized,id:old?.id||randomUUID(),updatedAt:new Date().toISOString()}
  const next=[entry,...values.filter(p=>p.id!==entry.id)]
  if(next.length>1000||Buffer.byteLength(JSON.stringify(next))>8*1024*1024)throw Error('INVALID_PROFILE: 数据工具配置过大')
  await this.io.write(next);return entry
 })}
 remove(scope:DataToolScope,id:string){return this.run(async()=>{const values=await this.read();await this.io.write(values.filter(p=>p.id!==id||!matches(p,scope)))})}
}
