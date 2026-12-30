import type { Page } from '@playwright/test'

// The bridge is replaced only in tests; the application never supplies fake database data.
export async function installBridge(page: Page) {
  await page.addInitScript(() => {

    const calls: Record<string, unknown>[] = []
    const migrationJobs:any[]=[]
    let fileJob:any=null,compareJob:any=null,compareBatch:any[]=[],syncPlan:any=null,syncJob:any=null
    const sessions: Record<string, any> = {}
    const savedObjects: any[] = []
    const additionalDbs: Record<string,string[]> = {}
    const createdObjects: Record<string,string[]> = {}
    const renamedObjects: Record<string,string> = {}
    const mongoViews:Record<string,Record<string,{source:string;pipeline:string;collation:string}>>={}
    const viewsFor=(database:string)=>mongoViews[database]||(mongoViews[database]={users_view:{source:'users',pipeline:'[{"$match":{"active":true}}]',collation:'{"locale":"simple"}'}})

    const rows = [{ id: '1', name: 'Ada', email: 'ada@example.test' }]
    const document = '{"_id":{"$oid":"64b000000000000000000001"},"name":"Ada","createdAt":{"$date":{"$numberLong":"1700000000000"}},"score":{"$numberInt":"7"},"nullable":null,"nested":{"values":[{"$numberLong":"99"},"99"]}}'
    const secondDocument = '{"_id":{"$oid":"64b000000000000000000002"},"name":"Grace","score":"7","nullable":"NULL"}'
    const thirdDocument = '{"_id":{"$oid":"64b000000000000000000003"},"name":"Lin","score":{"$numberDouble":"7.0"}}'
    const mongoMetadata = [
      { type: 'Document', children: { _id: 'ObjectId', name: 'String', createdAt: 'Date', score: 'Int32', nullable: 'Null', nested: { type: 'Document', children: { values: { type: 'Array', children: { '0': 'Int64', '1': 'String' } } } } } },
      { type: 'Document', children: { _id: 'ObjectId', name: 'String', score: 'String', nullable: 'String' } },
      { type: 'Document', children: { _id: 'ObjectId', name: 'String', score: 'Double' } },
    ]
    const configs = [
      { id: 'sql', name: 'MySQL Local', kind: 'mysql', host: '127.0.0.1', port: 3306 },
      { id: 'mongo', name: 'Mongo Local', kind: 'mongodb', host: '127.0.0.1', port: 27017 },
      { id: 'redis', name: 'Redis Local', kind: 'redis', host: '127.0.0.1', port: 6379 },
      { id: 'sql2', name: 'MySQL Other', kind: 'mysql', host: '127.0.0.2', port: 3306 },
      {id:'ch',name:'ClickHouse Local',kind:'clickhouse',host:'127.0.0.1',port:8123},
      {id:'maria',name:'MariaDB Local',kind:'mariadb',host:'127.0.0.1',port:3306},
    ].map(value => ({ ...value, sshEnabled: false, tlsEnabled: false }))
    const grid = (values: Record<string, string>[]) => ({ columns: Object.keys(values[0] || {}), rows: values })
    ;(window as any).__dbexCalls = calls
    ;(window as any).dbex = {
      windowChrome:localStorage.getItem('mock.window-chrome')==='mac-native-controls'?'mac-native-controls':'native',
      workspaceWindowId:localStorage.getItem('mock.workspace-window')||'primary',
      async newWorkspaceWindow(){calls.push({action:'newWorkspaceWindow'});return true},
      async closeDataCompare(){calls.push({action:'closeDataCompare'});compareJob=null;compareBatch=[];syncPlan=null;syncJob=null},
      async startDataCompare(request:any){calls.push({action:'startDataCompare',request});compareJob={id:'compare-fixture',request,kind:'mysql',state:'running',phase:'source',startedAt:Date.now(),sourceRead:0,targetRead:0,bytesRead:0,keys:['id'],counts:{sourceOnly:0,targetOnly:0,changed:0,same:0}};return structuredClone(compareJob)},
      async startCompareBatch(requests:any[]){
       calls.push({action:'startCompareBatch',requests})
       compareBatch=requests.map((request,i)=>({id:'compare-batch-'+i,request,kind:'mysql',state:'running',phase:'source',startedAt:Date.now(),sourceRead:0,targetRead:0,bytesRead:0,keys:['id'],counts:{sourceOnly:0,targetOnly:0,changed:0,same:0}}))
       return structuredClone(compareBatch)
      },
      async listComparisons(){
       const list=compareBatch.length?compareBatch:compareJob?[compareJob]:[]
       for(const j of list)if(j.state==='running')Object.assign(j,{state:'completed',phase:'finished',sourceRead:4,targetRead:4,counts:{sourceOnly:1,targetOnly:1,changed:1,same:2}})
       return structuredClone(list)
      },
      async listComparePresets(){return JSON.parse(localStorage.getItem('mock.compare-presets')||'[]')},
      async saveComparePreset(input:any,id?:string){
       const list=JSON.parse(localStorage.getItem('mock.compare-presets')||'[]'),value={id:id||crypto.randomUUID(),name:input.name,requests:input.requests,updatedAt:new Date().toISOString()}
       localStorage.setItem('mock.compare-presets',JSON.stringify([...list.filter((p:any)=>p.id!==value.id),value]));calls.push({action:'saveComparePreset',input,id});return structuredClone(value)
      },
      async removeComparePreset(id:string){localStorage.setItem('mock.compare-presets',JSON.stringify(JSON.parse(localStorage.getItem('mock.compare-presets')||'[]').filter((p:any)=>p.id!==id)))},
      async prepareDataSync(input:any){
       calls.push({action:'prepareDataSync',input})
       const jobs=compareBatch.length?compareBatch:[compareJob]
       const entries=input.selections.map((sel:any)=>{
        const job=jobs.find(j=>j.id===sel.comparisonId),counts={sourceOnly:sel.kinds.includes('source-only')&&(!sel.ids||sel.ids.includes(2))?1:0,changed:sel.kinds.includes('changed')&&(!sel.ids||sel.ids.includes(1))?1:0,targetOnly:sel.kinds.includes('target-only')&&(!sel.ids||sel.ids.includes(3))?1:0,same:0}
        return {comparisonId:job.id,request:job.request,kind:job.kind,counts,writable:job.kind!=='clickhouse'}
       })
       const counts=entries.reduce((a:any,e:any)=>({sourceOnly:a.sourceOnly+e.counts.sourceOnly,changed:a.changed+e.counts.changed,targetOnly:a.targetOnly+e.counts.targetOnly,same:0}),{sourceOnly:0,changed:0,targetOnly:0,same:0})
       syncPlan={id:'sync-plan-fixture',createdAt:Date.now(),expiresAt:Date.now()+600000,entries,counts,writable:entries.every((e:any)=>e.writable)};return structuredClone(syncPlan)
      },
      async exportDataSyncPlan(id:string){calls.push({action:'exportDataSyncPlan',id});return true},
      async applyDataSync(id:string){
       calls.push({action:'applyDataSync',id});syncJob={id:'sync-fixture',planId:id,state:'running',startedAt:Date.now(),total:syncPlan.counts.sourceOnly+syncPlan.counts.changed+syncPlan.counts.targetOnly,committed:0,pending:0,objects:syncPlan.entries.map((e:any)=>({comparisonId:e.comparisonId,request:e.request,state:'queued',committed:0,pending:0}))};return structuredClone(syncJob)
      },
      async getDataSync(id:string){
       if(syncJob?.id!==id)throw Error('missing sync')
       if(syncJob.state==='running'){syncJob.state='completed';syncJob.committed=syncJob.total;syncJob.endedAt=Date.now();for(const o of syncJob.objects){o.state='completed';o.committed=syncPlan.entries.find((e:any)=>e.comparisonId===o.comparisonId).counts.changed}}
       return structuredClone(syncJob)
      },
      async cancelDataSync(id:string){if(syncJob?.id===id)syncJob.state='cancelled'},
      async listDataSyncHistory(){return syncJob?[structuredClone(syncJob)]:[]},
      async removeDataSyncHistory(id:string){if(syncJob?.id===id)syncJob=null},
      async getDataCompare(id:string){if(compareJob?.id!==id)throw Error('missing comparison');if(compareJob.state==='running')Object.assign(compareJob,{state:'completed',phase:'finished',sourceRead:4,targetRead:4,counts:{sourceOnly:1,targetOnly:1,changed:1,same:2}});return structuredClone(compareJob)},
      async listDataDifferences(id:string,filter:string,offset:number,limit:number){calls.push({action:'listDataDifferences',id,filter,offset,limit});const all=[{id:1,kind:'changed',key:'{"id":"9223372036854775807"}'},{id:2,kind:'source-only',key:'{"id":2}'},{id:3,kind:'target-only',key:'{"id":3}'}];const items=filter==='all'?all:all.filter(v=>v.kind===filter);return {items:items.slice(offset,offset+limit),total:items.length,offset,limit}},
      async getDataDifference(id:string,recordId:number){calls.push({action:'getDataDifference',id,recordId});return {id:recordId,kind:'changed',key:'{"id":"9223372036854775807"}',source:'{"name":"source"}',target:'{"name":"target"}',sourceTruncated:false,targetTruncated:false,changedFields:['name']}},
      async cancelDataCompare(id:string){if(compareJob?.id===id)compareJob.state='cancelled'},
      async previewMaskedTransfer(id:string,request:any){
        calls.push({action:'previewMaskedTransfer',id,request})
        const rows=request.rows.map((r:any)=>Object.fromEntries(request.fields.filter((f:any)=>Object.hasOwn(r,f.source)).map((f:any)=>[f.target,r[f.source]])))
        const plan={id:'mask-cross-plan',sourceLabel:'Source / '+request.sourceDatabase,targetLabel:'Target / '+request.targetDatabase+'/'+request.targetEntity,targetKind:configs.find(c=>c.id===request.targetConnectionId)?.kind,count:rows.length,fields:request.fields.map((f:any)=>f.target),sample:rows.slice(0,20),expiresAt:Date.now()+600000}
        ;(window as any).__dbexMaskedPlan=plan;return structuredClone(plan)
      },
      async discardMaskedTransfer(id:string,planId:string){calls.push({action:'discardMaskedTransfer',id,planId});if((window as any).__dbexMaskedPlan?.id===planId)(window as any).__dbexMaskedPlan=null},
      async runMaskedTransfer(id:string,planId:string){calls.push({action:'runMaskedTransfer',id,planId});const plan=(window as any).__dbexMaskedPlan;if(!plan||plan.id!==planId)throw Error('MASK_TRANSFER: 脱敏传输预览已失效，请重新预览');(window as any).__dbexMaskedPlan=null;return plan.count},
      async migrationCatalog(id:string,database?:string){
        calls.push({action:'migrationCatalog',id,database})
        return {kind:id==='mongo'?'mongodb':'mysql',databases:id==='sql2'?['other']:['app'],...(database?{objects:id==='mongo'?[{name:'users',type:'collection',engine:'MongoDB'},{name:'audit',type:'collection',engine:'MongoDB'}]:[{name:'users',type:'BASE TABLE',engine:'InnoDB'},{name:'audit',type:'BASE TABLE',engine:'InnoDB'},{name:'user_view',type:'VIEW'}]}:{})}
      },
      async migrationFields(id:string,database:string,object:string){calls.push({action:'migrationFields',id,database,object});return id==='mongo'?[{name:'id',type:'Long'},{name:'name',type:'String'}]:[{name:'id',type:'BIGINT'},{name:'name',type:'TEXT'}]},
      async listMigrationTemplates(){return JSON.parse(localStorage.getItem('mock.migration-templates')||'[]')},
      async saveMigrationTemplate(input:any,id?:string){const items=JSON.parse(localStorage.getItem('mock.migration-templates')||'[]');const value={id:id||crypto.randomUUID(),name:input.name,request:input.request,updatedAt:Date.now()};localStorage.setItem('mock.migration-templates',JSON.stringify([...items.filter((i:any)=>i.id!==value.id),value]));calls.push({action:'saveMigrationTemplate',input,id});return value},
      async removeMigrationTemplate(id:string){const items=JSON.parse(localStorage.getItem('mock.migration-templates')||'[]');localStorage.setItem('mock.migration-templates',JSON.stringify(items.filter((i:any)=>i.id!==id)))},
      async previewMigration(request:any){
        calls.push({action:'previewMigration',request})
        const steps=request.mode==='schema'?[{id:'create',name:'users',action:'create',changes:['MISSING TARGET OBJECT'],sql:['CREATE TABLE other.users (id INT)'],executable:true,transfer:false},{id:'review',name:'audit',action:'review',changes:['MODIFY COLUMN id'],sql:[],executable:false,transfer:false},{id:'keep',name:'keep_me',action:'target-only',changes:['TARGET ONLY OBJECT'],sql:[],executable:false,transfer:false}]:request.objects.map((name:string)=>({id:name,name,targetName:request.mappings?.find((m:any)=>m.source===name)?.target,action:'copy',changes:['APPEND DATA — STOP ON CONFLICT'],sql:[],executable:true,transfer:true}))
        return {id:'plan',request,sourceLabel:'Source',targetLabel:'Target',sourceKind:configs.find(c=>c.id===request.source.connectionId)?.kind||'mysql',targetKind:configs.find(c=>c.id===request.target.connectionId)?.kind||'mysql',expiresAt:Date.now()+600000,steps}
      },
      async runMigration(id:string,steps:string[]){
        calls.push({action:'runMigration',id,steps})
        const job={id:'migration-job',planId:id,state:'running',phase:'copying',startedAt:Date.now(),total:steps.length,completed:[],created:[],rowsRead:500,rowsCommitted:0,rowsPending:500,bytesRead:4096}
        migrationJobs.unshift(job);return job
      },
      async listMigrationJobs(){return migrationJobs.map(j=>({...j}))},
      async removeMigrationHistory(id:string){const i=migrationJobs.findIndex(j=>j.id===id);if(i>=0&&migrationJobs[i].state!=='running')migrationJobs.splice(i,1);calls.push({action:'removeMigrationHistory',id})},
      async cancelMigration(id:string){calls.push({action:'cancelMigration',id});Object.assign(migrationJobs.find(j=>j.id===id),{state:'cancelled',phase:'finished',rowsPending:0})},
      async restoreWorkspaceWindows(restore:boolean){calls.push({action:'restoreWorkspaceWindows',restore})},
      async backupToolStatus(id:string){return []},
      async listBackupHistory(id:string){return (window as any).__dbexBackupRows||[]},
      async verifyBackup(id:string,recordId:string){calls.push({action:'verifyBackup',id,recordId});const r=(window as any).__dbexBackupRows.find((r:any)=>r.id===recordId);r.integrity='match';r.verifiedAt=Date.now();return r},
      async checkSqliteBackup(id:string,recordId:string){calls.push({action:'checkSqliteBackup',id,recordId});return true},
      async forgetBackup(id:string,recordId:string){calls.push({action:'forgetBackup',id,recordId});(window as any).__dbexBackupRows=(window as any).__dbexBackupRows.filter((r:any)=>r.id!==recordId)},
      async restoreBackup(id:string,recordId:string,replace?:boolean,target?:unknown){calls.push({action:'restoreBackup',id,recordId,replace,target});return true},
      async restoreSqliteFile(id:string){calls.push({action:'restoreSqliteFile',id});return true},
      async redisBackup(id:string,request:any){calls.push({action:'redisBackup',id,request});return true},
      async refreshBackupJob(id:string,recordId:string){calls.push({action:'refreshBackupJob',id,recordId});return (window as any).__dbexBackupRows.find((r:any)=>r.id===recordId)},
      async runNativeTool(id:string,task:string,database:string,entity?:string,options?:unknown,restore?:unknown){calls.push({action:'runNativeTool',id,task,database,entity,options,restore});return true},
      async startNativeCli(id:string,database:string){calls.push({action:'startNativeCli',id,database})},
      async readNativeCli(){return {output:'fixture SQL result',status:'ready',running:false,closed:false}},
      async sendNativeCli(id:string,sql:string){calls.push({action:'sendNativeCli',id,sql})},
      async stopNativeCli(id:string){calls.push({action:'stopNativeCli',id})},
      async getNativePreferences(){return JSON.parse(localStorage.getItem('mock.native-preferences')||'{"tools":{},"diagnostics":false}')},
      async saveNativePreferences(value:any){localStorage.setItem('mock.native-preferences',JSON.stringify(value));return value},
      async logPath(){return '/mock/logs'},async openLogs(){calls.push({action:'openLogs'})},
      async pickTool(name:string){return '/opt/bin/'+name},async checkTool(_name:string,path:string){return path.startsWith('/opt/bin/')},
      async saveRecovery(value:any){calls.push({action:'saveRecovery',value});const key=JSON.stringify([value.connectionId,value.database,value.entity,value.kind]);const all=JSON.parse(localStorage.getItem('mock.recovery')||'{}');all[key]=value;localStorage.setItem('mock.recovery',JSON.stringify(all))},
      async loadRecovery(value:any){const key=JSON.stringify([value.connectionId,value.database,value.entity,value.kind]);return JSON.parse(localStorage.getItem('mock.recovery')||'{}')[key]||null},
      async deleteRecovery(value:any){const key=JSON.stringify([value.connectionId,value.database,value.entity,value.kind]);const all=JSON.parse(localStorage.getItem('mock.recovery')||'{}');delete all[key];localStorage.setItem('mock.recovery',JSON.stringify(all));calls.push({action:'deleteRecovery'})},
      async clearRecovery(){localStorage.removeItem('mock.recovery')},
      async getSystemLanguage() { return navigator.language },
      async setLocale(locale: string) { calls.push({ action: 'setLocale', locale }) },
      async listConnections() { return configs },
      async renameConnectionGroup(previous:string,next:string){calls.push({action:'renameConnectionGroup',previous,next});for(const c of configs)if((c as any).group===previous)(c as any).group=next;return structuredClone(configs)},
      async updateConnectionAppearance(id: string, patch: { color?: string | null; group?: string | null; starred?:boolean }) { calls.push({ action: 'appearance', id, patch }); const item = configs.find(value => value.id === id)!; if ('color' in patch) (item as any).color = patch.color || undefined; if ('group' in patch) (item as any).group = patch.group || undefined; if('starred' in patch)(item as any).starred=patch.starred||undefined;return { ...item } },
      async saveConnection(config: any, clearSecrets: string[]) { calls.push({ action: 'saveConnection', config, clearSecrets }); return { ...config, id: config.id || 'new' } },
      async editConnection(id: string) { return { config: { ...configs.find(value => value.id === id), password: '', ssh: { enabled: false, host: '', port: 22, username: '', authMode: 'agent' }, tls: { enabled: false } }, secretFields: ['password'] } },
      async deleteConnection(id: string) { calls.push({ action: 'deleteConnection', id }) },
      async trustHostKey() {},
      async connectSaved(id: string) { if(localStorage.getItem('mock.failed-connection')===id)throw new Error('Fixture unavailable'); const config = configs.find(value => value.id === id)!; sessions[id] = { ...config, ...(id==='redis'&&(window as any).__b6TopologyFixture?{redisMode:'cluster'}:{}), id, connectionId: id, displayHost: config.host, writable: false, transaction: false }; return sessions[id] },
      async connectTemporary(config: any) { return { ...config, id: 'temporary', writable: false, transaction: false, displayHost: config.host } },
      async testConnection(config: any, clearSecrets: string[]) { calls.push({ action: 'testConnection', config, clearSecrets }); return '连接成功' },
      async pickConnectionFile(kind: string) { calls.push({ action: 'pickConnectionFile', kind }); return '/test/client.pem' },
      async disconnect(id: string) { calls.push({ action: 'disconnect', id }) },
      async roots(id: string) { return [{ id: id + '-db', label: id === 'redis' ? 'DB 0' : id === 'sql2' ? 'other' : 'app', kind: id === 'redis' ? 'keyspace' : 'database', database: id === 'redis' ? '0' : id === 'sql2' ? 'other' : 'app' },...(additionalDbs[id]||[]).map(database=>({id:id+'-'+database,label:database,kind:'database',database}))] },
      async children(id: string, database: string, category?: string) {
        const additions=(createdObjects[id+':'+database]||[]).map(name=>({id:database+'-'+name,label:name,database,entity:name,kind:id==='mongo'?'collection':'table'}))

        if(id==='ch')return [{id:database+'-events',label:'events',database,entity:'events',kind:'table',metrics:[{label:'存储引擎',value:'MergeTree'},{label:'记录数（估算）',value:'10'}]}]
        if(id==='maria')return [{id:database+'-seq',label:'seq',database,entity:'seq',kind:'table',objectType:'sequence',readOnly:true},{id:database+'-history',label:'history',database,entity:'history',kind:'table',objectType:'system-versioned',readOnly:true}]
        if(id!=='mongo'){const name=renamedObjects[id+':'+database+':users']||'users';return [{ id: database + '-'+name, label: name, database, entity: name, kind: 'table' },...((window as any).__dbexMultiFixture?[{id:database+'-owners',label:'owners',database,entity:'owners',kind:'table'}]:[]),...additions]}
        if(!category)return [['collections','集合'],['views','视图'],['functions','函数'],['indexes','索引'],['pipelines','聚合管道'],['gridfs','GridFS 存储桶'],['queries','查询']].map(([key,label])=>({id:database+'-'+key,label,database,kind:'mongo-category',category:key}))
        if(category==='collections')return [...additions,{id:database+'-users',label:'users',database,entity:'users',kind:'collection',metrics:[{label:'文档数',value:'10'},{label:'数据大小',value:'2048',format:'bytes'}]},...((window as any).__dbexCatalogFixture?[{id:database+'-audit',label:'audit',database,entity:'audit',kind:'collection',metrics:[{label:'文档数',value:'2'},{label:'数据大小',value:'100',format:'bytes'}]}]:[])]
        if(category==='views')return Object.keys(viewsFor(database)).map(name=>({id:database+'-view-'+name,label:name,database,entity:name,kind:'view',readOnly:true}))
        if(category==='indexes')return [{id:database+'-users-indexes',label:'users',database,entity:'users',kind:'mongo-indexes'}]
        if(category==='gridfs')return [{id:database+'-fs',label:'fs',database,entity:'fs.files',kind:'gridfs-bucket',readOnly:true}]
        if(category==='functions')return [{id:database+'-system.js',label:'system.js',database,entity:'system.js',kind:'mongo-function',readOnly:true}]
        return []
      },
      async execute(id: string, op: any) {
        calls.push({ sessionId: id, ...op, ...(['mysql.accountLifecycle','mongo.changeAccount','redis.aclChange','clickhouse.changeAccount'].includes(op.action)&&op.change?.password?{change:{...op.change,password:'[REDACTED]'}}:{}) })
        if(op.action==='mysql.objectBatch'||op.action==='mongo.objectBatch'){const created=op.items.filter((item:any)=>item.target).map((item:any)=>item.target);createdObjects[id+':'+op.database]=[...(createdObjects[id+':'+op.database]||[]),...created];return {columns:[],rows:[],affectedRows:op.items.length,objectBatch:{total:op.items.length,completed:op.items.map((item:any)=>item.entity),created},message:'操作已完成'}}
        if(op.action==='mysql.renameTable'){renamedObjects[id+':'+op.database+':'+op.entity]=op.newName;return {columns:[],rows:[],message:'操作已完成'}}
        if(op.action==='mysql.tableDesign'||op.action==='clickhouse.tableDesign'){
         return {columns:[],rows:[],tableDesign:{kind:id==='ch'?'clickhouse':id==='maria'?'mariadb':'mysql',database:op.database,entity:op.entity,engine:id==='ch'?'MergeTree':'InnoDB',definition:'CREATE TABLE users (id BIGINT PRIMARY KEY, name VARCHAR(64))',revision:'fixture-schema',writable:true,primaryKeys:['id'],columns:[{name:'id',type:'BIGINT',key:true,nullable:false},{name:'name',type:'VARCHAR(64)',key:false,nullable:true,nativeDefinition:'`name` VARCHAR(64) NULL',draft:{name:'name',type:'VARCHAR',parameters:'64',nullable:true,key:false,autoIncrement:false,unsigned:false,defaultMode:'none',defaultValue:'',comment:''}}],indexes:[{name:'PRIMARY',definition:'PRIMARY (id)',primary:true,columns:['id'],droppable:false},...((window as any).__dbexB3Fixture?[{name:'ix_name',definition:'BTREE (name)',columns:['name'],droppable:true,optimizer:'enabled',nativeType:'BTREE',comment:'fixture'}]:[])],constraints:[],options:{comment:'fixture',serverVersion:'8.4.0',rowFormat:'Dynamic'}}}
        }
        if(op.action==='mysql.partitionInfo')return {columns:['name','method','expression','estimatedRows'],rows:[{name:'p0',method:'HASH',expression:'id',estimatedRows:'9007199254740993'}]}
        if(op.action==='mysql.alterTable'||op.action==='clickhouse.alterTable')return {columns:[],rows:[],message:'表结构已保存'}
        if(op.action==='mongo.gridfsList'){
          const files=[{_id:{$oid:'507f1f77bcf86cd799439011'},filename:'fixture.bin',length:{$numberLong:'1048593'},uploadDate:{$date:{$numberLong:'1700000000000'}},chunkSize:{$numberInt:'261120'},metadata:{type:'test'}}].filter(doc=>doc.filename.includes(op.search||'')&&!(window as any).__gridfsDeleted)
          return {...grid(files.map(doc=>({_id:doc._id.$oid,filename:doc.filename,length:doc.length.$numberLong,uploadDate:'2023-11-14',chunkSize:'261120',metadata:'{"type":"test"}'}))),documents:files.map(doc=>JSON.stringify(doc)),queryReadOnly:true}
        }
        if(op.action==='mongo.gridfsDelete'){(window as any).__gridfsDeleted=true;return {columns:[],rows:[],affectedRows:1,message:'GridFS 文件已删除'}}
        if(op.action==='mongo.viewDesign'){
          const definition=viewsFor(op.database)[op.entity]
          if(!definition)throw Error('MONGO_VIEW: 目标不是视图')
          return {columns:[],rows:[],mongoView:{database:op.database,entity:op.entity,definition:{...definition},revision:JSON.stringify(definition),editable:true,raw:JSON.stringify({name:op.entity,type:'view',options:{viewOn:definition.source,pipeline:JSON.parse(definition.pipeline),collation:JSON.parse(definition.collation)}})}}
        }
        if(op.action==='mongo.previewView')return {...grid([{name:'Ada',score:'9007199254740993'}]),queryReadOnly:true}
        if(op.action==='mongo.createView'||op.action==='mongo.alterView'){
          viewsFor(op.database)[op.entity]={...op.definition};return {columns:[],rows:[],message:'视图定义已保存'}
        }
        if(op.action==='mongo.dropView'){delete viewsFor(op.database)[op.entity];return {columns:[],rows:[],message:'视图已删除'}}
        if(op.action==='mongo.collectionDesign')return {columns:[],rows:[],collectionDesign:{database:op.database,entity:op.entity,revision:'fixture-collection',identity:'fixture-id',settings:{validator:'{}',validationLevel:'strict',validationAction:'error'},options:'{}',indexes:['{"name":"_id_","key":{"_id":1}}'],writable:true}}
        if(op.action==='mongo.alterCollection')return {columns:[],rows:[],message:'集合结构已保存'}
        if(op.action==='redis.createKey'||op.action==='redis.designKey'||op.action==='redis.editMember')return {columns:[],rows:[],message:'操作已完成'}
        if(op.action==='clickhouse.backupCatalog')return grid(op.view==='disks'?[{name:'backups'}]:[{id:'fixture-job',status:'BACKUP_CREATED',start_time:'2026-01-01',total_size:'42'}])
        if(['mysql.maintenance','sqlite.maintenance','mongo.maintenance'].includes(op.action)){
          const targets=op.tables||op.collections||['main']
          return {columns:[],rows:[],queryReadOnly:true,maintenance:{mode:op.mode,total:targets.length,items:targets.map((target:string)=>({target,state:'ok',messages:['status: OK']})),remaining:[]}}
        }
        if(op.action==='clickhouse.accountCatalog'){
          const accounts=(op.kind==='user'?[{kind:'user',name:'default',id:'11111111-2222-3333-4444-555555555555',storage:'users_xml',protected:true},{kind:'user',name:'reader',id:'22222222-2222-3333-4444-555555555555',storage:'local_directory',protected:false}]:[{kind:'role',name:'reporting',id:'33333333-2222-3333-4444-555555555555',storage:'local_directory',protected:false}])
          return {columns:[],rows:[],queryReadOnly:true,chAccountPage:{current:'default',kind:op.kind,accounts}}
        }
        if(op.action==='clickhouse.accountDetail'){
          const protectedAccount=op.target.name==='default',account={...op.target,id:protectedAccount?'11111111-2222-3333-4444-555555555555':op.target.kind==='role'?'33333333-2222-3333-4444-555555555555':'22222222-2222-3333-4444-555555555555',storage:protectedAccount?'users_xml':'local_directory',protected:protectedAccount}
          return {columns:[],rows:[],queryReadOnly:true,chAccountSnapshot:{account,authTypes:op.target.kind==='user'?['sha256_password']:[],hostIps:[],hostNames:[],hostRegex:[],hostLike:[],granted:[{role:'reporting',default:false,admin:false}],members:[],privileges:[],revision:'e'.repeat(64),editable:!protectedAccount,passwordEditable:!protectedAccount&&op.target.kind==='user'}}
        }
        if(op.action==='clickhouse.changeAccount')return {columns:[],rows:[],affectedRows:1,message:'ClickHouse 用户或角色操作已提交'}
        if(op.action==='redis.aclCatalog')return {columns:[],rows:[],queryReadOnly:true,redisAclCatalog:{node:op.node||'127.0.0.1:6379',serverId:'a'.repeat(40),current:'default',users:['default','reader']}}
        if(op.action==='redis.aclDetail')return {columns:[],rows:[],queryReadOnly:true,redisAclSnapshot:{node:op.node||'127.0.0.1:6379',serverId:'a'.repeat(40),current:'default',user:op.user,flags:['on'],passwordCount:1,commands:'-@all +get',keys:'~app:*',channels:'',selectors:[],revision:'d'.repeat(64),editable:op.user!=='default'}}
        if(op.action==='redis.aclChange')return {columns:[],rows:[],affectedRows:1,message:'Redis ACL 操作已提交'}
        if(op.action==='mongo.accountCatalog'){
          const accounts=(op.kind==='user'?[{kind:'user',db:op.database,name:'operator',builtin:false,protected:true,roles:[]},{kind:'user',db:op.database,name:'reader',builtin:false,protected:false,roles:[{db:op.database,role:'reporting'}]}]:[{kind:'role',db:op.database,name:'reporting',builtin:false,protected:false,roles:[]},{kind:'role',db:op.database,name:'read',builtin:true,protected:true,roles:[]}]).filter(a=>!op.search||a.name.includes(op.search))
          return {columns:[],rows:[],queryReadOnly:true,mongoAccountPage:{database:op.database,kind:op.kind,accounts,current:[{kind:'user',db:op.database,name:'operator'}]}}
        }
        if(op.action==='mongo.accountDetail'){
          const account={...op.target,builtin:op.target.kind==='role'&&op.target.name==='read',protected:['operator','read'].includes(op.target.name),roles:op.target.kind==='user'?[{db:op.target.db,role:'reporting'}]:[]}
          return {columns:[],rows:[],queryReadOnly:true,mongoAccountSnapshot:{account,mechanisms:op.target.kind==='user'?['SCRAM-SHA-256']:[],inheritedRoles:account.roles,privileges:[],inheritedPrivileges:[],revision:'c'.repeat(64),editable:!account.protected,passwordEditable:op.target.kind==='user'&&!account.protected}}
        }
        if(op.action==='mongo.changeAccount'){
          if((window as any).__dbexMongoAccountDeclined){(window as any).__dbexMongoAccountDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          return {columns:[],rows:[],affectedRows:1,message:'MongoDB 用户或角色操作已提交'}
        }
        if(op.action==='mysql.accounts'){
          const accounts=[{user:'root',host:'localhost',kind:'account',plugin:'caching_sha2_password',locked:false,protected:true},{user:'app_reader',host:'localhost',kind:'account',plugin:'caching_sha2_password',locked:false,protected:false},{user:'app_reader',host:'%',kind:'account',plugin:'caching_sha2_password',locked:true,protected:false}].filter(a=>!op.search||a.user.includes(op.search)||a.host.includes(op.search))
          return {columns:[],rows:[],queryReadOnly:true,mysqlAccountPage:{engine:id==='maria'?'mariadb':'mysql',current:'root@localhost',accounts:(window as any).__dbexRestrictedAccount?[]:accounts,restricted:!!(window as any).__dbexRestrictedAccount}}
        }
        if(op.action==='mysql.accountGrants'){
          const account=op.account?{...op.account,plugin:'caching_sha2_password',locked:op.account.host==='%',protected:op.account.user==='root'}:undefined
          return {columns:[],rows:[],queryReadOnly:true,mysqlGrantSnapshot:{account,current:'root@localhost',grants:['GRANT USAGE ON *.* TO fixture'],redacted:1,revision:'a'.repeat(64),editable:!!account&&!account.protected}}
        }
        if(op.action==='mysql.roleGraph'){
          const account={...op.account,plugin:'caching_sha2_password',locked:false,protected:op.account.user==='root'}
          const role={user:'reporting',host:'%',kind:'account'}
          return {columns:[],rows:[],queryReadOnly:true,mysqlRoleGraph:{account,granted:[{principal:role,admin:false}],members:[],defaults:[],revision:'b'.repeat(64),editable:!account.protected}}
        }
        if(op.action==='mysql.changeRole'){
          if((window as any).__dbexRoleDeclined){(window as any).__dbexRoleDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          return {columns:[],rows:[],affectedRows:1,message:'角色操作已提交'}
        }
        if(op.action==='mysql.accountLifecycle'){
          if((window as any).__dbexLifeDeclined){(window as any).__dbexLifeDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          return {columns:[],rows:[],affectedRows:1,message:'账户操作已提交'}
        }
        if(op.action==='mysql.changeGrant'){
          if((window as any).__dbexGrantDeclined){(window as any).__dbexGrantDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          return {columns:[],rows:[],affectedRows:1,message:'授权操作已提交'}
        }
        if(op.action==='mysql.databaseOptions')return {columns:[],rows:[],databaseOptions:{defaultCharset:'utf8mb4',defaultCollation:'utf8mb4_general_ci',defaultEngine:'InnoDB',serverVersion:'8.4.0',charsets:[{name:'utf8mb4',defaultCollation:'utf8mb4_general_ci'},{name:'latin1',defaultCollation:'latin1_swedish_ci'}],collations:[{name:'utf8mb4_general_ci',charset:'utf8mb4'},{name:'utf8mb4_bin',charset:'utf8mb4'},{name:'latin1_swedish_ci',charset:'latin1'}],engines:['InnoDB','MyISAM']}}
        if(op.action==='mysql.createTable'||op.action==='clickhouse.createTable'||op.action==='mongo.createCollection'){
         const key=id+':'+op.database,name=op.definition?.name||op.entity
         createdObjects[key]=[...(createdObjects[key]||[]),name];return {columns:[],rows:[],message:'操作已完成'}
        }

        if(op.action==='clickhouse.browse'||op.action==='clickhouse.query')return {...grid([{id:'18446744073709551615',amount:'12345678901234567890.12345678'}]),columnTypes:['UInt64','Decimal(38,8)'],rawRows:[{id:'18446744073709551615',amount:'12345678901234567890.12345678'}],queryId:'fixture-id'}
        if(op.action==='clickhouse.structure')return grid([{name:'id',type:'UInt64',is_in_primary_key:'1',is_in_sorting_key:'1',is_in_partition_key:'1',is_in_sampling_key:'0',default_kind:''},{name:'note',type:'String',is_in_primary_key:'0',is_in_sorting_key:'0',is_in_partition_key:'0',is_in_sampling_key:'0',default_kind:''}])
        if(op.action==='clickhouse.inspect')return {columns:[],rows:[],inspection:{kind:'table',metrics:[{label:'存储引擎',value:'MergeTree'}],definition:'CREATE TABLE events (id UInt64) ENGINE=MergeTree ORDER BY id'}}
        if(op.action==='clickhouse.management'){
          if(op.view==='partitions')return {...grid([{partition_id:op.offset?'p2':'p1',rows:'10',compression_ratio:'2.5'}]),nextOffset:op.offset?undefined:200}
          if(op.view==='mutations')return grid([{mutation_id:'mutation_1.txt',is_done:'0',parts_to_do:'2'}])
          if(op.view==='topology')return grid([{cluster:'fixture_cluster',shard_num:'1',replica_num:'2'}])
          if(op.view==='replicationQueue')return grid([{replica_name:'replica-1',new_part_name:'part-1'}])
          if(op.view==='replicas')return grid([{replica_name:'replica-1',queue_size:'3'}])
          if(op.view==='queries')return grid([{outcome:'QueryFinish',queries:'12',avg_ms:'10'}])
        }
        if(op.action==='mariadb.object')return grid(op.view==='sequence'?[{next_not_cached_value:'7'}]:[{note:'historical version'}])
        if(op.action==='clickhouse.mutationPreview')return {...grid([{matched:'1'}]),totalRows:'1'}
        if(op.action==='clickhouse.change')return {columns:[],rows:[],queryId:'query-fixture',backupId:op.change.kind==='backup'?'backup-fixture':undefined,message:'ClickHouse 操作已提交，请刷新任务状态；取消不回滚已完成的修改。'}
        if(op.action==='clickhouse.backupStatus')return grid([{id:op.backupId,status:'BACKUP_CREATED',total_size:'1024'}])
        if(op.action==='clickhouse.insert')return {columns:[],rows:[],affectedRows:1,message:'操作已完成'}

        if(op.action==='mongo.createDatabase'||op.action==='mysql.createDatabase'){additionalDbs[id]=[...(additionalDbs[id]||[]),op.database];return {columns:[],rows:[],message:'数据库已创建'}}
        if(op.action==='mongo.dropDatabase'||op.action==='mysql.dropDatabase'){additionalDbs[id]=(additionalDbs[id]||[]).filter(name=>name!==op.database);return {columns:[],rows:[],message:'数据库已删除'}}
        if(op.action==='mysql.structure'&&(window as any).__dbexSqlBinaryFixture)return {...grid([{name:'id',type:'BIGINT',nullable:'false',key:'PRI',extra:'auto_increment',hasDefault:'false'},{name:'name',type:'VARCHAR(100)',nullable:'false',key:'',extra:'',hasDefault:'false'},{name:'payload',type:'BLOB',nullable:'true',key:'',extra:'',hasDefault:'false'}]),primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        if(op.action==='mysql.browse'&&!op.countOnly&&(window as any).__dbexSqlBinaryFixture){
         const stored=(window as any).__dbexSqlBinaryRows||((window as any).__dbexSqlBinaryRows=[{id:'1',name:'Ada',payload:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6ioAAAAASUVORK5CYII='},{id:'2',name:'Null',payload:null}])
         return {columns:['id','name','payload'],rows:stored.map((r:any)=>({id:r.id,name:r.name,payload:r.payload===null?'NULL':'base64:'+r.payload})),columnTypes:['BIGINT','VARCHAR','BLOB'],binaryCells:stored.map((r:any)=>r.payload===null?{}:{payload:r.payload}),binaryRowOriginals:stored.map((r:any)=>r.payload===null?{id:r.id,name:r.name,payload:null}:{id:r.id,name:r.name}),nullCells:stored.map((r:any)=>r.payload===null?[2]:[])}
        }
        if(op.action==='mysql.mixedUpdateBatch'&&(window as any).__dbexSqlBinaryFixture){
         if((window as any).__dbexSqlBinaryConflict)throw Error('EDIT_CONFLICT: fixture conflict')
         const stored=(window as any).__dbexSqlBinaryRows
         for(const edit of op.edits){const row=stored.find((r:any)=>r.id===edit.key.id);if(row)Object.assign(row,edit.changes,edit.binaryChanges)}
         return {columns:[],rows:[],affectedRows:op.edits.length,gridBatch:{total:op.edits.length,completed:op.edits.length,atomic:true},message:'操作已完成'}
        }
        if(op.action==='mysql.binaryInsert'&&(window as any).__dbexSqlBinaryFixture){
         const stored=(window as any).__dbexSqlBinaryRows
         stored.push({id:String(stored.length+1),...op.values,...op.binaryValues})
         return {columns:[],rows:[],affectedRows:1,message:'操作已完成'}
        }
        if(op.action==='mysql.profile'&&(window as any).__dbexSqlBinaryFixture)return {columns:[],rows:[],serverProfile:{field:op.field,type:'BIGINT',rows:'1000000',nonNull:'999999',nulls:'1',distinct:'2',unique:'1',min:'1',max:'9007199254740993',average:'4503599627370497.0',stddev:'12.5',frequencies:[{label:'1',count:'999998'},{label:'9007199254740993',count:'1'}],other:'0'}}
        if(op.action==='mysql.generateTables')return {columns:[],rows:[],affectedRows:op.tables.reduce((n:number,t:any)=>n+t.rows.length,0),message:'操作已完成'}
        if(op.action==='mongo.maskedAppend'||op.action==='mysql.maskedAppend')return {columns:[],rows:[],affectedRows:op.rows?.length||op.documents?.length||0,message:'操作已完成'}
        if(op.action==='mysql.structure'&&(window as any).__dbexForeignFixture){
         const parent=op.entity==='owners',fields=parent?[{name:'tenant',type:'BIGINT',key:'PRI'},{name:'code',type:'BIGINT',key:'PRI'},{name:'label',type:'VARCHAR(100)',key:''}]:[{name:'id',type:'BIGINT',key:'PRI',extra:'auto_increment',nullable:'false'},{name:'name',type:'VARCHAR(100)',key:'',nullable:'false'},{name:'tenant_id',type:'BIGINT',key:'',nullable:'false'},{name:'owner_id',type:'BIGINT',key:'',nullable:'false'}]
         return {...grid(fields),primaryKeys:parent?['tenant','code']:['id'],foreignKeysComplete:true,foreignKeys:parent?[]:[{name:'fk_owner',database:'app',entity:'owners',columns:['tenant_id','owner_id'],parentColumns:['tenant','code']}],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        }
        if(op.action==='mysql.browse'&&!op.countOnly&&(window as any).__dbexForeignFixture){
         const parent=op.entity==='owners',values=parent?[{tenant:'42',code:'9007199254740993',label:'Parent A'},{tenant:'43',code:'9007199254740994',label:'Parent B'}]:[{id:'1',name:'Ada',tenant_id:'1',owner_id:'2'}]
         return {...grid(values),rawRows:values,columnTypes:parent?['BIGINT','BIGINT','VARCHAR']:['BIGINT','VARCHAR','BIGINT','BIGINT'],nullCells:values.map(()=>[]),sqlTrace:[{sql:'SELECT * FROM '+op.entity+' LIMIT ?',parameterCount:1,status:'success',durationMs:3}]}
        }
        if(op.action==='mysql.updateBatch'&&(window as any).__dbexForeignFixture)return {columns:[],rows:[],affectedRows:op.edits.length,gridBatch:{total:op.edits.length,completed:op.edits.length,atomic:true},sqlTrace:[{sql:'UPDATE users SET tenant_id=?, owner_id=? WHERE id=?',parameterCount:3,status:'success',durationMs:4}]}
        if(op.action==='mysql.structure'&&(window as any).__dbexChoiceFixture)return {...grid([{name:'id',type:'BIGINT',nullable:'false',key:'PRI',extra:'auto_increment',hasDefault:'false'},{name:'name',type:'VARCHAR(100)',nullable:'false',key:'',extra:'',hasDefault:'false'},{name:'status',type:"enum('Active','Disabled','O''Brien')",nullable:'false',key:'',extra:'',hasDefault:'true',default:'Active'},{name:'roles',type:"set('Reader','Writer','Admin')",nullable:'true',key:'',extra:'',hasDefault:'true',default:''},{name:'html',type:'TEXT',nullable:'true',key:'',extra:'',hasDefault:'false'}]),primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        if(op.action==='mysql.browse'&&!op.countOnly&&(window as any).__dbexChoiceFixture){
          const values=[{id:'1',name:'Ada',status:'Active',roles:'Reader',html:'<h2 style="color:red">Preview</h2><script>window.__unsafe=1</script><img src="https://example.test/evil.png" onerror="window.__unsafe=2"><a href="https://example.test">Link</a>'}]
          return {...grid(values),rawRows:values,columnTypes:['BIGINT','VARCHAR','ENUM','SET','TEXT'],nullCells:[[]]}
        }
        if(op.action==='mysql.import'&&(window as any).__dbexInsertFixture){
          const stored=(window as any).__dbexInsertRows||((window as any).__dbexInsertRows=[])
          for(const row of op.rows)stored.push({id:String(stored.length+1),email:'guest@example.test',amount:null,calculated:'7',...row})
          return {columns:[],rows:[],affectedRows:op.rows.length,message:'操作已完成'}
        }
        if (op.action === 'mysql.structure' && (window as any).__dbexInsertFixture) return {...grid([
          {name:'id',type:'BIGINT UNSIGNED',nullable:'false',key:'PRI',extra:'auto_increment',hasDefault:'false'},
          {name:'name',type:'VARCHAR(100)',nullable:'false',key:'',extra:'',hasDefault:'false'},
          {name:'email',type:'VARCHAR(100)',nullable:'true',key:'',extra:'',hasDefault:'true',default:'guest@example.test'},
          {name:'amount',type:'DECIMAL(30,8)',nullable:'true',key:'',extra:'',hasDefault:'false'},
          {name:'calculated',type:'INT',nullable:'true',key:'',extra:'VIRTUAL GENERATED',hasDefault:'false'}
        ]),primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        if (op.action === 'mysql.browse' && !op.countOnly && (window as any).__dbexInsertFixture) {
          const cols=['id','name','email','amount','calculated']
          const values=(window as any).__dbexInsertRows||[]
          return {columns:cols,rows:values.map((r:any)=>Object.fromEntries(cols.map(c=>[c,r[c]===null?'NULL':String(r[c]??'')]))),rawRows:structuredClone(values),columnTypes:['BIGINT','VARCHAR','VARCHAR','DECIMAL','INT'],nullCells:values.map((r:any)=>cols.flatMap((c,i)=>r[c]===null?[i]:[]))}
        }
        if(op.action==='mysql.insertBatch'&&(window as any).__dbexInsertFixture){
          if((window as any).__dbexInsertDeclined){(window as any).__dbexInsertDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          const stored=(window as any).__dbexInsertRows||((window as any).__dbexInsertRows=[])
          for(const row of op.rows)stored.push({id:String(stored.length+1),email:'guest@example.test',amount:null,calculated:'7',...row.values})
          return {columns:[],rows:[],affectedRows:op.rows.length,gridBatch:{total:op.rows.length,completed:op.rows.length,atomic:true}}
        }
        if (op.action === 'mysql.insert' && (window as any).__dbexInsertFixture){
          if((window as any).__dbexInsertDeclined){(window as any).__dbexInsertDeclined=false;throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')}
          if((window as any).__dbexInsertFails){(window as any).__dbexInsertFails=false;throw Error('DATABASE_ERROR: duplicate fixture')}
          const stored=(window as any).__dbexInsertRows||((window as any).__dbexInsertRows=[])
          stored.push({id:String(stored.length+1),email:'guest@example.test',amount:null,calculated:'7',...op.values})
          return {columns:[],rows:[],affectedRows:1,message:'操作已完成'}
        }
        if (op.action === 'mysql.structure' && (window as any).__dbexQueryEditFixture) return {...grid([{name:'id',type:'BIGINT',key:'PRI',extra:''},{name:'name',type:'VARCHAR(50)',key:'',extra:''},{name:'email',type:'VARCHAR(100)',key:'',extra:''}]),primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        if (op.action === 'mysql.query' && (window as any).__dbexQueryEditFixture) {
          const values=id==='sql2'?[{id:'2',name:'Grace',email:'grace@example.test'}]:rows
          if(id==='sql'&&(window as any).__dbexBulkFixture&&values.length===1)values.push({id:'2',name:'Grace',email:'grace@example.test'})
          return {...grid(values),rawRows:values,queryReadOnly:true,columnTypes:['BIGINT','VARCHAR','VARCHAR'],durationMs:4}
        }
        if (op.action === 'mysql.structure' && (window as any).__dbexTemporalFixture) return { ...grid([{name:'id',type:'bigint',key:'PRI'},{name:'name',type:'varchar(255)',key:''},{name:'stamp',type:'DATETIME(6)',key:''}]),primaryKeys:['id']}
        if (op.action === 'mysql.browse' && !op.countOnly && (window as any).__dbexTemporalFixture) {const values=[{id:'1',name:'Ada',stamp:'2024-02-29 12:34:56.123456'}];return {...grid(values),rawRows:values,columnTypes:['BIGINT','VARCHAR','DATETIME'],nullCells:[[]]}}
        if(op.action==='mysql.query'&&op.sql?.startsWith('EXPLAIN FORMAT=JSON ')){const native=JSON.stringify({query_block:{select_id:1,table:{table_name:'users',access_type:'ALL',rows_examined_per_scan:500,possible_keys:['ix_name'],attached_condition:'name = ?'}}});return {columns:['EXPLAIN'],rows:[{EXPLAIN:native}],rawRows:[{EXPLAIN:native}],queryReadOnly:true,durationMs:3}}
        if(op.action==='mysql.query'&&op.sql?.includes('history_failure'))throw new Error('SQL_POLICY: fixture failure')
        if(op.action==='mysql.query'&&op.sql?.includes('blob_preview'))return {columns:['payload'],rows:[{payload:'base64:AP8B'}],columnTypes:['BLOB'],binaryCells:[{payload:'AP8B'}],queryReadOnly:true,durationMs:3}
        if(op.action==='mysql.structure'&&(window as any).__b7DeleteFixture)return {...grid([{name:'id',type:'BIGINT',key:'PRI'},{name:'name',type:'VARCHAR(255)',key:''},{name:'email',type:'VARCHAR(255)',key:''}]),primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
        if(op.action==='mysql.deleteBatch'){
          const ids=new Set(op.edits.map((item:any)=>item.key.id))
          for(let i=rows.length-1;i>=0;i--)if(ids.has(rows[i].id))rows.splice(i,1)
          return {columns:[],rows:[],gridBatch:{total:op.edits.length,completed:op.edits.length,atomic:true},affectedRows:op.edits.length}
        }
        if(op.action==='mongo.deleteBatch')return {columns:[],rows:[],gridBatch:{total:op.originals.length,completed:1,atomic:false,failed:true,uncertain:false,error:'EDIT_CONFLICT: 文档已被修改或删除，请刷新后重试'},affectedRows:1}
        if (op.action === 'mysql.structure') return { ...grid([{ name: 'id', type: 'int', key: 'PRI' }, { name: 'name', type: 'varchar', key: '' }]), primaryKeys: ['id'] }
        if (op.action === 'mysql.browse' && op.countOnly) return { columns: [], rows: [], totalRows: '501', countLimited: false }
        if (op.action === 'mongo.count') return { columns: [], rows: [], totalRows: '401', countLimited: false,queryReadOnly:true }
        if (op.action === 'mysql.query' || op.action === 'mysql.browse') {
          if (op.sql?.includes('slow_query')) await new Promise(resolve => setTimeout(resolve, 400))
          const values = (window as any).__dbexLargeGrid ? Array.from({ length: 500 }, (_, index) => ({ id: String(index + 1), name: 'User ' + (index + 1), email: 'user' + (index + 1) + '@example.test' })) : id === 'sql2' ? [{ id: '2', name: 'Grace', email: 'grace@example.test' }] : rows
          return { ...grid(values), rawRows: values, columnTypes: ['BIGINT','VARCHAR','VARCHAR'], nullCells: values.map(() => []), durationMs: 4, transaction: false, nextOffset: op.action === 'mysql.browse' && (op.offset || 0) < 500 ? (op.offset || 0) + op.limit : undefined }
        }
        if(op.action==='mysql.updateBatch'&&op.queryResult&&(window as any).__dbexQueryEditFixture){
          if((window as any).__dbexQueryEditConflict)throw Error('EDIT_CONFLICT: fixture conflict')
          if(id==='sql')for(const edit of op.edits){const row=rows.find(r=>r.id===edit.key.id);if(row)Object.assign(row,edit.changes)}
        }
        if(op.action==='mysql.updateBatch'||op.action==='mongo.replaceBatch')return {columns:[],rows:[],affectedRows:op.edits.length,gridBatch:{total:op.edits.length,completed:op.edits.length,atomic:op.action==='mysql.updateBatch'}}
        if (op.action === 'mysql.begin') return { columns: [], rows: [], transaction: true }
        if (op.action === 'mysql.commit' || op.action === 'mysql.rollback') return { columns: [], rows: [], transaction: false }
        if(op.action==='mongo.profile')return {columns:[],rows:[],queryReadOnly:true,serverProfile:{field:op.field,type:'BSON',rows:'6',nonNull:'4',nulls:'1',missing:'1',empty:'1',excluded:'1',distinct:'3',unique:'3',numericCount:'2',min:'7',max:'9007199254740993',average:'4503599627370500',stddev:'4503599627370493',typeCounts:[{type:'long',count:'1'},{type:'int',count:'1'},{type:'string',count:'1'},{type:'object',count:'1'},{type:'missing',count:'1'},{type:'null',count:'1'}],frequencies:[{label:'9007199254740993',type:'long',count:'1'},{label:'7',type:'int',count:'1'},{label:'',type:'string',count:'1'}],other:'0'}}
        if(op.action==='mongo.find'&&(window as any).__dbexBinaryFieldFixture){
          const doc={_id:{$oid:'64b000000000000000000001'},name:'Ada',payload:{$binary:{base64:'AP8=',subType:'00'}}}
          return {columns:['_id','name','payload'],rows:[{_id:'64b000000000000000000001',name:'Ada',payload:'binary'}],documents:[JSON.stringify(doc)],bsonTypes:[{type:'Document',children:{_id:'ObjectId',name:'String',payload:'Binary'}}],queryReadOnly:true}
        }
        if(op.action==='mongo.insert'&&(window as any).__dbexAppendPartial)throw Error('PARTIAL_WRITE: fixture partial batch')
        if(op.action==='mongo.find'&&(window as any).__dbexEmptyMongo)return {columns:[],rows:[],documents:[],bsonTypes:[],queryReadOnly:true}
        if(op.action==='mongo.explain')return {columns:[],rows:[],queryReadOnly:true,mongoPlan:JSON.stringify({queryPlanner:{winningPlan:{stage:'FETCH',inputStage:{stage:'IXSCAN',indexName:'score_1'}}}})}
        if(op.action==='mongo.aggregate'&&op.pipeline==='[{"$indexStats":{}}]')return {columns:[],rows:[],queryReadOnly:true,documents:[JSON.stringify({name:'score_1',key:{score:{$numberInt:'1'}},host:'fixture:27017',accesses:{ops:{$numberLong:'9007199254740993'},since:{$date:{$numberLong:'1700000000000'}}}})]}
        if (op.action === 'mongo.find' || op.action === 'mongo.aggregate') return { columns: ['_id', 'name', 'createdAt', 'score', 'nullable', 'nested'], rows: [{ _id: '64b000000000000000000001', name: 'Ada', createdAt: 'date', score: '7', nullable: 'NULL', nested: '{...}' }, { _id: '64b000000000000000000002', name: 'Grace', score: '7', nullable: 'NULL' }, { _id: '64b000000000000000000003', name: 'Lin', score: '7' }], documents: [document, secondDocument, thirdDocument], bsonTypes: mongoMetadata, queryReadOnly:true, durationMs: 3, nextOffset: op.action === 'mongo.find' && (op.offset || 0) < 400 ? (op.offset || 0) + op.limit : undefined }
        if (op.action === 'mysql.inspect') return { columns: [], rows: [], inspection: { kind: 'table', metrics: [{ label: '存储引擎', value: 'InnoDB' }, { label: '记录数（估算）', value: '1234', format: 'estimate' }, { label: '数据大小', value: '32768', format: 'bytes' }], definition: 'CREATE TABLE users (id BIGINT PRIMARY KEY, name VARCHAR(255));' } }
        if (op.action === 'mongo.inspect') return { columns: [], rows: [], inspection: { kind: 'collection', metrics: [{ label: '文档数', value: '3' }, { label: '已固定', value: 'false', format: 'boolean' }, { label: '存储大小', value: '32768', format: 'bytes' }], definition: 'db.getSiblingDB("app").createCollection('+JSON.stringify(op.entity)+');\n\ndb.getSiblingDB("app").getCollection('+JSON.stringify(op.entity)+').createIndex({ "score": Int32("1") }, { "name": "score_1" });' } }
        if (op.action === 'redis.inspect') return { columns: [], rows: [], inspection: { kind: 'key', metrics: [{ label: '类型', value: 'string' }, { label: 'TTL（秒）', value: '-1' }, { label: '内存占用', value: '72', format: 'bytes' }], definition: JSON.stringify(['TYPE', op.key]) + '\n' + JSON.stringify(['TTL', op.key]), definitionNote: 'Redis 没有 DDL；以下是只读 Key 检查命令，不是数据备份。' } }
        if (op.action === 'mongo.indexes'&&(window as any).__dbexIndexAlterFixture){
          const docs=[{name:'_id_',key:{_id:{$numberInt:'1'}}},{name:'expires_ttl',key:{expires:{$numberInt:'1'}},expireAfterSeconds:{$numberInt:'3600'},hidden:false}]
          return {columns:['name','key','hidden','expireAfterSeconds'],rows:docs.map(doc=>({name:doc.name,key:JSON.stringify(doc.key),hidden:doc.hidden===undefined?'':String(doc.hidden),expireAfterSeconds:doc.expireAfterSeconds?.$numberInt||''})),documents:docs.map(d=>JSON.stringify(d)),queryReadOnly:true}
        }
        if (op.action === 'mongo.indexes') return grid([{ name: '_id_', key: '{"_id":1}' }])
        if(op.action==='redis.topology'){
          const masterA='a'.repeat(40),masterB='b'.repeat(40),replica='c'.repeat(40),failed='d'.repeat(40)
          const first='127.0.0.1:6379',second='127.0.0.2:6379',source=op.node||first
          return {columns:[],rows:[],queryReadOnly:true,redisTopology:{mode:'cluster',source,observedAt:'2026-12-11T10:00:00Z',connections:[{endpoint:first,host:'127.0.0.1',port:6379,status:'ready',master:true},{endpoint:second,host:'127.0.0.2',port:6379,status:'ready',master:true}],nodes:[
            {id:masterA,endpoint:first,host:'127.0.0.1',port:6379,busPort:16379,role:'master',flags:['master'],link:'connected',health:'healthy',self:source===first,slots:[{start:0,end:8191}],slotCount:8192,transitions:[],clientStatus:'ready',scanNode:first},
            {id:masterB,endpoint:second,host:'127.0.0.2',port:6379,role:'master',flags:['master'],link:'connected',health:'healthy',self:source===second,slots:[{start:8192,end:16383}],slotCount:8192,transitions:[],clientStatus:'ready',scanNode:second},
            {id:replica,endpoint:'127.0.0.3:6379',host:'127.0.0.3',port:6379,role:'replica',masterId:masterA,flags:['slave'],link:'connected',health:'healthy',self:false,slots:[],slotCount:0,transitions:[]},
            {id:failed,endpoint:'127.0.0.4:6379',host:'127.0.0.4',port:6379,role:'replica',masterId:masterB,flags:['slave','fail'],link:'disconnected',health:'failed',self:false,slots:[],slotCount:0,transitions:[]}
          ],cluster:{state:'ok',covered:16384,unassigned:0,conflicting:0,transitions:0,metrics:{cluster_slots_assigned:'16384',cluster_slots_ok:'16384'}}}}
        }
        if (op.action === 'redis.nodes') return grid([{ id: '127.0.0.1:6379', host: '127.0.0.1', port: '6379', role: 'master' }, { id: '127.0.0.2:6379', host: '127.0.0.2', port: '6379', role: 'master' }])
        if(op.action==='redis.command'&&op.nativeReply){
          const [command,...args]=op.args
          return {columns:[],rows:[],durationMs:4,redisConsoleReply:{value:command==='GET'?{kind:'binary',value:'/wA=',bytes:2}:command==='TTL'?{kind:'integer',value:'-1'}:command==='HGET'?{kind:'null'}:{kind:'text',value:command==='PING'?'PONG':'OK'},truncated:false}}
        }
        if(op.action==='redis.memoryScan'){
          const first=op.cursor==='0'&&op.offset===undefined
          const rows=first?[{key:'profile:tiny',type:'string',ttl:'-1',memoryBytes:'64'},{key:'profile:large',type:'hash',ttl:'600',memoryBytes:'1048576'}]:[{key:'profile:tiny',type:'string',ttl:'-1',memoryBytes:'64'},{key:'profile:unknown',type:'list',ttl:'86400',memoryBytes:''}]
          return {...grid(rows),redisScanNode:'127.0.0.1:6379',redisMemorySkippedUnsupported:!first,...(first?{nextCursor:'0',nextOffset:2}:{})}
        }
        if(op.action==='redis.scan'&&(window as any).__b6RedisFixture){
          const first=op.cursor==='0'&&op.offset===undefined
          const keys=first?[{key:'profile:alpha',type:'hash',ttl:'60'},{key:'profile:beta',type:'hash',ttl:'30'}]:[{key:'profile:gamma',type:'hash',ttl:'25'}]
          return {...grid(keys),redisRowTypes:keys.map(k=>k.type),redisScanNode:'127.0.0.1:6379',...(first?{nextCursor:'0',nextOffset:2}:{})}
        }
        if(op.action==='redis.ttlBatch'){
          return {columns:[],rows:[],redisTtlBatch:{rows:op.keys.map((key:string,i:number)=>({key,outcome:i?'unchanged':'changed'})),changed:1,unchanged:op.keys.length-1,missing:0,uncertain:0,notRun:0},affectedRows:1}
        }
        if (op.action === 'redis.scan') return { ...grid([{ key: 'profile:1', type: 'string', ttl: '-1' }]), redisRowTypes: ['string'], nextCursor: undefined }
        if (op.action === 'redis.get') return { ...grid([{ value: 'hello' }]), value: 'hello', redisType: 'string', ttl: -1, length: 5, truncated: false }
        return { columns: [], rows: [], affectedRows: 1, message: '操作已完成' }
      },
      async startGridFsTransfer(id:string,input:any){calls.push({sessionId:id,action:'startGridFsTransfer',...input});fileJob={id:'fixture-gridfs-job',direction:input.direction==='upload'?'import':'export',state:'running',read:0,committed:0,skipped:0,bytes:0,totalBytes:120,rowsKnown:false,file:'fixture.bin'};return {...fileJob}},
      async startClickHouseFileTransfer(id:string,input:any){calls.push({sessionId:id,action:'startClickHouseFileTransfer',...input});fileJob={id:'fixture-ch-file',direction:input.direction,state:'running',read:0,committed:0,skipped:0,bytes:0,rowsKnown:false,file:'fixture.'+input.format};return {...fileJob}},
      async clickhouseTransfer(id:string,input:any){calls.push({sessionId:id,action:'clickhouseTransfer',...input});return {bytes:1024}},
      async executeScriptBatch(id:string,request:any){
        calls.push({action:'executeScriptBatch',id,request})
        await new Promise(resolve=>setTimeout(resolve,350))
        return {script:true,total:3,items:[{sql:'INSERT INTO users VALUES (1)',write:true,result:{columns:[],rows:[],affectedRows:1,message:'操作已完成'}},{sql:'SELECT * FROM users',write:false,result:{...grid([{id:'1',name:'Ada'}]),queryReadOnly:true}}],failedAt:3,error:'DATABASE_ERROR: fixture duplicate',writeFailure:true}
      },
      async executeReadBatch(id:string,request:any){calls.push({action:'executeReadBatch',id,request});if(request.continueOnError)return {total:3,items:[{statement:1,sql:'-- NAME: First\\nSELECT 1',result:grid([{n:'1'}])},{statement:3,sql:'/*NAME: Third*/ SELECT 3',result:grid([{n:'3'}])}],errors:[{statement:2,sql:'SELECT * FROM absent',error:'DATABASE_ERROR: 数据库操作失败（ER_NO_SUCH_TABLE）。'}]};return {total:2,items:[{sql:'SELECT 1',result:grid([{n:'1'}])},{sql:'SELECT 2',result:grid([{n:'2'}])}]}},
      async listFilePresets(id:string,database:string,entity:string,direction:string){return JSON.parse(localStorage.getItem('mock.file-presets')||'[]').filter((p:any)=>p.connectionId===id&&p.database===database&&p.entity===entity&&p.direction===direction)},
      async saveFilePreset(id:string,database:string,entity:string,direction:string,draft:any,presetId?:string){const all=JSON.parse(localStorage.getItem('mock.file-presets')||'[]');const item={...draft,id:presetId||crypto.randomUUID(),connectionId:id,database,entity,direction,kind:sessions[id].kind,updatedAt:new Date().toISOString()};localStorage.setItem('mock.file-presets',JSON.stringify([item,...all.filter((x:any)=>x.id!==item.id)]));return item},
      async removeFilePreset(id:string,database:string,entity:string,direction:string,presetId:string){const all=JSON.parse(localStorage.getItem('mock.file-presets')||'[]');localStorage.setItem('mock.file-presets',JSON.stringify(all.filter((p:any)=>p.id!==presetId||p.connectionId!==id||p.database!==database||p.entity!==entity||p.direction!==direction)))},
      async exportFileTransferReport(id:string){calls.push({action:'exportFileTransferReport',id});return true},
      async executeQuery(id:string,op:any){calls.push({action:'isolatedQuery',id});return (window as any).dbex.execute(id,op)},
      async cancelQuery(id:string){calls.push({action:'cancelQuery',id});return true},
      async listDataToolProfiles(id:string,database:string,entity:string,tool:string){return JSON.parse(localStorage.getItem('mock.data-tool-profiles')||'[]').filter((p:any)=>p.connectionId===id&&p.database===database&&p.entity===entity&&p.tool===tool)},
      async saveDataToolProfile(id:string,database:string,entity:string,tool:string,draft:any,profileId?:string){const all=JSON.parse(localStorage.getItem('mock.data-tool-profiles')||'[]');const item={...draft,id:profileId||crypto.randomUUID(),connectionId:id,database,entity,tool,kind:sessions[id].kind,updatedAt:new Date().toISOString()};localStorage.setItem('mock.data-tool-profiles',JSON.stringify([item,...all.filter((p:any)=>p.id!==item.id)]));return item},
      async deleteDataToolProfile(id:string,database:string,entity:string,tool:string,profileId:string){const all=JSON.parse(localStorage.getItem('mock.data-tool-profiles')||'[]');localStorage.setItem('mock.data-tool-profiles',JSON.stringify(all.filter((p:any)=>p.id!==profileId||p.connectionId!==id||p.database!==database||p.entity!==entity||p.tool!==tool)))},
      async listBrowseProfiles(id:string,database:string,entity:string){return JSON.parse(localStorage.getItem('mock.browse-profiles')||'[]').filter((p:any)=>p.connectionId===id&&p.database===database&&p.entity===entity)},
      async saveBrowseProfile(id:string,database:string,entity:string,draft:any,profileId?:string){const all=JSON.parse(localStorage.getItem('mock.browse-profiles')||'[]');const item={...draft,id:profileId||crypto.randomUUID(),connectionId:id,database,entity,kind:sessions[id].kind,updatedAt:new Date().toISOString()};localStorage.setItem('mock.browse-profiles',JSON.stringify([item,...all.filter((x:any)=>x.id!==item.id)]));return item},
      async deleteBrowseProfile(id:string,database:string,entity:string,profileId:string){const all=JSON.parse(localStorage.getItem('mock.browse-profiles')||'[]');localStorage.setItem('mock.browse-profiles',JSON.stringify(all.filter((p:any)=>p.id!==profileId||p.connectionId!==id||p.database!==database||p.entity!==entity)))},
      async pickDataFile(id:string,format:string,delimiter:string){calls.push({action:'pickDataFile',id,format,delimiter});return {token:crypto.randomUUID(),name:'fixture.'+format,size:120,format,delimiter,fields:['name'],sample:[{name:'New record'}],...(format==='xlsx'?{worksheet:'First',worksheets:['First','Second']}:{})}},
      async selectFileWorksheet(id:string,token:string,sheet:string){calls.push({action:'selectFileWorksheet',id,token,sheet});return {token:crypto.randomUUID(),name:'fixture.xlsx',size:120,format:'xlsx',delimiter:',',encoding:'utf-8',worksheet:sheet,worksheets:['First','Second'],fields:['name'],sample:[{name:'Second sheet record'}]}},

      async startFileTransfer(id:string,request:any){calls.push({action:'startFileTransfer',id,request});fileJob={id:'fixture-file-job',direction:request.direction,state:'running',read:0,committed:0,skipped:0,bytes:0,file:'fixture.'+request.format};return {...fileJob}},
      async getFileTransferJob(){if(fileJob?.state==='running')fileJob={...fileJob,state:'completed',read:501,committed:501,bytes:120};return fileJob},
      async cancelFileTransfer(id:string){if(fileJob?.id===id)fileJob.state='cancelled'},
      async cancel(id: string) { calls.push({ action: 'cancel', id }) },
      async copyText(value: string) { calls.push({ action: 'copyText', value }) },
      async readClipboardText(){return (window as any).__dbexClipboardText||''},
      async exportBinaryFile(name:string,base64:string){calls.push({action:'exportBinary',name,base64});return true},
      async validateMongoDocument(document: string, original?: string) { calls.push({ action: 'validateMongoDocument', document, original }) },
      async setWriteAccess(id: string, writable: boolean) { sessions[id] = { ...sessions[id], writable }; calls.push({ action: 'writeAccess', id, writable }); return sessions[id] },
      async listSavedQueries(id:string,database:string,mode:string) {
        return JSON.parse(localStorage.getItem('mock.query-objects')||'[]').filter((x:any)=>x.connectionId===id&&x.database===database&&x.mode===mode).map((x:any)=>({...x,bytes:new TextEncoder().encode(x.text+(x.parameters||'')).length}))
      },
      async getSavedQuery(id:string,database:string,queryId:string){
        const item=JSON.parse(localStorage.getItem('mock.query-objects')||'[]').find((x:any)=>x.id===queryId&&x.connectionId===id&&x.database===database)
        if(!item)throw new Error('missing query');return item
      },
      async saveQueryObject(id:string,database:string,input:any){
        const all=JSON.parse(localStorage.getItem('mock.query-objects')||'[]')
        const old=all.find((x:any)=>x.id===input.id&&x.connectionId===id&&x.database===database)
        if(input.id&&(!old||old.revision!==input.revision))throw new Error('stale query')
        const now=new Date().toISOString(),item={...input.draft,id:old?.id||crypto.randomUUID(),connectionId:id,kind:sessions[id].kind,database,createdAt:old?.createdAt||now,updatedAt:now,revision:crypto.randomUUID()}
        localStorage.setItem('mock.query-objects',JSON.stringify([item,...all.filter((x:any)=>x.id!==item.id)]))
        calls.push({action:'saveQueryObject',item});return item
      },
      async copySavedQuery(id:string,database:string,queryId:string){
        const item=await (window as any).dbex.getSavedQuery(id,database,queryId)
        const {name,mode,text,parameters,entity}=item
        return (window as any).dbex.saveQueryObject(id,database,{draft:{name:name+' (2)',mode,text,parameters,entity}})
      },
      async deleteSavedQuery(id:string,database:string,queryId:string,revision:string){
        const item=await (window as any).dbex.getSavedQuery(id,database,queryId)
        if(item.revision!==revision)throw new Error('stale query')
        const all=JSON.parse(localStorage.getItem('mock.query-objects')||'[]')
        localStorage.setItem('mock.query-objects',JSON.stringify(all.filter((x:any)=>x.id!==queryId)))
      },
      async importSavedQuery(id:string,database:string,mode:string){
        return (window as any).dbex.saveQueryObject(id,database,{draft:{name:'Imported query',mode,text:mode==='sql'?'SELECT ?':mode==='mongo-find'?JSON.stringify({filter:'{}',projection:'{}',sort:'{}'}):'[]',parameters:'[42]'}})
      },
      async exportSavedQuery(id:string,database:string,queryId:string,format:string){const item=await (window as any).dbex.getSavedQuery(id,database,queryId);calls.push({action:'exportSavedQuery',item,format});return true},
      async listSnippets() { return [...savedObjects] }, async saveSnippet(value: any) { const item={...value,id:value.id||String(savedObjects.length+1),updatedAt:new Date().toISOString()}; const index=savedObjects.findIndex(x=>x.id===item.id); if(index>=0)savedObjects[index]=item;else savedObjects.push(item);return item }, async deleteSnippet(id:string) { const index=savedObjects.findIndex(x=>x.id===id);if(index>=0)savedObjects.splice(index,1) },
      async importFile() { return { name: 'data.csv', format: 'csv', text: 'name,email\nEve,eve@example.test' } }, async exportFile(name: string, content: string, format: string) { calls.push({ action: 'export', name, content, format }); return true },
      async importConnections() { calls.push({ action: 'importConnections' }); return 2 }, async exportConnections(id?: string) { calls.push({ action: 'exportConnections', id }); return true },
      async importSshConfig() { return { hosts: [{ name: 'bastion', ssh: { enabled: true, host: 'jump.example.test', port: 22, username: 'dev', authMode: 'agent' } }], warnings: ['未执行 ProxyCommand'] } },
    }
  })
}
