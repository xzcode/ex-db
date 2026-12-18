import {schemaModelError,validateSchemaModel,type SchemaModelDocument,type SchemaModelSummary} from '../../shared/schema-model'

export interface SchemaModelPersistence {
 ids():Promise<string[]>
 read(id:string):Promise<unknown|undefined>
 write(id:string,document:SchemaModelDocument):Promise<void>
 remove(id:string):Promise<void>
}
export function schemaModelId(value:unknown):string{
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(value))throw schemaModelError('模型标识无效')
 return value
}
/** Each model has its own atomic encrypted file. Edits serialize and compare
 * the saved timestamp, so another window cannot silently overwrite a model. */
export class SchemaModelStore {
 private pending:Promise<unknown>=Promise.resolve()
 constructor(private readonly io:SchemaModelPersistence){}
 private run<T>(action:()=>Promise<T>):Promise<T>{const task=this.pending.then(action,action);this.pending=task.catch(()=>{});return task}
 private async read(id:string){
  const raw=await this.io.read(schemaModelId(id))
  if(raw===undefined)return undefined
  const model=validateSchemaModel(raw)
  if(model.id!==id)throw schemaModelError('模型标识与本地文件不一致')
  return model
 }
 list():Promise<SchemaModelSummary[]>{return this.run(async()=>{
  const result:SchemaModelSummary[]=[]
  for(const id of await this.io.ids()){
   const model=await this.read(id)
   if(model)result.push({id:model.id,name:model.name,kind:model.kind,database:model.database,updatedAt:model.updatedAt,tableCount:model.tables.filter(t=>!t.removed).length})
  }
  return result.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.name.localeCompare(b.name))
 })}
 get(id:string):Promise<SchemaModelDocument>{return this.run(async()=>{
  const model=await this.read(id)
  if(!model)throw schemaModelError('未找到已保存的模型')
  return structuredClone(model)
 })}
 save(input:unknown):Promise<SchemaModelDocument>{return this.run(async()=>{
  const model=validateSchemaModel(input),old=await this.read(model.id)
  if(old&&(old.updatedAt!==model.updatedAt||old.createdAt!==model.createdAt))throw schemaModelError('模型已在其他窗口修改，请重新打开后重试')
  const updatedAt=new Date(Math.max(Date.now(),old?Date.parse(old.updatedAt)+1:0)).toISOString()
  const saved=validateSchemaModel({...model,createdAt:old?.createdAt||model.createdAt,updatedAt})
  await this.io.write(saved.id,saved)
  return structuredClone(saved)
 })}
 remove(id:string,expectedUpdatedAt?:string):Promise<void>{return this.run(async()=>{
  const model=await this.read(id)
  if(!model)throw schemaModelError('未找到已保存的模型')
  if(expectedUpdatedAt!==undefined&&model.updatedAt!==expectedUpdatedAt)throw schemaModelError('模型已在其他窗口修改，请重新打开后重试')
  await this.io.remove(id)
 })}
}
