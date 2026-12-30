<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {useDialogFocus} from '../dialog-focus'
import {displayOperationError} from '../../shared/confirmation-cancel'
import type {ExtendedSqlKind} from '../../shared/extended-sql'
import type {NativeStructureReview} from '../../shared/native-structure-review'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'

const props=defineProps<{engine:ExtendedSqlKind;schema:string;entity:string;connection:string;load:()=>Promise<NativeStructureReview>}>()
const emit=defineEmits<{close:[]}>()
const root=ref<HTMLElement>(),searchInput=ref<HTMLInputElement>()
useDialogFocus(root,()=>searchInput.value)
const snapshot=ref<NativeStructureReview>(),busy=ref(false),error=ref(''),notice=ref(''),search=ref(''),tab=ref<'fields'|'indexes'|'constraints'>('fields'),selected=ref(-1)
const labels={fields:'字段',indexes:'索引',constraints:'约束'}
const states={native:'原生目录',summary:'基础摘要',unavailable:'未提供'}
const section=computed(()=>snapshot.value?.[tab.value])
const rows=computed(()=>{
 const needle=search.value.trim().toLocaleLowerCase()
 return (section.value?.rows||[]).map((values,index)=>({values,index})).filter(row=>!needle||row.values.some(value=>value?.toLocaleLowerCase().includes(needle)))
})
const detail=computed(()=>rows.value.find(row=>row.index===selected.value))
let disposed=false,generation=0
watch([tab,search],()=>{selected.value=-1},{flush:'sync'})
async function refresh(){
 if(busy.value||disposed)return
 const ticket=++generation
 snapshot.value=undefined;selected.value=-1;error.value='';notice.value='';busy.value=true
 try{
  const result=await props.load()
  if(disposed||ticket!==generation)return
  if(result.engine!==props.engine||result.schema!==props.schema||result.entity!==props.entity)throw Error('METADATA_INCOMPLETE: 原生结构审阅结果不完整')
  snapshot.value=result
 }catch(e){if(!disposed&&ticket===generation)error.value=displayOperationError(e)}
 finally{if(!disposed&&ticket===generation)busy.value=false}
}
async function output(copy:boolean){
 const result=snapshot.value;if(!result||busy.value||disposed)return
 const content=JSON.stringify(result,null,2),ticket=generation
 busy.value=true;error.value='';notice.value=''
 try{
  if(copy){await window.dbex.copyText(content);if(!disposed&&ticket===generation)notice.value=t('已复制到剪贴板')}
  else await window.dbex.exportFile('ex-db-native-structure-review.json',content,'json')
 }catch(e){if(!disposed&&ticket===generation)error.value=displayOperationError(e)}
 finally{if(!disposed&&ticket===generation)busy.value=false}
}
function close(){if(!busy.value)emit('close')}
function moveTab(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
 const host=event.currentTarget as HTMLElement,buttons=[...host.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],at=buttons.indexOf(event.target as HTMLButtonElement)
 if(at<0||!buttons.length)return
 const direction=getComputedStyle(host).direction==='rtl'?-1:1
 const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowRight'?1:-1)*direction+buttons.length)%buttons.length
 event.preventDefault();buttons[index]?.click();buttons[index]?.focus()
}
onMounted(()=>void refresh())
onBeforeUnmount(()=>{disposed=true;generation++})
</script>
<template>
 <div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()">
  <section ref="root" class="dialog native-structure-review" role="dialog" aria-modal="true" :aria-label="t('原生结构审阅')">
   <header class="dialog-header"><UiIcon name="table"/><div class="review-title"><span class="eyebrow">{{connection}} · {{engine}}</span><h2>{{t('原生结构审阅')}}</h2></div><UiToolButton icon="close" compact variant="quiet" :label="t('关闭')" :disabled="busy" @click="close"/></header>
   <div class="native-review-scope"><div><small>{{t('模式')}} / {{t('对象')}}</small><strong>{{schema}}.{{entity}}</strong></div><span>{{t('只读')}} · {{t('元数据审阅，不执行结构修改。')}}</span><span v-if="snapshot" class="muted-text">{{new Date(snapshot.observedAt).toLocaleTimeString()}}</span></div>
   <div class="native-review-toolbar" role="toolbar" :aria-label="t('原生结构审阅')">
    <div class="native-review-tabs" role="tablist" @keydown="moveTab"><button v-for="(label,key) in labels" :key="key" type="button" role="tab" :aria-selected="tab===key" :tabindex="tab===key?0:-1" :disabled="busy" @click="tab=key">{{t(label)}}<small v-if="snapshot">{{t(states[snapshot[key].availability])}}</small></button></div>
    <input ref="searchInput" v-model="search" :aria-label="t('搜索本页元数据')" :placeholder="t('搜索本页元数据')" :disabled="busy||!snapshot"/>
    <UiToolButton icon="refresh" :label="t('刷新')" :disabled="busy" @click="refresh"/>
   </div>
   <div class="native-review-body">
    <p v-if="busy&&!snapshot" class="native-review-empty" role="status">{{t('正在加载原生结构目录')}}</p>
    <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
    <template v-if="section">
     <div class="native-review-summary"><span>{{t(states[section.availability])}} · {{rows.length}} / {{section.rows.length}} {{t('条记录')}}</span><span v-if="section.note">{{t(section.note)}}</span></div>
     <p v-if="section.availability==='unavailable'" class="native-review-empty">{{t('当前引擎未提供此详细目录。')}}</p>
     <div v-else class="native-review-table"><table><thead><tr><th v-for="column in section.columns" :key="column" scope="col">{{t(column)}}</th></tr></thead><tbody><tr v-for="row in rows" :key="row.index" tabindex="0" :aria-selected="row.index===selected" @click="selected=row.index" @keydown.enter.self="!$event.isComposing&&(selected=row.index)" @keydown.space.self.prevent="selected=row.index"><td v-for="(value,index) in row.values" :key="index" :title="value??t('未知或不适用')">{{value??'—'}}</td></tr></tbody></table><p v-if="!rows.length" class="native-review-empty">{{t(search?'没有匹配的元数据':'目录未返回可见记录。')}}</p></div>
     <section v-if="detail" class="native-review-detail"><h3>{{t('元数据详情')}}</h3><dl><template v-for="(value,index) in detail.values" :key="index"><dt>{{t(section.columns[index]!)}}</dt><dd><pre>{{value??t('未知或不适用')}}</pre></dd></template></dl></section>
    </template>
   </div>
   <footer class="dialog-footer"><span class="muted-text native-review-footer-note">{{notice||t('导出为元数据 JSON，不是可执行的建表脚本。')}}</span><button class="btn secondary" :disabled="busy||!snapshot" @click="output(true)">{{t('复制审阅 JSON')}}</button><button class="btn secondary" :disabled="busy||!snapshot" @click="output(false)">{{t('导出审阅 JSON')}}</button><button class="btn primary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
  </section>
 </div>
