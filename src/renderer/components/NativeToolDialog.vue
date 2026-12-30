<script setup lang="ts">
import {displayOperationError} from '../../shared/confirmation-cancel'
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {t,localize} from '../i18n'
import type {SessionInfo,ExplorerNode} from '../../shared/types'
import type {NativeToolTask} from '../../shared/preferences'
import {normalizeNativeBackup,normalizeMongoRestore,sqlBackupTask,nativeBackupTask,type MongoRestorePlan,type NativeBackupOptions,type SqlBackupOptions} from '../../shared/native-backup'
const props=defineProps<{session:SessionInfo;database:string;initialTask?:NativeToolTask;initialEntity?:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];disconnect:[];busyChange:[boolean]}>()
const root=ref<HTMLElement>(),sessionId=props.session.id
useDialogFocus(root,()=>root.value?.querySelector<HTMLSelectElement>('select:not(:disabled)')||undefined)
let disposed=false
const current=()=>!disposed&&props.session.id===sessionId
const cancelling=ref(false),runningNative=ref(false),operation=ref(''),catalogFailed=ref(false)
const tasks=computed<NativeToolTask[]>(()=>props.session.kind==='mysql'?['mysql-backup','mysql-restore']:props.session.kind==='mariadb'?['mariadb-backup','mariadb-restore']:['mongo-backup','mongo-restore','mongo-export','mongo-import'])
const names:Record<NativeToolTask,string>={'mysql-backup':'mysqldump','mysql-restore':'mysql','mariadb-backup':'mariadb-dump','mariadb-restore':'mariadb','mongo-backup':'mongodump','mongo-restore':'mongorestore','mongo-export':'mongoexport','mongo-import':'mongoimport'}
const labels:Record<NativeToolTask,string>={'mysql-backup':'备份数据库','mysql-restore':'恢复数据库','mariadb-backup':'备份数据库','mariadb-restore':'恢复数据库','mongo-backup':'备份数据库','mongo-restore':'恢复数据库','mongo-export':'导出数据','mongo-import':'导入数据'}
const task=ref<NativeToolTask>(props.initialTask&&tasks.value.includes(props.initialTask)?props.initialTask:tasks.value[0]!),entity=ref(props.initialEntity||''),objects=ref<ExplorerNode[]>([]),busy=ref(false),error=ref(''),notice=ref('')
const sqlBackup=computed(()=>sqlBackupTask(task.value)),backup=computed(()=>nativeBackupTask(task.value)),write=computed(()=>['mysql-restore','mariadb-restore','mongo-restore','mongo-import'].includes(task.value))
const sourceDb=ref(props.database),sourceEntity=ref(props.initialEntity||''),checkOnly=ref(false)
const isMongoRestore=computed(()=>task.value==='mongo-restore')
const mongoScoped=computed(()=>props.session.kind==='mongodb'&&(task.value==='mongo-backup'||task.value==='mongo-restore'))
const needsEntity=computed(()=>['mongo-import','mongo-export'].includes(task.value)||!!props.initialEntity&&props.session.kind==='mongodb'||mongoScoped.value&&scope.value==='objects')
const scope=ref<'database'|'objects'>(props.initialEntity?'objects':'database'),mode=ref<SqlBackupOptions['mode']>('full'),tables=ref(props.initialEntity||''),tableChoice=ref(''),gzip=ref(false),triggers=ref(true),routines=ref(false),events=ref(false),dropTable=ref(false)
const tableNames=computed(()=>tables.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean))
const options=computed<NativeBackupOptions|undefined>(()=>{
 if(!backup.value)return
 try{return normalizeNativeBackup(task.value,sqlBackup.value?{kind:'sql',mode:mode.value,tables:scope.value==='objects'?tableNames.value:[],triggers:mode.value!=='data'&&triggers.value,routines:mode.value!=='data'&&scope.value==='database'&&routines.value,events:mode.value!=='data'&&scope.value==='database'&&events.value,dropTable:mode.value!=='data'&&dropTable.value,gzip:gzip.value}:{kind:'mongo',gzip:gzip.value})}catch{return undefined}
})
const restore=computed<MongoRestorePlan|undefined>(()=>{
 if(!isMongoRestore.value)return
 try{return normalizeMongoRestore(task.value,props.database,needsEntity.value?entity.value:undefined,{sourceDatabase:sourceDb.value,sourceEntity:needsEntity.value?sourceEntity.value||entity.value:undefined,mode:checkOnly.value?'check':'restore'})}catch{return undefined}
})
const writing=computed(()=>write.value&&!(isMongoRestore.value&&checkOnly.value))
const invalid=computed(()=>backup.value&&!options.value||sqlBackup.value&&scope.value==='objects'&&!tableNames.value.length||isMongoRestore.value&&!restore.value)
const blocked=computed(()=>busy.value||cancelling.value)
const canRun=computed(()=>!blocked.value&&!props.session.transaction&&(!writing.value||props.session.writable)&&(!needsEntity.value||!!entity.value)&&!invalid.value)
const scopeLabel=computed(()=>sqlBackup.value&&scope.value==='objects'?t('指定对象')+' · '+tableNames.value.length:needsEntity.value?entity.value||t('未选择对象'):t('整个数据库'))
watch(task,()=>{notice.value='';error.value='';checkOnly.value=false;sourceDb.value=props.database;sourceEntity.value=props.initialEntity||'';dropTable.value=false;if(!props.initialEntity)entity.value=''})
watch([mode,scope],()=>{notice.value='';dropTable.value=false})
async function act(label:string,fn:()=>Promise<void>,native=false){
 if(blocked.value||!current())return
 busy.value=true;runningNative.value=native;operation.value=label;error.value='';notice.value='';emit('busyChange',true)
 try{await fn()}catch(reason){if(current())error.value=displayOperationError(reason)}
 finally{if(current()){busy.value=false;runningNative.value=false;operation.value='';if(!cancelling.value)emit('busyChange',false)}}
}
async function loadObjects(){await act('正在加载备份目录',async()=>{
 objects.value=[];catalogFailed.value=false
 try{const result=await window.dbex.children(sessionId,props.database,props.session.kind==='mongodb'?'collections':undefined);if(current())objects.value=result.filter(n=>n.kind==='table'||n.kind==='collection'||n.kind==='view')}
 catch(e){if(current())catalogFailed.value=true;throw e}
})}
onMounted(()=>{if(!props.initialEntity)void loadObjects()})
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
function addTable(){if(blocked.value)return;const name=tableChoice.value;if(name&&!tableNames.value.includes(name))tables.value=[...tableNames.value,name].join('\\n');tableChoice.value=''}
async function run(){
 if(!canRun.value)return
 const payload=options.value?JSON.parse(JSON.stringify(options.value)) as NativeBackupOptions:undefined,plan=restore.value?JSON.parse(JSON.stringify(restore.value)) as MongoRestorePlan:undefined
 const selectedTask=task.value,db=props.database,selectedEntity=needsEntity.value?entity.value:undefined
 await act(plan?.mode==='check'?'正在执行恢复预检':backup.value?'正在处理备份任务':'正在处理外部工具任务',async()=>{if(await window.dbex.runNativeTool(sessionId,selectedTask,db,selectedEntity,payload,plan)&&current())notice.value=plan?.mode==='check'?'原生恢复预检已完成，未写入数据。':'操作已完成'},true)
}
async function unlock(){if(props.session.transaction)return;await act('正在申请写入权限',async()=>{const s=await window.dbex.setWriteAccess(sessionId,true);if(current())emit('session',s)})}
async function cancel(){
 if(!runningNative.value||cancelling.value||!current())return
 cancelling.value=true
 try{await window.dbex.cancel(sessionId);if(current())emit('disconnect')}
 catch(reason){if(current())error.value=displayOperationError(reason)}
 finally{if(current()){cancelling.value=false;if(!busy.value)emit('busyChange',false)}}
}
function close(){if(!blocked.value)emit('close')}
</script>
<template>
  <div class="modal-backdrop"><section ref="root" class="dialog native-backup-dialog" role="dialog" @keydown.esc.stop="!$event.isComposing&&close()" aria-modal="true" :aria-label="t('外部工具')">
    <header class="dialog-header"><UiIcon name="backup"/><div class="native-backup-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('外部工具')}} · {{database}}</h2></div><UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" :disabled="blocked" @click="close"/></header>
    <div class="dialog-body native-backup-body">
      <div class="native-backup-scope field-wide"><UiIcon :name="write?'import':'export'"/><div><strong>{{session.name}} · {{session.displayHost}} / {{database}}</strong><small>{{t('备份或恢复范围')}}: {{scopeLabel}}</small></div><span>{{names[task]}}</span></div>
      <p v-if="catalogFailed" class="inline-message error field-wide">{{t('备份对象目录读取失败。')}} <button class="btn secondary small" :disabled="blocked" @click="loadObjects">{{t('重试')}}</button></p>
      <label class="field field-wide">{{t('操作：')}}<select v-model="task" :disabled="blocked"><option v-for="item in tasks" :key="item" :value="item">{{t(labels[item])}} · {{names[item]}}</option></select></label>
      <label v-if="(sqlBackup||mongoScoped)&&!initialEntity" class="field field-wide">{{t('备份或恢复范围')}}<select v-model="scope" :aria-label="t('备份或恢复范围')" :disabled="blocked"><option value="database">{{t('整个数据库')}}</option><option value="objects">{{t('指定对象')}}</option></select></label>
      <label v-if="initialEntity&&session.kind==='mongodb'" class="field field-wide">{{t('目标集合或视图')}}<input :value="initialEntity" readonly/></label>
      <label v-else-if="needsEntity" class="field field-wide">{{t('目标集合或视图')}}<select v-model="entity" :aria-label="t('目标集合或视图')" :disabled="blocked"><option value="">{{t('未选择对象')}}</option><option v-for="item in objects" :key="item.id" :value="item.entity">{{item.label}}</option></select></label>
      <template v-if="isMongoRestore"><label class="field field-wide">{{t('备份中的源数据库')}}<input v-model="sourceDb" :aria-label="t('备份中的源数据库')" :disabled="blocked"/></label><label v-if="needsEntity" class="field field-wide">{{t('备份中的源集合')}}<input v-model="sourceEntity" :aria-label="t('备份中的源集合')" :placeholder="entity" :disabled="blocked"/></label><label class="inline-field field-wide"><input type="checkbox" v-model="checkOnly" :disabled="blocked"/>{{t('仅执行恢复预检')}}</label><p class="helper field-wide">{{t('恢复目标为当前所选数据库或集合；实际恢复先运行原生预检，不自动删除现有集合。')}}</p></template>
      <template v-if="sqlBackup">
        <label class="field field-wide">{{t('备份内容')}}<select v-model="mode" :aria-label="t('备份内容')" :disabled="blocked"><option value="full">{{t('结构和数据')}}</option><option value="schema">{{t('仅结构')}}</option><option value="data">{{t('仅数据')}}</option></select></label>
        <template v-if="scope==='objects'">
          <div class="editor-toolbar field-wide"><select v-model="tableChoice" :aria-label="t('选择表或视图')" :disabled="blocked"><option value="">{{t('未选择对象')}}</option><option v-for="item in objects" :key="item.id" :value="item.entity">{{item.label}}</option></select><button class="btn secondary small" :disabled="blocked||!tableChoice" @click="addTable">{{t('添加')}}</button></div>
          <label class="field field-wide">{{t('指定对象名称（每行一个）')}}<textarea v-model="tables" :aria-label="t('指定对象名称（每行一个）')" rows="4" :disabled="blocked"/></label>
        </template>
        <div class="native-backup-options field-wide">
          <label><input type="checkbox" v-model="triggers" :disabled="blocked||mode==='data'"/>{{t('包含触发器')}}</label>
          <label><input type="checkbox" v-model="routines" :disabled="blocked||mode==='data'||scope==='objects'"/>{{t('包含存储过程和函数')}}</label>
          <label><input type="checkbox" v-model="events" :disabled="blocked||mode==='data'||scope==='objects'"/>{{t('包含事件')}}</label>
          <label><input type="checkbox" v-model="dropTable" :disabled="blocked||mode==='data'"/>{{t('备份中包含 DROP TABLE')}}</label>
        </div>
        <p class="helper field-wide">{{t('单事务备份仅保证事务型表的一致性；备份期间避免修改表结构。')}}</p>
      </template>
      <label v-if="backup" class="inline-field field-wide"><input type="checkbox" v-model="gzip" :disabled="blocked"/>{{t('Gzip 压缩')}}</label>
      <p v-if="write" class="helper field-wide">{{t('恢复或导入前将审阅文件大小、SHA-256 和目标连接；不会自动删除 MongoDB 现有集合。')}}</p>
      <p v-if="task==='mysql-restore'||task==='mariadb-restore'" class="inline-message notice field-wide">{{t('SQL 文件可能包含删除对象、切换数据库及其他写入语句；仅恢复可信文件。')}}</p>
      <p class="helper field-wide">{{t('外部工具支持单节点连接；MongoDB 支持隧道内验证 TLS，MySQL 系列的隧道加 TLS 暂不支持。')}}</p>
      <p v-if="write" class="helper field-wide">{{t('导入或恢复可能写入数据库，请确认文件来源及目标。')}}</p>
      <button v-if="writing&&!session.writable" class="btn secondary field-wide" :disabled="blocked||session.transaction" @click="unlock">{{t('启用写入')}}</button>
      <p v-if="error" role="alert" class="inline-message error field-wide">{{localize(error)}}</p>
      <p v-if="notice" role="status" class="inline-message notice field-wide">{{t(notice)}}</p>
      <p v-if="blocked" class="helper field-wide" role="status">{{t(cancelling?'正在取消任务':operation)}}</p>
    </div>
    <footer class="dialog-footer"><button v-if="runningNative||cancelling" class="btn danger-text" :disabled="cancelling" @click="cancel">{{t(cancelling?'正在取消任务':'取消并断开')}}</button><button class="btn secondary" :disabled="blocked" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="!canRun" @click="run">{{t('确认执行')}}</button></footer>
  </section></div>
</template>
<style scoped>
.native-backup-dialog .dialog-header{gap:8px;padding:12px 16px;background:var(--panel-raised)}.native-backup-title{flex:1;min-width:0}.native-backup-title h2{font-size:16px}.native-backup-scope{display:flex;align-items:center;gap:8px;padding:10px;background:var(--panel-raised);border:1px solid var(--border);font-size:12px}.native-backup-scope div{flex:1;min-width:0;overflow-wrap:anywhere}.native-backup-scope small{display:block;color:var(--muted);margin-top:4px}.native-backup-dialog{width:min(760px,94vw);max-height:92vh;display:flex;flex-direction:column}.native-backup-body{overflow:auto;min-height:0}.native-backup-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.native-backup-options label{display:flex;align-items:center;gap:7px;font-size:12px}.native-backup-body textarea{resize:vertical;min-height:84px}
</style>
