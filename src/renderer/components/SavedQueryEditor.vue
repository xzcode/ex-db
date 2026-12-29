<script setup lang="ts">
import {isExtendedSql} from '../../shared/extended-sql'
import {sqlParameterHint} from '../sql-engine-ui'
import {matchesShortcut,bindingLabel,visibleModal} from '../shortcuts'
import {displayOperationError,isConfirmationCancelled} from "../../shared/confirmation-cancel"
import {computed,nextTick,onMounted,onBeforeUnmount,ref,watch,shallowRef} from 'vue'
import {t,localize} from '../i18n'
import {preferences} from '../preferences'
import {pageSizeFor} from '../../shared/preferences'
import {querySummary,type QueryMode,type QueryDraft,type SavedQuery,type QuerySummary} from '../../shared/saved-query'
import type {SessionInfo,ExplorerNode,QuerySnippet,DatabaseOperation,OperationResult,SqlValue,SqlGridEdit} from '../../shared/types'
import CodeEditor from './CodeEditor.vue'
import UiToolButton from './UiToolButton.vue'
import UiIcon from './UiIcon.vue'
import QuerySplit,{type QueryLayout} from './QuerySplit.vue'
import QueryResultPanel from './QueryResultPanel.vue'
import QueryPlanDialog from './QueryPlanDialog.vue'
import MongoPipelineDesigner from './MongoPipelineDesigner.vue'
import {openPipelineScript,pipelineScript} from '../../shared/mongo-pipeline-designer'
import {supportsQueryPlan,explainStatement,parseQueryPlan,type QueryPlan} from '../../shared/query-plan'
import {mongoExplainOperation,parseMongoQueryPlan} from '../../shared/mongo-query-plan'
import {resultTabLabel} from '../../shared/query-result-names'
import SqlResultEditDialog from './SqlResultEditDialog.vue'
import {sqlResultTarget,canEditSqlRow,sqlResultFields,stageSqlResultDrafts,type SqlResultTarget} from '../../shared/sql-result-edit'
import {gridCellSpec,prepareGridEdits,cellDraftKey,type CellDraft} from '../../shared/grid-edit'
import {changedGridDrafts} from '../../shared/grid-draft-state'
import {editableMongoResult} from '../../shared/query-results'
import {ordinaryMongoCollection} from '../../shared/object-menu'
import {protectedDatabase} from '../../shared/database-admin'
import {formatMongoDocument,parseMongoDocumentEditor,mongoDocumentDraft} from '../../shared/bson-editor'
import {parseBsonDocument} from '../../shared/bson-display'
import {compileMongoScript,mongoPageOperation,legacyMongoScript,type MongoScriptPlan} from '../../shared/mongo-query-script'
import {formatQuery} from '../../shared/query-format'
import QueryParameterDialog from './QueryParameterDialog.vue'
import QueryHistoryDialog from './QueryHistoryDialog.vue'
import {queryExecution,type QueryExecution} from '../../shared/query-history'
import type {QueryBatchResult} from '../../shared/query-batch'
import {sqlStatements} from '../../shared/sql-statements'
import {useQueryRecovery} from '../composables/useQueryRecovery'
import {cachedMetadata,rememberMetadata,metadataFields,metadataKey,inferMetadataTable,inferMetadataReferences,inferCteMetadata} from '../metadata-completion'
const props=defineProps<{session:SessionInfo;availableSessions:SessionInfo[];node:ExplorerNode;active:boolean;tableSuggestions?:string[];initialText?:string}>()
const emit=defineEmits<{saved:[value:QuerySummary];busyChange:[value:boolean];dirtyChange:[value:boolean];updateSession:[session:SessionInfo];disconnect:[id:string];executionBusy:[id:string,value:boolean]}>()
const homeDatabase=props.node.database||''
const executionTarget=shallowRef({session:props.session,database:homeDatabase})
const executionAvailable=computed(()=>props.availableSessions.some(s=>s.id===executionTarget.value.session.id))
const executionSession=computed(()=>props.availableSessions.find(s=>s.id===executionTarget.value.session.id)||{...executionTarget.value.session,writable:false,transaction:false})
const database=computed(()=>executionTarget.value.database)
const isHomeTarget=computed(()=>executionSession.value.id===props.session.id&&database.value===homeDatabase)
const targetDialog=ref(false),targetCandidate=ref(''),targetDatabase=ref(''),targetDatabases=ref<string[]>([]),targetError=ref('')
const targetSessions=computed(()=>props.availableSessions.filter(s=>s.kind===props.session.kind))
const candidateSession=computed(()=>targetSessions.value.find(s=>s.id===targetCandidate.value))
const mode:QueryMode=props.node.queryMode||'sql'
const clickhouse=executionSession.value.kind==='clickhouse'
const currentId=ref(props.node.queryId),revision=ref('')
const name=ref(''),sql=ref(''),parameters=ref(clickhouse?'{}':'[]'),script=ref('')
const layout=ref<QueryLayout>('bottom')
const queryLayouts:readonly {id:QueryLayout;label:string;drawing:string}[]=[
 {id:'bottom',label:'结果在下方',drawing:'M3 4h18v16H3zM3 12h18M6 16h3M12 16h6'},
 {id:'right',label:'结果在右侧',drawing:'M3 4h18v16H3zM12 4v16M15 8h3M15 12h3M15 16h3'},
 {id:'editor',label:'仅编辑器',drawing:'M3 4h18v16H3zM9 8l-3 4 3 4M15 8l3 4-3 4'},
 {id:'result',label:'仅结果集',drawing:'M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16'},
]
const executedQuery=ref(''),runId=ref(0),visited=ref<number[]>([])
const resultEdit=ref<{mode:'insert'|'update';original?:string;index:number;entity:string;text:string;syntax:'typed'|'ejson';error:string}>()
const sqlEditSource=shallowRef<{target:SqlResultTarget;structure:OperationResult;result:OperationResult}>()
const sqlEdit=ref<{index:number;run:number;error:string}>()
const sqlGridMode=ref(false),sqlGridDrafts=ref<CellDraft[]>([]),sqlInlineCell=ref<CellDraft>(),sqlGridError=ref(''),sqlGridBlocked=ref(false)
const sqlGridPendingDrafts=computed(()=>{
 const pending=new Map(sqlGridDrafts.value.map(d=>[cellDraftKey(d.row,d.field),d]))
 const inline=sqlInlineCell.value,source=sqlEditSource.value,snapshot=result.value
 if(inline){
  const key=cellDraftKey(inline.row,inline.field)
  // Compare against the loaded value without depending on busy/write UI gates.
  const spec=source&&source.result===snapshot&&snapshot?gridCellSpec(snapshot,source.structure,executionSession.value.kind,source.structure.primaryKeys!,inline.row,inline.field):undefined
  if(spec&&inline.text===spec.text)pending.delete(key)
  else pending.set(key,inline)
 }
 const drafts=[...pending.values()]
 if(!drafts.length||!source||source.result!==snapshot||!snapshot)return drafts
 try{return changedGridDrafts(snapshot,source.structure,executionSession.value.kind,source.structure.primaryKeys!,drafts)}
 catch{return drafts} // Invalid changed text must keep close/refresh protection.
})
const sqlGridPendingCount=computed(()=>sqlGridPendingDrafts.value.length)
const sqlGridDirty=computed(()=>sqlGridBlocked.value||sqlGridPendingCount.value>0)
const sqlGridMap=computed(()=>Object.fromEntries(sqlGridDrafts.value.map(d=>[cellDraftKey(d.row,d.field),d.text])))
const editDialogOpen=computed(()=>!!resultEdit.value||!!sqlEdit.value||sqlGridMode.value)
const batchResults=ref<QueryBatchResult>(),batchIndex=ref(0),continueReadErrors=ref(false)
const planDialog=ref<{plan:QueryPlan;sql:string;source:string;durationMs?:number}>()
const pipelineDesigner=ref<{entity:string;pipeline:string;original:string;sessionId:string;database:string;entities?:string[]}>()
const resultPanel=ref<InstanceType<typeof QueryResultPanel>>()
const canExplain=computed(()=>(mode==='sql'&&supportsQueryPlan(executionSession.value.kind)||mode!=='sql'&&executionSession.value.kind==='mongodb')&&!executionSession.value.transaction&&executionAvailable.value&&!busy.value&&loaded.value&&!editDialogOpen.value&&!targetDialog.value)
const result=ref<OperationResult>(),offset=ref(0),limit=ref<number>(pageSizeFor(preferences.value,executionSession.value.kind))
const disconnectRequired=ref(false),scriptRunning=ref(false),stopRequested=ref(false)
const busy=ref(false),running=ref(false),loaded=ref(false),error=ref(''),notice=ref('')
const targets=ref<ExplorerNode[]>([]),legacy=ref<QuerySnippet[]>([]),legacySelected=ref('')
const baseline=ref('')
const editor=ref<InstanceType<typeof CodeEditor>>()
const parameterDialog=ref(false)
const historyDialog=ref(false)
const nameDialog=ref<'save'|'copy'>(),copyName=ref(''),nameError=ref(''),nameInput=ref<HTMLInputElement>()
const closeDialog=ref(false),closeError=ref(''),closeCancel=ref<HTMLButtonElement>(),saving=ref(false)
let resolveClose:((allowed:boolean)=>void)|undefined
let disposed=false
const applied=shallowRef<DatabaseOperation>()
const appliedMongoPlan=shallowRef<MongoScriptPlan>()
const appliedPageSize=ref(100)
const metadataColumns=ref<string[]>([]),metadataTables=ref<string[]>([])
const sqlTables=computed(()=>[...new Set([...metadataTables.value,...(isHomeTarget.value?(props.tableSuggestions||[]):[])])])
const cteMetadata=computed(()=>mode==='sql'?inferCteMetadata(sql.value):{names:[],fields:{}})
const completionTables=computed(()=>[...new Set([...sqlTables.value,...cteMetadata.value.names])])
const completionQualified=computed(()=>({...qualifiedFields.value,...cteMetadata.value.fields}))
const metadataReferences=computed(()=>inferMetadataReferences(sql.value,sqlTables.value,database.value))
const selectedMetadataTable=computed(()=>inferMetadataTable(sql.value,sqlTables.value,database.value)||metadataReferences.value[0]?.table||'')
const qualifiedFields=ref<Record<string,string[]>>({})
const metadataScope=computed(()=>JSON.stringify([executionSession.value.id,database.value,metadataReferences.value]))
let metadataTimer:ReturnType<typeof setTimeout>|undefined
async function refreshMetadataTables(){
 if(!executionAvailable.value||mode!=='sql'||executionSession.value.kind==='redis')return
 const objects=await window.dbex.children(executionSession.value.id,database.value)
 metadataTables.value=objects.filter(n=>n.kind==='table'||n.kind==='view').map(n=>n.entity||n.label)
}
async function loadMetadata(force=false){
 if(!executionAvailable.value||sqlGridMode.value||targetDialog.value||!metadataReferences.value.length||mode!=='sql'||busy.value||!loaded.value||!props.active)return
 await task(async()=>{
  const refs=[...metadataReferences.value],key=metadataScope.value,fields:Record<string,string[]>=Object.create(null)
  if(force)await refreshMetadataTables()
  for(const ref of refs){
   if(disposed||metadataScope.value!==key)break
   const id=metadataKey(executionSession.value.id,ref.database,ref.table)
   let columns=force?undefined:cachedMetadata(id)
   if(!columns){
    try{const response=await window.dbex.execute(executionSession.value.id,{action:clickhouse?'clickhouse.structure':'mysql.structure',database:ref.database,entity:ref.table});columns=rememberMetadata(id,metadataFields(executionSession.value.kind,response))}
    catch{continue}
   }
   fields[ref.alias]=columns;fields[ref.table]=columns
  }
  if(metadataScope.value===key){qualifiedFields.value=fields;metadataColumns.value=[...new Set(Object.values(fields).flat())]}
 },!force)
}
const sqlFields=computed(()=>[...new Set([...metadataColumns.value,...Object.values(cteMetadata.value.fields).flat(),...(result.value?.columns||[])])])
watch([metadataScope,loaded,()=>props.active],()=>{
 if(metadataTimer)clearTimeout(metadataTimer)
 qualifiedFields.value=Object.fromEntries(metadataReferences.value.flatMap(ref=>{const fields=cachedMetadata(metadataKey(executionSession.value.id,ref.database,ref.table));return fields?[[ref.alias,fields],[ref.table,fields]]:[]}));metadataColumns.value=[...new Set(Object.values(qualifiedFields.value).flat())]
 if(selectedMetadataTable.value&&preferences.value.completion&&props.active&&loaded.value&&metadataReferences.value.some(ref=>!cachedMetadata(metadataKey(executionSession.value.id,ref.database,ref.table))))metadataTimer=setTimeout(()=>{void loadMetadata()},700)
})
const mongoFields=ref<string[]>([])
function collectMongoFields(result:OperationResult){
 const found=new Set(result.columns||[])
 function walk(value:unknown,prefix='',depth=0){
  if(!value||typeof value!=='object'||Array.isArray(value)||depth>5||found.size>=500)return
  for(const [key,child] of Object.entries(value)){
   if(key.startsWith('$'))continue
   const field=prefix?prefix+'.'+key:key;found.add(field)
   if(found.size>=500)break
   walk(child,field,depth+1)
  }
 }
 for(const text of result.documents||[])try{walk(JSON.parse(text))}catch{}
 return [...found]
}
async function sampleMongoFields(){
 if(!executionAvailable.value||mode==='sql'||busy.value)return
 await task(async()=>{
  const plan=compileMongoScript(script.value,database.value),entity='entity'in plan.operation?plan.operation.entity:undefined
  if(!entity||!targets.value.some(n=>(n.entity||n.label)===entity))throw Error('请先选择查询集合')
  const result=await window.dbex.executeQuery(executionSession.value.id,{action:'mongo.find',database:database.value,entity,filter:'{}',projection:'{}',sort:'{}',limit:20,offset:0})
  mongoCollection.value=entity;mongoFields.value=collectMongoFields(result)
 })
}
const mongoCollection=ref('')
const fieldSuggestions=computed(()=>{
 if(mode==='sql')return result.value?.columns||[]
 try{const plan=compileMongoScript(script.value,database.value);return 'entity'in plan.operation&&plan.operation.entity===mongoCollection.value?mongoFields.value:[]}
 catch{return mongoFields.value}
})
const previousOffset=computed(()=>visited.value.filter(v=>v<offset.value).at(-1)??(appliedMongoPlan.value?.baseOffset||0))
const canPageBack=computed(()=>offset.value>(appliedMongoPlan.value?.baseOffset||0))
const sourceLabel=computed(()=>executionSession.value.name+' / '+database.value)
const safeMongoCollection=computed(()=>applied.value?.action==='mongo.find'&&!protectedDatabase('mongodb',database.value)&&ordinaryMongoCollection(applied.value.entity)&&targets.value.some(n=>n.kind==='collection'&&!n.readOnly&&!n.maintenanceRestricted&&(n.entity||n.label)===(applied.value as {entity:string}).entity))
function canEditResult(index:number){
 if(sqlGridMode.value||!executionAvailable.value||batchResults.value||busy.value||!executionSession.value.writable)return false
 if(mode==='sql'){
  const source=sqlEditSource.value
  return !!source&&source.result===result.value&&!executionSession.value.transaction&&canEditSqlRow(result.value,source.structure,index)&&sqlResultFields(result.value!,source.structure,executionSession.value.kind,index).length>0
 }
 if(!executionSession.value.writable||busy.value||!safeMongoCollection.value||!editableMongoResult(applied.value,result.value,index))return false
 const doc=parseBsonDocument(result.value!.documents![index]!)
 return !!doc&&Object.hasOwn(doc,'_id')
}
const canAddResult=computed(()=>executionAvailable.value&&!batchResults.value&&!!executionSession.value.writable&&!busy.value&&safeMongoCollection.value&&applied.value?.action==='mongo.find'&&(()=>{try{return !Object.keys(JSON.parse(applied.value.projection||'{}')).length}catch{return false}})())
function setLayout(value:QueryLayout){if(sqlGridMode.value)return;layout.value=value;try{if(value==='bottom'||value==='right')localStorage.setItem('dbex.query-layout',value)}catch{}}
try{if(localStorage.getItem('dbex.query-layout')==='right')layout.value='right'}catch{}
function showResults(){if(layout.value==='editor'){let next:QueryLayout='bottom';try{if(localStorage.getItem('dbex.query-layout')==='right')next='right'}catch{}setLayout(next)}}
function editResult(index:number){
 if(mode==='sql'){if(canEditResult(index))sqlEdit.value={index,run:runId.value,error:''};return}
 if(!canEditResult(index)||applied.value?.action!=='mongo.find')return
 const original=result.value!.documents![index]!
 resultEdit.value={mode:'update',index,original,entity:applied.value.entity,...formatMongoDocument(original,result.value?.bsonTypes?.[index]),error:''}
}
function draftResult(index:number,action:'duplicate'|'null'|'empty',field?:string){
 if(!canEditResult(index)||applied.value?.action!=='mongo.find')return
 const original=result.value!.documents![index]!
 try{
  const formatted=mongoDocumentDraft(original,result.value?.bsonTypes?.[index],action,field)
  resultEdit.value={mode:action==='duplicate'?'insert':'update',index,entity:applied.value.entity,...formatted,...(action!=='duplicate'?{original}:{}),error:''}
 }catch(e){fail(e)}
}
function addResult(){
 if(!canAddResult.value||applied.value?.action!=='mongo.find')return
 resultEdit.value={mode:'insert',index:-1,entity:applied.value.entity,text:'{\n  "name": ""\n}',syntax:'typed',error:''}
}
async function refreshMongoResult(){
 if(applied.value?.action!=='mongo.find')return
 const next=await window.dbex.executeQuery(executionSession.value.id,applied.value)
 if(next.disconnected){emit('disconnect',executionSession.value.id);return}
 result.value=capMongoPage(next,appliedMongoPlan.value,applied.value);runId.value++;notice.value=next.message||'操作已完成'
}
async function saveResultEdit(){
 const d=resultEdit.value
 if(!d||busy.value||!executionSession.value.writable||applied.value?.action!=='mongo.find'||applied.value.entity!==d.entity)return
 if(d.mode==='update'&&(!canEditResult(d.index)||result.value?.documents?.[d.index]!==d.original)||d.mode==='insert'&&!canAddResult.value)return
 await task(async()=>{
  try{
   const document=d.syntax==='typed'?parseMongoDocumentEditor(d.text):JSON.stringify(JSON.parse(d.text))
   await window.dbex.validateMongoDocument(document,d.original)
   const op:DatabaseOperation=d.mode==='update'?{action:'mongo.replace',database:database.value,entity:d.entity,original:d.original!,document,confirmed:true}:{action:'mongo.insert',database:database.value,entity:d.entity,documents:[document],confirmed:true}
   const response=await window.dbex.executeQuery(executionSession.value.id,op)
   if(response.disconnected){emit('disconnect',executionSession.value.id);return}
   resultEdit.value=undefined;result.value=undefined;notice.value='操作已完成';try{await refreshMongoResult()}catch(e){fail(e)}
  }catch(e){d.error=displayOperationError(e)}
 })
}
async function removeResult(index:number){
 if(!canEditResult(index)||applied.value?.action!=='mongo.find')return
 const entity=applied.value.entity,original=result.value!.documents![index]!
 await task(async()=>{const next=await window.dbex.execute(executionSession.value.id,{action:'mongo.delete',database:database.value,entity,original,confirmed:true});if(next.disconnected){emit('disconnect',executionSession.value.id);return}result.value=undefined;await refreshMongoResult()})
}
async function identifySqlEditSource(op:DatabaseOperation,next:OperationResult){
 sqlEditSource.value=undefined
 if(op.action!=='mysql.query'||!next.queryReadOnly||!next.rawRows?.length||next.truncationReason==='document'||executionSession.value.transaction)return
 const target=sqlResultTarget(op.sql,op.database||database.value,executionSession.value.kind)
 if(!target)return
 try{
  const structure=await window.dbex.execute(executionSession.value.id,{action:'mysql.structure',...target})
  if(!disposed&&result.value&&canEditSqlRow(result.value,structure,0))sqlEditSource.value={target,structure,result:result.value}
 }catch{/* Permission or metadata unavailable: results remain read-only. */}
}
const sqlGridCanStart=computed(()=>{
 const source=sqlEditSource.value
 return mode==='sql'&&executionAvailable.value&&executionSession.value.writable&&!executionSession.value.transaction&&!busy.value&&!batchResults.value&&!resultEdit.value&&!sqlEdit.value&&!!source&&source.result===result.value&&!!result.value?.rows.some((_,row)=>canEditSqlRow(result.value,source.structure,row)&&result.value!.columns.some(field=>!!gridCellSpec(result.value!,source.structure,executionSession.value.kind,source.structure.primaryKeys!,row,field)))
})
function sqlGridSpec(row:number,field:string){
 const source=sqlEditSource.value
 if(!sqlGridMode.value||sqlGridBlocked.value||!sqlGridCanStart.value||!source||!result.value||!canEditSqlRow(result.value,source.structure,row))return
 return gridCellSpec(result.value,source.structure,executionSession.value.kind,source.structure.primaryKeys!,row,field)
}
function startSqlGrid(){if(sqlGridCanStart.value){sqlGridMode.value=true;sqlGridError.value='';sqlGridBlocked.value=false}}
function clearSqlGrid(){sqlGridMode.value=false;sqlGridDrafts.value=[];sqlInlineCell.value=undefined;sqlGridError.value='';sqlGridBlocked.value=false}
function stageSqlGrid(incoming:CellDraft[]):boolean{
 const source=sqlEditSource.value
 if(!sqlGridMode.value||sqlGridBlocked.value||!sqlGridCanStart.value||!source||!result.value)return false
 try{
  const staged=stageSqlResultDrafts(result.value,source.structure,executionSession.value.kind,sqlGridDrafts.value,incoming)
  sqlGridDrafts.value=changedGridDrafts(result.value,source.structure,executionSession.value.kind,source.structure.primaryKeys!,staged)
  sqlGridError.value='';return true
 }
 catch(e){sqlGridError.value=displayOperationError(e);return false}
}
function finishSqlInline(cancel=false):boolean{
 const d=sqlInlineCell.value;if(!d)return true
 if(!cancel&&!stageSqlGrid([d]))return false
 if(cancel&&!sqlGridBlocked.value)sqlGridError.value=''
 sqlInlineCell.value=undefined;return true
}
function beginSqlInline(row:number,field:string){
 if(!finishSqlInline())return
 const spec=sqlGridSpec(row,field)
 if(spec)sqlInlineCell.value={row,field,text:sqlGridMap.value[cellDraftKey(row,field)]??spec.text}
}
function pasteSqlGrid(cells:CellDraft[]){if(finishSqlInline())stageSqlGrid(cells)}
function discardSqlGrid(){
 if(busy.value)return
 const refresh=sqlGridBlocked.value;clearSqlGrid()
 if(refresh){sqlEditSource.value=undefined;page('refresh')}
}
async function saveSqlGrid(){
 const source=sqlEditSource.value,op=applied.value
 if(!sqlGridMode.value||sqlGridBlocked.value||!sqlGridCanStart.value||!source||!result.value||op?.action!=='mysql.query'||!finishSqlInline()||!sqlGridDrafts.value.length)return
 const snapshot=result.value
 let edits:SqlGridEdit[]
 try{
  if(sqlGridDrafts.value.some(d=>!sqlGridSpec(d.row,d.field)))throw Error('QUERY_EDIT: 查询结果无法安全编辑')
  edits=prepareGridEdits(snapshot,source.structure,executionSession.value.kind,source.structure.primaryKeys!,sqlGridDrafts.value).sqlEdits
 }catch(e){sqlGridError.value=displayOperationError(e);return}
 await task(async()=>{
  try{
   const response=await window.dbex.execute(executionSession.value.id,{action:'mysql.updateBatch',...source.target,edits,queryResult:true,confirmed:true})
   if(response.disconnected){clearSqlGrid();sqlEditSource.value=undefined;emit('disconnect',executionSession.value.id);return}
   const batch=response.gridBatch
   if(!batch||!batch.atomic||batch.failed||batch.uncertain||batch.completed!==edits.length||batch.total!==edits.length)throw Error(batch?.error||'BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')
   clearSqlGrid();sqlEditSource.value=undefined;result.value=undefined
   notice.value=t('已保存 {0} 条记录',[edits.length])
   try{
    const next=await window.dbex.executeQuery(executionSession.value.id,op)
    if(next.disconnected){emit('disconnect',executionSession.value.id);return}
    result.value=next;runId.value++;await identifySqlEditSource(op,next)
   }catch(e){fail(e)}
  }catch(e){
   sqlGridError.value=displayOperationError(e)
   // Do not automatically retry any write whose acknowledgement or row identity is uncertain.
   if(!isConfirmationCancelled(e))sqlGridBlocked.value=true
  }
 })
}
async function saveSqlEdit(edit:SqlGridEdit){
 const d=sqlEdit.value,source=sqlEditSource.value,op=applied.value
 if(!d||!source||!op||op.action!=='mysql.query'||d.run!==runId.value||!canEditResult(d.index))return
 await task(async()=>{
  try{
   const response=await window.dbex.execute(executionSession.value.id,{action:'mysql.updateBatch',...source.target,edits:[edit],queryResult:true,confirmed:true})
   if(response.disconnected){sqlEdit.value=undefined;sqlEditSource.value=undefined;result.value=undefined;emit('disconnect',executionSession.value.id);return}
   if(response.gridBatch?.failed||response.gridBatch?.uncertain||response.gridBatch?.completed!==1)throw Error(response.gridBatch?.error||'QUERY_EDIT: 查询结果无法安全编辑')
   sqlEdit.value=undefined;sqlEditSource.value=undefined;result.value=undefined
   notice.value='保存成功'
   // Refresh only the applied read, not the edited buffer.
   try{
    const next=await window.dbex.executeQuery(executionSession.value.id,op)
    if(next.disconnected){emit('disconnect',executionSession.value.id);return}
    result.value=next;runId.value++;await identifySqlEditSource(op,next)
   }catch(e){fail(e)}
  }catch(e){
   const message=displayOperationError(e)
   if(/BATCH_UNCERTAIN|SESSION_CLOSED|TIMEOUT|CANCELLED|EDIT_CONFLICT|ROW_CONFLICT/i.test(message)){
    sqlEdit.value=undefined;sqlEditSource.value=undefined;fail(message)
   }else d.error=message
  }
 })
}
function capMongoPage(next:OperationResult,plan:MongoScriptPlan|undefined,op:DatabaseOperation){
 if(op.action==='mongo.count'&&next.totalRows!==undefined)return {...next,columns:['count'],rows:[{count:(next.countLimited?'≥ ':'')+next.totalRows}]}
 if(op.action==='mongo.find'&&plan?.maxRows!==undefined&&next.nextOffset!==undefined&&next.nextOffset>=plan.baseOffset+plan.maxRows)return {...next,nextOffset:undefined,truncated:next.truncationReason!=='page'}
 return next
}
const canRefresh=computed(()=>executionAvailable.value&&!!applied.value&&result.value?.queryReadOnly===true)
function page(direction:'first'|'prev'|'next'|'refresh'){
 if(!executionAvailable.value||busy.value||resultEdit.value||sqlEdit.value)return
 if(sqlGridMode.value){
  if(direction!=='refresh'||!canRefresh.value||sqlGridDirty.value)return
  clearSqlGrid()
 }
 if(direction==='first')void execute(appliedMongoPlan.value?.baseOffset||0)
 else if(direction==='prev')void execute(previousOffset.value)
 else if(direction==='next'&&result.value?.nextOffset!==undefined)void execute(result.value.nextOffset)
 else if(direction==='refresh'&&canRefresh.value){
  const op=applied.value!
  void task(async()=>{
   const response=await window.dbex.executeQuery(executionSession.value.id,op)
   if(response.disconnected){emit('disconnect',executionSession.value.id);return}
   result.value=capMongoPage(response,appliedMongoPlan.value,op);runId.value++;notice.value=response.message||'';await identifySqlEditSource(op,response)
  })
 }
}


