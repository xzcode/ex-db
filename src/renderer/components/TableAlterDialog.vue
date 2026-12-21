<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {computed,nextTick,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo} from '../../shared/types'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
import {isMysqlFamily} from '../../shared/relational-capabilities'
import {supportsTableDesigner,newTableColumn,type TableColumnDraft,type TableKind} from '../../shared/table-designer'
import {compileDesignChanges,type TableDesignSnapshot,type TableChange,type DesignIndex,type DesignForeignKey,type DesignCheck} from '../../shared/object-design'
import type {ClickHouseDesignOptions} from '../../shared/clickhouse-design'
import ClickHouseDesignFields from './ClickHouseDesignFields.vue'
import DatabaseEncodingFields from './DatabaseEncodingFields.vue'
import DesignColumnFields from './DesignColumnFields.vue'
import DesignIndexFields from './DesignIndexFields.vue'
import DesignPrimaryFields from './DesignPrimaryFields.vue'
import DesignCheckFields from './DesignCheckFields.vue'
import DesignForeignFields from './DesignForeignFields.vue'
import {indexCapabilities,type MysqlTableOptions} from '../../shared/mysql-designer-options'
import type {ExistingIndex,ExistingConstraint} from '../../shared/object-design'
const props=defineProps<{session:SessionInfo;database:string;entity:string;initialSection?:'fields'|'indexes'|'constraints';initialField?:string;initialChanges?:TableChange[];initialRevision?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string]}>()
const kind=computed<TableKind>(()=>supportsTableDesigner(props.session.kind)?props.session.kind:'mysql')
const mysql=computed(()=>isMysqlFamily(kind.value)),sqlite=computed(()=>kind.value==='sqlite')
const snapshot=ref<TableDesignSnapshot>(),options=ref<DatabaseCreationOptions>(),changes=ref<TableChange[]>([])
let initialModelChecked=false
const tab=ref<string>(props.initialSection||'fields'),busy=ref(false),writable=ref(props.session.writable),error=ref(''),validation=ref('')
const selected=ref(''),column=ref<TableColumnDraft>(newTableColumn(kind.value)),mode=ref<'none'|'add'|'rename'|'modify'|'move'>('none'),nextName=ref(''),after=ref('')
const fieldGrid=ref<HTMLElement>(),fieldEditor=ref<HTMLElement>(),fieldSearchInput=ref<HTMLInputElement>(),fieldSearch=ref(''),indexRenameInput=ref<HTMLInputElement>()
const searchText=computed(()=>fieldSearch.value.trim().toLocaleLowerCase())
const fieldMatches=computed(()=>searchText.value?(snapshot.value?.columns||[]).filter(c=>c.name.toLocaleLowerCase().includes(searchText.value)):[])
const matchPosition=computed(()=>fieldMatches.value.findIndex(c=>c.name===selected.value)+1)
const index=ref<DesignIndex>({name:'',unique:false,columns:[],...(kind.value==='clickhouse'?{method:'minmax',granularity:4}:{})})
const foreign=ref<DesignForeignKey>({name:'',columns:[],parent:'',parentColumns:[],onDelete:'RESTRICT',onUpdate:'RESTRICT'})
const primary=ref<string[]>([]),strict=ref(false),check=ref<DesignCheck>({name:'',column:'',operator:'>=',valueType:'number',value:'0'})
const canRebuild=computed(()=>sqlite.value&&snapshot.value?.sqliteRebuild?.available===true)
const canPrimary=computed(()=>mysql.value||canRebuild.value)
const canConstraints=computed(()=>mysql.value||canRebuild.value)
const canCheck=computed(()=>kind.value==='clickhouse'||canRebuild.value||mysql.value&&snapshot.value?.options.checkConstraints!=='false')
const canMove=computed(()=>!!selectedColumn.value&&(mysql.value?!!selectedColumn.value.nativeDefinition&&!selectedColumn.value.protected:canRebuild.value))
const chOptions=ref<ClickHouseDesignOptions>({}),removeTtl=ref(false),mutationRows=ref<Record<string,string>[]>([]),mutationColumns=ref<string[]>([]),mutationLoading=ref(false)
const engine=ref(''),charset=ref(''),collation=ref(''),comment=ref(''),changeComment=ref(false)
const rowFormat=ref<NonNullable<MysqlTableOptions['rowFormat']>|''>(''),autoStart=ref(''),foreignLoading=ref(false)
const indexRename=ref<{name:string;next:string}>()
const partitionRows=ref<Record<string,string>[]>([]),partitionColumns=ref<string[]>([]),partitionOffset=ref(0),partitionNext=ref<number>(),partitionLoaded=ref(false),partitionLoading=ref(false)
const version=computed(()=>snapshot.value?.options.serverVersion||props.session.serverVersion)
const indexCap=computed(()=>indexCapabilities(kind.value,version.value))
const effectiveEngine=computed(()=>engine.value||snapshot.value?.engine||'')
function indexChanged(name:string){return changes.value.some(c=>['rename-index','index-optimizer','drop-index'].includes(c.kind)&&'name' in c&&c.name===name)}
function constraintChanged(name:string){return changes.value.some(c=>c.kind==='drop-foreign'&&c.name===name)}
function editForeign(c:ExistingConstraint){if(!c.foreign||foreignLoading.value||!enabled.value)return;if(JSON.stringify(foreign.value)!==formInitial.value.foreign&&!window.confirm(t('放弃尚未加入修改计划的输入？')))return;foreign.value=clone(c.foreign);formInitial.value={...formInitial.value,foreign:JSON.stringify(foreign.value)}}
function startRenameIndex(i:ExistingIndex){
 if(!enabled.value)return
 const current=indexRename.value
 // Reopening the same editor must not replace text the user is still typing.
 if(current?.name!==i.name){
  if(current&&current.next!==current.name&&!window.confirm(t('放弃尚未加入修改计划的输入？'))){void nextTick(()=>indexRenameInput.value?.focus());return}
  indexRename.value={name:i.name,next:i.name}
 }
 void nextTick(()=>{indexRenameInput.value?.focus();indexRenameInput.value?.select()})
}
function stageRenameIndex(){if(!indexRename.value)return;const r=indexRename.value;if(stage({kind:'rename-index',name:r.name,next:r.next}))indexRename.value=undefined}
function replaceForeign(){if(!snapshot.value||!enabled.value||!snapshot.value.constraints.some(c=>c.kind==='foreign'&&c.name===foreign.value.name&&!constraintChanged(c.name)&&c.foreign&&JSON.stringify(c.foreign)!==JSON.stringify(foreign.value)))return
 try{const next=[...changes.value,{kind:'drop-foreign' as const,name:foreign.value.name},{kind:'add-foreign' as const,foreign:clone(foreign.value)}];compileDesignChanges(snapshot.value,next,options.value);changes.value=next;formInitial.value={...formInitial.value,foreign:JSON.stringify(foreign.value)};validation.value=''}catch(e){validation.value=displayOperationError(e)}
}
async function readPartitions(offset=0){if(partitionLoading.value||busy.value||foreignLoading.value||!mysql.value)return;partitionLoading.value=true;error.value=''
 try{const r=await window.dbex.execute(props.session.id,{action:'mysql.partitionInfo',database:props.database,entity:props.entity,limit:100,offset});partitionRows.value=r.rows;partitionColumns.value=r.columns;partitionOffset.value=offset;partitionNext.value=r.nextOffset;partitionLoaded.value=true}
 catch(e){error.value=displayOperationError(e)}finally{partitionLoading.value=false}
}
function selectTab(key:string){if(partitionLoading.value||foreignLoading.value)return;tab.value=key;if(key==='mutations')void mutations();if(key==='partitions'&&!partitionLoaded.value)void readPartitions()}
async function copyDdl(sql:string){try{if(sql)await window.dbex.copyText(sql)}catch(e){error.value=displayOperationError(e)}}
async function exportDdl(sql:string){try{if(sql)await window.dbex.exportFile('table-structure.sql',sql+'\n','text')}catch(e){error.value=displayOperationError(e)}}
const previewText=computed(()=>plan.value.sql.map(s=>s+';').join('\n\n'))
const originalDdl=computed(()=>snapshot.value?.definition? snapshot.value.definition.trim().replace(/;$/,'')+';':'')

