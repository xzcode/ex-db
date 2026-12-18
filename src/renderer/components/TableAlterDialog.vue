<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import {computed,onMounted,ref} from 'vue'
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
function startRenameIndex(i:ExistingIndex){indexRename.value={name:i.name,next:i.name}}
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
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v))
const editorInitial=ref(''),formInitial=ref<Record<string,string>>({})
const editorState=()=>JSON.stringify({column:column.value,nextName:nextName.value,after:after.value})
const formState=()=>({primary:JSON.stringify(primary.value),index:JSON.stringify(index.value),foreign:JSON.stringify(foreign.value),check:JSON.stringify(check.value),options:JSON.stringify({engine:engine.value,charset:charset.value,collation:collation.value,comment:comment.value,changeComment:changeComment.value,rowFormat:rowFormat.value,autoStart:autoStart.value}),sqlite:JSON.stringify(strict.value),clickhouse:JSON.stringify({options:chOptions.value,removeTtl:removeTtl.value})})
const editorDirty=computed(()=>mode.value!=='none'&&editorState()!==editorInitial.value)
const pendingEditors=computed(()=>!!indexRename.value&&indexRename.value.next!==indexRename.value.name||editorDirty.value||Object.entries(formState()).some(([key,value])=>formInitial.value[key]!==undefined&&value!==formInitial.value[key]))
function cancelField(){if(editorDirty.value&&!window.confirm(t('放弃尚未加入修改计划的字段输入？')))return false;mode.value='none';return true}
function selectColumn(name:string){if(selected.value===name)return;if(cancelField())selected.value=name}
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
 if(!cancelField())return
 validation.value=''
 if(action==='add'){column.value=newTableColumn(kind.value);mode.value='add';editorInitial.value=editorState();return}
 const c=selectedColumn.value;if(!c)return
 if(action==='rename'){nextName.value=c.name;mode.value='rename'}
 else if(action==='move'){after.value=fieldNames.value[fieldNames.value.indexOf(c.name)-1]||'';mode.value='move'}
 else if(c.draft){column.value=clone(c.draft);mode.value='modify'}
 editorInitial.value=editorState()
}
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
onMounted(load)
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section v-designer-dialog class="dialog object-designer-dialog" role="dialog" aria-modal="true" :aria-label="t('设计表')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('设计表')}} — {{entity}}</h2></div><DesignerWindowControls/><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="object-designer-tabs"><button v-for="item in tabs" :key="item.key" :class="{active:tab===item.key}" :disabled="foreignLoading||partitionLoading" @click="selectTab(item.key)">{{t(item.label)}}</button><span class="toolbar-spacer"/><button :disabled="busy||foreignLoading||partitionLoading" @click="load">{{t('刷新结构')}}</button></div>
  <div class="object-designer-body">
   <p v-if="error||validation||plan.error" class="inline-message error" role="alert">{{localize(error||validation||plan.error)}}</p>
   <p v-if="snapshot&&!snapshot.writable" class="helper">{{t('当前对象仅支持查看原始结构。')}}</p>
   <div v-if="!writable&&snapshot?.writable" class="design-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('解锁此会话')}}</button></div>
   <template v-if="snapshot">
    <template v-if="tab==='fields'">
     <div class="design-toolbar"><button class="btn secondary small" :disabled="!enabled" @click="begin('add')">＋ {{t('添加字段')}}</button><button class="btn secondary small" :disabled="!enabled||!selectedColumn||selectedColumn.protected" @click="begin('rename')">{{t('重命名字段')}}</button><button class="btn secondary small" :disabled="!enabled||sqlite&&!canRebuild||!selectedColumn?.draft||selectedColumn.protected" @click="begin('modify')">{{t('修改字段')}}</button><button v-if="mysql||sqlite" class="btn secondary small" :disabled="!enabled||!canMove" @click="begin('move')">{{t('调整字段顺序')}}</button><button class="btn danger-text small" :disabled="!enabled||!selectedColumn||selectedColumn.key||selectedColumn.protected" @click="stage({kind:'drop-column',name:selected})">{{t('删除字段')}}</button><button v-if="kind==='clickhouse'" class="btn secondary small" :disabled="!enabled||!selectedColumn||!['DEFAULT','MATERIALIZED'].includes(selectedColumn.extra||'')||!!changes.length" @click="stage({kind:'materialize-column',name:selected})">{{t('物化字段')}}</button></div>
     <div class="design-record-grid"><table><thead><tr><th>{{t('字段名称')}}</th><th>{{t('字段类型')}}</th><th>NULL</th><th>{{t(kind==='clickhouse'?'排序键':'主键')}}</th><th>{{t('默认值')}}</th><th>{{t('注释')}}</th><th>{{t('其他属性')}}</th></tr></thead><tbody><tr v-for="c in snapshot.columns" :key="c.name" :class="{selected:selected===c.name}" @click="selectColumn(c.name)" @dblclick="selected===c.name&&begin('modify')" @keydown.enter.prevent="selectColumn(c.name);selected===c.name&&begin('modify')" @keydown.space.prevent="selectColumn(c.name)" tabindex="0" :aria-selected="selected===c.name"><td>{{c.name}}</td><td>{{c.type}}</td><td>{{c.nullable?'✓':'—'}}</td><td>{{c.key?'◆':'—'}}</td><td>{{c.defaultExpression??'—'}}</td><td>{{c.comment}}</td><td>{{[c.extra,c.collation].filter(Boolean).join(' · ')}}</td></tr></tbody></table></div>
     <p v-if="sqlite" class="helper">{{canRebuild?t('SQLite 高级结构修改采用事务重建，保留并校验原有数据、索引和触发器。'):localize('OBJECT_DESIGN: '+(snapshot.sqliteRebuild?.reason||'SQLite 表重建需要普通、可完整读取的结构'))}}</p>
     <div v-if="mode!=='none'" class="design-form-panel">
      <label v-if="mode==='rename'" class="field">{{t('新字段名称')}}<input v-model="nextName" :disabled="busy"/></label>
      <label v-else-if="mode==='move'" class="field">{{t('字段位置')}}<select v-model="after" :aria-label="t('字段位置')" :disabled="busy"><option value="">{{t('第一列')}}</option><option v-for="n in fieldNames.filter(n=>n!==selected)" :key="n" :value="n">{{t('位于字段之后')}} · {{n}}</option></select></label>
      <DesignColumnFields v-else v-model="column" :kind="kind" :options="options" :disabled="busy" :fixed-name="mode==='modify'" fixed-key/>
      <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stageField">{{t('加入修改计划')}}</button><button class="btn secondary" @click="cancelField">{{t('取消')}}</button></div>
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
     <div v-if="indexRename" class="design-toolbar index-rename-form"><label class="inline-field">{{t('索引新名称')}}<input v-model="indexRename.next" :aria-label="t('索引新名称')" :disabled="!enabled" maxlength="64"/></label><button class="btn secondary small" :disabled="!enabled||!indexRename.next||indexRename.next===indexRename.name" @click="stageRenameIndex">{{t('加入修改计划')}}</button><button class="btn secondary small" @click="indexRename=undefined">{{t('取消')}}</button></div>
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
    <template v-else-if="tab==='preview'||tab==='ddl'"><div class="design-toolbar"><button class="btn secondary small" :disabled="!((tab==='preview'?previewText:originalDdl))" @click="copyDdl(tab==='preview'?previewText:originalDdl)">{{t('复制 DDL')}}</button><button class="btn secondary small" :disabled="!((tab==='preview'?previewText:originalDdl))" @click="exportDdl(tab==='preview'?previewText:originalDdl)">{{t('导出 SQL')}}</button></div><pre class="design-ddl">{{tab==='preview'?previewText||t('尚未添加结构修改。'):originalDdl}}</pre><p v-if="tab==='preview'&&plan.error" class="inline-message error">{{localize(plan.error)}}</p></template>
    <div class="design-queue"><div class="design-toolbar"><strong>{{t('待保存的修改')}} · {{changes.length}}</strong><button class="btn secondary small" :disabled="busy||!changes.length" @click="changes=[];validation=''">{{t('清空')}}</button><button class="btn secondary small" :disabled="!changes.length" @click="tab='preview'">{{t('SQL 预览')}}</button></div><div class="design-queue-item" v-for="(change,i) in changes" :key="i"><span :class="{ 'danger-text':change.kind.startsWith('drop-') }">{{summary(change)}}</span><button class="ghost-icon" :disabled="busy" :aria-label="t('移除')" @click="changes.splice(i,1)">×</button></div></div>
   </template>
  </div>
  <div v-if="pendingEditors" class="design-toolbar designer-pending-input"><span>{{t('仍有未加入修改计划的输入。')}}</span><button class="btn secondary small" :disabled="busy" @click="resetEditors">{{t('放弃未加入计划的输入')}}</button></div>
  <footer class="dialog-footer"><span class="design-bottom-note">{{t('保存前重新校验原始结构；服务器 DDL 可能立即提交，删除字段将删除数据。')}}</span><button class="btn secondary" :disabled="busy" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="!enabled||!writable||!plan.sql.length||pendingEditors" @click="save">{{t('保存结构')}}</button></footer>
 </section></div></Teleport>
</template>