const draft=computed<QueryDraft>(()=>({name:name.value.trim(),mode,text:mode==='sql'?sql.value:script.value,...(mode==='sql'?{parameters:parameters.value}:{syntax:'mongo-shell' as const})}))
const fingerprint=computed(()=>JSON.stringify(draft.value))
const queryDirty=computed(()=>loaded.value&&fingerprint.value!==baseline.value)
const dirty=computed(()=>queryDirty.value||sqlGridDirty.value)
const canCloseSave=computed(()=>canPersist.value&&!sqlGridDirty.value&&!resultEdit.value&&!sqlEdit.value)
const canPersist=computed(()=>!!props.session.connectionId&&!!homeDatabase)
let busyTarget=''
watch(busy,value=>{
 emit('busyChange',value)
 if(value){busyTarget=executionSession.value.id;if(busyTarget!==props.session.id)emit('executionBusy',busyTarget,true)}
 else if(busyTarget){if(busyTarget!==props.session.id)emit('executionBusy',busyTarget,false);busyTarget=''}
},{flush:'sync'})
watch(dirty,value=>emit('dirtyChange',value),{flush:'sync'})
function fail(reason:unknown){error.value=displayOperationError(reason)}
async function task(fn:()=>Promise<void>,preserveOutcome=false){if(busy.value||disposed)return;busy.value=true;if(!preserveOutcome){error.value='';notice.value=''}try{await fn()}catch(reason){if(!disposed&&!preserveOutcome)fail(reason)}finally{busy.value=false}}
function apply(value:QueryDraft){
 name.value=value.name
 if(mode==='sql'){sql.value=value.text;parameters.value=value.parameters||(clickhouse?'{}':'[]')}
 else script.value=value.syntax==='mongo-shell'?value.text:legacyMongoScript(mode,value.entity,value.text)
}
const recovery=useQueryRecovery(()=>loaded.value&&(currentId.value||props.node.draftId)&&props.session.connectionId?{connectionId:props.session.connectionId,database:homeDatabase,entity:(currentId.value||props.node.draftId)!,kind:'saved-query'}:undefined,()=>fingerprint.value,text=>{
 const value=JSON.parse(text)
 if(value.mode===mode&&typeof value.name==='string'&&typeof value.text==='string')apply({...value,name:name.value})
})
function applySaved(item:SavedQuery){apply(item);currentId.value=item.id;revision.value=item.revision;baseline.value=fingerprint.value}
async function refreshExecutionMetadata(){
 metadataColumns.value=[];metadataTables.value=[];qualifiedFields.value={};targets.value=[];mongoFields.value=[];mongoCollection.value='';legacy.value=[];legacySelected.value=''
 if(!executionAvailable.value)return
 if(mode==='sql'){try{await refreshMetadataTables()}catch{/* Editor remains usable without metadata. */}}
 else{
  try{
   const collections=await window.dbex.children(executionSession.value.id,database.value,'collections')
   const views=await window.dbex.children(executionSession.value.id,database.value,'views')
   targets.value=[...collections,...views]
  }catch(reason){fail(reason)}
 }
 const history=await window.dbex.listSnippets().catch(()=>[])
 legacy.value=history.filter(item=>item.kind===executionSession.value.kind&&item.favorite&&(!item.database||item.database===database.value)&&(!item.connectionId||item.connectionId===executionSession.value.connectionId)&&(mode==='sql'||item.mongoKind==='script'||(mode==='mongo-find'?item.mongoKind==='query':!item.mongoKind||item.mongoKind==='aggregation')))
}
function clearExecutionResult(){
 planDialog.value=undefined
 pipelineDesigner.value=undefined
 clearSqlGrid()
 applied.value=undefined;appliedMongoPlan.value=undefined;sqlEditSource.value=undefined;sqlEdit.value=undefined;resultEdit.value=undefined;batchResults.value=undefined
 result.value=undefined;offset.value=0;visited.value=[];executedQuery.value='';runId.value++
}
watch(executionAvailable,available=>{if(!available){const lost=sqlGridDirty.value;clearExecutionResult();if(lost)notice.value=t('执行目标已断开，未保存的查询结果修改已丢弃。');targets.value=[];metadataTables.value=[];metadataColumns.value=[];qualifiedFields.value={};mongoFields.value=[];legacy.value=[];historyDialog.value=false}})
async function loadTargetDatabases(){
 targetDatabases.value=[];targetDatabase.value='';targetError.value=''
 const id=targetCandidate.value
 if(!candidateSession.value||candidateSession.value.transaction)return
 await task(async()=>{
  try{
   const roots=await window.dbex.roots(id)
   if(targetCandidate.value!==id||!candidateSession.value)return
   targetDatabases.value=[...new Set(roots.filter(n=>n.kind==='database').map(n=>n.database||n.label).filter(Boolean))]
   targetDatabase.value=id===executionSession.value.id&&targetDatabases.value.includes(database.value)?database.value:targetDatabases.value[0]||''
  }catch(e){targetError.value=displayOperationError(e)}
 })
}
function openTarget(){
 if(busy.value||!loaded.value||editDialogOpen.value||executionSession.value.transaction)return
 targetDialog.value=true;targetCandidate.value=executionAvailable.value?executionSession.value.id:props.session.id
 void loadTargetDatabases()
}
async function applyTarget(){
 const candidate=candidateSession.value,db=targetDatabase.value
 if(busy.value||editDialogOpen.value||!candidate||candidate.transaction||executionSession.value.transaction||!targetDatabases.value.includes(db))return
 targetDialog.value=false
 if(candidate.id===executionSession.value.id&&db===database.value)return
 clearExecutionResult()
 executionTarget.value={session:candidate,database:db}
 await task(async()=>{await refreshExecutionMetadata()})
}
onMounted(()=>{void task(async()=>{
 if(currentId.value)applySaved(await window.dbex.getSavedQuery(props.session.id,homeDatabase,currentId.value))
 await refreshExecutionMetadata()
 if(!currentId.value)baseline.value=fingerprint.value
 if(!currentId.value&&mode==='sql'&&props.initialText)sql.value=props.initialText
 loaded.value=true
})})
async function recordHistory(text:string,execution:QueryExecution,params?:string){
 if(!preferences.value.records.recordHistory||!text.trim())return
 await window.dbex.saveSnippet({name:text.trim().split('\n')[0]!.slice(0,80),kind:executionSession.value.kind,database:database.value,connectionId:executionSession.value.connectionId,text,parameters:params,...(mode!=='sql'?{mongoKind:'script' as const}:{}),favorite:false,execution}).catch(()=>{})
}
function loadHistory(item:QuerySnippet){
 if(busy.value)return
 try{
  // Explicitly adopt text only, not the saved query's name, ID, or target.
  if(mode==='sql'){sql.value=item.text;parameters.value=item.parameters||(clickhouse?'{}':'[]')}
  else script.value=item.mongoKind==='script'?item.text:legacyMongoScript(mode,item.entity,item.text)
  historyDialog.value=false
 }catch(e){fail(e)}
}
function loadLegacy(){
 const item=legacy.value.find(x=>x.id===legacySelected.value)
 if(!item||busy.value)return
 try{apply({name:name.value,mode,text:item.text,entity:item.entity,parameters:item.parameters,...(item.mongoKind==='script'?{syntax:'mongo-shell' as const}:{})})}catch(reason){fail(reason)}
}
function finishClose(allowed:boolean){
 const resolve=resolveClose;resolveClose=undefined;closeDialog.value=false;closeError.value='';resolve?.(allowed)
}
function showNameDialog(kind:'save'|'copy'){
 if(!canPersist.value||!loaded.value||busy.value||nameDialog.value)return
 copyName.value=kind==='copy'&&name.value?name.value.slice(0,91)+' (2)':''
 nameError.value='';nameDialog.value=kind
 void nextTick(()=>{nameInput.value?.focus();nameInput.value?.select()})
}
function cancelName(){
 if(busy.value)return
 nameDialog.value=undefined;nameError.value=''
 if(resolveClose)finishClose(false)
}
async function persistQuery(nextName:string,asCopy:boolean):Promise<boolean>{
 if(!canPersist.value||!loaded.value||busy.value||disposed)return false
 const newName=nextName.trim()
 if(!newName)return false
 busy.value=true;saving.value=true;error.value='';notice.value='';nameError.value='';closeError.value=''
 try{
  const input={draft:{...draft.value,name:newName},...(!asCopy&&currentId.value?{id:currentId.value,revision:revision.value}:{})}
  const item=await window.dbex.saveQueryObject(props.session.id,homeDatabase,input)
  if(disposed)return false
  // The new saved object contains this exact draft. Delete old recovery
  // only after persistence succeeds, including Save As from a named tab.
  const cleared=await recovery.discard()
  if(disposed)return false
  applySaved(item);if(cleared)recovery.rebase();nameDialog.value=undefined;notice.value='保存成功';emit('saved',querySummary(item))
  if(!cleared)notice.value=t('查询已保存，但恢复草稿清理失败。')
  if(resolveClose)finishClose(cleared)
  return true
 }catch(reason){
  const message=displayOperationError(reason)
  if(nameDialog.value)nameError.value=message
  else if(resolveClose){closeError.value=message;closeDialog.value=true}
  else fail(reason)
  return false
 }finally{saving.value=false;busy.value=false}
}
async function save(){
 if(!canPersist.value||!loaded.value||busy.value||nameDialog.value||closeDialog.value)return
 if(!currentId.value){showNameDialog('save');return}
 await persistQuery(name.value,false)
}
async function submitName(){
 const kind=nameDialog.value
 if(!kind||!copyName.value.trim()||busy.value)return
 await persistQuery(copyName.value,kind==='copy')
}
function openSaveAs(){if(!closeDialog.value)showNameDialog('copy')}
function requestClose():Promise<boolean>{
 if(busy.value||!loaded.value||nameDialog.value||pipelineDesigner.value||resolveClose||disposed)return Promise.resolve(false)
 if(!dirty.value)return Promise.resolve(true)
 closeError.value='';closeDialog.value=true
 void nextTick(()=>closeCancel.value?.focus())
 return new Promise(resolve=>{resolveClose=resolve})
}
async function saveAndClose(){
 if(!resolveClose||!canCloseSave.value||busy.value)return
 closeDialog.value=false
 if(!currentId.value){showNameDialog('save');return}
 await persistQuery(name.value,false)
}
async function discardAndClose(){
 if(!resolveClose||busy.value)return
 busy.value=true;closeError.value=''
 try{
  if(!await recovery.discard()){closeError.value=t('清理恢复草稿失败，请重试。');return}
  clearSqlGrid()
  finishClose(true)
 }finally{busy.value=false}
}
defineExpose({requestClose})
function shortcut(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.repeat||visibleModal())return
 if(!props.active||editDialogOpen.value||nameDialog.value||closeDialog.value||planDialog.value||pipelineDesigner.value||historyDialog.value||parameterDialog.value||targetDialog.value)return
 const digit=/^Digit([0-9])$/.exec(event.code)?.[1]||(/^[0-9]$/.test(event.key)?event.key:undefined)
 if(event.altKey&&!event.ctrlKey&&!event.metaKey&&digit!==undefined&&!busy.value){
  event.preventDefault();event.stopPropagation();const index=digit==='0'?9:Number(digit)-1
  if(batchResults.value){if(batchResults.value.items[index])selectBatch(index)}else resultPanel.value?.selectNumber(index)
  return
 }
 const saveAs=matchesShortcut(event,'saveQueryAs')
 if(!saveAs&&!matchesShortcut(event,'saveQuery'))return
 event.preventDefault();event.stopPropagation()
 if(saveAs)openSaveAs();else void save()
}
onMounted(()=>window.addEventListener('keydown',shortcut,true))
onBeforeUnmount(()=>{disposed=true;finishClose(false);if(busyTarget&&busyTarget!==props.session.id)emit('executionBusy',busyTarget,false);if(metadataTimer)clearTimeout(metadataTimer);window.removeEventListener('keydown',shortcut,true)})
function selectBatch(index:number){
 const item=batchResults.value?.items[index];if(!item)return
 batchIndex.value=index;result.value=item.result;executedQuery.value=item.sql;offset.value=0;runId.value++
}
async function executeBatch(asScript=false){
 if(!executionAvailable.value||mode!=='sql'||busy.value||!loaded.value||executionSession.value.transaction||editDialogOpen.value||targetDialog.value)return
 if(asScript&&(clickhouse||!executionSession.value.writable))return
 if(!Number.isInteger(limit.value)||limit.value<1||limit.value>500){fail('INVALID_INPUT: 每页数量必须在 1 至 500 之间');return}
 showResults()
 await task(async()=>{
  const source=editor.value?.selection()||sql.value,params=JSON.parse(parameters.value)
  if(sqlStatements(source,executionSession.value.kind).length<2)throw new Error('SQL_POLICY: 批量查询至少需要两条语句')
  running.value=true;disconnectRequired.value=false;scriptRunning.value=asScript;stopRequested.value=false;clearExecutionResult()
  const started=new Date().toISOString(),clock=performance.now()
  try{
   const request={database:database.value,text:source,parameters:params,limit:limit.value,...(!asScript&&continueReadErrors.value?{continueOnError:true}:{})}
   const batch=asScript?await window.dbex.executeScriptBatch(executionSession.value.id,request):await window.dbex.executeReadBatch(executionSession.value.id,request)
   if(disposed||!executionAvailable.value)return
   applied.value=undefined;appliedMongoPlan.value=undefined;sqlEditSource.value=undefined;visited.value=[];result.value=undefined;offset.value=0
   batchResults.value=batch;batchIndex.value=0
   if(batch.items.length)selectBatch(0);else runId.value++
   notice.value=t('已完成 {0} / {1} 条语句',[batch.items.length,batch.total])
   if(batch.error)error.value=batch.error+(batch.writeFailure?' · '+t('失败的写入可能部分完成，请核对数据。'):'')
   else if(batch.errors?.length)notice.value+=' · '+t('{0} 条语句失败',[batch.errors.length])
   await recordHistory(source,queryExecution(started,performance.now()-clock,undefined,undefined,batch),JSON.stringify(params))
  }catch(e){await recordHistory(source,queryExecution(started,performance.now()-clock,undefined,e),JSON.stringify(params));throw e}finally{running.value=false;disconnectRequired.value=false;scriptRunning.value=false;stopRequested.value=false}
 })
}
async function execute(paging?:number,selection=false,current=false){
 if(!executionAvailable.value||!loaded.value||busy.value||editDialogOpen.value||targetDialog.value)return
 if(!Number.isInteger(limit.value)||limit.value<1||limit.value>500){fail('INVALID_INPUT: 每页数量必须在 1 至 500 之间');return}
 showResults()
 if(paging===undefined&&batchResults.value){batchResults.value=undefined;result.value=undefined;sqlEditSource.value=undefined;applied.value=undefined;appliedMongoPlan.value=undefined}
 await task(async()=>{
  let op:DatabaseOperation
  let nextPlan=appliedMongoPlan.value
  let executedText=''
  if(paging!==undefined){
   if(appliedMongoPlan.value){const next=mongoPageOperation(appliedMongoPlan.value,paging,appliedPageSize.value);if(!next)return;op=next}
   else{if(!applied.value||!('offset'in applied.value))return;op={...applied.value,offset:paging}}
  }else if(mode==='sql'){
   const params:unknown=JSON.parse(parameters.value)
   if(!clickhouse&&(!Array.isArray(params)||params.length>1000||params.some(v=>v!==null&&!['string','number','boolean'].includes(typeof v)||typeof v==='number'&&!Number.isFinite(v))))throw new Error('SQL 参数需要 JSON 数组，仅支持字符串、数字、布尔或 null')
   if(clickhouse&&(!params||typeof params!=='object'||Array.isArray(params)))throw new Error('ClickHouse 参数需要 JSON 对象')
   const text=current?editor.value?.currentStatement()||sql.value:selection?editor.value?.selection()||sql.value:sql.value
   executedText=text
   if(!text.trim())throw new Error('SQL_POLICY: SQL 不能为空')
   op=clickhouse?{action:'clickhouse.query',database:database.value,sql:text,parameters:params as Record<string,SqlValue>,limit:limit.value,confirmed:executionSession.value.writable}:{action:'mysql.query',database:database.value,sql:text,parameters:params as SqlValue[],limit:limit.value,offset:0,confirmed:executionSession.value.writable}
  }else{
   executedText=selection?editor.value?.selection()||script.value:script.value
   nextPlan=compileMongoScript(executedText,database.value,limit.value)
   op=nextPlan.operation
   if('confirmed'in op&&!executionSession.value.writable)throw new Error('READ_ONLY: 请先启用当前会话的写入权限')
  }
  running.value=true;disconnectRequired.value=false
  let next:OperationResult
  const started=new Date().toISOString(),clock=performance.now(),historyParameters='parameters'in op?JSON.stringify(op.parameters):undefined
  try{next=await window.dbex.executeQuery(executionSession.value.id,op)}catch(e){
   if(paging===undefined)await recordHistory(executedText,queryExecution(started,performance.now()-clock,undefined,e),historyParameters)
   throw e
  }finally{running.value=false;disconnectRequired.value=false}
  if(disposed||!executionAvailable.value)return
  appliedMongoPlan.value=nextPlan
  if(paging===undefined)appliedPageSize.value=limit.value
  next=capMongoPage(next,appliedMongoPlan.value,op)
  if(op.action==='mongo.find'||op.action==='mongo.aggregate'){mongoFields.value=collectMongoFields(next);mongoCollection.value=op.entity}
  const nextOffset='offset'in op?op.offset||0:0
  if(paging===undefined){visited.value=[nextOffset];executedQuery.value=executedText}
  else visited.value=[...new Set([...visited.value,nextOffset])].sort((a,b)=>a-b)
  result.value=next;offset.value=nextOffset;applied.value=op;runId.value++
  if(next.transaction!==undefined)emit('updateSession',{...executionSession.value,transaction:next.transaction})
  if(paging===undefined)await recordHistory(executedText,queryExecution(started,next.durationMs??performance.now()-clock,next),historyParameters)
  if(next.disconnected){emit('disconnect',executionSession.value.id);return}
  await identifySqlEditSource(op,next)
  if(next.message)notice.value=next.message
 })
}
async function explain(){
 if(!canExplain.value)return
 const kind=executionSession.value.kind,source=sourceLabel.value,id=executionSession.value.id
 await task(async()=>{
  const text=mode==='sql'?editor.value?.selectedText()||editor.value?.currentStatement()||sql.value:editor.value?.selectedText()||script.value
  let operation:DatabaseOperation
  if(mode==='sql'&&supportsQueryPlan(kind))operation={action:'mysql.query',database:database.value,...explainStatement(kind,text,JSON.parse(parameters.value)),limit:500,offset:0}
  else if(kind==='mongodb')operation=mongoExplainOperation(compileMongoScript(text,database.value,limit.value).operation)
  else return
  running.value=true;disconnectRequired.value=false
  try{
   const data=await window.dbex.executeQuery(id,operation)
   if(disposed||!executionAvailable.value||id!==executionSession.value.id)return
   const plan=kind==='mongodb'?parseMongoQueryPlan(data):supportsQueryPlan(kind)?parseQueryPlan(kind,data):undefined
   if(plan)planDialog.value={plan,sql:text,source,durationMs:data.durationMs}
  }finally{running.value=false;disconnectRequired.value=false}
 })
}
function openPipelineDesigner(){
 if(mode==='sql'||busy.value||!loaded.value||!executionAvailable.value||editDialogOpen.value)return
 try{
  const original=script.value
  const base={original,sessionId:executionSession.value.id,database:database.value}
  if(!original.trim()){
   pipelineDesigner.value={...base,entity:'',pipeline:'[]',entities:[...new Set(targets.value.map(item=>item.entity||item.label).filter(Boolean))]}
  }else{
   const parsed=openPipelineScript(original,database.value)
   pipelineDesigner.value={...base,entity:parsed.entity,pipeline:parsed.pipeline}
  }
 }catch(e){fail(e)}
}
async function previewPipeline(text:string,entity:string):Promise<OperationResult>{
 const target=pipelineDesigner.value
 if(!target||busy.value||!executionAvailable.value||target.sessionId!==executionSession.value.id||target.database!==database.value||!(target.entities?target.entities.includes(entity):target.entity===entity))throw Error('INVALID_OPERATION: 不支持的操作')
 busy.value=true
 try{
  const data=await window.dbex.executeQuery(target.sessionId,{action:'mongo.aggregate',database:target.database,entity,pipeline:text,limit:50})
  if(disposed||pipelineDesigner.value!==target||!executionAvailable.value)throw Error('CANCELLED: 查询已停止')
  return data
 }finally{busy.value=false}
}
function applyPipeline(text:string,entity:string){
 const target=pipelineDesigner.value
 if(!target||busy.value)return
 if(script.value!==target.original||target.sessionId!==executionSession.value.id||target.database!==database.value){fail('EDIT_CONFLICT: 管道编辑器内容已变更');pipelineDesigner.value=undefined;return}
 if(!(target.entities?target.entities.includes(entity):target.entity===entity))return
 if(text!==target.pipeline||entity!==target.entity||!target.original.trim())script.value=pipelineScript(entity,text)
 pipelineDesigner.value=undefined
}
async function beautifySelection(){
 if(busy.value||!loaded.value||mode!=='sql'||editDialogOpen.value)return
 const before=editor.value?.selectedText();if(!before)return
 await task(async()=>{const after=await formatQuery(before,executionSession.value.kind,preferences.value.editor.tabSize);editor.value?.formatSelection(before,after)})
}
async function beautify(){
 if(busy.value||!loaded.value)return
 const before=mode==='sql'?sql.value:script.value
 await task(async()=>{const formatted=await formatQuery(before,executionSession.value.kind,preferences.value.editor.tabSize);if((mode==='sql'?sql.value:script.value)===before){if(mode==='sql')sql.value=formatted;else script.value=formatted}})
}
async function toggleWrite(){if(!executionAvailable.value||sqlGridMode.value)return;await task(async()=>emit('updateSession',await window.dbex.setWriteAccess(executionSession.value.id,!executionSession.value.writable)))}
async function transaction(action:'mysql.begin'|'mysql.commit'|'mysql.rollback'){if(!executionAvailable.value||sqlGridMode.value)return;await task(async()=>{const next=await window.dbex.execute(executionSession.value.id,{action,confirmed:true});emit('updateSession',{...executionSession.value,transaction:!!next.transaction});notice.value=next.message||''})}
async function cancel(){
 if(!executionAvailable.value)return
 try{
 if(scriptRunning.value){
  if(await window.dbex.cancelQuery(executionSession.value.id)){stopRequested.value=true;notice.value=t('当前语句结束后停止；已执行的写入不会回滚。')}
  return
 }
 if(disconnectRequired.value){await window.dbex.cancel(executionSession.value.id);emit('disconnect',executionSession.value.id);return}if(!await window.dbex.cancelQuery(executionSession.value.id)){disconnectRequired.value=true;notice.value='当前操作无法独立停止；再次选择取消并断开将关闭会话。'}}catch(reason){fail(reason)}
}
async function exportQuery(format:'json'|'sql'){if(!currentId.value)return;await task(async()=>{if(await window.dbex.exportSavedQuery(props.session.id,homeDatabase,currentId.value!,format))notice.value='操作已完成'})}
</script>
<template>
 <section :class="['workbench','saved-query-editor',{'mongo-library':mode!=='sql','query-toolbar-compact':!preferences.layout.showToolbarLabels}]">
  <header class="workbench-header query-context-header"><div class="query-context-label"><UiIcon name="database"/><span class="query-context-path" :title="executionSession.name+' / '+database"><strong>{{executionSession.name}}</strong><span class="query-context-divider"> / </span><strong>{{database}}</strong><span v-if="!executionAvailable" class="danger-text"> · {{t('执行目标已断开')}}</span><span v-else-if="!isHomeTarget" class="muted-text" :title="session.name+' / '+homeDatabase"> · {{t('保存位置')}}: {{session.name}} / {{homeDatabase}}</span></span></div><div class="header-tools"><UiToolButton class="query-target-button" icon="transfer" :label="t('切换执行目标')" :disabled="busy||!loaded||executionSession.transaction||editDialogOpen" @click="openTarget"/><span v-if="executionSession.transaction" class="transaction-badge">{{ t('事务进行中') }}</span><UiToolButton class="query-write-toggle" :class="{'is-writable':executionSession.writable}" :icon="executionSession.writable?'unlock':'lock'" :label="executionSession.writable?t('写入已启用 · 锁定'):t('只读 · 启用写入')" :active="executionSession.writable" :disabled="busy||!executionAvailable||sqlGridMode" @click="toggleWrite"/></div></header>
  <div class="editor-toolbar query-commandbar query-object-toolbar ui-toolbar" role="toolbar" :aria-label="t('查询')">
   <div class="ui-tool-group">
    <UiToolButton class="query-save-button" icon="save" :label="t('保存')" :disabled="busy||!loaded||!canPersist" :title="t('保存')+' · '+bindingLabel('saveQuery')" @click="save()"/>
    <UiToolButton class="query-secondary-action" icon="copy" :label="t('另存为')" :disabled="busy||!loaded||!canPersist" :title="t('另存为')+' · '+bindingLabel('saveQueryAs')" @click="openSaveAs"/>
   </div><span class="ui-tool-separator" role="separator" aria-orientation="vertical"/>
   <div class="ui-tool-group">
    <UiToolButton class="query-secondary-action" icon="code" :label="t('美化语句')" :disabled="busy||!loaded" @click="beautify"/>
    <UiToolButton v-if="mode==='sql'" class="query-secondary-action" icon="edit" :label="t('美化选中语句')" :disabled="busy||!loaded||sqlGridMode" @click="beautifySelection"/>
   </div><span class="ui-tool-separator" role="separator" aria-orientation="vertical"/>
   <div class="ui-tool-group">
    <UiToolButton class="query-secondary-action" icon="file-json" :label="t('导出查询')" :disabled="busy||!currentId" @click="exportQuery('json')"/>
    <UiToolButton v-if="mode==='sql'" class="query-secondary-action" icon="export" :label="t('导出 SQL')" :disabled="busy||!currentId" @click="exportQuery('sql')"/>
    <UiToolButton class="query-secondary-action" icon="history" :label="t('查询执行历史')" :disabled="busy||!loaded||!executionAvailable" @click="historyDialog=true"/>
   </div>
   <label v-if="legacy.length" class="inline-field query-legacy-select"><span>{{ t('历史 / 收藏') }}</span><select v-model="legacySelected" :aria-label="t('历史 / 收藏')" :disabled="busy"><option value="">{{ t('未选择对象') }}</option><option v-for="item in legacy" :key="item.id" :value="item.id">{{ item.name }}</option></select></label><UiToolButton v-if="legacy.length" class="query-secondary-action" icon="import" :label="t('载入')" :disabled="busy||!legacySelected" @click="loadLegacy"/>
   <span class="toolbar-spacer"></span>
   <div class="query-metadata-tools ui-tool-group">
    <span v-if="mode==='sql'&&selectedMetadataTable" class="query-metadata-source" :title="t('字段补全来源')+': '+selectedMetadataTable">{{t('字段补全来源')}}: {{selectedMetadataTable}}</span>
    <UiToolButton v-if="mode==='sql'" icon="refresh" compact :label="t('刷新补全')" :title="t('刷新补全')+(selectedMetadataTable?' · '+t('字段补全来源')+': '+selectedMetadataTable:'')" :disabled="busy||!selectedMetadataTable||!executionAvailable" @click="loadMetadata(true)"/>
    <UiToolButton v-else icon="refresh" compact :label="t('刷新字段样本')" :disabled="busy||!loaded||!executionAvailable" @click="sampleMongoFields"/>
   </div>
   <div class="query-layout-controls ui-tool-group" role="group" :aria-label="t('对象视图')">
    <UiToolButton v-for="item in queryLayouts" :key="item.id" compact :label="t(item.label)" :active="layout===item.id" :disabled="sqlGridMode" @click="setLayout(item.id)"><svg class="query-layout-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path :d="item.drawing"/></svg></UiToolButton>
   </div>
  </div>
  <div v-if="error" class="inline-message error" role="alert">{{ localize(error) }}</div><div v-if="notice" class="inline-message notice" role="status">{{ localize(notice) }}</div>
  <div v-if="!canPersist" class="compact-help">{{ t('请先保存数据库连接，再保存查询。') }}</div>
  <div v-if="recovery.available.value" class="recovery-banner"><span>{{ t('发现未恢复的查询草稿') }}</span><button class="btn secondary small" @click="recovery.restore">{{ t('恢复草稿') }}</button><button class="btn secondary small" @click="recovery.dismiss">{{ t('放弃草稿') }}</button></div>
  <div class="editor-toolbar query-commandbar query-execution-toolbar ui-toolbar" role="toolbar" :aria-label="t('执行查询')">
   <div class="ui-tool-group query-run-actions">
    <UiToolButton class="query-run-button" icon="play" variant="primary" :label="t('运行选中 / 全部')" :title="t('运行选中 / 全部')+' · '+bindingLabel('execute')" :disabled="busy||!loaded||!executionAvailable||sqlGridMode" @click="execute(undefined,true)"/>
    <UiToolButton v-if="mode==='sql'" class="query-secondary-action" icon="terminal" :label="t('运行当前语句')" :title="t('运行当前语句')+' · '+bindingLabel('executeCurrent')" :disabled="busy||!loaded||!executionAvailable||sqlGridMode" @click="execute(undefined,false,true)"/>
    <UiToolButton v-if="mode==='sql'&&supportsQueryPlan(executionSession.kind)||mode!=='sql'&&executionSession.kind==='mongodb'" class="query-secondary-action" icon="analytics" :label="t('执行计划')" :disabled="!canExplain" @click="explain"/>
    <UiToolButton v-if="running" class="query-stop-button" icon="stop" variant="danger" :label="t(scriptRunning?(stopRequested?'正在等待当前语句结束':'停止后续语句'):disconnectRequired?'取消并断开':'停止查询')" :disabled="stopRequested" @click="cancel"/>
   </div>
   <template v-if="mode==='sql'"><span class="ui-tool-separator" role="separator" aria-orientation="vertical"/><div class="ui-tool-group query-batch-actions">
    <UiToolButton class="query-secondary-action" icon="document" :label="t('批量查询（只读）')" :disabled="busy||!loaded||executionSession.transaction||!executionAvailable||sqlGridMode" @click="executeBatch()"/>
    <UiToolButton v-if="!clickhouse" class="query-secondary-action" icon="code" :label="t('执行读写脚本')" :disabled="busy||!loaded||!executionAvailable||!executionSession.writable||executionSession.transaction||sqlGridMode" @click="executeBatch(true)"/>
    <label class="inline-field query-continue-errors" :title="t('只读批次出错后继续')+' · '+t('仅在可识别的普通数据库错误后继续；取消、超时和连接错误仍停止。')"><input v-model="continueReadErrors" type="checkbox" :aria-label="t('只读批次出错后继续')" :disabled="busy||!loaded||executionSession.transaction"/><span>{{t('只读批次出错后继续')}}</span></label>
   </div></template>
   <UiToolButton v-if="mode!=='sql'" class="query-secondary-action" icon="model" :label="t('聚合管道设计器')" :disabled="busy||!loaded||!executionAvailable||editDialogOpen" @click="openPipelineDesigner"/>
   <label class="inline-field query-page-size"><span>{{ t('每页') }}</span><input v-model.number="limit" type="number" min="1" max="500" :aria-label="t('每页')" :disabled="busy"/></label>
   <span class="toolbar-spacer"></span>
   <template v-if="mode==='sql'&&!clickhouse"><span class="ui-tool-separator" role="separator" aria-orientation="vertical"/><div class="ui-tool-group query-transaction-actions" role="group" :aria-label="t('事务操作')">
    <UiToolButton class="query-secondary-action" icon="transaction" :label="t('开始事务')" :disabled="busy||!executionAvailable||!executionSession.writable||executionSession.transaction||sqlGridMode" @click="transaction('mysql.begin')"/>
    <UiToolButton class="query-secondary-action query-commit-button" icon="check" :label="t('提交')" :disabled="busy||!executionAvailable||!executionSession.transaction||sqlGridMode" @click="transaction('mysql.commit')"/>
    <UiToolButton class="query-secondary-action" icon="undo" :label="t('回滚')" :disabled="busy||!executionAvailable||!executionSession.transaction||sqlGridMode" @click="transaction('mysql.rollback')"/>
   </div></template>
  </div>

  <QuerySplit v-model:layout="layout" :active="active">
   <template #editor>
    <template v-if="mode==='sql'">
     <div class="query-editor"><CodeEditor ref="editor" v-model="sql" language="sql" :sql-dialect="executionSession.kind==='mongodb'||executionSession.kind==='redis'?undefined:executionSession.kind" :readonly="running||saving||!loaded||!!nameDialog||closeDialog" :suggestions="sqlFields" :qualified-suggestions="completionQualified" :server-version="executionSession.serverVersion" :table-suggestions="completionTables" query-shortcuts @execute="execute(undefined,true)" @execute-current="execute(undefined,false,true)" @stop="running&&cancel()" /></div>
     <p v-if="executionSession.kind==='sqlserver'" class="compact-help">{{t('当前数据库采用模式 / 所有者层级。查询中请使用完整的模式和对象名称。')}}</p><label class="parameter-line">{{ t('参数') }}<input v-model="parameters" :aria-label="clickhouse?t('ClickHouse 参数 JSON 对象'):t('SQL 参数 JSON 数组')" spellcheck="false" :disabled="busy||!loaded" /><UiToolButton icon="settings" :label="t('参数编辑器')" :disabled="busy||!loaded" @click="parameterDialog=true"/><span v-if="isExtendedSql(executionSession.kind)">{{t('绑定参数按数组顺序对应 {0}',[sqlParameterHint(executionSession.kind)])}}</span></label>
    </template>
    <div v-else class="query-editor native-mongo-editor"><CodeEditor ref="editor" v-model="script" language="dbex-mongo-script" completion-kind="mongodb" :readonly="busy||!loaded||!!nameDialog||closeDialog" :table-suggestions="targets.map(item=>item.entity||item.label)" :suggestions="fieldSuggestions" @execute="execute(undefined,true)" /></div>
   </template>
   <template #result><div v-if="batchResults" class="batch-results-strip"><button v-for="(item,i) in batchResults.items" :key="i" :title="item.sql" :class="['btn','secondary','small',{selected:batchIndex===i}]" @click="selectBatch(i)">{{resultTabLabel(item.sql,item.statement||i+1,t('语句结果'))}}<template v-if="batchResults.script&&item.write"> · {{t('写入')}} {{item.result.affectedRows??'—'}}</template><template v-else-if="batchResults.script"> · {{item.result.rows.length}}</template></button><span class="muted-text">{{batchResults.items.length}} / {{batchResults.total}}</span><span v-if="batchResults.script" class="muted-text">{{t('逐条执行，非整体事务')}}</span><span v-if="batchResults.failedAt" class="danger-text">{{t('停止于语句')}} {{batchResults.failedAt}}</span><span v-if="batchResults.errors?.length" class="danger-text">{{t('{0} 条语句失败',[batchResults.errors.length])}}</span></div><details v-if="batchResults?.errors?.length" class="read-batch-errors"><summary>{{t('失败语句详情')}}</summary><div v-for="failure in batchResults.errors" :key="failure.statement"><strong>{{t('语句')}} {{failure.statement}} · {{localize(failure.error)}}</strong><pre>{{failure.sql}}</pre></div></details><QueryResultPanel ref="resultPanel" :result="result" :kind="executionSession.kind" :offset="offset" :query-text="executedQuery" :busy="busy||!executionAvailable" :active="active" :error="error" :notice="notice" :can-back="!batchResults&&!clickhouse&&canPageBack" :can-first="!batchResults&&!clickhouse&&canPageBack" :can-next="!batchResults&&!clickhouse&&result?.nextOffset!==undefined" :can-refresh="!batchResults&&canRefresh" :editable="canEditResult" :can-remove="mode!=='sql'" :can-add="canAddResult" :run-id="runId" :source-label="sourceLabel" :bulk-available="sqlGridCanStart" :bulk-mode="sqlGridMode" :bulk-count="sqlGridDrafts.length" :bulk-pending-count="sqlGridPendingCount" :bulk-blocked="sqlGridBlocked" :bulk-error="sqlGridError" :bulk-inline="sqlInlineCell" :bulk-drafts="sqlGridMap" :bulk-cell-text="(row,field)=>sqlGridSpec(row,field)?.text" @bulk-start="startSqlGrid" @bulk-save="saveSqlGrid" @bulk-discard="discardSqlGrid" @bulk-stage="pasteSqlGrid" @bulk-inline-begin="beginSqlInline" @bulk-inline-input="value=>{if(sqlInlineCell)sqlInlineCell.text=value}" @bulk-inline-finish="finishSqlInline" @page="page" @edit="editResult" @add="addResult" @remove="removeResult" @draft="draftResult" @collapse="setLayout('editor')"/></template>
  </QuerySplit>

  <Teleport to="body"><div v-if="targetDialog&&active" class="modal-backdrop"><section class="dialog query-target-dialog" role="dialog" :aria-label="t('切换执行目标')">
   <header class="dialog-header"><h2>{{t('切换执行目标')}}</h2><button class="icon-button" :disabled="busy" @click="targetDialog=false">×</button></header>
   <div class="dialog-body">
    <p class="compact-help">{{t('仅改变执行、补全及查询历史的目标；原查询的保存位置不变。不会自动运行语句。')}}</p>
    <label class="field"><span>{{t('连接')}}</span><select v-model="targetCandidate" :aria-label="t('执行连接')" :disabled="busy" @change="loadTargetDatabases"><option v-for="candidate in targetSessions" :key="candidate.id" :value="candidate.id" :disabled="candidate.transaction">{{candidate.name}} · {{candidate.displayHost}}</option></select></label>
    <label class="field"><span>{{t('数据库')}}</span><select v-model="targetDatabase" :aria-label="t('执行数据库')" :disabled="busy||!targetDatabases.length"><option v-for="db in targetDatabases" :key="db" :value="db">{{db}}</option></select></label>
    <p v-if="targetError" role="alert" class="inline-message error">{{localize(targetError)}}</p>
   </div>
   <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="targetDialog=false">{{t('取消')}}</button><button class="btn primary" :disabled="busy||!candidateSession||candidateSession.transaction||!targetDatabase" @click="applyTarget">{{t('切换执行目标')}}</button></footer>
  </section></div></Teleport>
  <SqlResultEditDialog v-if="sqlEdit&&sqlEditSource&&result&&active" :key="sqlEdit.run+':'+sqlEdit.index" :result="result" :structure="sqlEditSource.structure" :kind="executionSession.kind" :index="sqlEdit.index" :target="sourceLabel+' / '+sqlEditSource.target.database+'.'+sqlEditSource.target.entity" :busy="busy" :error="sqlEdit.error" @close="sqlEdit=undefined" @save="saveSqlEdit"/>
  <MongoPipelineDesigner v-if="pipelineDesigner&&active" :source="sourceLabel+(pipelineDesigner.entity?' / '+pipelineDesigner.entity:'')" :pipeline="pipelineDesigner.pipeline" :entity="pipelineDesigner.entity" :entities="pipelineDesigner.entities" :busy="busy" :preview="previewPipeline" @apply="applyPipeline" @close="pipelineDesigner=undefined"/>
  <QueryPlanDialog v-if="planDialog&&active" v-bind="planDialog" @close="planDialog=undefined"/>
  <QueryHistoryDialog v-if="historyDialog&&active" :session="executionSession" :database="database" @close="historyDialog=false" @load="loadHistory"/>
  <QueryParameterDialog v-if="parameterDialog&&active" :model-value="parameters" :named="clickhouse" @close="parameterDialog=false" @apply="value=>{parameters=value;parameterDialog=false}"/>
  <Teleport to="body"><div v-if="resultEdit&&active" class="modal-backdrop"><section class="dialog query-result-edit" role="dialog" :aria-label="t(resultEdit.mode==='insert'?'新增文档':'编辑文档')">
   <header class="dialog-header"><div><span class="eyebrow">{{sourceLabel}} / {{resultEdit.entity}}</span><h2>{{t(resultEdit.mode==='insert'?'新增文档':'编辑文档')}}</h2></div><button class="icon-button" :disabled="busy" @click="resultEdit=undefined">×</button></header>
   <p v-if="resultEdit.error" class="inline-message error">{{localize(resultEdit.error)}}</p>
   <div class="query-result-edit-code"><CodeEditor v-model="resultEdit.text" :language="resultEdit.syntax==='typed'?'dbex-bson-document':'json'" :readonly="busy"/></div>
   <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="resultEdit=undefined">{{t('取消')}}</button><button class="btn primary" :disabled="busy||!executionSession.writable" @click="saveResultEdit">{{t('保存修改')}}</button></footer>
  </section></div></Teleport>
  <Teleport to="body">
   <div v-if="nameDialog" class="modal-backdrop" @keydown.esc.stop.prevent="cancelName"><section class="dialog query-name-dialog" role="dialog" aria-modal="true" :aria-label="t(nameDialog==='copy'?'另存为':'保存查询')">
    <header class="dialog-header"><h2>{{ t(nameDialog==='copy'?'另存为':'保存查询') }}</h2></header>
    <div class="dialog-body"><label class="field field-wide">{{ t('查询名称') }}<input ref="nameInput" v-model="copyName" :aria-label="t('查询名称')" maxlength="100" :disabled="busy" autocomplete="off" @keydown.enter.stop.prevent="submitName"/></label><p v-if="nameError" class="inline-message error field-wide" role="alert">{{ localize(nameError) }}</p></div>
    <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="cancelName">{{ t('取消') }}</button><button class="btn primary" :disabled="busy||!copyName.trim()" @click="submitName">{{ t('保存') }}</button></footer>
   </section></div>
   <div v-if="closeDialog" class="modal-backdrop" @keydown.esc.stop.prevent="!busy&&finishClose(false)"><section class="dialog query-close-dialog" role="alertdialog" aria-modal="true" :aria-label="t('保存修改？')">
    <header class="dialog-header"><h2>{{t('保存修改？')}}</h2></header>
    <div class="confirm-body"><p>{{t('是否保存对“{0}”的修改？',[name||t('未命名查询')])}}</p><p class="helper">{{t('不保存将丢弃此次修改。')}}</p><p v-if="sqlGridDirty||resultEdit||sqlEdit" class="helper">{{t('查询结果的修改需要单独保存；请先处理结果修改。')}}</p><p v-else-if="!canPersist" class="helper">{{t('请先保存数据库连接，再保存查询。')}}</p><p v-if="closeError" class="inline-message error" role="alert">{{localize(closeError)}}</p></div>
    <footer class="dialog-footer"><button ref="closeCancel" class="btn secondary" :disabled="busy" @click="finishClose(false)">{{t('取消')}}</button><button class="btn secondary danger-text" :disabled="busy" @click="discardAndClose">{{t('不保存')}}</button><button class="btn primary" :disabled="busy||!canCloseSave" @click="saveAndClose">{{t('保存')}}</button></footer>
   </section></div>
  </Teleport>
 </section>