const selectedColumn=computed(()=>snapshot.value?.columns.find(c=>c.name===selected.value))
const fieldNames=computed(()=>{
 const names=(snapshot.value?.columns||[]).map(c=>c.name)
 for(const c of changes.value){
  if(c.kind==='add-column')names.push(c.column.name)
  if(c.kind==='rename-column'){const i=names.indexOf(c.name);if(i>=0)names.splice(i,1,c.next)}
  if(c.kind==='move-column'){const i=names.indexOf(c.name);if(i>=0){names.splice(i,1);names.splice(c.after===null?0:names.indexOf(c.after)+1,0,c.name)}}
  if(c.kind==='drop-column'){const i=names.indexOf(c.name);if(i>=0)names.splice(i,1)}
 }
 return names
})
const enabled=computed(()=>!!snapshot.value?.writable&&!busy.value&&!foreignLoading.value&&!partitionLoading.value&&!props.session.transaction)
const tabs=computed(()=>[{key:'fields',label:'字段'},...(mysql.value||sqlite.value?[{key:'primary',label:'主键'}]:[]),{key:'indexes',label:'索引'},{key:'constraints',label:'外键与约束'},{key:'options',label:'表选项'},...(mysql.value?[{key:'partitions',label:'分区'}]:[]),{key:'preview',label:'SQL 预览'},{key:'ddl',label:'原始 DDL'},...(kind.value==='clickhouse'?[{key:'mutations',label:'结构任务'}]:[])])
const tabIcons:Record<string,string>={fields:'columns',primary:'key',indexes:'key',constraints:'link',options:'settings',partitions:'grid',preview:'code',ddl:'document',mutations:'activity'}
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v))
const editorInitial=ref(''),formInitial=ref<Record<string,string>>({})
const editorState=()=>JSON.stringify({column:column.value,nextName:nextName.value,after:after.value})
const formState=()=>({primary:JSON.stringify(primary.value),index:JSON.stringify(index.value),foreign:JSON.stringify(foreign.value),check:JSON.stringify(check.value),options:JSON.stringify({engine:engine.value,charset:charset.value,collation:collation.value,comment:comment.value,changeComment:changeComment.value,rowFormat:rowFormat.value,autoStart:autoStart.value}),sqlite:JSON.stringify(strict.value),clickhouse:JSON.stringify({options:chOptions.value,removeTtl:removeTtl.value})})
const editorDirty=computed(()=>mode.value!=='none'&&editorState()!==editorInitial.value)
const pendingEditors=computed(()=>!!indexRename.value&&indexRename.value.next!==indexRename.value.name||editorDirty.value||Object.entries(formState()).some(([key,value])=>formInitial.value[key]!==undefined&&value!==formInitial.value[key]))
const pendingSections=computed(()=>{
 const keys=new Set<string>()
 if(editorDirty.value)keys.add('fields')
 if(indexRename.value&&indexRename.value.next!==indexRename.value.name)keys.add('indexes')
 const sections:Record<string,string>={primary:'primary',index:'indexes',foreign:'constraints',check:'constraints',options:'options',sqlite:'options',clickhouse:'options'}
 for(const [key,value] of Object.entries(formState()))if(formInitial.value[key]!==undefined&&value!==formInitial.value[key])keys.add(sections[key]!)
 return tabs.value.filter(item=>keys.has(item.key))
})
function cancelField(){if(busy.value)return false;if(editorDirty.value&&!window.confirm(t('放弃尚未加入修改计划的字段输入？')))return false;mode.value='none';return true}
function selectColumn(name:string){if(!snapshot.value?.columns.some(c=>c.name===name))return false;if(selected.value===name)return true;if(!cancelField())return false;selected.value=name;return true}
function focusColumn(name:string){
 const row=[...fieldGrid.value?.querySelectorAll<HTMLElement>('[data-column-name]')||[]].find(el=>el.dataset.columnName===name)
 row?.scrollIntoView({block:'nearest',inline:'nearest'});row?.focus({preventScroll:true})
}
function findColumn(step=1){
 if(busy.value||foreignLoading.value||partitionLoading.value||!fieldMatches.value.length)return
 const matches=fieldMatches.value,current=matches.findIndex(c=>c.name===selected.value)
 const next=current<0?(step>0?0:matches.length-1):(current+step+matches.length)%matches.length,name=matches[next]!.name
 if(selectColumn(name))void nextTick(()=>focusColumn(name))
}
function clearSearch(){fieldSearch.value='';fieldSearchInput.value?.focus()}
function searchKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing)return
 if(event.key==='Enter'){event.preventDefault();event.stopPropagation();findColumn(event.shiftKey?-1:1)}
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();fieldSearch.value='';const name=selected.value||snapshot.value?.columns[0]?.name;if(mode.value!=='none')void nextTick(focusFieldEditor);else if(name)void nextTick(()=>focusColumn(name))}
}
function columnKey(event:KeyboardEvent,name:string){
 if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
 if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();if(selectColumn(name)&&event.key==='Enter')begin('modify');return}
 const fields=snapshot.value?.columns||[],at=fields.findIndex(c=>c.name===name)
 if(!fields.length||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return
 const next=event.key==='Home'?0:event.key==='End'?fields.length-1:Math.min(fields.length-1,Math.max(0,at+(event.key==='ArrowDown'?1:-1)))
 event.preventDefault();event.stopPropagation();if(selectColumn(fields[next]!.name))void nextTick(()=>focusColumn(fields[next]!.name))
}
function dialogKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.altKey)return
 const find=(event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key.toLowerCase()==='f',next=event.key==='F3'&&!event.ctrlKey&&!event.metaKey
 if(!find&&!next)return
 event.preventDefault();event.stopPropagation()
 if(busy.value||foreignLoading.value||partitionLoading.value)return
 tab.value='fields'
 void nextTick(()=>{if(find||!searchText.value){fieldSearchInput.value?.focus();fieldSearchInput.value?.select()}else findColumn(event.shiftKey?-1:1)})
}
function fieldChange(name:string){return changes.value.filter(c=>['rename-column','modify-column','move-column','drop-column'].includes(c.kind)&&'name' in c&&c.name===name)}
function resetEditors(){
 if(!window.confirm(t('放弃尚未加入修改计划的输入？')))return
 mode.value='none';indexRename.value=undefined;const saved=formInitial.value
 if(saved.primary)primary.value=JSON.parse(saved.primary)
 if(saved.index)index.value=JSON.parse(saved.index)
 if(saved.foreign)foreign.value=JSON.parse(saved.foreign)
 if(saved.check)check.value=JSON.parse(saved.check)
 if(saved.options){const v=JSON.parse(saved.options);engine.value=v.engine;charset.value=v.charset;collation.value=v.collation;comment.value=v.comment;changeComment.value=v.changeComment;rowFormat.value=v.rowFormat||'';autoStart.value=v.autoStart||''}
 if(saved.sqlite)strict.value=JSON.parse(saved.sqlite)
 if(saved.clickhouse){const v=JSON.parse(saved.clickhouse);chOptions.value=v.options;removeTtl.value=v.removeTtl}
}
const plan=computed(()=>{if(!snapshot.value||!changes.value.length)return {sql:[] as string[],error:''};try{return {sql:compileDesignChanges(snapshot.value,changes.value,options.value),error:''}}catch(e){return {sql:[],error:displayOperationError(e)}}})
async function load(){
 if(busy.value||partitionLoading.value||foreignLoading.value)return
 if((changes.value.length||pendingEditors.value)&&!window.confirm(t('重新加载将放弃未保存的结构修改。')))return
 busy.value=true;error.value='';validation.value=''
 try{
  const result=await window.dbex.execute(props.session.id,{action:kind.value==='clickhouse'?'clickhouse.tableDesign':'mysql.tableDesign',database:props.database,entity:props.entity})
  if(!result.tableDesign)throw Error('OBJECT_DESIGN: 无法完整读取对象结构')
  snapshot.value=result.tableDesign;changes.value=[];selected.value=props.initialField&&result.tableDesign.columns.some(c=>c.name===props.initialField)?props.initialField:'';mode.value='none';comment.value=snapshot.value.options.comment||'';primary.value=[...(snapshot.value.primaryKeys||snapshot.value.indexes.find(i=>i.primary)?.columns||snapshot.value.columns.filter(c=>c.key).map(c=>c.name))];strict.value=snapshot.value.options.strict==='true'
  engine.value='';charset.value='';collation.value='';changeComment.value=false;chOptions.value={};removeTtl.value=false;rowFormat.value='';autoStart.value='';indexRename.value=undefined;partitionLoaded.value=false;partitionRows.value=[];partitionNext.value=undefined;partitionOffset.value=0
  index.value={name:'',unique:false,columns:[],...(kind.value==='clickhouse'?{method:'minmax',granularity:4}:{})};foreign.value={name:'',columns:[],parent:'',parentColumns:[],onDelete:'RESTRICT',onUpdate:'RESTRICT'};check.value={name:'',column:'',operator:'>=',valueType:'number',value:'0'};formInitial.value=formState()
  if(mysql.value)try{options.value=(await window.dbex.execute(props.session.id,{action:'mysql.databaseOptions'})).databaseOptions}catch{/* defaults and existing metadata remain available */}
  if(!initialModelChecked){
   initialModelChecked=true
   if(props.initialChanges?.length){
    if(!props.initialRevision||snapshot.value.revision!==props.initialRevision)throw Error('SCHEMA_MODEL: 数据库结构已变化，请重新逆向生成模型后再应用修改')
    // Compile against the fresh native snapshot, never imported rebuild SQL.
    compileDesignChanges(snapshot.value,props.initialChanges,options.value)
    changes.value=clone(props.initialChanges);tab.value='preview'
   }
  }
 }catch(e){error.value=displayOperationError(e)}finally{busy.value=false}
 if(tab.value==='partitions'&&snapshot.value)void readPartitions()
}
function begin(action:'add'|'rename'|'modify'|'move'){
 if(!enabled.value)return
 const c=selectedColumn.value
 if(action!=='add'&&(!c||c.protected||action==='modify'&&(!c.draft||sqlite.value&&!canRebuild.value)||action==='move'&&!canMove.value))return
 if(!cancelField())return
 validation.value=''
 if(action==='add'){column.value=newTableColumn(kind.value);mode.value='add';editorInitial.value=editorState();void nextTick(focusFieldEditor);return}
 if(!c)return
 if(action==='rename'){nextName.value=c.name;mode.value='rename'}
 else if(action==='move'){after.value=fieldNames.value[fieldNames.value.indexOf(c.name)-1]||'';mode.value='move'}
 else if(c.draft){column.value=clone(c.draft);mode.value='modify'}
 editorInitial.value=editorState()
 void nextTick(focusFieldEditor)
}
function focusFieldEditor(){fieldEditor.value?.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')?.focus({preventScroll:true})}
function stage(change:TableChange){
 if(!enabled.value||!snapshot.value)return false
 try{const next=[...changes.value,clone(change)];compileDesignChanges(snapshot.value,next,options.value);changes.value=next;validation.value=''
  const formKey=({'set-primary':'primary','add-index':'index','add-foreign':'foreign','add-check':'check','options':'options','sqlite-options':'sqlite','clickhouse-options':'clickhouse'} as Record<string,string>)[change.kind]
  if(formKey)formInitial.value={...formInitial.value,[formKey]:formState()[formKey as keyof ReturnType<typeof formState>]}
  if(['add-column','rename-column','modify-column','move-column'].includes(change.kind))mode.value='none'
  return true
 }
 catch(e){validation.value=displayOperationError(e);return false}
}
function stageField(){if(mode.value==='move')stage({kind:'move-column',name:selected.value,after:after.value||null});else if(mode.value==='rename')stage({kind:'rename-column',name:selected.value,next:nextName.value});else if(mode.value==='add')stage({kind:'add-column',column:column.value});else if(mode.value==='modify')stage({kind:'modify-column',name:selected.value,column:column.value})}
function stageOptions(){stage({kind:'options',...(engine.value?{engine:engine.value}:{}),...(charset.value?{encoding:{charset:charset.value,...(collation.value?{collation:collation.value}:{})}}:{}),...(changeComment.value?{comment:comment.value}:{}),...(rowFormat.value?{rowFormat:rowFormat.value}:{}),...(autoStart.value?{autoIncrementStart:autoStart.value}:{})})}
function stageClickHouse(){stage({kind:'clickhouse-options',...(chOptions.value.orderExpression?{orderExpression:chOptions.value.orderExpression}:{}),...(chOptions.value.ttlExpression?{ttlExpression:chOptions.value.ttlExpression}:{}),...(removeTtl.value?{removeTtl:true}:{}),...(Object.keys(chOptions.value.settings||{}).length?{settings:chOptions.value.settings}:{})})}
async function mutations(){if(mutationLoading.value||busy.value)return;mutationLoading.value=true;try{const result=await window.dbex.execute(props.session.id,{action:'clickhouse.management',database:props.database,entity:props.entity,view:'mutations',limit:100});mutationRows.value=result.rows;mutationColumns.value=result.columns}catch(e){error.value=displayOperationError(e)}finally{mutationLoading.value=false}}
function summary(c:TableChange){switch(c.kind){case 'add-column':return t('添加字段')+' · '+c.column.name;case 'rename-column':return t('重命名字段')+' · '+c.name+' → '+c.next;case 'modify-column':return t('修改字段')+' · '+c.name;case 'drop-column':return t('删除字段')+' · '+c.name;case 'add-index':return t('新建索引')+' · '+c.index.name;case 'drop-index':return t('删除索引')+' · '+c.name;case 'rename-index':return t('重命名索引')+' · '+c.name+' → '+c.next;case 'index-optimizer':return t('修改索引优化器状态')+' · '+c.name+' → '+c.optimizer;case 'add-foreign':return t('新建外键')+' · '+c.foreign.name;case 'drop-foreign':return t('删除外键')+' · '+c.name;case 'options':return t('修改表选项');case 'set-primary':return t('修改主键')+' · '+(c.columns.join(', ')||t('无主键'));case 'move-column':return t('调整字段顺序')+' · '+c.name;case 'add-check':return t('新建 CHECK')+' · '+c.check.name;case 'drop-check':return t('删除 CHECK')+' · '+c.name;case 'sqlite-options':return 'STRICT = '+String(c.strict);case 'clickhouse-options':return t('修改 ClickHouse 表选项');case 'materialize-column':return t('物化字段')+' · '+c.name;case 'materialize-index':return t('物化索引')+' · '+c.name}}
async function unlock(){busy.value=true;try{const s=await window.dbex.setWriteAccess(props.session.id,true);writable.value=s.writable;emit('session',s)}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
async function save(){if(!enabled.value||!writable.value||!snapshot.value||!plan.value.sql.length||pendingEditors.value)return;busy.value=true;error.value=''
 try{await window.dbex.execute(props.session.id,{action:kind.value==='clickhouse'?'clickhouse.alterTable':'mysql.alterTable',database:props.database,entity:props.entity,baseline:clone(snapshot.value),changes:clone(changes.value),confirmed:true});changes.value=[];emit('created',props.entity)}
 catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
function close(){if(!busy.value&&!foreignLoading.value&&!partitionLoading.value&&(!changes.value.length&&!pendingEditors.value||window.confirm(t('关闭将放弃未保存的结构修改。'))))emit('close')}
function closeKey(event:KeyboardEvent){if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing){event.preventDefault();event.stopPropagation();close()}}
onMounted(load)
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown="closeKey"><section v-designer-dialog class="dialog object-designer-dialog table-alter-designer" role="dialog" aria-modal="true" :aria-label="t('设计表')" @keydown="dialogKey">
  <header class="dialog-header"><div class="table-designer-title"><span class="table-designer-symbol"><UiIcon name="table"/></span><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2 :title="entity">{{t('设计表')}} <span class="designer-title-divider">/</span> {{entity}}</h2></div></div><span class="designer-access" :class="{'is-writable':writable&&snapshot?.writable}"><UiIcon :name="writable&&snapshot?.writable?'unlock':'lock'"/>{{t(snapshot&&!snapshot.writable?'只读对象':writable?'写入已启用':'只读会话')}}</span><UiToolButton v-if="!writable&&snapshot?.writable" icon="unlock" :label="t('解锁此会话')" :disabled="busy||foreignLoading||partitionLoading" @click="unlock"/><DesignerWindowControls/><UiToolButton class="designer-close" icon="close" :label="t('关闭')" compact :disabled="busy||foreignLoading||partitionLoading" @click="close"/></header>
  <div class="object-designer-tabs"><button v-for="item in tabs" :key="item.key" :aria-label="t(item.label)" :class="{active:tab===item.key}" :disabled="foreignLoading||partitionLoading" @click="selectTab(item.key)"><UiIcon :name="tabIcons[item.key]!"/><span>{{t(item.label)}}</span><span v-if="item.key==='preview'&&changes.length" class="designer-tab-count" aria-hidden="true">{{changes.length}}</span><span v-if="pendingSections.some(section=>section.key===item.key)" class="designer-tab-dirty" :title="t('仍有未加入修改计划的输入。')" aria-hidden="true">•</span></button><span class="toolbar-spacer"/><UiToolButton class="designer-refresh" icon="refresh" :label="t('刷新结构')" :disabled="busy||foreignLoading||partitionLoading" @click="load"/></div>
  <div class="object-designer-body">
   <p v-if="error||validation||plan.error" class="inline-message error" role="alert">{{localize(error||validation||plan.error)}}</p>
   <p v-if="snapshot&&!snapshot.writable" class="helper">{{t('当前对象仅支持查看原始结构。')}}</p>
   <template v-if="snapshot">
    <template v-if="tab==='fields'">
     <div class="design-toolbar designer-column-toolbar" role="toolbar" :aria-label="t('字段')"><div class="ui-tool-group"><UiToolButton icon="add" :label="t('添加字段')" :disabled="!enabled" @click="begin('add')"/><UiToolButton icon="edit" :label="t('修改字段')" :disabled="!enabled||sqlite&&!canRebuild||!selectedColumn?.draft||selectedColumn.protected" @click="begin('modify')"/><UiToolButton icon="document" :label="t('重命名字段')" :disabled="!enabled||!selectedColumn||selectedColumn.protected" @click="begin('rename')"/><UiToolButton v-if="mysql||sqlite" icon="sort" :label="t('调整字段顺序')" :disabled="!enabled||!canMove" @click="begin('move')"/><UiToolButton icon="trash" :label="t('删除字段')" variant="danger" :disabled="!enabled||!selectedColumn||selectedColumn.key||selectedColumn.protected" @click="stage({kind:'drop-column',name:selected})"/><UiToolButton v-if="kind==='clickhouse'" icon="generate" :label="t('物化字段')" :disabled="!enabled||!selectedColumn||!['DEFAULT','MATERIALIZED'].includes(selectedColumn.extra||'')||!!changes.length" @click="stage({kind:'materialize-column',name:selected})"/></div><span class="toolbar-spacer"/><span class="designer-field-total">{{snapshot.columns.length}} {{t('个字段')}}</span></div>
     <div class="designer-field-locator"><span class="designer-selected-field"><UiIcon :name="selectedColumn?.key?'key':'columns'"/><strong>{{selected||t('请选择字段')}}</strong><code v-if="selectedColumn">{{selectedColumn.type}}</code></span><span class="toolbar-spacer"/><div class="designer-field-find"><label class="designer-field-search"><UiIcon name="search"/><input ref="fieldSearchInput" v-model="fieldSearch" :aria-label="t('查找字段')" :placeholder="t('查找字段')" :disabled="busy||foreignLoading||partitionLoading" maxlength="200" @keydown="searchKey"/><UiToolButton v-if="fieldSearch" icon="close" :label="t('清除搜索')" compact @click="clearSearch"/></label><span v-if="searchText" class="field-find-count" role="status" :title="!fieldMatches.length?t('没有匹配的字段'):t('查找字段')">{{matchPosition}} / {{fieldMatches.length}}</span><kbd v-else class="field-find-shortcut">Ctrl/⌘ F</kbd><UiToolButton icon="chevron-up" :label="t('上一个匹配')" compact :disabled="busy||!fieldMatches.length" @click="findColumn(-1)"/><UiToolButton icon="chevron-down" :label="t('下一个匹配')" compact :disabled="busy||!fieldMatches.length" @click="findColumn(1)"/></div></div>
     <p v-if="searchText&&!fieldMatches.length" class="field-find-empty" role="status">{{t('没有匹配的字段')}}</p>
     <div ref="fieldGrid" class="design-record-grid designer-fields-grid"><table><thead><tr><th class="field-ordinal">#</th><th class="field-name">{{t('字段名称')}}</th><th>{{t('字段类型')}}</th><th>NULL</th><th>{{t(kind==='clickhouse'?'排序键':'主键')}}</th><th>{{t('默认值')}}</th><th>{{t('注释')}}</th><th>{{t('其他属性')}}</th></tr></thead><tbody><tr v-for="(c,i) in snapshot.columns" :key="c.name" :data-column-name="c.name" :class="{selected:selected===c.name,'is-match':fieldMatches.includes(c),'is-pending-drop':fieldChange(c.name).some(change=>change.kind==='drop-column')}" @click="selectColumn(c.name)" @dblclick="selected===c.name&&begin('modify')" @keydown="columnKey($event,c.name)" :tabindex="selected===c.name||!selected&&i===0?0:-1" :aria-selected="selected===c.name"><td class="field-ordinal">{{i+1}}</td><td class="field-name"><div><UiIcon v-if="c.key" name="key"/><strong :title="c.name">{{c.name}}</strong><span v-if="fieldChange(c.name).length" class="field-plan-badge" :title="fieldChange(c.name).map(summary).join('\n')">{{t('未保存')}}</span></div></td><td><code>{{c.type}}</code></td><td :aria-label="c.nullable?'NULL':'NOT NULL'"><UiIcon v-if="c.nullable" name="check"/><span v-else class="muted-text">—</span></td><td :aria-label="c.key?t(kind==='clickhouse'?'排序键':'主键'):undefined"><UiIcon v-if="c.key" name="key"/><span v-else class="muted-text">—</span></td><td><code>{{c.defaultExpression??'—'}}</code></td><td>{{c.comment}}</td><td>{{[c.extra,c.collation].filter(Boolean).join(' · ')}}</td></tr></tbody></table></div>
     <p v-if="sqlite" class="helper">{{canRebuild?t('SQLite 高级结构修改采用事务重建，保留并校验原有数据、索引和触发器。'):localize('OBJECT_DESIGN: '+(snapshot.sqliteRebuild?.reason||'SQLite 表重建需要普通、可完整读取的结构'))}}</p>
     <div v-if="mode!=='none'" ref="fieldEditor" class="design-form-panel designer-field-editor">
      <div class="field-editor-heading"><UiIcon :name="mode==='add'?'add':'edit'"/><strong>{{t(mode==='add'?'添加字段':mode==='rename'?'重命名字段':mode==='move'?'调整字段顺序':'修改字段')}}</strong><span v-if="mode!=='add'" class="field-editor-target">{{selected}}</span><span class="toolbar-spacer"/><span v-if="editorDirty" class="field-plan-badge">{{t('未保存')}}</span></div>
      <label v-if="mode==='rename'" class="field">{{t('新字段名称')}}<input v-model="nextName" :aria-label="t('新字段名称')" :disabled="busy"/></label>
      <label v-else-if="mode==='move'" class="field">{{t('字段位置')}}<select v-model="after" :aria-label="t('字段位置')" :disabled="busy"><option value="">{{t('第一列')}}</option><option v-for="n in fieldNames.filter(n=>n!==selected)" :key="n" :value="n">{{t('位于字段之后')}} · {{n}}</option></select></label>
      <DesignColumnFields v-else v-model="column" :kind="kind" :options="options" :disabled="busy" :fixed-name="mode==='modify'" fixed-key/>
      <div class="design-toolbar field-editor-actions"><UiToolButton icon="check" :label="t('加入修改计划')" :disabled="!enabled" @click="stageField"/><UiToolButton icon="close" :label="t('取消')" :disabled="busy" @click="cancelField"/></div>
     </div>
    </template>
    <template v-else-if="tab==='primary'">
     <strong>{{t('修改主键')}}</strong>
     <DesignPrimaryFields v-model="primary" :fields="fieldNames" :disabled="!enabled||!canPrimary"/>
     <p class="helper">{{t('主键字段必须满足唯一、非空条件；现有自增字段需保留有效主键。')}}</p>
     <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||!canPrimary" @click="stage({kind:'set-primary',columns:[...primary]})">{{t('加入修改计划')}}</button></div>
    </template>
    <template v-else-if="tab==='indexes'">
     <div class="design-record-grid"><table><thead><tr><th>{{t('索引名称')}}</th><th>{{t('索引定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="i in snapshot.indexes" :key="i.name"><td>{{i.name}}</td><td>{{i.definition}} <small v-if="i.optimizer" class="muted-text">{{kind==='mariadb'?(i.optimizer==='disabled'?'IGNORED':'NOT IGNORED'):(i.optimizer==='disabled'?'INVISIBLE':'VISIBLE')}}</small><small v-if="i.comment" class="muted-text"> · {{i.comment}}</small></td><td><button v-if="mysql&&indexCap.rename&&!i.primary" class="btn secondary small" :disabled="!enabled||indexChanged(i.name)" @click="startRenameIndex(i)">{{t('重命名索引')}}</button><button v-if="mysql&&indexCap.optimizer&&!i.primary&&i.optimizer" class="btn secondary small" :disabled="!enabled||indexChanged(i.name)" @click="stage({kind:'index-optimizer',name:i.name,optimizer:i.optimizer==='enabled'?'disabled':'enabled'})">{{kind==='mariadb'?(i.optimizer==='enabled'?'IGNORED':'NOT IGNORED'):(i.optimizer==='enabled'?'INVISIBLE':'VISIBLE')}}</button><button class="btn danger-text small" :disabled="!enabled||!i.droppable||indexChanged(i.name)" @click="stage({kind:'drop-index',name:i.name})">{{t('删除索引')}}</button><button v-if="kind==='clickhouse'" class="btn secondary small" :disabled="!enabled||!!changes.length" @click="stage({kind:'materialize-index',name:i.name})">{{t('物化索引')}}</button></td></tr></tbody></table></div>
     <div v-if="indexRename" class="design-toolbar index-rename-form"><UiIcon name="key"/><span class="index-rename-origin">{{indexRename.name}}</span><label class="inline-field">{{t('索引新名称')}}<input ref="indexRenameInput" v-model="indexRename.next" :aria-label="t('索引新名称')" :disabled="!enabled" maxlength="64"/></label><UiToolButton icon="check" :label="t('加入修改计划')" :disabled="!enabled||!indexRename.next||indexRename.next===indexRename.name" @click="stageRenameIndex"/><UiToolButton icon="close" :label="t('取消')" :disabled="busy" @click="indexRename=undefined"/></div>
     <strong>{{t('新建索引')}}</strong><DesignIndexFields v-model="index" :kind="kind" :fields="fieldNames" :engine="snapshot.engine" :version="version" :disabled="!enabled"/>
     <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-index',index})">{{t('加入修改计划')}}</button></div>
    </template>
    <template v-else-if="tab==='constraints'">
     <div class="design-record-grid"><table><thead><tr><th>{{t('名称')}}</th><th>{{t('类型')}}</th><th>{{t('定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="c in snapshot.constraints" :key="c.name"><td>{{c.name}}</td><td>{{c.kind}}</td><td><pre>{{c.definition}}</pre></td><td><button v-if="mysql&&c.foreign" class="btn secondary small" :disabled="!enabled||constraintChanged(c.name)" @click="editForeign(c)">{{t('编辑外键')}}</button><button v-if="c.kind==='foreign'" class="btn danger-text small" :disabled="!enabled||!canConstraints||!c.droppable" @click="stage({kind:'drop-foreign',name:c.name})">{{t('删除外键')}}</button><button v-if="c.kind==='check'" class="btn danger-text small" :disabled="!enabled||!canCheck||!c.droppable" @click="stage({kind:'drop-check',name:c.name})">{{t('删除 CHECK')}}</button></td></tr></tbody></table></div>
     <template v-if="canConstraints"><strong>{{t('新建外键')}}</strong><DesignForeignFields v-model="foreign" :fields="fieldNames" :kind="kind" :session="session" :database="database" :disabled="!enabled&&!foreignLoading" @loading="foreignLoading=$event"/><div class="design-toolbar foreign-stage-actions"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-foreign',foreign})">{{t('加入修改计划')}}</button><button v-if="mysql&&snapshot.constraints.some(c=>c.kind==='foreign'&&c.name===foreign.name&&!constraintChanged(c.name))" class="btn secondary" :disabled="!enabled||!snapshot.constraints.some(c=>c.name===foreign.name&&c.foreign&&JSON.stringify(c.foreign)!==JSON.stringify(foreign))" @click="replaceForeign">{{t('替换已有外键')}}</button></div></template>
     <template v-if="canCheck"><strong>{{t('新建 CHECK')}}</strong><p v-if="kind==='clickhouse'" class="helper">{{t('ClickHouse CHECK 仅约束后续写入，不会自动验证已有数据。')}}</p><DesignCheckFields v-model="check" :fields="fieldNames" :disabled="!enabled"/><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-check',check})">{{t('加入修改计划')}}</button></div></template>
     <p class="helper">{{t('复杂表达式与不支持的约束需使用原生 SQL。SQLite 支持事务重建；其他引擎使用原生 ALTER。')}}</p>
    </template>
    <template v-else-if="tab==='options'">
     <div class="design-record-grid"><table><tbody><tr><th>{{t('存储引擎')}}</th><td>{{snapshot.engine}}</td></tr><tr v-for="(value,key) in snapshot.options" :key="key"><th>{{key}}</th><td>{{value||'—'}}</td></tr></tbody></table></div>
     <template v-if="sqlite"><div class="design-property-grid"><label class="design-checks"><input v-model="strict" type="checkbox" :disabled="!enabled||!canRebuild"/>STRICT</label></div><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||!canRebuild||String(strict)===snapshot.options.strict" @click="stage({kind:'sqlite-options',strict})">{{t('加入修改计划')}}</button></div></template>
     <template v-if="kind==='clickhouse'"><ClickHouseDesignFields v-model="chOptions" :engine="snapshot.engine" :fields="fieldNames" :disabled="!enabled" existing/><label class="design-checks"><input v-model="removeTtl" type="checkbox" :disabled="!enabled"/>{{t('移除表 TTL')}}</label><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stageClickHouse">{{t('加入修改计划')}}</button></div></template>
     <template v-if="kind==='clickhouse'&&snapshot.options.commentSupported==='true'"><div class="design-property-grid"><label class="field design-full">{{t('表注释')}}<input v-model="comment" :disabled="!enabled" maxlength="2048"/></label></div><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||comment===snapshot.options.comment" @click="stage({kind:'options',comment})">{{t('加入修改计划')}}</button></div></template>
     <template v-if="mysql"><div class="design-property-grid"><label class="field">{{t('存储引擎')}}<select v-model="engine" :disabled="!enabled||!options"><option value="">{{t('保持不变')}}</option><option v-for="e in options?.engines||[]" :key="e">{{e}}</option></select></label><DatabaseEncodingFields v-model:charset="charset" v-model:collation="collation" :options="options" :disabled="!enabled"/><label class="field">{{t('行格式')}}<select v-model="rowFormat" :aria-label="t('行格式')" :disabled="!enabled||effectiveEngine.toUpperCase()!=='INNODB'"><option value="">{{t('保持不变')}}</option><option v-for="v in ['DEFAULT','DYNAMIC','COMPACT','REDUNDANT','COMPRESSED']" :key="v">{{v}}</option></select></label><label class="field">{{t('自增起始值')}}<input v-model="autoStart" :aria-label="t('自增起始值')" :disabled="!enabled||!snapshot.columns.some(c=>c.draft?.autoIncrement||/auto_increment/i.test(c.extra||''))" inputmode="numeric" maxlength="20" :placeholder="t('保持不变')"/></label><label class="design-checks"><input v-model="changeComment" type="checkbox" :disabled="!enabled"/>{{t('修改表注释')}}</label><label class="field design-full">{{t('表注释')}}<input v-model="comment" :disabled="!enabled||!changeComment" maxlength="2048"/></label></div><p class="helper">{{t('修改默认字符集不转换既有字段。存储引擎转换可能重建表。')}}</p><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stageOptions">{{t('加入修改计划')}}</button></div></template>
    </template>
    <template v-else-if="tab==='mutations'"><div class="design-toolbar"><strong>{{t('结构任务')}}</strong><button class="btn secondary small" :disabled="mutationLoading||busy" @click="mutations">{{t('刷新')}}</button></div><p class="helper">{{t('物化与部分类型修改由服务器执行；任务状态以 system.mutations 为准，断开连接不会自动取消任务。')}}</p><div class="design-record-grid"><table><thead><tr><th v-for="name in mutationColumns" :key="name">{{name}}</th></tr></thead><tbody><tr v-for="(row,i) in mutationRows" :key="i"><td v-for="name in mutationColumns" :key="name">{{row[name]}}</td></tr><tr v-if="!mutationRows.length"><td :colspan="Math.max(1,mutationColumns.length)">{{t('暂无结构任务')}}</td></tr></tbody></table></div></template>
    <template v-else-if="tab==='partitions'&&mysql"><div class="design-toolbar"><strong>{{t('原生分区信息')}}</strong><button class="btn secondary small" :disabled="partitionLoading||busy" @click="readPartitions(partitionOffset)">{{t('刷新')}}</button><button class="btn secondary small" :disabled="partitionLoading||partitionOffset===0" @click="readPartitions(Math.max(0,partitionOffset-100))">{{t('上一页')}}</button><button class="btn secondary small" :disabled="partitionLoading||partitionNext===undefined" @click="readPartitions(partitionNext)">{{t('下一页')}}</button></div><p class="helper">{{t('分区记录数是服务器估算值；现有分区的重组和删除请使用原生 SQL。')}}</p><div class="design-record-grid"><table><thead><tr><th v-for="f in partitionColumns" :key="f">{{f}}</th></tr></thead><tbody><tr v-for="(r,i) in partitionRows" :key="i"><td v-for="f in partitionColumns" :key="f">{{r[f]}}</td></tr><tr v-if="!partitionRows.length"><td :colspan="Math.max(1,partitionColumns.length)">{{t(partitionLoading?'正在加载资源…':'暂无分区')}}</td></tr></tbody></table></div></template>
    <template v-else-if="tab==='preview'||tab==='ddl'"><div class="design-toolbar designer-ddl-toolbar"><UiIcon name="code"/><strong>{{t(tab==='preview'?'SQL 预览':'原始 DDL')}}</strong><span class="toolbar-spacer"/><UiToolButton icon="copy" :label="t('复制 DDL')" :disabled="!(tab==='preview'?previewText:originalDdl)" @click="copyDdl(tab==='preview'?previewText:originalDdl)"/><UiToolButton icon="export" :label="t('导出 SQL')" :disabled="!(tab==='preview'?previewText:originalDdl)" @click="exportDdl(tab==='preview'?previewText:originalDdl)"/></div><pre class="design-ddl">{{tab==='preview'?previewText||t('尚未添加结构修改。'):originalDdl}}</pre></template>
    <div class="design-queue"><div class="design-toolbar"><UiIcon name="history"/><strong>{{t('待保存的修改')}}</strong><span class="designer-plan-count">{{changes.length}}</span><span class="toolbar-spacer"/><UiToolButton icon="undo" :label="t('清空')" :disabled="busy||!changes.length" @click="changes=[];validation=''"/><UiToolButton icon="code" :label="t('SQL 预览')" :disabled="!changes.length" @click="tab='preview'"/></div><div class="design-queue-item" v-for="(change,i) in changes" :key="i"><small class="design-queue-number">{{i+1}}</small><UiIcon :name="change.kind.startsWith('drop-')?'trash':change.kind.startsWith('add-')?'add':'edit'"/><span :class="{ 'danger-text':change.kind.startsWith('drop-') }">{{summary(change)}}</span><UiToolButton icon="close" :label="t('移除')" :title="t('移除')+' · '+summary(change)" compact :disabled="busy" @click="changes.splice(i,1)"/></div><p v-if="!changes.length" class="designer-empty-plan">{{t('尚未添加结构修改。')}}</p></div>
   </template>
  </div>
  <div v-if="pendingEditors" class="design-toolbar designer-pending-input"><UiIcon name="edit"/><span>{{t('仍有未加入修改计划的输入。')}}</span><UiToolButton v-for="section in pendingSections" :key="section.key" icon="locate" :label="t(section.label)" :disabled="busy||foreignLoading||partitionLoading" @click="selectTab(section.key)"/><span class="toolbar-spacer"/><UiToolButton icon="undo" :label="t('放弃未加入计划的输入')" :disabled="busy||foreignLoading||partitionLoading" @click="resetEditors"/></div>
  <footer class="dialog-footer"><span class="design-bottom-note">{{t('保存前重新校验原始结构；服务器 DDL 可能立即提交，删除字段将删除数据。')}}</span><button class="btn secondary" :disabled="busy||foreignLoading||partitionLoading" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="!enabled||!writable||!plan.sql.length||pendingEditors" @click="save"><UiIcon name="save"/>{{t('保存结构')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.table-alter-designer{container:alter-designer / inline-size}
.table-alter-designer .object-designer-body{padding:12px;gap:10px}
.table-designer-title{display:flex;align-items:center;gap:11px;min-width:0}
.table-designer-title>div{min-width:0}.table-designer-title h2{margin:3px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.designer-title-divider{font-weight:400;color:var(--muted);margin-inline:5px}
.table-designer-symbol{display:grid;place-items:center;flex:none;width:34px;height:34px;border:1px solid var(--border);border-radius:4px;background:var(--panel);color:var(--accent)}
.table-designer-symbol>.ui-icon{width:22px;height:22px}
.designer-access{display:inline-flex;gap:5px;align-items:center;font-size:11px;color:var(--muted);white-space:nowrap;flex:none}
.designer-access>.ui-icon{width:13px;height:13px}.designer-access.is-writable{color:var(--accent)}.designer-close{flex:none}
.table-alter-designer .object-designer-tabs{flex-wrap:nowrap;gap:2px;padding-inline:10px;min-height:40px;overflow-x:auto}
.table-alter-designer .object-designer-tabs>button{display:inline-flex;align-items:center;gap:6px;flex:none;padding:9px 10px}
.object-designer-tabs .ui-icon{width:15px;height:15px;color:var(--muted)}.object-designer-tabs .active .ui-icon{color:var(--accent)}
.object-designer-tabs :deep(.designer-refresh){border:1px solid transparent;border-radius:3px;min-height:29px;padding:5px 7px}
.designer-tab-count,.designer-plan-count{font-size:10px;line-height:17px;min-width:18px;text-align:center;padding-inline:3px;border:1px solid var(--border-soft);border-radius:3px;background:var(--panel);color:var(--muted);font-variant-numeric:tabular-nums}
.designer-tab-dirty{color:var(--accent);font-size:14px;line-height:12px}
.designer-column-toolbar{min-height:32px;flex:none;gap:6px;min-width:0}
.designer-column-toolbar>.ui-tool-group{gap:3px;flex-wrap:wrap;min-width:0}
.designer-field-total{color:var(--muted);font-size:11px;white-space:nowrap;font-variant-numeric:tabular-nums}
.designer-field-locator{display:flex;align-items:center;gap:10px;min-height:36px;flex:none;min-width:0}
.designer-selected-field{display:inline-flex;align-items:center;gap:7px;min-width:0;font-size:12px;max-width:45%;overflow:hidden;white-space:nowrap}
.designer-selected-field>.ui-icon{width:15px;height:15px;color:var(--accent);flex:none}
.designer-selected-field strong{font-weight:500;overflow:hidden;text-overflow:ellipsis;min-width:0}
.designer-selected-field code{font:10px ui-monospace,monospace;color:var(--muted);overflow:hidden;text-overflow:ellipsis;max-width:150px;flex:none}
.designer-field-find{display:flex;align-items:center;gap:3px;min-width:0;max-width:100%}
.designer-field-search{display:flex;align-items:center;gap:5px;min-width:0;width:210px;padding-inline:7px 2px;border:1px solid var(--border);border-radius:3px;background:var(--input)}
.designer-field-search>.ui-icon{width:14px;height:14px;color:var(--muted);flex:none}
.designer-field-search:focus-within{border-color:var(--accent);outline:1px solid var(--accent)}
.designer-field-search input{width:100%;min-width:0;outline:0;border:0;border-radius:0;background:transparent;font-size:12px;min-height:28px;padding:4px 2px}
.designer-field-search :deep(.ui-tool-button){width:24px;min-height:24px;padding:3px}
.field-find-count{font-size:11px;white-space:nowrap;min-width:40px;text-align:center;color:var(--muted);font-variant-numeric:tabular-nums}
.field-find-shortcut{padding-inline:5px;color:var(--muted);font:10px ui-monospace,monospace;white-space:nowrap}
.field-find-empty{margin:0;padding:6px 9px;border:1px solid var(--border-soft);font-size:12px;color:var(--muted);background:var(--panel-raised)}
.table-alter-designer .designer-fields-grid{min-height:135px;max-height:340px;flex:1;background:var(--panel);scrollbar-gutter:stable}
.designer-fields-grid table{min-width:830px;border-collapse:separate;border-spacing:0}
.designer-fields-grid th{height:32px;padding:6px 8px;vertical-align:middle;font-weight:500;background:var(--header-bg)}
.designer-fields-grid td{padding:8px;border-inline-end:1px solid var(--border-soft);vertical-align:middle;max-width:280px;background:var(--field-row-bg,var(--panel))}
.designer-fields-grid tr.selected{--field-row-bg:var(--selected)}
.designer-fields-grid tr.is-match:not(.selected){--field-row-bg:color-mix(in srgb,var(--accent) 5%,var(--panel))}
.designer-fields-grid tr:focus-visible{outline:0}.designer-fields-grid tr:focus-visible>.field-ordinal{box-shadow:inset 3px 0 var(--accent);color:var(--accent)}
.designer-fields-grid .field-ordinal{position:sticky;inset-inline-start:0;width:34px;min-width:34px;padding-inline:5px;text-align:center;color:var(--muted);font:11px ui-monospace,monospace;z-index:1}
.designer-fields-grid .field-name{position:sticky;inset-inline-start:34px;min-width:165px;width:190px;z-index:1}
.designer-fields-grid th.field-ordinal,.designer-fields-grid th.field-name{z-index:3}
.designer-fields-grid .field-name>div{display:flex;align-items:center;gap:6px}
.designer-fields-grid .field-name strong{font-weight:500;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.designer-fields-grid .ui-icon{width:14px;height:14px;color:var(--accent)}
.designer-fields-grid code{font:11px/1.5 ui-monospace,monospace;white-space:nowrap}
.designer-fields-grid .is-pending-drop .field-name strong{text-decoration:line-through;color:var(--danger)}
.field-plan-badge{font-size:10px;line-height:16px;padding:1px 4px;border:1px solid var(--border-soft);border-radius:3px;background:var(--panel-raised);color:var(--accent);white-space:nowrap;flex:none}
.table-alter-designer .designer-field-editor{padding:0;gap:0;flex:none}
.field-editor-heading{display:flex;align-items:center;gap:7px;padding:9px 11px;min-height:38px;background:var(--header-bg);border-bottom:1px solid var(--border-soft);font-size:12px}
.field-editor-heading>.ui-icon{width:15px;height:15px;color:var(--accent)}
.field-editor-target{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.designer-field-editor>.field{margin:10px 12px}
.designer-field-editor :deep(.design-property-grid){border:0;background:transparent;padding:10px 12px}
.designer-field-editor :deep(.advanced-column-fields){border-top:1px solid var(--border-soft)}
.field-editor-actions{padding:8px 12px;border-top:1px solid var(--border-soft);background:var(--toolbar-bg)}
.index-rename-form{padding:9px 11px;border:1px solid var(--border);background:var(--panel-raised);min-width:0}
.index-rename-form>.ui-icon{width:15px;height:15px;color:var(--accent)}
.index-rename-origin{font:11px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.index-rename-form .inline-field{min-width:0;flex-wrap:wrap}.index-rename-form input{min-width:0;max-width:100%}
.designer-ddl-toolbar{flex:none;min-height:32px}.designer-ddl-toolbar>.ui-icon{width:16px;height:16px;color:var(--accent)}
.table-alter-designer .design-ddl{white-space:pre;line-height:1.7;padding:14px;min-height:150px}
.table-alter-designer .design-queue{padding:0;gap:0;max-height:185px;background:var(--panel-raised)}
.design-queue>.design-toolbar{position:sticky;top:0;z-index:1;padding:6px 10px;background:var(--header-bg);border-bottom:1px solid var(--border-soft);gap:6px;min-height:38px}
.design-queue>.design-toolbar>.ui-icon{width:15px;height:15px;color:var(--muted)}
.design-queue>.design-toolbar strong{font-size:12px;margin:0}
.table-alter-designer .design-queue-item{margin-inline:10px;padding:4px 0;gap:7px;min-height:32px;background:transparent}
.design-queue-item>.ui-icon{width:14px;height:14px;color:var(--muted)}
.design-queue-number{width:18px;text-align:center;color:var(--muted);font:10px ui-monospace,monospace;flex:none}
.design-queue-item :deep(.ui-tool-button){width:25px;min-height:25px;padding:4px}
.designer-empty-plan{padding:11px 12px;margin:0;font-size:11px;color:var(--muted)}
.table-alter-designer .designer-pending-input{padding:7px 13px;margin:0;border-top:1px solid var(--border);background:color-mix(in srgb,var(--accent) 6%,var(--panel));flex:none;font-size:11px}
.designer-pending-input>.ui-icon{width:15px;height:15px;color:var(--accent)}
.dialog-footer .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none}.dialog-footer .btn>.ui-icon{width:15px;height:15px}
@container alter-designer (max-width:950px){
 .designer-access{display:none}
 .table-alter-designer .object-designer-tabs>button{padding-inline:8px;gap:5px}
 .designer-column-toolbar :deep(.ui-tool-button:nth-child(n+3) .ui-tool-label){display:none}
 .designer-column-toolbar :deep(.ui-tool-button:nth-child(n+3)){width:30px;padding-inline:5px}
 .designer-selected-field code{display:none}
 .table-alter-designer .object-designer-body{padding:10px;gap:8px}
 .table-alter-designer .designer-pending-input{gap:4px;padding:6px 10px}
 .designer-pending-input>span:not(.toolbar-spacer){flex-basis:calc(100% - 25px)}
 .table-alter-designer .design-bottom-note{flex-basis:100%}
 .table-alter-designer .dialog-footer{flex-wrap:wrap}
}
@container alter-designer (max-width:620px){
 .table-designer-symbol,.field-find-shortcut{display:none}
 .designer-field-locator{flex-wrap:wrap;gap:5px}.designer-selected-field{max-width:100%}
 .designer-field-search{width:170px}.designer-field-find{margin-inline-start:auto}
 .index-rename-form .inline-field{flex-basis:100%}
 .table-alter-designer :deep(.design-property-grid){grid-template-columns:1fr}
}
</style>
