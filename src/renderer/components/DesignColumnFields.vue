<script setup lang="ts">
import {computed} from 'vue'
import DesignAdvancedColumnFields from './DesignAdvancedColumnFields.vue'
import {t} from '../i18n'
import {integerType,tableTypes,typeParameters,type TableColumnDraft,type TableKind} from '../../shared/table-designer'
import {resetColumnType,setColumnNullable} from '../../shared/mysql-designer-options'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
import {isMysqlFamily} from '../../shared/relational-capabilities'
const props=defineProps<{kind:TableKind;disabled?:boolean;fixedName?:boolean;fixedKey?:boolean;options?:DatabaseCreationOptions}>()
const column=defineModel<TableColumnDraft>({required:true})
const sqlFamily=computed(()=>isMysqlFamily(props.kind))
function changeType(){
 resetColumnType(props.kind,column.value,typeParameters(props.kind,column.value.type)?.defaultValue||'')
}
function toggleKey(){if(column.value.key){column.value.nullable=false;setColumnNullable(column.value)}else column.value.autoIncrement=false}
function toggleAuto(){if(column.value.autoIncrement){column.value.key=true;column.value.nullable=false;column.value.defaultMode='none';column.value.defaultValue='';column.value.onUpdate=undefined}}
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('字段名称')}}<input v-model="column.name" :aria-label="t('字段名称')" :disabled="disabled||fixedName" maxlength="200"/></label>
  <label class="field">{{t('字段类型')}}<select v-model="column.type" :aria-label="t('字段类型')" :disabled="disabled" @change="changeType"><option v-for="type in tableTypes(kind)" :key="type">{{type}}</option></select></label>
  <label class="field">{{t('长度 / 精度')}}<input v-model="column.parameters" :aria-label="t('长度 / 精度')" :placeholder="typeParameters(kind,column.type)?.placeholder||'—'" :disabled="disabled||!typeParameters(kind,column.type)" maxlength="512"/></label>
  <label class="field">{{t('默认值类型')}}<select v-model="column.defaultMode" :aria-label="t('默认值类型')" :disabled="disabled||column.autoIncrement||!!column.generatedMode&&column.generatedMode!=='none'"><option value="none">{{t('未指定')}}</option><option value="null" :disabled="!column.nullable">NULL</option><option value="literal">{{t('指定值')}}</option><option value="current-timestamp" :disabled="sqlFamily&&!['DATETIME','TIMESTAMP'].includes(column.type)||kind==='clickhouse'&&!['DateTime','DateTime64'].includes(column.type)">CURRENT_TIMESTAMP</option><option value="expression">{{t('表达式')}}</option></select></label>
  <label v-if="column.defaultMode==='literal'||column.defaultMode==='expression'" class="field">{{t('默认值')}}<input v-model="column.defaultValue" :disabled="disabled" maxlength="4096"/></label>
  <label v-if="kind!=='sqlite'" class="field">{{t('注释')}}<input v-model="column.comment" :disabled="disabled" maxlength="1024"/></label>
  <div class="design-checks"><label><input v-model="column.nullable" type="checkbox" @change="setColumnNullable(column)" :disabled="disabled||column.key||kind==='mariadb'&&!!column.generatedMode&&column.generatedMode!=='none'"/>{{t('允许 NULL')}}</label><label><input v-model="column.key" type="checkbox" :disabled="disabled||fixedKey||!!column.generatedMode&&column.generatedMode!=='none'" @change="toggleKey"/>{{t(kind==='clickhouse'?'排序键':'主键')}}</label><label v-if="kind!=='clickhouse'"><input v-model="column.autoIncrement" type="checkbox" :disabled="disabled||(fixedKey&&(!sqlFamily||!column.key))||!integerType(kind,column.type)||!!column.generatedMode&&column.generatedMode!=='none'" @change="toggleAuto"/>{{t('自增')}}</label><label v-if="sqlFamily"><input v-model="column.unsigned" type="checkbox" :disabled="disabled||!integerType(kind,column.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(column.type)"/>UNSIGNED</label></div>
 </div>
 <DesignAdvancedColumnFields v-model="column" :kind="kind" :options="options" :disabled="disabled"/>
</template>
