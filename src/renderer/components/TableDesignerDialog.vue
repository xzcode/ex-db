<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {computed,nextTick,onMounted,ref,shallowRef} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo} from '../../shared/types'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
import {isMysqlFamily} from '../../shared/relational-capabilities'
import {integerType,newTableColumn,supportsTableDesigner,tableTypes,typeParameters,type TableDraft,type TableColumnDraft,type TableKind} from '../../shared/table-designer'
import {createDesignStatements,type ExtendedTableDraft,type DesignIndex,type DesignForeignKey,type DesignCheck} from '../../shared/object-design'
import {clickHouseEngines,type ClickHouseDesignOptions} from '../../shared/clickhouse-design'
import ClickHouseDesignFields from './ClickHouseDesignFields.vue'
import DesignAdvancedColumnFields from './DesignAdvancedColumnFields.vue'
import DesignIndexFields from './DesignIndexFields.vue'
import DesignCheckFields from './DesignCheckFields.vue'
import DesignForeignFields from './DesignForeignFields.vue'
import DatabaseEncodingFields from './DatabaseEncodingFields.vue'
import MysqlPartitionFields from './MysqlPartitionFields.vue'
import {resetColumnType,setColumnNullable,type MysqlPartitionDraft,type MysqlTableOptions} from '../../shared/mysql-designer-options'
const props=defineProps<{session:SessionInfo;database:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string]}>()
const kind=computed<TableKind>(()=>supportsTableDesigner(props.session.kind)?props.session.kind:'mysql')
const sqlFamily=computed(()=>isMysqlFamily(kind.value))
const clickHouse=computed(()=>kind.value==='clickhouse')
const sqlite=computed(()=>kind.value==='sqlite')
const name=ref(''),engine=ref(clickHouse.value?'MergeTree':''),charset=ref(''),collation=ref(''),comment=ref('')
const mysqlPartition=ref<MysqlPartitionDraft>(),rowFormat=ref<NonNullable<MysqlTableOptions['rowFormat']>|''>(''),autoStart=ref(''),foreignLoading=ref(false)
const columns=ref<TableColumnDraft[]>([newTableColumn(kind.value,'id',true)])
const options=ref<DatabaseCreationOptions>(),busy=ref(false),writable=ref(props.session.writable),error=ref(''),loadingOptions=ref(false)
const engines=computed(()=>clickHouse.value?clickHouseEngines:options.value?.engines||[])
const effectiveEngine=computed(()=>engine.value||options.value?.defaultEngine||'')
const version=computed(()=>options.value?.serverVersion||props.session.serverVersion)
// Editor identity follows the draft object, never its mutable row position.
const advanced=shallowRef<TableColumnDraft>(),selectedColumn=shallowRef<TableColumnDraft>()
const advancedIndex=computed(()=>advanced.value?columns.value.indexOf(advanced.value):-1)
const chOptions=ref<ClickHouseDesignOptions>({sumColumns:[]})
const fieldGrid=ref<HTMLElement>(),advancedPanel=ref<HTMLElement>(),fieldSearchInput=ref<HTMLInputElement>(),fieldSearch=ref('')
const columnIds=new WeakMap<TableColumnDraft,number>();let nextColumnId=0
function columnId(column:TableColumnDraft){let id=columnIds.get(column);if(id===undefined){id=++nextColumnId;columnIds.set(column,id)}return id}
const searchText=computed(()=>fieldSearch.value.trim().toLocaleLowerCase())
const fieldMatches=computed(()=>searchText.value?columns.value.filter(c=>c.name.toLocaleLowerCase().includes(searchText.value)):[])
const matchPosition=computed(()=>selectedColumn.value?fieldMatches.value.indexOf(selectedColumn.value)+1:0)
const tab=ref('fields'),indexes=ref<DesignIndex[]>([]),foreignKeys=ref<DesignForeignKey[]>([]),checks=ref<DesignCheck[]>([]),partitionColumns=ref<string[]>([])
const index=ref<DesignIndex>({name:'',columns:[],unique:false,...(kind.value==='clickhouse'?{method:'minmax',granularity:4}:{})})
const check=ref<DesignCheck>({name:'',column:'',operator:'>=',valueType:'number',value:'0'})
const foreign=ref<DesignForeignKey>({name:'',columns:[],parent:'',parentColumns:[],onDelete:'RESTRICT',onUpdate:'RESTRICT'})
const fieldNames=computed(()=>columns.value.map(c=>c.name).filter(Boolean))
const draft=computed<ExtendedTableDraft>(()=>({name:name.value,columns:columns.value,...(clickHouse.value?{clickhouse:chOptions.value}:{}),...(engine.value?{engine:engine.value}:{}),...(charset.value?{encoding:{charset:charset.value,...(collation.value?{collation:collation.value}:{})}}:{}),...(comment.value?{comment:comment.value}:{}),...(indexes.value.length?{indexes:indexes.value}:{}),...(foreignKeys.value.length?{foreignKeys:foreignKeys.value}:{}),...(checks.value.length?{checks:checks.value}:{}),...(partitionColumns.value.length?{partitionColumns:partitionColumns.value}:{}),...(sqlFamily.value&&mysqlPartition.value?{mysqlPartition:mysqlPartition.value}:{}),...(sqlFamily.value&&(rowFormat.value||autoStart.value)?{mysqlOptions:{...(rowFormat.value?{rowFormat:rowFormat.value}:{}),...(autoStart.value?{autoIncrementStart:autoStart.value}:{})}}:{})}))
const initialDraft=JSON.stringify(draft.value)
const initialEditors={index:JSON.stringify(index.value),foreign:JSON.stringify(foreign.value),check:JSON.stringify(check.value)}
const pendingEditors=computed(()=>JSON.stringify(index.value)!==initialEditors.index||JSON.stringify(foreign.value)!==initialEditors.foreign||JSON.stringify(check.value)!==initialEditors.check)
const pendingSections=computed(()=>[
 ...(JSON.stringify(index.value)!==initialEditors.index?[{key:'indexes',label:'索引'}]:[]),
 ...(JSON.stringify(foreign.value)!==initialEditors.foreign?[{key:'foreign',label:'外键'}]:[]),
 ...(JSON.stringify(check.value)!==initialEditors.check?[{key:'checks',label:'CHECK'}]:[]),
])
const dirty=computed(()=>JSON.stringify(draft.value)!==initialDraft||pendingEditors.value)
function close(){if(!busy.value&&!foreignLoading.value&&(!dirty.value||window.confirm(t('关闭将放弃未保存的结构修改。'))))emit('close')}
function closeKey(event:KeyboardEvent){if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing){event.preventDefault();event.stopPropagation();close()}}
function addIndex(){indexes.value.push(JSON.parse(JSON.stringify(index.value)));index.value=JSON.parse(initialEditors.index)}
function addForeign(){foreignKeys.value.push(JSON.parse(JSON.stringify(foreign.value)));foreign.value=JSON.parse(initialEditors.foreign)}
function addCheck(){checks.value.push(JSON.parse(JSON.stringify(check.value)));check.value=JSON.parse(initialEditors.check)}
function resetEditors(){index.value=JSON.parse(initialEditors.index);foreign.value=JSON.parse(initialEditors.foreign);check.value=JSON.parse(initialEditors.check)}
const preview=computed(()=>{
 try{return {sql:createDesignStatements(kind.value,props.database,draft.value,options.value).join(';\n\n'),error:''}}
 catch(e){return {sql:'',error:displayOperationError(e)}}
})
async function loadOptions(){
 if(!sqlFamily.value||busy.value)return
 busy.value=true;loadingOptions.value=true;error.value=''
 try{const result=await window.dbex.execute(props.session.id,{action:'mysql.databaseOptions'});if(!result.databaseOptions)throw Error('INVALID_DATABASE: 无法完整读取服务器创建选项');options.value=result.databaseOptions}
 catch(e){error.value=displayOperationError(e)}finally{busy.value=false;loadingOptions.value=false}
}
function addColumn(){
 if(busy.value||foreignLoading.value||columns.value.length>=500)return
 const c=newTableColumn(kind.value)
 c.type=sqlite.value?'TEXT':clickHouse.value?'String':'VARCHAR'
 c.parameters=typeParameters(kind.value,c.type)?.defaultValue||''
 columns.value.push(c)
 const added=columns.value.at(-1)!
 selectedColumn.value=added
 void nextTick(()=>focusColumn(added))
}
function setType(c:TableColumnDraft){resetColumnType(kind.value,c,typeParameters(kind.value,c.type)?.defaultValue||'')}
function setKey(c:TableColumnDraft){
 if(c.key){c.nullable=false;if(c.defaultMode==='null')c.defaultMode='none'}
 else c.autoIncrement=false
}
function setAuto(c:TableColumnDraft){
 if(c.autoIncrement){for(const other of columns.value)if(other!==c)other.autoIncrement=false;c.key=true;c.nullable=false;c.defaultMode='none';c.defaultValue='';c.onUpdate=undefined}
}
function focusColumn(column:TableColumnDraft){
 const row=fieldGrid.value?.querySelector<HTMLElement>('[data-field-id="'+columnId(column)+'"]')
 row?.scrollIntoView({block:'nearest',inline:'nearest'})
 const input=row?.querySelector<HTMLInputElement>('input:not(:disabled)')
 input?.focus({preventScroll:true})
}
function selectColumn(column:TableColumnDraft,event?:FocusEvent){
 if(event?.target instanceof HTMLButtonElement)return
 selectedColumn.value=column
 if(advanced.value)advanced.value=column
}
function toggleAdvanced(column:TableColumnDraft){
 if(busy.value||foreignLoading.value)return
 selectedColumn.value=column
 advanced.value=advanced.value===column?undefined:column
 if(advanced.value)void nextTick(()=>advancedPanel.value?.querySelector<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')?.focus({preventScroll:true}))
}
function closeAdvanced(){const column=advanced.value;advanced.value=undefined;if(column)void nextTick(()=>focusColumn(column))}
function move(index:number,offset:number){
 const next=index+offset;if(busy.value||foreignLoading.value||next<0||next>=columns.value.length)return
 const a=columns.value[index]!,focus=document.activeElement
 columns.value[index]=columns.value[next]!;columns.value[next]=a
 void nextTick(()=>{if(focus instanceof HTMLElement&&focus.isConnected&&!focus.matches(':disabled'))focus.focus({preventScroll:true});else focusColumn(selectedColumn.value||a)})
}
function removeColumn(index:number){
 if(busy.value||foreignLoading.value||columns.value.length<=1)return
 const removed=columns.value[index];if(!removed)return
 columns.value.splice(index,1)
 if(advanced.value===removed)advanced.value=undefined
 if(selectedColumn.value===removed)selectedColumn.value=columns.value[Math.min(index,columns.value.length-1)]
 const target=selectedColumn.value||columns.value[Math.min(index,columns.value.length-1)]
 if(target)void nextTick(()=>focusColumn(target))
}
function findColumn(step=1){
 if(busy.value||foreignLoading.value||!fieldMatches.value.length)return
 const matches=fieldMatches.value,current=selectedColumn.value?matches.indexOf(selectedColumn.value):-1
 const next=current<0?(step>0?0:matches.length-1):(current+step+matches.length)%matches.length
 const column=matches[next]!
 selectedColumn.value=column;if(advanced.value)advanced.value=column
 void nextTick(()=>focusColumn(column))
}
function clearSearch(){fieldSearch.value='';fieldSearchInput.value?.focus()}
function searchKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing)return
 if(event.key==='Enter'){event.preventDefault();event.stopPropagation();findColumn(event.shiftKey?-1:1)}
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();fieldSearch.value='';const column=selectedColumn.value||columns.value[0];if(column)focusColumn(column)}
}
function dialogKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.altKey)return
 const find=(event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key.toLowerCase()==='f'
 const next=event.key==='F3'&&!event.ctrlKey&&!event.metaKey
 if(!find&&!next)return
 event.preventDefault();event.stopPropagation()
 if(busy.value||foreignLoading.value)return
 tab.value='fields'
 void nextTick(()=>{if(find||!searchText.value){fieldSearchInput.value?.focus();fieldSearchInput.value?.select()}else findColumn(event.shiftKey?-1:1)})
}
async function unlock(){if(busy.value)return;busy.value=true;error.value='';try{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
async function submit(){
 if(busy.value||foreignLoading.value||!writable.value||props.session.transaction||!preview.value.sql||pendingEditors.value)return
 const definition=JSON.parse(JSON.stringify(draft.value)) as ExtendedTableDraft
 busy.value=true;error.value=''
 try{
  await window.dbex.execute(props.session.id,clickHouse.value?{action:'clickhouse.createTable',database:props.database,definition,confirmed:true}:{action:'mysql.createTable',database:props.database,definition,confirmed:true})
  emit('created',definition.name)
 }catch(e){error.value=displayOperationError(e)}finally{busy.value=false}
}
async function copyPreview(){try{if(preview.value.sql)await window.dbex.copyText(preview.value.sql+';')}catch(e){error.value=displayOperationError(e)}}
async function exportPreview(){try{if(preview.value.sql)await window.dbex.exportFile('create-table.sql',preview.value.sql+';\n','text')}catch(e){error.value=displayOperationError(e)}}
onMounted(()=>{if(sqlFamily.value)void loadOptions()})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown="closeKey"><section v-designer-dialog class="dialog table-designer" role="dialog" aria-modal="true" :aria-label="t('新建表')" @keydown="dialogKey">
  <header class="dialog-header"><div class="table-designer-title"><span class="table-designer-symbol"><UiIcon name="table"/></span><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('新建表')}}</h2></div></div><span class="designer-access" :class="{'is-writable':writable}"><UiIcon :name="writable?'unlock':'lock'"/>{{t(writable?'写入已启用':'只读会话')}}</span><UiToolButton v-if="!writable" icon="unlock" :label="t('解锁此会话')" :disabled="busy||foreignLoading" @click="unlock"/><DesignerWindowControls/><UiToolButton class="designer-close" icon="close" :label="t('关闭')" compact :disabled="busy||foreignLoading" @click="close"/></header>
  <div class="table-name-bar"><label class="field"><UiIcon name="table"/><span>{{t('表名称')}}</span><input v-model="name" :aria-label="t('表名称')" :disabled="busy" :maxlength="sqlFamily?64:200" autofocus/></label><span class="table-definition-count">{{columns.length}} {{t('个字段')}}</span></div>
  <div class="object-designer-tabs"><button v-for="item in [{key:'fields',label:'字段',icon:'columns',count:columns.length},{key:'indexes',label:'索引',icon:'key',count:indexes.length},...(!clickHouse?[{key:'foreign',label:'外键',icon:'link',count:foreignKeys.length}]:[]),{key:'checks',label:'CHECK',icon:'check',count:checks.length},{key:'options',label:'表选项',icon:'settings',count:undefined},...(sqlFamily?[{key:'partitions',label:'分区',icon:'grid',count:undefined}]:[]),{key:'preview',label:'SQL 预览',icon:'code',count:undefined}]" :key="item.key" :aria-label="t(item.label)" :class="{active:tab===item.key}" :disabled="foreignLoading" @click="tab=item.key"><UiIcon :name="item.icon"/><span>{{t(item.label)}}</span><span v-if="item.count" class="designer-tab-count" aria-hidden="true">{{item.count}}</span><span v-if="pendingSections.some(section=>section.key===item.key)" class="designer-tab-dirty" :title="t('索引或约束仍有未添加的输入。')" aria-hidden="true">•</span></button></div>
  <div class="table-designer-body">
   <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p>
   <div class="table-create-options" v-if="tab==='options'">
    <label v-if="!sqlite" class="field">{{t('存储引擎')}}<select v-model="engine" :aria-label="t('存储引擎')" :disabled="busy||(sqlFamily&&!options)"><option v-if="sqlFamily" value="">{{t('服务器默认值')}}</option><option v-for="v in engines" :key="v" :value="v">{{v}}</option></select></label>
    <DatabaseEncodingFields v-if="sqlFamily" v-model:charset="charset" v-model:collation="collation" :options="options" :loading="loadingOptions" :disabled="busy" inherit/>
    <template v-if="sqlFamily"><label class="field">{{t('行格式')}}<select v-model="rowFormat" :aria-label="t('行格式')" :disabled="busy||effectiveEngine.toUpperCase()!=='INNODB'"><option value="">{{t('服务器默认值')}}</option><option v-for="v in ['DEFAULT','DYNAMIC','COMPACT','REDUNDANT','COMPRESSED']" :key="v">{{v}}</option></select></label><label class="field">{{t('自增起始值')}}<input v-model="autoStart" :aria-label="t('自增起始值')" :disabled="busy||!columns.some(c=>c.autoIncrement)" inputmode="numeric" maxlength="20" :placeholder="t('服务器默认值')"/></label></template>
    <label v-if="!sqlite" class="field table-comment">{{t('表注释')}}<input v-model="comment" :aria-label="t('表注释')" maxlength="2048" :disabled="busy"/></label>
   </div>
   <p v-if="tab==='options'&&sqlFamily&&!options&&!loadingOptions" class="helper">{{t('无法读取创建选项时可以使用服务器默认值。')}} <button class="btn secondary small" :disabled="busy" @click="loadOptions">{{t('刷新')}}</button></p>
   <template v-if="tab==='fields'"><div class="table-designer-toolbar" role="toolbar" :aria-label="t('字段')"><UiToolButton icon="add" :label="t('添加字段')" :disabled="busy||columns.length>=500" @click="addColumn"/><span class="toolbar-spacer"/><div class="designer-field-find"><label class="designer-field-search"><UiIcon name="search"/><input ref="fieldSearchInput" v-model="fieldSearch" :aria-label="t('查找字段')" :placeholder="t('查找字段')" :disabled="busy||foreignLoading" maxlength="200" @keydown="searchKey"/><UiToolButton v-if="fieldSearch" icon="close" :label="t('清除搜索')" compact @click="clearSearch"/></label><span v-if="searchText" class="field-find-count" role="status" :title="!fieldMatches.length?t('没有匹配的字段'):t('查找字段')">{{matchPosition}} / {{fieldMatches.length}}</span><kbd v-else class="field-find-shortcut">Ctrl/⌘ F</kbd><UiToolButton icon="chevron-up" :label="t('上一个匹配')" compact :disabled="busy||!fieldMatches.length" @click="findColumn(-1)"/><UiToolButton icon="chevron-down" :label="t('下一个匹配')" compact :disabled="busy||!fieldMatches.length" @click="findColumn(1)"/></div></div>
   <p v-if="searchText&&!fieldMatches.length" class="field-find-empty" role="status">{{t('没有匹配的字段')}}</p>
   <div ref="fieldGrid" class="table-designer-grid"><table><thead><tr><th class="field-ordinal">#</th><th class="field-name">{{t('字段名称')}}</th><th>{{t('字段类型')}}</th><th>{{t('长度 / 精度')}}</th><th>{{t(clickHouse?'排序键':'主键')}}</th><th>NULL</th><th v-if="!clickHouse">{{t('自增')}}</th><th v-if="sqlFamily">UNSIGNED</th><th>{{t('默认值')}}</th><th v-if="!sqlite">{{t('注释')}}</th><th class="field-actions">{{t('操作')}}</th></tr></thead><tbody>
    <tr v-for="(column,i) in columns" :key="columnId(column)" :data-field-id="columnId(column)" :class="{selected:selectedColumn===column,'is-match':fieldMatches.includes(column)}" @focusin="selectColumn(column,$event)">
     <td class="field-ordinal"><span>{{i+1}}</span></td>
     <td class="field-name"><input v-model="column.name" :aria-label="t('字段名称')+' '+(i+1)" maxlength="200" :disabled="busy"/></td>
     <td><select v-model="column.type" :aria-label="t('字段类型')+' '+(i+1)" :disabled="busy" @change="setType(column)"><option v-for="type in tableTypes(kind)" :key="type" :value="type">{{type}}</option></select></td>
     <td><input v-model="column.parameters" :aria-label="t('长度 / 精度')+' '+(i+1)" :placeholder="typeParameters(kind,column.type)?.placeholder||'—'" :disabled="busy||!typeParameters(kind,column.type)" maxlength="512"/></td>
     <td class="table-check"><input v-model="column.key" type="checkbox" :aria-label="t(clickHouse?'排序键':'主键')+' '+(i+1)" :disabled="busy||!!column.generatedMode&&column.generatedMode!=='none'" @change="setKey(column)"/></td>
     <td class="table-check"><input v-model="column.nullable" type="checkbox" @change="setColumnNullable(column)" :aria-label="t('允许 NULL')+' '+(i+1)" :disabled="busy||column.key||kind==='mariadb'&&!!column.generatedMode&&column.generatedMode!=='none'"/></td>
     <td v-if="!clickHouse" class="table-check"><input v-model="column.autoIncrement" type="checkbox" :aria-label="t('自增')+' '+(i+1)" :disabled="busy||!integerType(kind,column.type)||!!column.generatedMode&&column.generatedMode!=='none'" @change="setAuto(column)"/></td>
     <td v-if="sqlFamily" class="table-check"><input v-model="column.unsigned" type="checkbox" :aria-label="'UNSIGNED '+(i+1)" :disabled="busy||(!integerType(kind,column.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(column.type))"/></td>
     <td><div class="default-cell"><select v-model="column.defaultMode" :aria-label="t('默认值类型')+' '+(i+1)" :disabled="busy||column.autoIncrement||!!column.generatedMode&&column.generatedMode!=='none'"><option value="none">{{t('未指定')}}</option><option value="null" :disabled="!column.nullable">NULL</option><option value="literal">{{t('指定值')}}</option><option value="current-timestamp" :disabled="sqlFamily&&!['DATETIME','TIMESTAMP'].includes(column.type)||clickHouse&&!['DateTime','DateTime64'].includes(column.type)">CURRENT_TIMESTAMP</option><option value="expression">{{t('表达式')}}</option></select><input v-if="column.defaultMode==='literal'||column.defaultMode==='expression'" v-model="column.defaultValue" :aria-label="t('默认值')+' '+(i+1)" :disabled="busy" maxlength="4096"/></div></td>
     <td v-if="!sqlite"><input v-model="column.comment" :aria-label="t('注释')+' '+(i+1)" :disabled="busy" maxlength="1024"/></td>
     <td class="field-actions"><div class="table-row-actions"><UiToolButton icon="more" :label="t('高级字段属性')+' '+(i+1)" compact :active="advanced===column" :disabled="busy" @click="toggleAdvanced(column)"/><UiToolButton icon="chevron-up" :label="t('上移字段')+' '+(i+1)" compact :disabled="busy||i===0" @click="move(i,-1)"/><UiToolButton icon="chevron-down" :label="t('下移字段')+' '+(i+1)" compact :disabled="busy||i===columns.length-1" @click="move(i,1)"/><UiToolButton icon="close" :label="t('移除字段')+' '+(i+1)" compact :disabled="busy||columns.length===1" @click="removeColumn(i)"/></div></td>
    </tr>
   </tbody></table></div>
   <div v-if="advancedIndex>=0&&columns[advancedIndex]" ref="advancedPanel" class="design-form-panel advanced-form-panel"><div class="advanced-panel-heading"><UiIcon name="settings"/><strong>{{t('高级字段属性')}} · {{columns[advancedIndex]!.name}}</strong><span class="column-type-badge">{{columns[advancedIndex]!.type}}</span><span class="toolbar-spacer"/><UiToolButton icon="close" :label="t('关闭')+' · '+t('高级字段属性')" compact @click="closeAdvanced"/></div><DesignAdvancedColumnFields :key="columnId(columns[advancedIndex]!)" v-model="columns[advancedIndex]!" :kind="kind" :options="options" :disabled="busy"/></div>
   <p v-if="clickHouse" class="helper">{{t('ClickHouse 排序键不保证唯一性；未选排序键时使用 ORDER BY tuple()。')}}</p>
   </template>
   <template v-else-if="tab==='indexes'">
    <div class="design-record-grid"><table><thead><tr><th>{{t('索引名称')}}</th><th>{{t('索引字段')}}</th><th>{{t('类型')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(i,n) in indexes" :key="n"><td>{{i.name}}</td><td>{{i.columns.map(c=>c.name+(c.prefix?'('+c.prefix+')':'')+' '+c.direction).join(', ')}}</td><td>{{i.method||i.nativeType|| (i.unique?'UNIQUE':'INDEX')}}</td><td><button class="btn danger-text small" :disabled="busy" @click="indexes.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div>
    <DesignIndexFields v-model="index" :kind="kind" :fields="fieldNames" :engine="effectiveEngine" :version="version" :disabled="busy"/><div class="design-toolbar"><button class="btn secondary" :disabled="busy||!index.name||!index.columns.length" @click="addIndex">{{t('添加索引')}}</button></div>
   </template>
   <template v-else-if="tab==='foreign'">
    <div class="design-record-grid"><table><thead><tr><th>{{t('外键名称')}}</th><th>{{t('引用表')}}</th><th>{{t('字段映射')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(f,n) in foreignKeys" :key="n"><td>{{f.name}}</td><td>{{f.parentDatabase?f.parentDatabase+'.':''}}{{f.parent}}</td><td>{{f.columns.join(', ')}} → {{f.parentColumns.join(', ')}}</td><td><button class="btn danger-text small" :disabled="busy" @click="foreignKeys.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div>
    <DesignForeignFields v-model="foreign" :fields="fieldNames" :kind="kind" :session="session" :database="database" :disabled="busy" @loading="foreignLoading=$event"/><div class="design-toolbar"><button class="btn secondary"  :disabled="busy||foreignLoading||!foreign.name||!foreign.parent||!foreign.columns.length" @click="addForeign">{{t('添加外键')}}</button></div>
   </template>
   <template v-else-if="tab==='checks'"><div class="design-record-grid"><table><thead><tr><th>{{t('约束名称')}}</th><th>{{t('定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(c,n) in checks" :key="n"><td>{{c.name}}</td><td>{{c.expression||(c.column+' '+c.operator+' '+c.value)}}</td><td><button class="btn danger-text small" :disabled="busy" @click="checks.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div><DesignCheckFields v-model="check" :fields="fieldNames" :disabled="busy"/><div class="design-toolbar"><button class="btn secondary" :disabled="busy||!check.name||(!check.column&&!check.expression)" @click="addCheck">{{t('新建 CHECK')}}</button></div></template>
   <template v-else-if="tab==='options'&&clickHouse"><ClickHouseDesignFields v-model="chOptions" :engine="engine" :fields="fieldNames" :disabled="busy"/><div class="design-property-grid"><strong>{{t('分区键')}}</strong><div class="design-checks"><label v-for="f in fieldNames" :key="f"><input v-model="partitionColumns" :value="f" type="checkbox" :disabled="busy"/>{{f}}</label></div></div></template>
   <MysqlPartitionFields v-if="tab==='partitions'&&sqlFamily" v-model="mysqlPartition" :fields="columns" :engine="effectiveEngine" :disabled="busy"/>
   <div v-if="tab==='preview'" class="table-create-preview"><div class="design-toolbar"><UiIcon name="code"/><strong>{{t('DDL 预览')}}</strong><span class="toolbar-spacer"/><UiToolButton icon="copy" :label="t('复制 DDL')" :disabled="busy||!preview.sql" @click="copyPreview"/><UiToolButton icon="export" :label="t('导出 SQL')" :disabled="busy||!preview.sql" @click="exportPreview"/></div><pre v-if="preview.sql">{{preview.sql}};</pre><p v-else class="muted-text">{{name.trim()?localize(preview.error):t('输入表名并设置字段后预览 DDL。')}}</p></div>
  </div>
  <p v-if="name.trim()&&!preview.sql&&tab!=='preview'" class="helper" style="margin:0 16px 8px">{{localize(preview.error)}}</p>
  <div v-if="pendingEditors" class="design-toolbar designer-pending-input"><UiIcon name="edit"/><span>{{t('索引或约束仍有未添加的输入。')}}</span><UiToolButton v-for="section in pendingSections" :key="section.key" icon="locate" :label="t(section.label)" :disabled="busy||foreignLoading" @click="tab=section.key"/><span class="toolbar-spacer"/><UiToolButton icon="undo" :label="t('清空未添加的输入')" :disabled="busy||foreignLoading" @click="resetEditors"/></div>
  <footer class="dialog-footer"><span class="designer-definition-summary"><UiIcon name="columns"/><strong>{{columns.length}}</strong> {{t('个字段')}}<span v-if="selectedColumn?.name" class="designer-selected-field"> · {{selectedColumn.name}}</span></span><button class="btn secondary" :disabled="busy||foreignLoading" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="busy||foreignLoading||!writable||session.transaction||!preview.sql||pendingEditors" @click="submit"><UiIcon name="check"/>{{t('创建表')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.table-designer{width:min(1260px,calc(100vw - 32px));height:min(810px,calc(100vh - 32px));max-width:none;display:flex;flex-direction:column;container:create-designer / inline-size}
.table-designer .table-designer-body{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.table-designer-title{display:flex;align-items:center;gap:11px;min-width:0}
.table-designer-title>div{min-width:0}.table-designer-title h2{margin:3px 0 0}
.table-designer-symbol{display:grid;place-items:center;flex:none;width:34px;height:34px;border:1px solid var(--border);border-radius:4px;background:var(--panel);color:var(--accent)}
.table-designer-symbol>.ui-icon{width:22px;height:22px}
.designer-access{display:inline-flex;gap:5px;align-items:center;font-size:11px;color:var(--muted);white-space:nowrap;flex:none}
.designer-access>.ui-icon{width:13px;height:13px}.designer-access.is-writable{color:var(--accent)}
.designer-close{flex:none}
.table-designer .object-designer-tabs{flex-wrap:nowrap;padding-inline:10px;min-height:40px;overflow-x:auto}
.table-designer .object-designer-tabs>button{display:inline-flex;align-items:center;gap:6px;flex:none;padding:9px 11px}
.object-designer-tabs .ui-icon{width:15px;height:15px;color:var(--muted)}.object-designer-tabs .active .ui-icon{color:var(--accent)}
.designer-tab-count{font-size:10px;line-height:16px;min-width:16px;border-radius:3px;padding-inline:3px;background:var(--panel-raised);color:var(--muted);font-variant-numeric:tabular-nums}
.designer-tab-dirty{color:var(--accent);font-size:14px;line-height:12px}
.table-create-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.table-create-options .field{display:flex;flex-direction:column;gap:4px;min-width:0}.table-comment{grid-column:1/-1}
.table-designer-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;flex:none;min-width:0}
.table-name-bar{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--border);background:var(--toolbar-bg);flex:none}
.table-name-bar .field{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:9px;flex:1;min-width:0;margin:0}
.table-name-bar .ui-icon{width:15px;height:15px;color:var(--muted)}.table-name-bar .field>span{white-space:nowrap;flex:none}
.table-name-bar input{width:min(440px,65%);min-width:0;background:var(--input);font-weight:500}
.table-definition-count{font-size:11px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.designer-field-find{display:flex;align-items:center;gap:3px;min-width:0;max-width:100%}
.designer-field-search{display:flex;align-items:center;gap:5px;min-width:0;width:210px;padding-inline:7px 2px;border:1px solid var(--border);border-radius:3px;background:var(--input)}
.designer-field-search>.ui-icon{width:14px;height:14px;color:var(--muted);flex:none}
.designer-field-search:focus-within{border-color:var(--accent);outline:1px solid var(--accent)}
.designer-field-search input{width:100%;min-width:0;outline:0;border:0;border-radius:0;background:transparent;font-size:12px;min-height:28px;padding:4px 2px}
.designer-field-search :deep(.ui-tool-button){width:24px;min-height:24px;padding:3px}
.field-find-count{font-size:11px;white-space:nowrap;min-width:40px;text-align:center;color:var(--muted);font-variant-numeric:tabular-nums}
.field-find-shortcut{padding-inline:5px;color:var(--muted);font:10px ui-monospace,monospace;white-space:nowrap}
.field-find-empty{margin:0;padding:6px 9px;border:1px solid var(--border-soft);font-size:12px;color:var(--muted);background:var(--panel-raised)}
.table-designer-grid{min-height:145px;flex:1;overflow:auto;border:1px solid var(--border);background:var(--panel);scrollbar-gutter:stable}
.table-designer-grid table{border-collapse:separate;border-spacing:0;min-width:1100px;width:100%;text-align:start;font-size:12px}
.table-designer-grid th,.table-designer-grid td{padding:4px;border-bottom:1px solid var(--border-soft);border-inline-end:1px solid var(--border-soft);text-align:start;vertical-align:middle;white-space:nowrap}
.table-designer-grid th{position:sticky;top:0;z-index:2;background:var(--header-bg);user-select:none;font-weight:500;height:31px;padding-inline:8px}
.table-designer-grid td{background:var(--field-row-bg,var(--panel))}
.table-designer-grid tr.selected{--field-row-bg:var(--selected)}
.table-designer-grid tr.is-match:not(.selected){--field-row-bg:color-mix(in srgb,var(--accent) 5%,var(--panel))}
.table-designer-grid tr:focus-within>.field-ordinal{box-shadow:inset 3px 0 var(--accent);color:var(--accent)}
.table-designer-grid input:not([type=checkbox]),.table-designer-grid select{width:100%;min-width:82px;box-sizing:border-box;font-size:12px;min-height:29px;padding:4px 6px;border-color:transparent;background:transparent;border-radius:2px}
.table-designer-grid input:not([type=checkbox]):hover,.table-designer-grid select:hover{border-color:var(--border)}
.table-designer-grid input:focus,.table-designer-grid select:focus{background:var(--input);border-color:var(--accent)}
.table-designer-grid .field-ordinal{position:sticky;inset-inline-start:0;width:34px;min-width:34px;max-width:34px;padding-inline:5px;text-align:center;color:var(--muted);font:11px ui-monospace,monospace;z-index:1}
.table-designer-grid .field-name{position:sticky;inset-inline-start:34px;min-width:150px;width:175px;z-index:1}
.table-designer-grid th.field-ordinal,.table-designer-grid th.field-name{z-index:3}
.table-designer-grid th:nth-child(3){width:150px}.table-designer-grid th:nth-child(4){width:92px}
.table-designer-grid .table-check{text-align:center;padding-inline:6px}.table-designer-grid .table-check input{width:auto;min-width:0}
.table-designer-grid .field-actions{position:sticky;inset-inline-end:0;border-inline-start:1px solid var(--border);width:128px;z-index:1}
.table-designer-grid th.field-actions{z-index:3}
.default-cell{display:flex;flex-direction:column;gap:4px;min-width:145px}.table-row-actions{display:flex;gap:1px}
.table-row-actions :deep(.ui-tool-button){width:27px;min-height:27px;padding:4px}.table-row-actions :deep(.ui-icon){width:15px;height:15px}
.table-designer .advanced-form-panel{padding:0;flex:none;max-height:45%;overflow:auto;gap:0}
.advanced-panel-heading{display:flex;align-items:center;gap:7px;padding:7px 10px;background:var(--header-bg);border-bottom:1px solid var(--border-soft);position:sticky;top:0;z-index:2;min-height:38px}
.advanced-panel-heading>.ui-icon{width:15px;height:15px;color:var(--accent)}
.advanced-panel-heading strong{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.column-type-badge{font:10px ui-monospace,monospace;padding:2px 5px;color:var(--muted);border:1px solid var(--border);border-radius:3px;white-space:nowrap}
.advanced-form-panel :deep(.advanced-column-fields){border:0;padding:10px 12px;background:transparent}
.advanced-form-panel :deep(.helper){margin:0}
.table-create-preview{flex:1;min-height:120px;display:flex;flex-direction:column;gap:8px;font-size:12px}
.table-create-preview .design-toolbar>.ui-icon{width:16px;height:16px;color:var(--accent)}
.table-create-preview pre{flex:1;min-height:86px;overflow:auto;padding:14px;border:1px solid var(--border);background:var(--input);font:12px/1.7 ui-monospace,monospace;white-space:pre;margin:0;tab-size:2}
.table-designer-body>.helper{margin:0}
.table-designer .designer-pending-input{padding:7px 13px;margin:0;border-top:1px solid var(--border);background:color-mix(in srgb,var(--accent) 6%,var(--panel));flex:none;font-size:11px}
.designer-pending-input>.ui-icon{width:15px;height:15px;color:var(--accent)}
.designer-definition-summary{display:flex;align-items:center;gap:5px;margin-inline-end:auto;color:var(--muted);font-size:11px;min-width:0}
.designer-definition-summary>.ui-icon{width:14px;height:14px}.designer-definition-summary strong{font-weight:600;font-variant-numeric:tabular-nums;color:var(--text)}
.designer-selected-field{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dialog-footer .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px}.dialog-footer .btn>.ui-icon{width:15px;height:15px}
@container create-designer (max-width:850px){
 .designer-access{display:none}
 .table-designer .object-designer-tabs>button{padding-inline:9px;gap:5px}
 .table-designer .table-designer-body{padding:10px;gap:8px}
 .table-designer .designer-pending-input{gap:4px;padding:6px 10px}
 .designer-pending-input>span:not(.toolbar-spacer){flex-basis:calc(100% - 25px)}
 .table-designer .advanced-form-panel{max-height:48%}
}
@container create-designer (max-width:620px){
 .table-designer-symbol,.table-definition-count,.column-type-badge,.field-find-shortcut{display:none}
 .table-name-bar{padding-inline:10px}.table-name-bar input{flex:1;width:auto}
 .table-designer-toolbar{gap:6px}.designer-field-search{width:175px}
 .designer-selected-field{max-width:130px}
 .table-create-options{grid-template-columns:1fr}
}
</style>
