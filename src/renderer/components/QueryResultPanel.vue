<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,nextTick,reactive,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import type {OperationResult,DatabaseKind} from '../../shared/types'
import {cellDraftKey,type CellDraft} from '../../shared/grid-edit'
import {resultJSON} from '../../shared/query-results'
import {mongoFieldText} from '../../shared/bson-editor'
import {csvFromRows} from '../data-format'
import ResultGrid from './ResultGrid.vue'
import BsonDocumentTree from './BsonDocumentTree.vue'
import FieldValueDialog from './FieldValueDialog.vue'
import DataProfileDialog from './DataProfileDialog.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {queryResultName,resultTabLabel} from '../../shared/query-result-names'
const props=defineProps<{result?:OperationResult;kind:DatabaseKind;offset:number;queryText:string;busy:boolean;active:boolean;error:string;notice:string;canBack:boolean;canFirst:boolean;canNext:boolean;canRefresh?:boolean;editable?:(index:number)=>boolean;canAdd?:boolean;canRemove?:boolean;runId:number;sourceLabel:string;bulkAvailable?:boolean;bulkMode?:boolean;bulkCount?:number;bulkPendingCount?:number;bulkBlocked?:boolean;bulkError?:string;bulkInline?:CellDraft;bulkDrafts?:Record<string,string>;bulkCellText?:(row:number,field:string)=>string|undefined}>()
const emit=defineEmits<{page:[direction:'first'|'prev'|'next'|'refresh'];edit:[index:number];add:[];remove:[index:number];draft:[index:number,action:'duplicate'|'null'|'empty',field?:string];collapse:[];bulkStart:[];bulkSave:[];bulkDiscard:[];bulkStage:[drafts:CellDraft[]];bulkInlineBegin:[row:number,field:string];bulkInlineInput:[text:string];bulkInlineFinish:[cancel:boolean]}>()
type Snapshot={id:number;data:OperationResult;offset:number;queryText:string;sourceLabel:string;time:number;label?:string}
const pins=ref<Snapshot[]>([]),pinId=ref<number>(),tab=ref<'messages'|'summary'|'data'>('data'),view=ref<'grid'|'tree'|'json'>('grid')
const selected=ref(-1),colors=ref(true),cell=ref<{title:string;text:string;document?:string;index:number}>()
const resultTabs=ref<HTMLElement>()
// A late clipboard/export failure belongs to the result that initiated it.
// Weak keys avoid retaining large result pages after a query is replaced.
const resultErrors=reactive(new WeakMap<OperationResult,string>())
const resultActions=new WeakMap<OperationResult,number>()
const binaryCell=ref<{field:string;value:string}>(),profile=ref(false)
const pinRename=ref<number>(),pinName=ref(''),pinNameInput=ref<HTMLInputElement>()
let renameOrigin:HTMLElement|undefined
const currentName=ref<string>()
let nextId=0
const pinned=computed(()=>pins.value.find(p=>p.id===pinId.value))
const data=computed(()=>pinned.value?.data||props.result)
const currentOffset=computed(()=>pinned.value?.offset??props.offset)
const source=computed(()=>pinned.value?.sourceLabel||props.sourceLabel)
const text=computed(()=>pinned.value?.queryText||props.queryText)
const localError=computed(()=>data.value?resultErrors.get(data.value)||'':'')
const document=computed(()=>data.value?.documents?.[selected.value])
const hasSelection=computed(()=>Number.isInteger(selected.value)&&selected.value>=0&&!!data.value?.rows[selected.value])
function editable(index:number){return !pinned.value&&!props.busy&&!props.bulkMode&&Number.isInteger(index)&&index>=0&&!!data.value?.rows[index]&&!!props.editable?.(index)}
const canEdit=computed(()=>editable(selected.value))
const canAdd=computed(()=>!pinned.value&&!props.busy&&!props.bulkMode&&!!props.canAdd)
const canBulk=computed(()=>!pinned.value&&!props.busy&&!!props.bulkAvailable&&!props.bulkBlocked)
const pendingBulkCount=computed(()=>{
 if(props.bulkPendingCount!==undefined)return props.bulkPendingCount
 const count=props.bulkCount||0,inline=props.bulkInline
 if(!inline)return count
 const original=props.bulkCellText?.(inline.row,inline.field)
 if(original===undefined)return count
 const staged=Object.hasOwn(props.bulkDrafts||{},cellDraftKey(inline.row,inline.field))
 return Math.max(0,count-(staged?1:0)+(inline.text!==original?1:0))
})
const maxPins=10,maxPinBytes=32*1024*1024
const size=(r:OperationResult)=>new TextEncoder().encode(JSON.stringify(r)).length
const canPin=computed(()=>!!props.result&&!pinned.value&&!props.busy&&!props.bulkMode&&pins.value.length<maxPins&&pins.value.reduce((n,p)=>n+size(p.data),0)+size(props.result)<=maxPinBytes)
const currentLabel=computed(()=>currentName.value||resultTabLabel(props.queryText,1,t('结果')))
function pinLabel(p:Snapshot){return p.label||queryResultName(p.queryText)||t('固定结果')+' '+p.id}
function beginRename(id:number){
 if(props.bulkMode||props.busy)return
 const target=pins.value.find(p=>p.id===id);if(id!==0&&!target)return
 const active=globalThis.document.activeElement;renameOrigin=active instanceof HTMLElement?active:undefined
 pinRename.value=id;pinName.value=id===0?currentLabel.value:pinLabel(target!)
 void nextTick(()=>{if(pinRename.value===id&&props.active){pinNameInput.value?.focus({preventScroll:true});pinNameInput.value?.select()}})
}
function closeRename(restore=true){
 const origin=renameOrigin,dialog=pinNameInput.value?.closest('[role="dialog"]'),focused=!!dialog?.contains(globalThis.document.activeElement)
 renameOrigin=undefined;pinRename.value=undefined
 if(restore&&focused)void nextTick(()=>{
  const active=globalThis.document.activeElement
  if(!props.active||!origin?.isConnected||!origin.getClientRects().length||active!==globalThis.document.body&&active?.isConnected)return
  if([...globalThis.document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some(modal=>modal.getClientRects().length&&!modal.contains(origin)))return
  origin.focus({preventScroll:true})
 })
}
function rename(){const label=pinName.value.trim();if(!label||label.length>80||/[\u0000-\u001f\u007f]/.test(label))return;if(pinRename.value===0)currentName.value=label;else{const p=pins.value.find(p=>p.id===pinRename.value);if(p)p.label=label}closeRename()}
function selectNumber(index:number){if(props.bulkMode)return;if(index<pins.value.length)choose(pins.value[index]!.id);else if(index===pins.value.length)choose()}
defineExpose({selectNumber})
const selectedRaw=computed(()=>document.value||JSON.stringify(data.value?.rawRows?.[selected.value]||data.value?.rows[selected.value]||{},null,2))
const jsonText=computed(()=>data.value?resultJSON(data.value):'')
watch(()=>props.runId,()=>{currentName.value=undefined;profile.value=false;closeRename(false);pinId.value=undefined;tab.value=props.error?'messages':props.result?.rows.length?'data':'summary';selected.value=props.result?.rows.length?0:-1;cell.value=undefined})
watch(()=>props.error,v=>{if(v&&!pinned.value&&!props.bulkMode)tab.value='messages'})
watch(()=>props.bulkMode,v=>{if(v){pinId.value=undefined;tab.value='data';view.value='grid';cell.value=undefined}})
watch(data,v=>{profile.value=false;selected.value=v?.rows.length?0:-1;cell.value=undefined;binaryCell.value=undefined;if(!v?.documents&&view.value==='tree')view.value='grid'})
watch(()=>props.active,active=>{if(!active){cell.value=undefined;binaryCell.value=undefined;profile.value=false;closeRename(false)}})
function pin(){
 if(!canPin.value||!props.result)return
 pins.value.push({id:++nextId,data:JSON.parse(JSON.stringify(props.result)),offset:props.offset,queryText:props.queryText,sourceLabel:props.sourceLabel,time:Date.now(),...(currentName.value?{label:currentName.value}:{})})
 pinId.value=nextId;tab.value='data'
}
async function unpin(id:number){
 if(props.bulkMode)return
 const removed=resultTabs.value?.querySelector(`[data-pin-id="${id}"]`),restore=!!removed?.contains(globalThis.document.activeElement)
 pins.value=pins.value.filter(p=>p.id!==id);if(pinId.value===id)pinId.value=undefined
 if(restore){await nextTick();resultTabs.value?.querySelector<HTMLButtonElement>('[data-result-nav][aria-pressed="true"]')?.focus({preventScroll:true})}
}
function choose(id?:number){if(props.bulkMode||id!==undefined&&!pins.value.some(p=>p.id===id))return;pinId.value=id;tab.value='data'}
function commandKey(event:KeyboardEvent){
 if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing||!(event.currentTarget instanceof HTMLElement)||!(event.target instanceof HTMLButtonElement))return
 if(event.key==='F2'&&event.target.dataset.resultId!==undefined){event.preventDefault();event.stopPropagation();beginRename(Number(event.target.dataset.resultId));return}
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
 const host=event.currentTarget,selector=host===resultTabs.value?'button[data-result-nav]:not(:disabled)':'button:not(:disabled)'
 const buttons=[...host.querySelectorAll<HTMLButtonElement>(selector)].filter(button=>button.getClientRects().length)
 if(!buttons.length)return
 const at=buttons.indexOf(event.target),rtl=getComputedStyle(host).direction==='rtl',step=(event.key==='ArrowRight'?1:-1)*(rtl?-1:1)
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:at<0?0:(at+step+buttons.length)%buttons.length
 event.preventDefault();event.stopPropagation();buttons[next]?.focus({preventScroll:true});buttons[next]?.scrollIntoView({block:'nearest',inline:'nearest'})
}
async function action(fn:()=>Promise<unknown>){
 const target=data.value;if(!target)return
 const version=(resultActions.get(target)||0)+1;resultActions.set(target,version);resultErrors.delete(target)
 try{await fn()}catch(e){if(resultActions.get(target)===version)resultErrors.set(target,displayOperationError(e))}
}
function copy(){if(!props.bulkMode&&data.value?.rows.length)void action(()=>window.dbex.copyText(hasSelection.value?selectedRaw.value:jsonText.value))}
function exportData(format:'csv'|'json'){
 if(props.bulkMode||!data.value)return
 const current=data.value
 void action(()=>{const rows=current.documents?.map(doc=>Object.fromEntries(Object.entries(JSON.parse(doc)).map(([key,value])=>[key,value!==null&&typeof value==='object'?JSON.stringify(value):value])))||current.rawRows||current.rows;return window.dbex.exportFile('query-result.'+format,format==='json'?resultJSON(current):csvFromRows(current.columns,rows),format)})
}
function exportRows(indices:number[]){
 const current=data.value;if(props.bulkMode||!current||!indices.length)return
 void action(async()=>{
  const rows=[...new Set(indices)].filter(i=>Number.isInteger(i)&&i>=0&&i<current.rows.length)
  if(!rows.length)return
  if(!current.documents&&!current.rawRows)throw Error('当前仅有预览值；不能据此覆盖完整字段。')
  const content=current.documents?'['+rows.map(i=>current.documents![i]!).join(',\n')+']':JSON.stringify(rows.map(i=>current.rawRows![i]),null,2)
  await window.dbex.exportFile('query-selected.json',content,'json')
 })
}
function viewRow(index:number,field?:string){
 if(!data.value?.rows[index])return
 selected.value=index
 if(field!==undefined&&data.value.binaryCells?.[index]&&Object.hasOwn(data.value.binaryCells[index]!,field)){binaryCell.value={field,value:JSON.stringify({$dbexBinary:data.value.binaryCells[index]![field]})};return}
 const raw=data.value.documents?.[index],row=data.value.rawRows?.[index]||data.value.rows[index]!
 const value=field===undefined?raw||JSON.stringify(row,null,2):raw?mongoFieldText(raw,data.value.bsonTypes?.[index],field)??String(row[field]??''):row[field]===null?'NULL':String(row[field]??'')
 cell.value={title:field||t(raw?'查看文档':'查看记录'),text:value,document:field===undefined?raw:undefined,index}
}
function documentAction(action:string,index:number,field?:string){
 if(!data.value?.documents?.[index])return
 if(action==='copy-value'&&field!==undefined){const value=mongoFieldText(data.value.documents[index]!,data.value.bsonTypes?.[index],field);if(value!==undefined)void actionCopy(value)}
 else if(action==='copy-document')void actionCopy(data.value.documents[index]!)
 else if(action==='delete'&&editable(index)&&props.canRemove!==false)emit('remove',index)
 else if(action==='add'&&canAdd.value)emit('add')
 else if(editable(index)&&(action==='duplicate'||action==='null'||action==='empty'))emit('draft',index,action,field)
}
function actionCopy(value:string){return action(()=>window.dbex.copyText(value))}
function edit(index:number){if(editable(index))emit('edit',index)}
function remove(){if(canEdit.value&&props.canRemove!==false)emit('remove',selected.value)}
</script>
<template>
 <section class="query-result-panel" :aria-busy="busy&&!pinned">
  <div class="query-result-tabbar">
   <nav ref="resultTabs" class="query-result-tabs" role="toolbar" :aria-label="t('结果标签')" @keydown="commandKey">
    <button type="button" data-result-nav :class="{active:tab==='messages'}" :aria-pressed="tab==='messages'" :disabled="bulkMode" @click="pinId=undefined;tab='messages'"><UiIcon name="info"/><span>{{t('消息')}}</span><span v-if="error" class="query-error-dot" :aria-label="t('错误')">●</span></button>
    <button type="button" data-result-nav :class="{active:tab==='summary'}" :aria-pressed="tab==='summary'" :disabled="bulkMode" @click="tab='summary'"><UiIcon name="analytics"/><span>{{t('摘要')}}</span></button>
    <span class="result-tab" v-for="p in pins" :key="p.id" :data-pin-id="p.id" :class="{active:tab==='data'&&pinId===p.id}"><button type="button" data-result-nav :data-result-id="p.id" aria-keyshortcuts="F2" :aria-pressed="tab==='data'&&pinId===p.id" :title="p.sourceLabel+' · '+new Date(p.time).toLocaleString()+'\n'+p.queryText" :disabled="bulkMode" @click="choose(p.id)" @dblclick.stop="beginRename(p.id)"><UiIcon name="pin"/><span>{{pinLabel(p)}}</span></button><button type="button" class="result-pin-close" :aria-label="t('取消固定')+' '+p.id" :title="t('取消固定')" :disabled="bulkMode" @click="unpin(p.id)"><UiIcon name="close"/></button></span>
    <button type="button" data-result-nav data-result-id="0" aria-keyshortcuts="F2" :class="{active:tab==='data'&&!pinned}" :aria-pressed="tab==='data'&&!pinned" :title="sourceLabel+'\n'+queryText" @click="choose()" @dblclick.stop="beginRename(0)"><UiIcon name="table"/><span>{{currentLabel}}</span></button>
   </nav>
   <UiToolButton class="query-collapse" icon="chevron-down" :label="t('收起结果集')" compact :disabled="bulkMode" @click="emit('collapse')"/>
  </div>
  <div v-if="tab==='messages'" class="query-result-text">
   <p v-if="error" class="inline-message error">{{localize(error)}}</p>
   <p v-if="notice">{{localize(notice)}}</p>
   <p v-if="!error&&!notice" class="muted-text">{{t('暂无执行消息')}}</p>
  </div>
  <div v-else-if="tab==='summary'" class="query-result-text">
   <dl><dt>{{t('连接')}}</dt><dd>{{source}}</dd><dt>{{t('记录数')}}</dt><dd>{{data?.rows.length||0}}</dd><dt>{{t('耗时')}}</dt><dd>{{data?.durationMs===undefined?'—':data.durationMs+' ms'}}</dd><dt>{{t('受影响行数')}}</dt><dd>{{data?.affectedRows??'—'}}</dd><dt>{{t('结果状态')}}</dt><dd>{{pinned?t('固定快照'):!data?t('尚未执行'):data.nextOffset!==undefined?t('还有更多记录'):data.truncated?t('结果已截断'):t('操作已完成')}}</dd></dl>
   <pre v-if="text">{{text}}</pre>
  </div>
  <template v-else>
   <div class="query-result-toolbar ui-toolbar" role="toolbar" :aria-label="t('结果工具栏')" @keydown="commandKey">
    <div class="ui-tool-group query-record-actions" role="group" :aria-label="t('记录操作')">
     <UiToolButton icon="view" :label="t('查看记录')" :disabled="!hasSelection" @click="viewRow(selected)"/>
     <UiToolButton icon="edit" :label="t('编辑')" :disabled="!canEdit" @click="edit(selected)"/>
     <UiToolButton icon="add" :label="t('新增')" :disabled="!canAdd" @click="emit('add')"/>
     <UiToolButton icon="trash" :label="t('删除')" variant="danger" :disabled="!canEdit||canRemove===false" @click="remove"/>
    </div>
    <div v-if="bulkAvailable&&!bulkMode&&!pinned" class="ui-tool-group query-edit-actions">
     <UiToolButton icon="grid" :label="t('批量编辑')" :disabled="!canBulk" @click="emit('bulkStart')"/>
    </div>
    <span class="toolbar-spacer"/>
    <div class="ui-tool-group query-export-actions" role="group" :aria-label="t('复制与导出')">
     <UiToolButton icon="copy" :label="t('复制')" :disabled="bulkMode||!data?.rows.length" :title="t('复制当前记录')" @click="copy"/>
     <UiToolButton icon="file-json" :label="t('导出当前页 JSON')" :disabled="bulkMode||!data?.rows.length" @click="exportData('json')"/>
     <UiToolButton icon="file-csv" label="CSV" :title="t('导出当前页 CSV')" :disabled="bulkMode||!data?.rows.length" @click="exportData('csv')"/>
    </div>
    <div class="ui-tool-group query-view-actions" role="group" :aria-label="t('结果视图')">
     <UiToolButton icon="palette" :label="t('类型配色')" :active="colors" compact @click="colors=!colors"/>
     <UiToolButton icon="analytics" :label="t('数据分析')" :disabled="bulkMode||!data?.columns.length||!data.rows.length" @click="profile=true"/>
     <UiToolButton icon="pin" :label="t('固定结果')" :disabled="bulkMode||!canPin" :title="t('最多固定 10 个结果，总计 32 MiB')" @click="pin"/>
    </div>
   </div>
   <div v-if="bulkMode" class="query-bulk-bar" :class="{'has-changes':pendingBulkCount>0}" role="group" :aria-label="t('待保存修改')">
    <span class="query-bulk-status" role="status"><UiIcon :name="pendingBulkCount?'edit':'check'"/>{{t(pendingBulkCount?'待保存修改':'暂无待保存修改')}}<strong v-if="pendingBulkCount">{{pendingBulkCount}}</strong></span>
    <span class="toolbar-spacer"/>
    <UiToolButton icon="save" :label="t('保存全部修改')" variant="primary" :disabled="!canBulk||!pendingBulkCount" @click="emit('bulkSave')"/>
    <UiToolButton icon="close" :label="t('取消全部修改')" :disabled="busy" @click="emit('bulkDiscard')"/>
   </div>
   <div v-if="bulkMode&&bulkError" role="alert" class="inline-message error">{{localize(bulkError)}}<template v-if="bulkBlocked"> · {{t('请取消修改并刷新结果后重试。')}}</template></div>
   <div v-if="localError" role="alert" class="inline-message error">{{localize(localError)}}</div>
   <template v-if="data">
    <ResultGrid v-if="view==='grid'" :columns="data.columns" :rows="data.rows" :binary-cells="data.binaryCells" :documents="data.documents" :bson-types="data.bsonTypes" :column-types="data.columnTypes" :sqlite-types="data.sqliteTypes" :null-cells="data.nullCells" :relational-kind="kind==='mongodb'||kind==='redis'||kind==='sqlite'?undefined:kind" :offset="currentOffset" :active="active" :selected="selected" :show-colors="colors" :resize-all="true" workspace-tools :export-selection="!bulkMode" :inline-cell="bulkMode?bulkInline:undefined" :inline-drafts="bulkMode?bulkDrafts:undefined" :editable-cell-text="bulkMode&&canBulk?bulkCellText:undefined" :can-inline-edit="bulkMode&&canBulk?(row,field)=>bulkCellText?.(row,field)!==undefined:undefined" @stage-cells="cells=>{if(bulkMode&&canBulk)emit('bulkStage',cells)}" @inline-begin="(row,field)=>emit('bulkInlineBegin',row,field)" @inline-input="value=>emit('bulkInlineInput',value)" @inline-finish="cancel=>emit('bulkInlineFinish',cancel)" @export-rows="exportRows" :document-menu="!!data.documents?.length" :can-edit-document="canEdit" :can-add-document="canAdd" @select="selected=$event" @cell-view="viewRow" @open="viewRow($event)" @document-view="viewRow($event)" @document-edit="edit($event)" @document-action="documentAction"/>
    <div v-else-if="view==='tree'" class="query-result-tree">
     <div class="result-document-list"><button type="button" v-for="(row,i) in data.rows" :key="i" :class="{active:i===selected}" :aria-pressed="i===selected" @click="selected=i">{{currentOffset+i+1}} · {{row._id||t('文档')}}</button></div>
     <BsonDocumentTree v-if="document" :document="document" :metadata="data.bsonTypes?.[selected]"/>
    </div>
    <pre v-else class="query-result-json">{{jsonText}}</pre>
   </template>
   <div v-else class="empty-state query-result-empty"><UiIcon name="table"/><strong>{{t('运行查询查看结果')}}</strong></div>
   <footer class="result-footer query-result-footer">
    <div class="query-result-status" :title="source">
     <span class="query-row-count">{{data?.rows.length||0}} {{t('条记录')}}<template v-if="data?.rows.length"> · {{currentOffset+1}}–{{currentOffset+data.rows.length}}</template></span>
     <span v-if="pinned" class="query-snapshot-badge" :title="pinned.sourceLabel+' · '+new Date(pinned.time).toLocaleString()"><UiIcon name="lock"/>{{t('固定快照')}}<time class="query-snapshot-time" :datetime="new Date(pinned.time).toISOString()">{{new Date(pinned.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}}</time><span class="query-snapshot-source"> · {{pinned.sourceLabel}}</span></span>
     <span v-else-if="data?.nextOffset!==undefined" class="query-result-hint">{{t('还有更多记录')}}</span><span v-else-if="data?.truncated" class="query-result-hint">{{t('结果已截断')}}</span>
     <span v-if="data?.durationMs!==undefined" class="query-duration" :title="t('耗时')">{{data.durationMs}} ms</span>
    </div>
    <div class="query-result-pagination ui-tool-group" role="toolbar" :aria-label="t('分页')" @keydown="commandKey">
     <UiToolButton icon="first" :label="t('第一页')" compact :disabled="bulkMode||busy||!!pinned||!canFirst" @click="emit('page','first')"/>
     <UiToolButton icon="chevron-left" :label="t('上一页')" compact :disabled="bulkMode||busy||!!pinned||!canBack" @click="emit('page','prev')"/>
     <UiToolButton icon="chevron-right" :label="t('下一页')" compact :disabled="bulkMode||busy||!!pinned||!canNext" @click="emit('page','next')"/>
     <UiToolButton icon="refresh" :label="t('刷新')" compact :disabled="busy||!!pinned||!canRefresh||!!bulkMode&&(pendingBulkCount>0||!!bulkBlocked)" @click="emit('page','refresh')"/>
    </div>
    <div class="result-view-buttons ui-tool-group" role="toolbar" :aria-label="t('结果视图')" @keydown="commandKey">
     <UiToolButton icon="table" :label="t('表格')" :active="view==='grid'" @click="view='grid'"/>
     <UiToolButton icon="model" :label="t('文档树')" :active="view==='tree'" :disabled="bulkMode||!data?.documents?.length" @click="view='tree'"/>
     <UiToolButton icon="code" label="JSON" :active="view==='json'" :disabled="bulkMode" @click="view='json'"/>
    </div>
   </footer>
  </template>
  <DataProfileDialog v-if="profile&&data&&active" :result="data"  :mongo="kind==='mongodb'" :types="Object.fromEntries(data.columns.map((f,i)=>[f,{type:data?.columnTypes?.[i]}]))" :offset="currentOffset" @close="profile=false"/>
  <Teleport to="body"><div v-if="pinRename!==undefined&&active" class="modal-backdrop" @keydown.esc.prevent.stop="closeRename()"><section class="dialog" role="dialog" aria-modal="true" :aria-label="t('结果标签名称')"><header class="dialog-header"><h2>{{t('结果标签名称')}}</h2></header><div class="dialog-body"><label class="field field-wide">{{t('结果标签名称')}}<input ref="pinNameInput" v-model="pinName" :aria-label="t('结果标签名称')" maxlength="80" @keydown.enter.prevent="rename"/></label></div><footer class="dialog-footer"><button class="btn secondary" @click="closeRename()">{{t('取消')}}</button><button class="btn primary" :disabled="!pinName.trim()" @click="rename">{{t('确认')}}</button></footer></section></div></Teleport>
  <FieldValueDialog v-if="binaryCell&&active" :field="binaryCell.field" type="BINARY" :value="binaryCell.value" :editable="false" :exact="true" :mongo="false" @close="binaryCell=undefined"/>
  <Teleport to="body"><div v-if="cell&&active" class="modal-backdrop"><section class="dialog query-cell-dialog" role="dialog" :aria-label="cell.title"><header class="dialog-header"><h2>{{cell.title}}</h2><button class="icon-button" :aria-label="t('关闭')" @click="cell=undefined">×</button></header><BsonDocumentTree v-if="cell.document" :document="cell.document" :metadata="data?.bsonTypes?.[cell.index]"/><pre v-else>{{cell.text}}</pre><footer class="dialog-footer"><button class="btn secondary" @click="actionCopy(cell.text)">{{t('复制')}}</button><button class="btn primary" @click="cell=undefined">{{t('关闭')}}</button></footer></section></div></Teleport>
 </section>
</template>
<style scoped>
.query-result-panel{display:flex;flex:1;min-width:0;min-height:0;overflow:hidden;flex-direction:column;background:var(--panel);container-type:inline-size;container-name:query-results}
.query-result-tabbar{display:flex;align-items:center;flex:none;min-width:0;min-height:34px;background:var(--tabs-bg);border-bottom:1px solid var(--border);padding-inline:7px 5px;gap:5px}
.query-result-tabs{display:flex;align-items:stretch;gap:2px;overflow-x:auto;min-width:0;flex:1;scrollbar-width:thin}
.query-result-tabs button{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none;min-width:0;max-width:230px;min-height:32px;padding:5px 9px;background:transparent;border:0;border-bottom:2px solid transparent;color:var(--muted);font-size:12px;line-height:18px;white-space:nowrap;border-radius:3px 3px 0 0}
.query-result-tabs button>span{overflow:hidden;text-overflow:ellipsis;min-width:0}
.query-result-tabs button>.ui-icon{width:15px;height:15px}
.query-result-tabs button:hover:not(:disabled){background:var(--tool-hover);color:var(--text)}
.query-result-tabs button.active,.result-tab.active{background:var(--panel);color:var(--accent);border-bottom-color:var(--accent)}
.result-tab{display:flex;align-items:stretch;min-width:0;max-width:260px;flex:none;border-bottom:2px solid transparent;border-radius:3px 3px 0 0}
.result-tab>button{flex:1;min-height:30px;border-bottom:0}
.result-tab.active>button:first-child{color:var(--accent)}
.result-tab>.result-pin-close{flex:none;width:23px;padding:4px;color:var(--muted)}
.result-pin-close>.ui-icon{width:13px;height:13px}
.query-collapse{flex:none}
.query-error-dot{color:var(--danger);font-size:9px;margin-inline-start:1px}
.query-result-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:5px 8px;background:var(--toolbar-bg);border-bottom:1px solid var(--border);flex:none;min-width:0}
.query-result-toolbar>.ui-tool-group+.ui-tool-group{border-inline-start:1px solid var(--border);padding-inline-start:7px}
.query-result-toolbar .query-record-actions :deep(.ui-tool-button:first-child .ui-icon){color:var(--accent)}
.query-result-toolbar .query-export-actions{border-inline-start:1px solid var(--border);padding-inline-start:7px}
.query-result-toolbar :deep(.ui-tool-button){font-size:12px;min-height:28px}
.query-bulk-bar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:5px 8px;border-bottom:1px solid var(--border);background:var(--toolbar-bg);flex:none}
.query-bulk-bar.has-changes{background:color-mix(in srgb,var(--accent) 6%,var(--panel))}
.query-bulk-status{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:12px;color:var(--muted)}
.query-bulk-status>.ui-icon{width:15px;height:15px}
.has-changes .query-bulk-status{color:var(--accent)}
.query-bulk-status strong{font-size:11px;line-height:18px;min-width:18px;text-align:center;padding-inline:3px;border-radius:3px;background:var(--selected)}
.query-result-text,.query-result-json{flex:1;min-height:0;overflow:auto;padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere}
.query-result-text dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:10px 20px;margin:0 0 16px}
.query-result-text dd{margin:0;overflow-wrap:anywhere}.query-result-text dt{color:var(--muted)}
.query-result-text pre{margin:0;padding:12px;border:1px solid var(--border-soft);border-radius:3px;background:var(--toolbar-bg);font:12px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.query-result-json{margin:0;font:12px ui-monospace,monospace;user-select:text}
.query-result-tree{display:flex;min-height:0;flex:1;overflow:hidden}
.result-document-list{width:180px;max-width:40%;overflow:auto;flex:none;border-inline-end:1px solid var(--border)}
.result-document-list button{display:block;text-align:start;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:transparent;border:0;padding:7px;color:var(--text)}
.result-document-list button.active{background:var(--selected)}
.query-result-tree :deep(.bson-document-tree){flex:1;min-width:0;overflow:auto}
.query-result-footer{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;flex:none;min-width:0;padding:4px 8px;gap:8px;border-top:1px solid var(--border);background:var(--toolbar-bg)}
.query-result-status{display:flex;align-items:center;gap:8px;overflow:hidden;min-width:0;color:var(--muted);font-size:11px;line-height:18px}
.query-row-count{flex:none;font-variant-numeric:tabular-nums}
.query-snapshot-badge{display:inline-flex;align-items:center;gap:4px;min-width:0;overflow:hidden;white-space:nowrap;color:var(--accent)}
.query-snapshot-badge>.ui-icon{width:13px;height:13px}
.query-snapshot-time{flex:none;font-size:10px;font-variant-numeric:tabular-nums;color:var(--muted)}
.query-snapshot-source{min-width:0;overflow:hidden;text-overflow:ellipsis}
.query-result-hint{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.query-duration{border-inline-start:1px solid var(--border);padding-inline-start:8px;flex:none;font-variant-numeric:tabular-nums}
.query-result-pagination{gap:1px;border-inline-end:1px solid var(--border);padding-inline-end:8px}
.result-view-buttons{gap:2px}
.result-view-buttons :deep(.ui-tool-button){min-height:26px;padding:3px 6px;font-size:11px;line-height:17px}
.result-view-buttons :deep(.ui-icon){width:14px;height:14px}
.query-result-empty>.ui-icon{width:34px;height:34px;color:var(--muted);opacity:.65}
.query-cell-dialog{width:min(760px,90vw);height:min(600px,85vh);display:flex;flex-direction:column}
.query-cell-dialog pre{padding:16px;white-space:pre-wrap;overflow-wrap:anywhere;min-height:0;flex:1;overflow:auto;user-select:text}
@container query-results (max-width:900px){
 .query-export-actions :deep(.ui-tool-label),.query-view-actions :deep(.ui-tool-label){display:none}
 .query-export-actions :deep(.ui-tool-button),.query-view-actions :deep(.ui-tool-button){width:28px;padding:4px}
}
@container query-results (max-width:650px){
 .query-record-actions :deep(.ui-tool-label){display:none}
 .query-record-actions :deep(.ui-tool-button){width:28px;padding:4px}
 .query-snapshot-source{display:none}
 .query-result-status{gap:5px}
 .query-duration{display:none}
}
@container query-results (max-width:520px){
 .query-result-toolbar{gap:4px;padding-inline:5px}
 .query-result-toolbar>.ui-tool-group+.ui-tool-group,.query-result-toolbar .query-export-actions{padding-inline-start:4px}
 .query-edit-actions :deep(.ui-tool-label){display:none}
 .query-edit-actions :deep(.ui-tool-button){width:28px;padding:4px}
 .query-result-footer{grid-template-columns:minmax(0,1fr) auto;gap:2px 6px;padding-inline:6px}
 .query-result-status{grid-column:1/-1;min-height:19px}
 .query-result-pagination{justify-self:start;border:0;padding:0}
 .query-bulk-bar :deep(.ui-tool-button .ui-tool-label){max-width:140px}
 .query-bulk-bar .toolbar-spacer{display:none}
 .query-bulk-status{flex-basis:100%;padding-block:2px}
}
</style>
