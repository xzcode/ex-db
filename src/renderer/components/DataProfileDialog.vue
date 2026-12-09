<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {profileColumn} from '../../shared/data-profile'
import {safeMongoGridField} from '../../shared/mongo-grid-draft'
import {serverProfileSupported,type ServerColumnProfile} from '../../shared/server-profile'
import type {OperationResult} from '../../shared/types'
const props=defineProps<{result:OperationResult;mongo:boolean;types?:Record<string,{type?:string}>;initialField?:string;offset:number;serverRun?:(field:string,filtered:boolean)=>Promise<ServerColumnProfile>;busy?:boolean}>()
const emit=defineEmits<{close:[]}>()
const field=ref(props.initialField&&props.result.columns.includes(props.initialField)?props.initialField:props.result.columns[0]||'')
const scope=ref<'page'|'filtered'|'all'>('page'),server=ref<ServerColumnProfile>(),loading=ref(false),error=ref('')
const profile=computed(()=>scope.value==='page'&&field.value?profileColumn(props.result,field.value,props.mongo,props.types?.[field.value]?.type):undefined)
const serverAllowed=computed(()=>!!props.serverRun&&(props.mongo?safeMongoGridField(field.value):serverProfileSupported(props.types?.[field.value]?.type||'')))
watch([field,scope],()=>{server.value=undefined;error.value=''})
async function analyze(){
 if(loading.value||props.busy||!serverAllowed.value||scope.value==='page')return
 const requested=field.value,mode=scope.value
 loading.value=true;error.value='';server.value=undefined
 try{const value=await props.serverRun!(requested,mode==='filtered');if(field.value===requested&&scope.value===mode)server.value=value}
 catch(e){error.value=e instanceof Error?e.message:String(e)}
 finally{loading.value=false}
}
const stats=computed(()=>{
 const p=profile.value,s=server.value
 if(p)return [{name:'记录数',value:p.rows},{name:'非 NULL',value:p.nonNull},{name:'NULL',value:p.nulls},{name:'缺失字段',value:p.missing},{name:'空字符串',value:p.empty},{name:'不同值数量',value:p.distinct},{name:'仅出现一次的值',value:p.unique},{name:'无法精确分析的值',value:p.unknown}]
 if(!s)return []
 return [{name:'记录数',value:s.rows},{name:'非 NULL',value:s.nonNull},{name:'NULL',value:s.nulls},{name:'空字符串',value:s.empty??'—'},{name:'不同值数量',value:s.distinct},{name:'仅出现一次的值',value:s.unique},...(s.missing!==undefined?[{name:'缺失字段',value:s.missing}]:[]),...(s.excluded!==undefined?[{name:'未纳入值分布',value:s.excluded}]:[]),...(s.numericCount!==undefined?[{name:'数值记录数',value:s.numericCount}]:[])]
})
const min=computed(()=>profile.value?.min??server.value?.min),max=computed(()=>profile.value?.max??server.value?.max)
const count=computed(()=>profile.value?.rows??server.value?.rows??0)
const percent=(n:number|string)=>Number(count.value)?100*Number(n)/Number(count.value):0
const frequencies=computed(()=>profile.value?.frequencies??server.value?.frequencies.map(r=>({...r,type:r.type||server.value!.type}))??[])
const other=computed(()=>profile.value?.other??server.value?.other??0)
const quality=computed(()=>{const p=profile.value,s=server.value;return p?[{name:'非 NULL',value:p.nonNull,style:'present'},{name:'NULL',value:p.nulls,style:'null'},{name:'缺失字段',value:p.missing,style:'missing'},{name:'无法精确分析的值',value:p.unknown,style:'unknown'}]:s?[{name:'非 NULL',value:s.nonNull,style:'present'},{name:'NULL',value:s.nulls,style:'null'},...(s.missing!==undefined?[{name:'缺失字段',value:s.missing,style:'missing'}]:[])]:[]})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!loading&&!busy&&emit('close')"><section class="dialog data-profile-dialog" role="dialog" :aria-label="t('数据分析')">
  <header class="dialog-header"><div><h2>{{t('数据分析')}}</h2><span class="muted-text">{{scope==='page'?t('仅分析当前已加载记录，不代表整个数据表。')+' · '+(result.rows.length?offset+1:0)+'–'+(offset+result.rows.length):t('在数据库服务器执行聚合统计。')}}</span></div><button class="icon-button" :aria-label="t('关闭')" :disabled="loading||busy" @click="emit('close')">×</button></header>
  <div class="editor-toolbar"><label class="inline-field">{{t('字段')}}<select v-model="field" :aria-label="t('分析字段')" :disabled="loading||busy"><option v-for="f in result.columns" :key="f">{{f}}</option></select></label>
   <select v-if="serverRun" v-model="scope" :aria-label="t('分析范围')" :disabled="loading||busy"><option value="page">{{t('当前已加载记录')}}</option><option value="filtered">{{t('符合当前筛选的全部记录')}}</option><option value="all">{{t(mongo?'整个集合':'整个数据表')}}</option></select>
   <button v-if="scope!=='page'" class="btn primary small" :disabled="loading||busy||!serverAllowed" @click="analyze">{{t('开始分析')}}</button><span class="muted-text">{{scope==='page'?t('不同值按精确值及类型统计，不使用数据库排序规则。'):t(mongo?'按原始字段统计，忽略投影；数值统计仅包含数值类型。':'服务端统计遵循数据库排序规则；大表可能耗时。')}}</span></div>
  <p v-if="scope!=='page'&&!serverAllowed" class="compact-help">{{t('当前字段不支持全表分析')}}</p><p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="loading" class="compact-help">{{t('正在执行')}}</p>
  <div v-if="profile||server" class="profile-body">
   <div class="profile-stats"><div v-for="item in stats" :key="item.name"><small>{{t(item.name)}}</small><strong>{{item.value}}</strong></div><div v-if="min!==undefined"><small>{{t('最小值')}}</small><strong>{{min}}</strong></div><div v-if="max!==undefined"><small>{{t('最大值')}}</small><strong>{{max}}</strong></div><div v-if="server?.average!==undefined"><small>{{t('平均值')}}</small><strong>{{server.average}}</strong></div><div v-if="server?.stddev!==undefined"><small>{{t('总体标准差')}}</small><strong>{{server.stddev}}</strong></div></div>
   <div class="profile-quality"><span v-for="item in quality" :key="item.name" :style="{width:percent(item.value)+'%'}" :class="'profile-'+item.style"/></div>
   <div class="profile-legend"><span v-for="item in quality" :key="item.name">{{t(item.name)}} {{percent(item.value).toFixed(1)}}%</span></div>
   <template v-if="server?.typeCounts?.length"><h3>{{t('BSON 类型分布')}}</h3><div class="type-distribution"><div v-for="item in server.typeCounts" :key="item.type"><span>{{item.type}}</span><div class="profile-bar"><span :style="{width:percent(item.count)+'%'}"/></div><strong>{{item.count}}</strong><small>{{percent(item.count).toFixed(1)}}%</small></div></div><p v-if="Number(server.excluded)" class="compact-help">{{t('复杂类型及超长字符串不参与不同值和频率统计。')}}</p></template>
   <h3>{{t('值分布')}} · {{t('最多显示前 30 个值')}}</h3>
   <table class="data-table profile-frequency"><thead><tr><th>{{t('字段值')}}</th><th>{{t('类型')}}</th><th>{{t('出现次数')}}</th><th>{{t('占比')}}</th></tr></thead><tbody><tr v-for="(item,i) in frequencies" :key="i"><td :title="item.label">{{item.label===''?t('空字符串'):item.label}}</td><td>{{item.type}}</td><td>{{item.count}}</td><td><div class="profile-bar"><span :style="{width:percent(item.count)+'%'}"/></div>{{percent(item.count).toFixed(1)}}%</td></tr><tr v-if="Number(other)"><td colspan="2">{{t('其他值')}}</td><td>{{other}}</td><td>{{percent(other).toFixed(1)}}%</td></tr></tbody></table>
  </div>
  <footer class="dialog-footer"><button class="btn primary" :disabled="loading||busy" @click="emit('close')">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.data-profile-dialog{width:min(900px,94vw);height:min(680px,88vh);display:flex;flex-direction:column}.profile-body{flex:1;min-height:0;overflow:auto;padding:12px}.profile-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.profile-stats>div{border:1px solid var(--border);padding:9px;display:grid;gap:5px;border-radius:5px}.profile-stats small{color:var(--muted)}.profile-stats strong{font-size:18px;overflow-wrap:anywhere}.profile-quality{height:12px;display:flex;margin-top:14px;border-radius:3px;overflow:hidden;background:var(--input)}.profile-present{background:var(--accent)}.profile-null{background:var(--warning)}.profile-missing{background:var(--muted)}.profile-unknown{background:var(--danger)}.profile-legend{display:flex;flex-wrap:wrap;gap:12px;margin:6px 0 14px;font-size:12px} .type-distribution{display:grid;gap:7px;margin-bottom:12px}.type-distribution>div{display:grid;grid-template-columns:110px minmax(0,1fr) minmax(60px,auto) 66px;align-items:center;gap:9px}.type-distribution .profile-bar{height:10px;margin:0}.type-distribution small{text-align:right;color:var(--muted)}.profile-frequency{table-layout:fixed;width:100%}.profile-frequency th:first-child{width:40%}.profile-frequency td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.profile-bar{height:6px;background:var(--input);margin-bottom:4px}.profile-bar span{display:block;background:var(--accent);height:100%}</style>
