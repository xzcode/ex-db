<script setup lang="ts">
import {displayOperationError} from '../../shared/confirmation-cancel'
import {computed,onMounted,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo,ExplorerNode} from '../../shared/types'
import type {NativeToolTask} from '../../shared/preferences'
import {normalizeNativeBackup,normalizeMongoRestore,sqlBackupTask,nativeBackupTask,type MongoRestorePlan,type NativeBackupOptions,type SqlBackupOptions} from '../../shared/native-backup'
const props=defineProps<{session:SessionInfo;database:string;initialTask?:NativeToolTask;initialEntity?:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];disconnect:[]}>()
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
watch(task,()=>{notice.value='';error.value='';checkOnly.value=false})
async function act(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';notice.value='';try{await fn()}catch(reason){error.value=displayOperationError(reason)}finally{busy.value=false}}
onMounted(()=>{if(!props.initialEntity)void act(async()=>{objects.value=(await window.dbex.children(props.session.id,props.database,props.session.kind==='mongodb'?'collections':undefined)).filter(n=>n.kind==='table'||n.kind==='collection'||n.kind==='view')})})
function addTable(){const name=tableChoice.value;if(name&&!tableNames.value.includes(name))tables.value=[...tableNames.value,name].join('\n');tableChoice.value=''}
async function run(){if(invalid.value)return;const payload=options.value?JSON.parse(JSON.stringify(options.value)) as NativeBackupOptions:undefined,plan=restore.value?JSON.parse(JSON.stringify(restore.value)) as MongoRestorePlan:undefined;await act(async()=>{if(await window.dbex.runNativeTool(props.session.id,task.value,props.database,needsEntity.value?entity.value:undefined,payload,plan))notice.value=plan?.mode==='check'?'原生恢复预检已完成，未写入数据。':'操作已完成'})}
async function unlock(){await act(async()=>emit('session',await window.dbex.setWriteAccess(props.session.id,true)))}
async function cancel(){try{await window.dbex.cancel(props.session.id);emit('disconnect')}catch(reason){error.value=displayOperationError(reason)}}
</script>
<template>
  <div class="modal-backdrop"><section class="dialog native-backup-dialog" role="dialog" aria-modal="true" :aria-label="t('外部工具')">
    <header class="dialog-header"><div><span class="eyebrow">{{session.name}}</span><h2>{{t('外部工具')}} · {{database}}</h2></div><button class="icon-button" :disabled="busy" @click="emit('close')">×</button></header>
    <div class="dialog-body native-backup-body">
      <label class="field field-wide">{{t('操作：')}}<select v-model="task" :disabled="busy"><option v-for="item in tasks" :key="item" :value="item">{{t(labels[item])}} · {{names[item]}}</option></select></label>
      <label v-if="(sqlBackup||mongoScoped)&&!initialEntity" class="field field-wide">{{t('备份或恢复范围')}}<select v-model="scope" :aria-label="t('备份或恢复范围')" :disabled="busy"><option value="database">{{t('整个数据库')}}</option><option value="objects">{{t('指定对象')}}</option></select></label>
      <label v-if="initialEntity&&session.kind==='mongodb'" class="field field-wide">{{t('目标集合或视图')}}<input :value="initialEntity" readonly/></label>
      <label v-else-if="needsEntity" class="field field-wide">{{t('目标集合或视图')}}<select v-model="entity" :aria-label="t('目标集合或视图')" :disabled="busy"><option value="">{{t('未选择对象')}}</option><option v-for="item in objects" :key="item.id" :value="item.entity">{{item.label}}</option></select></label>
      <template v-if="isMongoRestore"><label class="field field-wide">{{t('备份中的源数据库')}}<input v-model="sourceDb" :aria-label="t('备份中的源数据库')" :disabled="busy"/></label><label v-if="needsEntity" class="field field-wide">{{t('备份中的源集合')}}<input v-model="sourceEntity" :aria-label="t('备份中的源集合')" :placeholder="entity" :disabled="busy"/></label><label class="inline-field field-wide"><input type="checkbox" v-model="checkOnly" :disabled="busy"/>{{t('仅执行恢复预检')}}</label><p class="helper field-wide">{{t('恢复目标为当前所选数据库或集合；实际恢复先运行原生预检，不自动删除现有集合。')}}</p></template>
      <template v-if="sqlBackup">
        <label class="field field-wide">{{t('备份内容')}}<select v-model="mode" :aria-label="t('备份内容')" :disabled="busy"><option value="full">{{t('结构和数据')}}</option><option value="schema">{{t('仅结构')}}</option><option value="data">{{t('仅数据')}}</option></select></label>
        <template v-if="scope==='objects'">
          <div class="editor-toolbar field-wide"><select v-model="tableChoice" :aria-label="t('选择表或视图')" :disabled="busy"><option value="">{{t('未选择对象')}}</option><option v-for="item in objects" :key="item.id" :value="item.entity">{{item.label}}</option></select><button class="btn secondary small" :disabled="busy||!tableChoice" @click="addTable">{{t('添加')}}</button></div>
          <label class="field field-wide">{{t('指定对象名称（每行一个）')}}<textarea v-model="tables" :aria-label="t('指定对象名称（每行一个）')" rows="4" :disabled="busy"/></label>
        </template>
        <div class="native-backup-options field-wide">
          <label><input type="checkbox" v-model="triggers" :disabled="busy||mode==='data'"/>{{t('包含触发器')}}</label>
          <label><input type="checkbox" v-model="routines" :disabled="busy||mode==='data'||scope==='objects'"/>{{t('包含存储过程和函数')}}</label>
          <label><input type="checkbox" v-model="events" :disabled="busy||mode==='data'||scope==='objects'"/>{{t('包含事件')}}</label>
          <label><input type="checkbox" v-model="dropTable" :disabled="busy||mode==='data'"/>{{t('备份中包含 DROP TABLE')}}</label>
        </div>
        <p class="helper field-wide">{{t('单事务备份仅保证事务型表的一致性；备份期间避免修改表结构。')}}</p>
      </template>
      <label v-if="backup" class="inline-field field-wide"><input type="checkbox" v-model="gzip" :disabled="busy"/>{{t('Gzip 压缩')}}</label>
      <p v-if="write" class="helper field-wide">{{t('恢复或导入前将审阅文件大小、SHA-256 和目标连接；不会自动删除 MongoDB 现有集合。')}}</p>
      <p v-if="task==='mysql-restore'||task==='mariadb-restore'" class="inline-message notice field-wide">{{t('SQL 文件可能包含删除对象、切换数据库及其他写入语句；仅恢复可信文件。')}}</p>
      <p class="helper field-wide">{{t('外部工具支持单节点连接；MongoDB 支持隧道内验证 TLS，MySQL 系列的隧道加 TLS 暂不支持。')}}</p>
      <p v-if="write" class="helper field-wide">{{t('导入或恢复可能写入数据库，请确认文件来源及目标。')}}</p>
      <button v-if="writing&&!session.writable" class="btn secondary field-wide" :disabled="busy" @click="unlock">{{t('启用写入')}}</button>
      <p v-if="error" role="alert" class="inline-message error field-wide">{{localize(error)}}</p>
      <p v-if="notice" role="status" class="inline-message notice field-wide">{{t(notice)}}</p>
      <p v-if="busy" class="helper field-wide">{{t('正在执行')}}</p>
    </div>
    <footer class="dialog-footer"><button v-if="busy" class="btn danger-text" @click="cancel">{{t('取消并断开')}}</button><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('关闭')}}</button><button class="btn primary" :disabled="busy||session.transaction||(writing&&!session.writable)||(needsEntity&&!entity)||invalid" @click="run">{{t('确认执行')}}</button></footer>
  </section></div>
</template>
<style scoped>
.native-backup-dialog{width:min(760px,94vw);max-height:92vh;display:flex;flex-direction:column}.native-backup-body{overflow:auto;min-height:0}.native-backup-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.native-backup-options label{display:flex;align-items:center;gap:7px;font-size:12px}.native-backup-body textarea{resize:vertical;min-height:84px}
</style>
