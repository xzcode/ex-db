<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {isMysqlFamily} from '../../shared/relational-capabilities'
import type {DesignForeignKey,TableDesignSnapshot} from '../../shared/object-design'
import type {SessionInfo} from '../../shared/types'
import type {TableKind} from '../../shared/table-designer'
const props=defineProps<{fields:string[];disabled?:boolean;kind?:TableKind;session?:SessionInfo;database?:string}>()
const emit=defineEmits<{loading:[value:boolean]}>()
const foreign=defineModel<DesignForeignKey>({required:true})
const rules=['RESTRICT','CASCADE','SET NULL','NO ACTION']
const mysql=computed(()=>!!props.kind&&isMysqlFamily(props.kind)),targetDb=computed(()=>foreign.value.parentDatabase||props.database||'main')
const databases=ref<string[]>([]),tables=ref<string[]>([]),metadata=ref<TableDesignSnapshot>(),loading=ref(false),error=ref(''),chosenIndex=ref('')
const listId='fk-'+Math.random().toString(36).slice(2)
let generation=0,disposed=false
watch(targetDb,()=>{generation++;tables.value=[];metadata.value=undefined;chosenIndex.value='';error.value=''})
watch(()=>foreign.value.parent,()=>{generation++;metadata.value=undefined;chosenIndex.value='';error.value=''})
onBeforeUnmount(()=>{disposed=true;generation++;if(loading.value)emit('loading',false)})
async function run(work:()=>Promise<void>){
 if(loading.value||props.disabled||!props.session)return
 loading.value=true;emit('loading',true);error.value=''
 try{await work()}catch(e){if(!disposed)error.value=displayOperationError(e)}finally{if(!disposed){loading.value=false;emit('loading',false)}}
}
async function readDatabases(){await run(async()=>{const v=await window.dbex.roots(props.session!.id);if(!disposed)databases.value=v.filter(n=>n.kind==='database').map(n=>n.database||n.label)})}
async function readTables(){const id=generation,db=targetDb.value;await run(async()=>{const v=await window.dbex.children(props.session!.id,db);if(!disposed&&id===generation)tables.value=v.filter(n=>n.kind==='table'&&!n.readOnly&&!n.objectType).map(n=>n.entity||n.label)})}
async function readFields(){const id=generation,db=targetDb.value,entity=foreign.value.parent;await run(async()=>{const v=await window.dbex.execute(props.session!.id,{action:'mysql.tableDesign',database:db,entity});if(!v.tableDesign||v.tableDesign.database!==db||v.tableDesign.entity!==entity)throw Error('OBJECT_DESIGN: 无法完整读取对象结构');if(!disposed&&id===generation)metadata.value=v.tableDesign})}
function setDatabase(event:Event){const v=(event.target as HTMLInputElement).value;if(v&&v!==props.database)foreign.value.parentDatabase=v;else delete foreign.value.parentDatabase}
const parentIndexes=computed(()=>metadata.value?.indexes.filter(i=>i.columns?.length&&i.columns.length===foreign.value.columns.length)||[])
function useIndex(){const idx=parentIndexes.value.find(i=>i.name===chosenIndex.value);if(idx?.columns)foreign.value.parentColumns=[...idx.columns]}
function move(i:number,offset:number){const next=i+offset;if(next<0||next>=foreign.value.columns.length)return;const f=foreign.value;[f.columns[i],f.columns[next]]=[f.columns[next]!,f.columns[i]!];[f.parentColumns[i],f.parentColumns[next]]=[f.parentColumns[next]!,f.parentColumns[i]!]}
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('外键名称')}}<input v-model="foreign.name" :aria-label="t('外键名称')" :disabled="disabled||loading"/></label>
  <div v-if="mysql" class="field">{{t('引用数据库')}}<div class="fk-input-row"><input :value="foreign.parentDatabase||''" :aria-label="t('引用数据库')" :list="listId+'-db'" :placeholder="database" :disabled="disabled||loading" @change="setDatabase"/><button v-if="session" class="btn secondary small" :disabled="disabled||loading" @click="readDatabases">{{t('读取数据库')}}</button></div><datalist :id="listId+'-db'"><option v-for="db in databases" :key="db" :value="db"/></datalist></div>
  <div class="field">{{t('引用表')}}<div class="fk-input-row"><input v-model="foreign.parent" :aria-label="t('引用表')" :list="listId+'-table'" :disabled="disabled||loading" placeholder="parent_table"/><button v-if="session" class="btn secondary small" :disabled="disabled||loading" @click="readTables">{{t('读取引用表')}}</button></div><datalist :id="listId+'-table'"><option v-for="name in tables" :key="name" :value="name"/></datalist></div>
  <label class="field">ON DELETE<select v-model="foreign.onDelete" :aria-label="'ON DELETE'" :disabled="disabled||loading"><option v-for="r in rules" :key="r">{{r}}</option></select></label>
  <label class="field">ON UPDATE<select v-model="foreign.onUpdate" :aria-label="'ON UPDATE'" :disabled="disabled||loading"><option v-for="r in rules" :key="r">{{r}}</option></select></label>
  <div class="design-full"><div class="design-toolbar"><strong>{{t('字段映射')}}</strong><button v-if="session" class="btn secondary small" :disabled="disabled||loading||!foreign.parent.trim()" @click="readFields">{{t('读取引用字段')}}</button><button class="btn secondary small" :disabled="disabled||loading||foreign.columns.length>=fields.length" @click="foreign.columns.push(fields.find(n=>!foreign.columns.includes(n))||'');foreign.parentColumns.push('')">＋ {{t('添加字段')}}</button></div>
   <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="loading" class="helper">{{t('正在加载资源…')}}</p>
   <div v-if="metadata" class="design-toolbar"><small>{{metadata.database}}.{{metadata.entity}} · {{metadata.engine}}</small><select v-if="parentIndexes.length" v-model="chosenIndex" :aria-label="t('引用索引')" :disabled="disabled||loading"><option value="">{{t('引用索引')}}</option><option v-for="idx in parentIndexes" :key="idx.name" :value="idx.name">{{idx.name}} ({{idx.columns?.join(', ')}})</option></select><button v-if="parentIndexes.length" class="btn secondary small" :disabled="disabled||loading||!chosenIndex" @click="useIndex">{{t('使用引用索引字段')}}</button></div>
   <datalist :id="listId+'-field'"><option v-for="f in metadata?.columns||[]" :key="f.name" :value="f.name">{{f.type}}</option></datalist>
   <div v-for="(_,i) in foreign.columns" :key="i" class="fk-mapping-row"><select v-model="foreign.columns[i]" :aria-label="t('字段')+' '+(i+1)" :disabled="disabled||loading"><option v-for="f in fields.filter(n=>n===foreign.columns[i]||!foreign.columns.includes(n))" :key="f">{{f}}</option></select><span>→</span><input v-model="foreign.parentColumns[i]" :aria-label="t('引用字段')+' '+(i+1)" :list="listId+'-field'" :disabled="disabled||loading" :placeholder="t('引用字段')"/><button class="ghost-icon" :aria-label="t('上移字段')+' '+(i+1)" :disabled="disabled||loading||i===0" @click="move(i,-1)">↑</button><button class="ghost-icon" :aria-label="t('下移字段')+' '+(i+1)" :disabled="disabled||loading||i===foreign.columns.length-1" @click="move(i,1)">↓</button><button class="ghost-icon" :aria-label="t('移除字段')+' '+(i+1)" :disabled="disabled||loading" @click="foreign.columns.splice(i,1);foreign.parentColumns.splice(i,1)">×</button></div>
  </div>
 </div>
</template>
<style scoped>.fk-input-row{display:flex;align-items:center;gap:4px}.fk-input-row input{min-width:0;flex:1}.fk-mapping-row{display:grid;grid-template-columns:minmax(80px,1fr) 18px minmax(80px,1fr) repeat(3,25px);align-items:center;gap:5px;margin:4px 0}.fk-mapping-row input,.fk-mapping-row select{min-width:0;width:100%}</style>
