<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
import type {TableKind} from '../../shared/table-designer'
import type {DesignIndex} from '../../shared/object-design'
import {indexCapabilities,type NativeIndexType,type IndexOptimizer} from '../../shared/mysql-designer-options'
const props=defineProps<{kind:TableKind;fields:string[];engine?:string;version?:string;disabled?:boolean}>()
const index=defineModel<DesignIndex>({required:true})
const mysql=computed(()=>props.kind==='mysql'||props.kind==='mariadb')
const nativeType=computed(()=>index.value.nativeType||'BTREE')
const cap=computed(()=>indexCapabilities(props.kind,props.version))
const engine=computed(()=>props.engine?.toUpperCase()||'')
const remaining=computed(()=>props.fields.filter(name=>!index.value.columns.some(c=>c.name===name)))
function add(){if(remaining.value.length)index.value.columns.push({name:remaining.value[0]!,direction:'ASC'})}
function changeNative(event:Event){
 const type=(event.target as HTMLSelectElement).value as NativeIndexType
 index.value.nativeType=type
 if(type==='FULLTEXT'||type==='SPATIAL')index.value.unique=false
 if(type!=='BTREE')for(const col of index.value.columns){col.direction='ASC';delete col.prefix}
}
function setOptimizer(event:Event){const value=(event.target as HTMLSelectElement).value;if(value)index.value.optimizer=value as IndexOptimizer;else delete index.value.optimizer}
function setComment(event:Event){const value=(event.target as HTMLInputElement).value;if(value)index.value.comment=value;else delete index.value.comment}
function prefix(col:DesignIndex['columns'][number],event:Event){const value=(event.target as HTMLInputElement).value;if(value)col.prefix=Number(value);else delete col.prefix}
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('索引名称')}}<input v-model="index.name" :aria-label="t('索引名称')" :disabled="disabled" maxlength="200"/></label>
  <label v-if="kind!=='clickhouse'" class="design-checks"><input v-model="index.unique" type="checkbox" :disabled="disabled||nativeType==='FULLTEXT'||nativeType==='SPATIAL'"/>{{t('唯一索引')}}</label>
  <template v-if="mysql"><label class="field">{{t('索引类型')}}<select :value="nativeType" :aria-label="t('索引类型')" :disabled="disabled" @change="changeNative"><option>BTREE</option><option :disabled="engine!=='MEMORY'">HASH</option><option :disabled="!['INNODB','MYISAM'].includes(engine)">FULLTEXT</option><option :disabled="!['INNODB','MYISAM'].includes(engine)">SPATIAL</option></select></label>
   <label class="field">{{t('索引注释')}}<input :value="index.comment||''" :aria-label="t('索引注释')" :disabled="disabled" maxlength="1024" @input="setComment"/></label>
   <label v-if="cap.optimizer" class="field">{{t('索引优化器状态')}}<select :value="index.optimizer||''" :aria-label="t('索引优化器状态')" :disabled="disabled" @change="setOptimizer"><option value="">{{t('服务器默认值')}}</option><option value="enabled">{{kind==='mysql'?'VISIBLE':'NOT IGNORED'}}</option><option value="disabled">{{kind==='mysql'?'INVISIBLE':'IGNORED'}}</option></select></label>
  </template>
  <template v-if="kind==='clickhouse'"><label class="field">{{t('索引方法')}}<select v-model="index.method" :disabled="disabled"><option>minmax</option><option>set</option><option>bloom_filter</option></select></label><label class="field">GRANULARITY<input v-model.number="index.granularity" type="number" min="1" max="8192" :disabled="disabled"/></label></template>
  <div class="design-full">
   <div class="design-toolbar"><strong>{{t('索引字段')}}</strong><button type="button" class="btn secondary small" :disabled="disabled||!remaining.length||(kind==='clickhouse'||nativeType==='SPATIAL')&&index.columns.length>0" @click="add">＋ {{t('添加字段')}}</button></div>
   <div v-for="(col,i) in index.columns" :key="i" class="design-index-row native-index-row">
    <select v-model="col.name" :aria-label="t('索引字段')+' '+(i+1)" :disabled="disabled" @change="delete col.prefix"><option v-for="field in fields.filter(n=>n===col.name||!index.columns.some(c=>c.name===n))" :key="field">{{field}}</option></select>
    <select v-model="col.direction" :aria-label="t('索引方向')+' '+(i+1)" :disabled="disabled||kind==='clickhouse'||nativeType!=='BTREE'"><option>ASC</option><option :disabled="mysql&&!!version&&!cap.descending">DESC</option></select>
    <input v-if="mysql&&nativeType==='BTREE'" :value="col.prefix??''" type="number" min="1" max="3072" :aria-label="t('索引前缀长度')+' '+(i+1)" :placeholder="t('完整字段')" :disabled="disabled" @input="prefix(col,$event)"/>
    <button class="ghost-icon" :aria-label="t('上移字段')+' '+(i+1)" :disabled="disabled||i===0" @click="index.columns.splice(i-1,2,col,index.columns[i-1]!)">↑</button><button class="ghost-icon" :aria-label="t('下移字段')+' '+(i+1)" :disabled="disabled||i===index.columns.length-1" @click="index.columns.splice(i,2,index.columns[i+1]!,col)">↓</button><button class="ghost-icon" :aria-label="t('移除字段')+' '+(i+1)" :disabled="disabled" @click="index.columns.splice(i,1)">×</button>
   </div>
   <p v-if="mysql" class="helper">{{t('前缀长度按文本字符或二进制字节计；实际索引大小及约束由数据库验证。')}}</p>
  </div>
 </div>
</template>
<style scoped>.native-index-row{grid-template-columns:minmax(90px,1.5fr) minmax(64px,.55fr) minmax(70px,1fr) repeat(3,25px);display:grid;gap:5px;align-items:center}.native-index-row input,.native-index-row select{width:100%;min-width:0}.native-index-row:not(:has(input)){grid-template-columns:minmax(90px,1.5fr) minmax(64px,.55fr) repeat(3,25px)}</style>
