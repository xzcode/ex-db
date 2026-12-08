<script setup lang="ts">
import {computed,ref} from 'vue'
import {t} from '../i18n'
import {profileColumn} from '../../shared/data-profile'
import type {OperationResult} from '../../shared/types'
const props=defineProps<{result:OperationResult;mongo:boolean;types?:Record<string,{type?:string}>;initialField?:string;offset:number}>()
const emit=defineEmits<{close:[]}>()
const field=ref(props.initialField&&props.result.columns.includes(props.initialField)?props.initialField:props.result.columns[0]||'')
const profile=computed(()=>field.value?profileColumn(props.result,field.value,props.mongo,props.types?.[field.value]?.type):undefined)
const stats=computed(()=>{const p=profile.value;if(!p)return [];return [{name:'记录数',value:p.rows},{name:'非 NULL',value:p.nonNull},{name:'NULL',value:p.nulls},{name:'缺失字段',value:p.missing},{name:'空字符串',value:p.empty},{name:'不同值数量',value:p.distinct},{name:'仅出现一次的值',value:p.unique},{name:'无法精确分析的值',value:p.unknown}]})
const percent=(n:number)=>profile.value?.rows?100*n/profile.value.rows:0
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="emit('close')"><section class="dialog data-profile-dialog" role="dialog" :aria-label="t('数据分析')">
  <header class="dialog-header"><div><h2>{{t('数据分析')}}</h2><span class="muted-text">{{t('仅分析当前已加载记录，不代表整个数据表。')}} · {{offset+1}}–{{offset+result.rows.length}}</span></div><button class="icon-button" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <div class="editor-toolbar"><label class="inline-field">{{t('字段')}}<select v-model="field" :aria-label="t('分析字段')"><option v-for="f in result.columns" :key="f">{{f}}</option></select></label><span class="muted-text">{{t('不同值按精确值及类型统计，不使用数据库排序规则。')}}</span></div>
  <div v-if="profile" class="profile-body">
   <div class="profile-stats"><div v-for="item in stats" :key="item.name"><small>{{t(item.name)}}</small><strong>{{item.value}}</strong></div><div v-if="profile.min!==undefined"><small>{{t('最小值')}}</small><strong>{{profile.min}}</strong></div><div v-if="profile.max!==undefined"><small>{{t('最大值')}}</small><strong>{{profile.max}}</strong></div></div>
   <div class="profile-quality"><span :style="{width:percent(profile.nonNull)+'%'}" class="profile-present"/><span :style="{width:percent(profile.nulls)+'%'}" class="profile-null"/><span :style="{width:percent(profile.missing)+'%'}" class="profile-missing"/><span :style="{width:percent(profile.unknown)+'%'}" class="profile-unknown"/></div>
   <div class="profile-legend"><span>{{t('非 NULL')}} {{percent(profile.nonNull).toFixed(1)}}%</span><span>NULL {{percent(profile.nulls).toFixed(1)}}%</span><span>{{t('缺失字段')}} {{percent(profile.missing).toFixed(1)}}%</span><span>{{t('无法精确分析的值')}} {{percent(profile.unknown).toFixed(1)}}%</span></div>
   <h3>{{t('值分布')}} · {{t('最多显示前 30 个值')}}</h3>
   <table class="data-table profile-frequency"><thead><tr><th>{{t('字段值')}}</th><th>{{t('类型')}}</th><th>{{t('出现次数')}}</th><th>{{t('占比')}}</th></tr></thead><tbody><tr v-for="(item,i) in profile.frequencies" :key="i"><td :title="item.label">{{item.label===''?t('空字符串'):item.label}}</td><td>{{item.type}}</td><td>{{item.count}}</td><td><div class="profile-bar"><span :style="{width:percent(item.count)+'%'}"/></div>{{percent(item.count).toFixed(1)}}%</td></tr><tr v-if="profile.other"><td colspan="2">{{t('其他值')}}</td><td>{{profile.other}}</td><td>{{percent(profile.other).toFixed(1)}}%</td></tr></tbody></table>
  </div>
  <footer class="dialog-footer"><button class="btn primary" @click="emit('close')">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.data-profile-dialog{width:min(900px,94vw);height:min(680px,88vh);display:flex;flex-direction:column}.profile-body{flex:1;min-height:0;overflow:auto;padding:12px}.profile-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.profile-stats>div{border:1px solid var(--border);padding:9px;display:grid;gap:5px;border-radius:5px}.profile-stats small{color:var(--muted)}.profile-stats strong{font-size:18px;overflow-wrap:anywhere}.profile-quality{height:12px;display:flex;margin-top:14px;border-radius:3px;overflow:hidden;background:var(--input)}.profile-present{background:var(--accent)}.profile-null{background:var(--warning)}.profile-missing{background:var(--muted)}.profile-unknown{background:var(--danger)}.profile-legend{display:flex;flex-wrap:wrap;gap:12px;margin:6px 0 14px;font-size:12px}.profile-frequency{table-layout:fixed;width:100%}.profile-frequency th:first-child{width:40%}.profile-frequency td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.profile-bar{height:6px;background:var(--input);margin-bottom:4px}.profile-bar span{display:block;background:var(--accent);height:100%}</style>
