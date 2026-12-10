<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
import type {MysqlPartitionDraft} from '../../shared/mysql-designer-options'
import type {TableColumnDraft} from '../../shared/table-designer'
const props=defineProps<{fields:TableColumnDraft[];engine?:string;disabled?:boolean}>()
const partition=defineModel<MysqlPartitionDraft|undefined>({required:true})
const available=computed(()=>props.fields.filter(c=>c.name&&(!c.generatedMode||c.generatedMode==='none')&&(partition.value?.method==='HASH'?['BIGINT','INT','TINYINT','SMALLINT','MEDIUMINT'].includes(c.type):['BIGINT','INT','TINYINT','SMALLINT','MEDIUMINT','CHAR','VARCHAR','BINARY','VARBINARY','DATE','DATETIME'].includes(c.type))))
function method(event:Event){
 const value=(event.target as HTMLSelectElement).value
 if(value==='none')partition.value=undefined
 else partition.value={method:value as MysqlPartitionDraft['method'],columns:[],count:4}
}
function hashField(event:Event){if(partition.value)partition.value.columns=[(event.target as HTMLSelectElement).value].filter(Boolean)}
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('分区方式')}}<select :value="partition?.method||'none'" :aria-label="t('分区方式')" :disabled="disabled" @change="method"><option value="none">{{t('不分区')}}</option><option value="HASH">HASH</option><option value="KEY">KEY</option></select></label>
  <template v-if="partition"><label class="field">{{t('分区数量')}}<input v-model.number="partition.count" :aria-label="t('分区数量')" type="number" min="1" max="128" :disabled="disabled"/></label>
   <label v-if="partition.method==='HASH'" class="field">{{t('分区字段')}}<select :value="partition.columns[0]||''" :aria-label="t('分区字段')" :disabled="disabled" @change="hashField"><option value="">{{t('请选择字段')}}</option><option v-for="f in available" :key="f.name" :value="f.name">{{f.name}} ({{f.type}})</option></select></label>
   <div v-else class="design-full"><strong>{{t('分区字段')}}</strong><div class="design-checks"><label v-for="f in available" :key="f.name"><input v-model="partition.columns" :value="f.name" type="checkbox" :disabled="disabled"/>{{f.name}}</label></div></div>
  </template>
 </div>
 <p class="helper">{{t('HASH/KEY 分区仅支持 InnoDB；全部主键和唯一索引必须包含分区字段。')}}</p>
 <p v-if="partition&&engine?.toUpperCase()!=='INNODB'" class="inline-message error">{{t('请在表选项选择 InnoDB 存储引擎。')}}</p>
</template>