</template>
<style scoped>
.native-structure-review{width:min(1120px,calc(100vw - 32px));height:min(760px,calc(100vh - 32px));max-width:none;min-width:0}
.review-title{flex:1;min-width:0}.native-review-scope{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:9px 14px;background:var(--panel);border-bottom:1px solid var(--border);font-size:12px}.native-review-scope>div{display:flex;flex-direction:column;min-width:0;flex:1;gap:3px}.native-review-scope strong{overflow-wrap:anywhere}.native-review-scope small{color:var(--muted)}
.native-review-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:5px 12px;background:var(--toolbar-bg);border-bottom:1px solid var(--border)}.native-review-tabs{display:flex;gap:4px;flex-wrap:wrap;align-items:center}.native-review-tabs>button{display:flex;align-items:center;gap:5px;background:none;color:var(--muted);border:1px solid transparent;padding:6px 10px;font-size:12px}.native-review-tabs>button[aria-selected=true]{background:var(--selected);color:var(--text);border-color:var(--tool-edge)}.native-review-tabs small{font-size:10px;color:var(--muted)}.native-review-toolbar>input{margin-inline-start:auto;width:180px;flex:0 1 180px;font-size:12px}
.native-review-body{display:flex;flex-direction:column;gap:8px;padding:10px 14px;flex:1;min-height:0;overflow:auto}.native-review-summary{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--muted)}.native-review-empty{padding:24px;text-align:center;color:var(--muted)}.native-review-table{overflow:auto;border:1px solid var(--border);flex:1;min-height:100px}.native-review-table table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:12px;white-space:nowrap}.native-review-table th{position:sticky;top:0;z-index:1;background:var(--header-bg);text-align:start}.native-review-table td,.native-review-table th{padding:7px 9px;border-inline-end:1px solid var(--border-soft);border-bottom:1px solid var(--border-soft);max-width:380px;overflow:hidden;text-overflow:ellipsis}.native-review-table tr[aria-selected=true] td{background:var(--selected)}.native-review-table tr:focus-visible{outline-offset:-2px}
.native-review-detail{max-height:38%;min-height:90px;overflow:auto;border:1px solid var(--border);padding:10px;background:var(--panel-raised);flex:none}.native-review-detail h3{margin:0 0 6px}.native-review-detail dl{display:grid;grid-template-columns:minmax(100px,22%) minmax(0,1fr);gap:5px 10px;margin:0;font-size:12px}.native-review-detail dt{color:var(--muted)}.native-review-detail dd{margin:0;min-width:0}.native-review-detail pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:12px}.native-review-footer-note{margin-inline-end:auto;flex:1;min-width:150px;font-size:12px}
</style>