</template>
<style scoped>
.saved-query-editor{container-name:query-editor;container-type:inline-size}
.query-commandbar.editor-toolbar{flex-wrap:nowrap;min-height:37px;padding:4px 8px;gap:4px;overflow-x:auto;overflow-y:hidden}
.query-commandbar .ui-tool-group{gap:1px}
.query-commandbar .ui-tool-separator{margin-inline:3px;height:18px}
.query-commandbar .toolbar-spacer{min-width:2px}
.query-commandbar :deep(.ui-tool-button){padding-inline:6px}
.query-commandbar :deep(.ui-tool-button.is-compact){padding-inline:4px}
.query-save-button :deep(.ui-icon){color:var(--accent)}
.query-commit-button :deep(.ui-icon){color:var(--success)}
.query-page-size{flex:none;white-space:nowrap;gap:5px;margin-inline:5px;color:var(--muted);font-size:11px}
.query-page-size input{width:58px;min-width:0;font-size:12px;padding:3px 5px;min-height:26px}
.query-continue-errors{gap:4px;margin-inline:4px;white-space:nowrap;color:var(--muted);font-size:11px}
.query-continue-errors input{margin:0;flex:none}
.query-legacy-select{flex:0 1 auto;min-width:0;max-width:210px;margin-inline-start:4px;font-size:11px;color:var(--muted)}
.query-legacy-select>span{white-space:nowrap}
.query-legacy-select select{min-width:70px;max-width:140px;padding:3px 5px;font-size:11px}
.query-metadata-source{max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--muted)}
.query-layout-controls{gap:0!important;border:1px solid var(--border-soft);border-radius:4px;padding:1px;background:var(--panel)}
.query-layout-controls :deep(.ui-tool-button){min-height:26px;width:27px;min-width:27px;border-radius:2px}
.query-layout-icon{width:17px;height:17px;flex:none;color:var(--muted);pointer-events:none}
.query-layout-controls :deep(.ui-tool-button.is-active) .query-layout-icon{color:var(--accent)}
.query-context-header{padding:4px 10px;min-height:34px;border-bottom:1px solid var(--border-soft);gap:8px}
.query-context-label{display:flex;align-items:center;gap:7px;min-width:0;font-size:12px;color:var(--text)}
.query-context-label>.ui-icon{width:15px;height:15px;color:var(--accent)}
.query-context-path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.query-context-divider{color:var(--muted);padding-inline:3px}
.query-context-header .header-tools{flex-direction:row;flex:none;gap:4px;align-items:center}
.query-write-toggle{border-color:var(--border-soft);background:var(--panel);font-size:11px}
.query-write-toggle.is-writable{color:var(--warning);border-color:color-mix(in srgb,var(--warning) 35%,var(--border-soft));background:color-mix(in srgb,var(--warning) 8%,var(--panel))}
.query-write-toggle.is-writable :deep(.ui-icon){color:var(--warning)}
.parameter-line{padding:4px 8px;gap:7px;min-width:0;flex:none}
.parameter-line>input{min-width:0;padding:4px 7px}
.query-close-dialog,.query-name-dialog{width:min(460px,90vw)}
.saved-query-editor .workbench-header h2{margin:0}
.query-result-edit{width:min(900px,90vw);height:min(620px,85vh);display:flex;flex-direction:column}.query-result-edit-code{flex:1;min-height:0}
.query-toolbar-compact .query-commandbar :deep(.ui-tool-label){display:none}
@container query-editor (max-width:1100px){
 .query-commandbar .query-secondary-action :deep(.ui-tool-label){display:none}
 .query-continue-errors>span{display:none}
 .query-continue-errors{min-width:24px;justify-content:center}
 .query-metadata-source{max-width:160px}
}
@container query-editor (max-width:760px){
 .query-metadata-source,.query-legacy-select>span{display:none}
 .query-commandbar.editor-toolbar{padding-inline:6px;gap:3px}
 .query-commandbar .ui-tool-separator{margin-inline:2px}
 .query-context-header .query-target-button :deep(.ui-tool-label){display:none}
 .query-context-header .transaction-badge{max-width:76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .query-legacy-select{max-width:110px}
 .query-legacy-select select{max-width:110px}
}
.batch-results-strip{display:flex;align-items:center;gap:5px;padding:4px 8px;overflow-x:auto;flex:none;background:var(--toolbar-bg);border-bottom:1px solid var(--border)}.batch-results-strip .selected{background:var(--selected)}
</style>
<style scoped>.read-batch-errors{flex:none;max-height:120px;overflow:auto;border-bottom:1px solid var(--border);padding:5px 10px;color:var(--danger);font-size:12px}.read-batch-errors pre{margin:4px 0 8px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;color:var(--text)}</style>
