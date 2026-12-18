<script setup lang="ts">
import ObjectTreeIcon from "./ObjectTreeIcon.vue"
import {computed,ref,watch,onMounted,onBeforeUnmount,nextTick} from 'vue'
import {t,locale} from '../i18n'
import {catalogWidths,setCatalogWidth} from '../catalog-widths'
import {catalogWidthMin,catalogWidthMax} from '../../shared/catalog-widths'
import {globalInspectorTab,openGlobalInspector} from '../inspector-preferences'
import type {DatabaseKind,ExplorerNode} from '../../shared/types'
import {formatBytes} from '../../shared/object-inspection'
import {programKinds} from '../../shared/program-design'
import {batchOpenSupported} from '../../shared/object-menu'
import {canCreateObject,canDesignObject,protectedDatabase} from '../../shared/database-admin'
import {isQueryFolder,folderQueryMode} from '../../shared/saved-query'
import {editOrganization,normalizeOrganization,objectIdentity,organizationScope,groupedObjects,selectCatalogRows,type CatalogOrganization} from '../../shared/catalog-organization'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {localize} from '../i18n'
import {collectionColumns,tableColumns,queryColumns,nameColumn,objectMetric,sortedObjects,type CatalogColumn} from '../../shared/object-list'
const props=defineProps<{kind:DatabaseKind;node?:ExplorerNode;nodes:ExplorerNode[];busy?:boolean;openBlocked?:boolean;canSaveQueries?:boolean;selectedId?:string;inspectorAvailable?:boolean;transaction?:boolean;connectionId?:string;groupRequest?:{id:number;nodes:ExplorerNode[]}}>()
const emit=defineEmits<{select:[node?:ExplorerNode];menu:[event:MouseEvent|KeyboardEvent,node:ExplorerNode,nodes?:ExplorerNode[]];open:[node:ExplorerNode];openBatch:[nodes:ExplorerNode[]];refresh:[];query:[];createObject:[];createView:[];designView:[node:ExplorerNode];dropView:[node:ExplorerNode];programs:[node?:ExplorerNode];designObject:[node:ExplorerNode];queryAction:[action:'copy'|'delete'|'export'|'export-sql'|'import'|'rename',node?:ExplorerNode,name?:string]}>()
const query=ref(''),selected=computed(()=>props.selectedId||''),selection=ref<string[]>([]),anchor=ref(''),sortKey=ref('name'),direction=ref<1|-1>(1)
const scope=computed(()=>[props.kind,props.node?.category||props.node?.kind||'root'].join(':'))
const scrollHost=ref<HTMLElement>(),viewport=ref(0),draftWidth=ref<{key:string;width:number}>()
let observer:ResizeObserver|undefined,stopResize:(()=>void)|undefined
onMounted(()=>{if(scrollHost.value){viewport.value=scrollHost.value.clientWidth;observer=new ResizeObserver(()=>{viewport.value=scrollHost.value?.clientWidth||0});observer.observe(scrollHost.value)}})
onBeforeUnmount(()=>{observer?.disconnect();stopResize?.()})
function defaultWidth(column:CatalogColumn){return column.kind==='name'?230:column.kind==='boolean'?100:Math.max(125,Math.min(220,t(column.label).length*14+30))}
function baseWidth(column:CatalogColumn){return draftWidth.value?.key===column.key?draftWidth.value.width:catalogWidths.value[scope.value]?.[column.key]||defaultWidth(column)}
function columnWidth(column:CatalogColumn){const base=baseWidth(column);return column.kind==='name'&&!catalogWidths.value[scope.value]?.[column.key]&&draftWidth.value?.key!==column.key?Math.max(base,viewport.value-columns.value.filter(c=>c.key!==column.key).reduce((n,c)=>n+baseWidth(c),0)):base}
const tableWidth=computed(()=>columns.value.reduce((n,c)=>n+columnWidth(c),0))
function resize(event:PointerEvent,column:CatalogColumn){
 event.preventDefault();event.stopPropagation();stopResize?.()
 const start=(event.currentTarget as HTMLElement).parentElement!.getBoundingClientRect().width,x=event.clientX,key=column.key,rtl=document.documentElement.dir==='rtl',scopeKey=scope.value
 document.body.classList.add('resizing')
 const move=(e:PointerEvent)=>{draftWidth.value={key,width:Math.max(catalogWidthMin,Math.min(catalogWidthMax,start+(rtl?x-e.clientX:e.clientX-x)))}}
 function end(){if(draftWidth.value?.key===key)setCatalogWidth(scopeKey,key,draftWidth.value.width);draftWidth.value=undefined;window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);document.body.classList.remove('resizing');stopResize=undefined}
 stopResize=end;window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end)
}
function resizeKey(event:KeyboardEvent,column:CatalogColumn){if(!['ArrowLeft','ArrowRight','Home'].includes(event.key))return;event.preventDefault();event.stopPropagation();if(event.key==='Home')setCatalogWidth(scope.value,column.key);else setCatalogWidth(scope.value,column.key,columnWidth(column)+(event.key==='ArrowRight'?12:-12)*(document.documentElement.dir==='rtl'?-1:1))}
function autoFit(column:CatalogColumn){
 const width=Math.max(t(column.label).length*14+38,...rows.value.slice(0,500).map(n=>[...(column.kind==='name'?title(n):value(n,column)).slice(0,160)].reduce((sum,c)=>sum+(c.charCodeAt(0)>255?14:7.5),0)+32))
 setCatalogWidth(scope.value,column.key,width)
}
const organization=ref<CatalogOrganization>(normalizeOrganization(null)),orgScope=computed(()=>organizationScope(props.connectionId||'',props.kind,props.node)),storageKey=computed(()=>orgScope.value?'dbex.object-groups.v1:'+orgScope.value:'')
const groupDialog=ref(false),groupName=ref(''),groupTarget=ref(''),groupError=ref(''),groupMode=ref<'create'|'rename'|'move'|'remove'>('move'),groupMembers=ref<string[]>([])
const dragMembers=ref<string[]>([])
function loadOrganization(){try{organization.value=normalizeOrganization(storageKey.value?JSON.parse(localStorage.getItem(storageKey.value)||'null'):null)}catch{organization.value=normalizeOrganization(null)}}
function saveOrganization(value:CatalogOrganization){if(!storageKey.value)return false;try{localStorage.setItem(storageKey.value,JSON.stringify(value));organization.value=value;return true}catch{groupError.value=t('分组保存失败');return false}}
watch(storageKey,loadOrganization,{immediate:true})
function externalGroupChange(e:StorageEvent){if(e.key===storageKey.value)loadOrganization()}
onMounted(()=>window.addEventListener('storage',externalGroupChange));onBeforeUnmount(()=>window.removeEventListener('storage',externalGroupChange))
const grouped=computed(()=>groupedObjects(rows.value,organization.value))
const visibleRows=computed(()=>grouped.value.filter(g=>!organization.value.collapsed.includes(g.id)||!!query.value.trim()||organization.value.flatten).flatMap(g=>g.nodes))
const visibleIds=computed(()=>visibleRows.value.map(n=>n.id))
const selectedNodes=computed(()=>visibleRows.value.filter(n=>selection.value.includes(n.id)))

function select(node:ExplorerNode,event?:MouseEvent|KeyboardEvent){
 const mode=event?.shiftKey?(event.ctrlKey||event.metaKey?'extend':'range'):event?.ctrlKey||event?.metaKey?'toggle':'single'
 selection.value=selectCatalogRows(visibleIds.value,selection.value,node.id,anchor.value,mode)
 if(!event?.shiftKey)anchor.value=node.id
 emit('select',selection.value.includes(node.id)?node:selectedNodes.value.at(-1))
}
function menu(event:MouseEvent|KeyboardEvent,node:ExplorerNode){
 event.preventDefault();event.stopPropagation()
 if(!selection.value.includes(node.id))select(node)
 emit('menu',event,node,selectedNodes.value.length?selectedNodes.value:[node])
}
function selectAll(){if(props.busy)return;selection.value=[...visibleIds.value];anchor.value=visibleIds.value[0]||'';emit('select',visibleRows.value[0])}
function keyRow(event:KeyboardEvent,node:ExplorerNode){
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();selectAll();return}
 if(event.key===' '){event.preventDefault();select(node,{...event,ctrlKey:true} as KeyboardEvent);return}
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return
 const i=visibleIds.value.indexOf(node.id),next=visibleRows.value[event.key==='Home'?0:event.key==='End'?visibleRows.value.length-1:i+(event.key==='ArrowDown'?1:-1)]
 if(!next)return
 event.preventDefault();select(next,event)
 void nextTick(()=>{const el=[...scrollHost.value?.querySelectorAll<HTMLElement>('[data-catalog-id]')||[]].find(el=>el.dataset.catalogId===next.id);el?.focus();el?.scrollIntoView({block:'nearest'})})
}
function showGroups(mode:'create'|'rename'|'move'|'remove',id='',nodes=selectedNodes.value){
 if(!orgScope.value||props.busy)return
 groupMode.value=mode;groupTarget.value=id;groupName.value=organization.value.groups.find(g=>g.id===id)?.name||''
 groupMembers.value=nodes.filter(n=>props.nodes.some(p=>p.id===n.id)).map(objectIdentity).filter((v):v is string=>!!v)
 groupError.value='';groupDialog.value=true
}
watch(()=>props.groupRequest,request=>{if(request)showGroups('move','',request.nodes)})
function applyGroup(){
 try{
  const mode=groupMode.value,id=groupTarget.value
  const next=mode==='create'?editOrganization(organization.value,{type:'create',id:crypto.randomUUID(),name:groupName.value}):mode==='rename'?editOrganization(organization.value,{type:'rename',id,name:groupName.value}):mode==='remove'?editOrganization(organization.value,{type:'remove',id}):editOrganization(organization.value,{type:'move',id:id||undefined,members:groupMembers.value})
  if(saveOrganization(next))groupDialog.value=false
 }catch(e){groupError.value=displayOperationError(e)}
}
function toggleGroup(id:string){const current=organization.value;saveOrganization({...current,collapsed:current.collapsed.includes(id)?current.collapsed.filter(x=>x!==id):[...current.collapsed,id]})}
function dragStart(event:DragEvent,node:ExplorerNode){
 if(!orgScope.value||!event.dataTransfer||props.busy){event.preventDefault();return}
 if(!selection.value.includes(node.id))select(node)
 dragMembers.value=selectedNodes.value.map(objectIdentity).filter((v):v is string=>!!v)
 if(!dragMembers.value.length){event.preventDefault();return}
 event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-dbex-object-group',storageKey.value)
}
function dropGroup(event:DragEvent,id:string){
 if(props.busy||!dragMembers.value.length||event.dataTransfer?.getData('application/x-dbex-object-group')!==storageKey.value)return
 saveOrganization(editOrganization(organization.value,{type:'move',id:id||undefined,members:dragMembers.value}));dragMembers.value=[]
}

const queryCatalog=computed(()=>isQueryFolder(props.node))
const renameOpen=ref(false),renameValue=ref('')
const columns=computed(()=>queryCatalog.value?queryColumns:props.node?.category==='collections'?collectionColumns:(props.node?.kind==='database'||props.node?.sqlCategory==='tables'||props.node?.sqlCategory==='views')&&(props.kind==='mysql'||props.kind==='mariadb'||props.kind==='clickhouse')?tableColumns:[nameColumn])
const activeColumn=computed(()=>columns.value.find(c=>c.key===sortKey.value)||nameColumn)
const rows=computed(()=>sortedObjects(props.nodes,activeColumn.value,direction.value,query.value))
const selectedNode=computed(()=>selectedNodes.value.length===1?selectedNodes.value[0]:undefined)
// Keep toolbar geometry stable on the first click, including at wrap widths.
const designAvailable=computed(()=>props.nodes.some(node=>canDesignObject(props.kind,node)))
watch(visibleIds,ids=>{selection.value=selection.value.filter(id=>ids.includes(id));if(selected.value&&!ids.includes(selected.value))emit('select',undefined)})
watch(()=>props.selectedId,id=>{if(id&&visibleIds.value.includes(id)&&!selection.value.includes(id))selection.value=[id];else if(!id)selection.value=[]},{immediate:true})
const incomplete=computed(()=>columns.value.length>1&&props.nodes.some(n=>!n.metrics?.length))
watch(()=>props.node?.id,()=>{query.value='';sortKey.value='name';direction.value=1;selection.value=[];anchor.value='';groupDialog.value=false})
function sortBy(column:CatalogColumn){direction.value=sortKey.value===column.key&&direction.value===1?-1:1;sortKey.value=column.key}
function value(node:ExplorerNode,column:CatalogColumn){
 const item=objectMetric(node,column.key)
 if(!item)return '—'
 if(item.format==='bytes')return formatBytes(item.value,locale.value).split(' (')[0]
 if(item.format==='boolean')return t(item.value==='true'?'是':'否')
 if(column.key==='创建日期'||column.key==='修改日期'){const date=new Date(item.value);return Number.isNaN(date.getTime())?item.value:date.toLocaleString(locale.value)}
 return item.value
}
function open(node?:ExplorerNode){if(node&&!props.openBlocked)emit('open',node)}
function title(node:ExplorerNode){return node.kind==='sql-category'||node.kind==='mongo-category'||node.kind==='query-folder'||node.kind==='sql-program'&&!node.entity?t(node.label):node.label}
function rename(){if(!selectedNode.value)return;renameValue.value=selectedNode.value.label;renameOpen.value=true}
function applyRename(){if(!selectedNode.value||!renameValue.value.trim())return;emit('queryAction','rename',selectedNode.value,renameValue.value);renameOpen.value=false}
</script>
<template>
 <section class="object-list-panel">
  <div class="object-list-toolbar">
   <button class="btn secondary small" type="button" :disabled="openBlocked||!selectedNodes.length||selectedNodes.length>1&&!selectedNodes.every(batchOpenSupported)" @click="selectedNodes.length>1?emit('openBatch',selectedNodes):open(selectedNode)"><span aria-hidden="true">▱</span>{{ t('打开') }}</button>
   <button v-if="canCreateObject(kind,node)" class="btn secondary small" type="button" :disabled="busy||transaction" @click="emit('createObject')"><span aria-hidden="true">＋</span>{{t(kind==='mongodb'?'新建集合':'新建表')}}</button>
   <template v-if="kind==='mongodb'&&node?.category==='views'&&!protectedDatabase(kind,node.database||'')"><button class="btn secondary small" :disabled="busy||transaction" @click="emit('createView')">＋ {{t('新建视图')}}</button><button class="btn secondary small" :disabled="busy||transaction||selectedNode?.kind!=='view'" @click="selectedNode&&emit('designView',selectedNode)">{{t('设计视图')}}</button><button class="btn danger-text small" :disabled="busy||transaction||selectedNode?.kind!=='view'" @click="selectedNode&&emit('dropView',selectedNode)">{{t('删除视图')}}</button></template>
   <button v-if="designAvailable" class="btn secondary small" type="button" :disabled="busy||transaction||!canDesignObject(kind,selectedNode)" @click="selectedNode&&emit('designObject',selectedNode)">{{t(kind==='mongodb'?'设计集合':'设计表')}}</button>
   <button v-if="node?.database&&programKinds(kind).length&&!queryCatalog" class="btn secondary small" :disabled="busy||transaction" @click="emit('programs',selectedNode?.kind==='view'||selectedNode?.kind==='sql-program'?selectedNode:node)">{{t('视图与程序对象')}}</button>
   <button v-if="node?.database" class="btn secondary small" type="button" :disabled="busy" @click="emit('query')"><span aria-hidden="true">＋</span>{{ t('新建查询') }}</button>
   <template v-if="queryCatalog">
    <button class="btn secondary small" type="button" :disabled="busy||!selectedNode||!canSaveQueries" @click="rename">{{ t('重命名') }}</button>
    <button class="btn secondary small" type="button" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','copy',selectedNode)">{{ t('复制') }}</button>
    <button class="btn danger-text small" type="button" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','delete',selectedNode)">{{ t('删除') }}</button>
    <button class="btn secondary small" type="button" :disabled="busy||!canSaveQueries" @click="emit('queryAction','import')">{{ t('导入查询') }}</button>
    <button class="btn secondary small" type="button" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','export',selectedNode)">{{ t('导出查询') }}</button>
    <button v-if="node&&folderQueryMode(node)==='sql'" class="btn secondary small" type="button" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','export-sql',selectedNode)">{{ t('导出 SQL') }}</button>
   </template>
   <button v-if="orgScope" class="btn secondary small" :disabled="busy" @click="showGroups('create')">{{t('新建对象分组')}}</button><button v-if="orgScope" class="btn secondary small" :disabled="busy||!selectedNodes.length||!selectedNodes.every(objectIdentity)" @click="showGroups('move')">{{t('移动到对象分组')}}</button><button v-if="orgScope&&organization.groups.length" class="btn secondary small" :class="{selected:organization.flatten}" @click="saveOrganization({...organization,flatten:!organization.flatten})">{{t('扁平对象列表')}}</button><button class="btn secondary small" type="button" :disabled="busy" @click="emit('refresh')"><span aria-hidden="true">↻</span>{{ t('刷新') }}</button>
   <span class="toolbar-spacer"></span><template v-if="inspectorAvailable&&!globalInspectorTab"><button class="btn secondary small" @click="openGlobalInspector('info')">{{t('对象信息')}}</button><button class="btn secondary small" @click="openGlobalInspector('ddl')">DDL</button></template>
   <label class="object-list-search"><span aria-hidden="true">⌕</span><input v-model="query" :placeholder="t('查找数据库对象')" :aria-label="t('查找数据库对象')" /></label>
  </div>
  <div ref="scrollHost" class="object-list-scroll">
   <table class="object-list-table" :style="{width:tableWidth+'px'}">
    <colgroup><col v-for="column in columns" :key="column.key" :style="{width:columnWidth(column)+'px'}"/></colgroup>
    <thead><tr><th v-for="column in columns" :key="column.key" :aria-sort="sortKey===column.key?(direction===1?'ascending':'descending'):undefined"><button type="button" @click="sortBy(column)">{{ t(column.label) }}<span v-if="sortKey===column.key" aria-hidden="true">{{ direction===1?'↑':'↓' }}</span></button><span class="catalog-column-resize" role="separator" aria-orientation="vertical" :aria-label="t('调整列宽')+': '+t(column.label)" :aria-valuemin="catalogWidthMin" :aria-valuemax="catalogWidthMax" :aria-valuenow="columnWidth(column)" tabindex="0" @pointerdown.stop="resize($event,column)" @keydown.stop="resizeKey($event,column)" @dblclick.stop="autoFit(column)"/></th></tr></thead>
    <tbody>
      <template v-for="group in grouped" :key="group.id">
      <tr v-if="group.id||dragMembers.length&&organization.groups.length" class="catalog-group-heading" @dragover.prevent @drop.prevent="dropGroup($event,group.id)"><td :colspan="columns.length"><div class="catalog-group-line"><button v-if="group.id" type="button" :aria-expanded="!organization.collapsed.includes(group.id)||!!query.trim()" @click="toggleGroup(group.id)">{{organization.collapsed.includes(group.id)&&!query.trim()?'›':'⌄'}}　{{group.name}} ({{group.nodes.length}})</button><span v-else>{{t('未分组')}}</span><span class="toolbar-spacer"/><template v-if="group.id"><button class="ghost-icon" :aria-label="t('重命名分组')+' '+group.name" @click="showGroups('rename',group.id)">✎</button><button class="ghost-icon" :aria-label="t('删除对象分组')+' '+group.name" @click="showGroups('remove',group.id)">×</button></template></div></td></tr>
      <template v-if="!organization.collapsed.includes(group.id)||query.trim()||organization.flatten">
      <tr v-for="item in group.nodes" :key="item.id" :data-catalog-id="item.id" :aria-selected="selection.includes(item.id)" :class="{selected:selection.includes(item.id)}" tabindex="0" :draggable="!!orgScope&&!!objectIdentity(item)&&!busy" @dragstart="dragStart($event,item)" @dragend="dragMembers=[]" @click="select(item,$event)" @contextmenu="menu($event,item)" @keydown.shift.f10.prevent="menu($event,item)" @keydown="keyRow($event,item)" @dblclick.prevent.stop="open(item)" @keydown.enter.prevent="open(item)">
       <td v-for="column in columns" :key="column.key" :class="{'catalog-numeric':column.kind==='number'}" :title="column.kind==='name'?title(item):objectMetric(item,column.key)?.value">
        <template v-if="column.kind==='name'"><ObjectTreeIcon class="catalog-object-icon" :node="item"/>{{ title(item) }}</template><template v-else>{{ value(item,column) }}</template>
       </td>
      </tr>
      </template></template>
      <tr v-if="!rows.length&&!organization.groups.length" @contextmenu="node&&menu($event,node)"><td :colspan="columns.length" class="empty-grid">{{ busy?t('正在加载资源…'):t('无可见对象') }}</td></tr>
    </tbody>
   </table>
  </div>
  <footer class="object-list-footer"><span>{{ rows.length }} / {{ nodes.length }} · {{t('已选中 {0} 个对象',[selection.length])}}</span><span v-if="incomplete">{{ t('统计信息仅对已读取的对象可用。') }}</span></footer>
  <Teleport to="body"><div v-if="groupDialog" class="modal-backdrop" @keydown.esc.stop="groupDialog=false"><section class="dialog" role="dialog" :aria-label="t('对象分组管理')"><header class="dialog-header"><h2>{{t(groupMode==='create'?'新建对象分组':groupMode==='rename'?'重命名分组':groupMode==='remove'?'删除对象分组':'移动到对象分组')}}</h2></header><div class="dialog-body"><label v-if="groupMode==='create'||groupMode==='rename'" class="field field-wide">{{t('分组名称')}}<input v-model="groupName" :aria-label="t('分组名称')" maxlength="80" @keydown.enter.prevent="applyGroup"/></label><label v-else-if="groupMode==='move'" class="field field-wide">{{t('分组名称')}}<select v-model="groupTarget" :aria-label="t('分组名称')"><option value="">{{t('未分组')}}</option><option v-for="g in organization.groups" :key="g.id" :value="g.id">{{g.name}}</option></select><small>{{t('已选中 {0} 个对象',[groupMembers.length])}}</small></label><p v-else class="helper">{{t('删除分组仅移除本地分类，不会删除数据库对象。')}}</p><p v-if="groupError" class="inline-message error" role="alert">{{localize(groupError)}}</p></div><footer class="dialog-footer"><button class="btn secondary" @click="groupDialog=false">{{t('取消')}}</button><button class="btn primary" @click="applyGroup">{{t('确认')}}</button></footer></section></div></Teleport>
  <div v-if="renameOpen" class="modal-backdrop"><section class="dialog" role="dialog" :aria-label="t('重命名')"><header class="dialog-header"><h2>{{ t('重命名') }}</h2></header><div class="dialog-body"><label class="field field-wide">{{ t('名称') }}<input v-model="renameValue" :aria-label="t('名称')" maxlength="100" @keydown.enter.prevent="applyRename" /></label></div><footer class="dialog-footer"><button class="btn secondary" @click="renameOpen=false">{{ t('取消') }}</button><button class="btn primary" :disabled="!renameValue.trim()" @click="applyRename">{{ t('确认') }}</button></footer></section></div>
 </section>
</template>
<style scoped>
.object-list-panel{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;background:var(--panel)}
.object-list-toolbar{display:flex;gap:8px;align-items:center;padding:7px 10px;flex-wrap:wrap;border-bottom:1px solid var(--border-soft);flex:none}
.object-list-search{display:flex;align-items:center;gap:6px;border:1px solid var(--border);border-radius:4px;padding-inline-start:8px;max-width:240px;min-width:100px}
.object-list-search input{border:0;background:transparent;min-width:0;width:100%}
.object-list-scroll{min-height:0;overflow:auto;flex:1}
.object-list-table{table-layout:fixed;min-width:0;border-collapse:separate;border-spacing:0;font-size:12px}
.object-list-table th{position:sticky;top:0;background:var(--header-bg);text-align:start;z-index:1;border-bottom:1px solid var(--border);border-inline-end:1px solid var(--border-soft)}
.object-list-table th button{display:flex;align-items:center;gap:8px;justify-content:space-between;width:100%;background:transparent;color:var(--text);border:0;border-radius:0;padding:7px 10px;white-space:nowrap}
.object-list-table th button{padding-inline-end:14px;overflow:hidden;text-overflow:ellipsis}
.catalog-column-resize{position:absolute;inset-block:0;inset-inline-end:0;width:7px;cursor:col-resize;touch-action:none;z-index:2}.catalog-column-resize:hover,.catalog-column-resize:focus-visible{background:var(--accent)}
.object-list-table th button span{color:var(--accent)}
.object-list-table td{height:29px;padding:4px 10px;white-space:nowrap;border-bottom:1px solid var(--border-soft);color:var(--text);overflow:hidden;text-overflow:ellipsis}
.object-list-table tbody tr:nth-child(even){background:color-mix(in srgb,var(--panel-raised) 45%,var(--panel))}
.object-list-table tbody tr:hover,.object-list-table tbody tr.selected{background:var(--selected)}
.catalog-numeric{font-variant-numeric:tabular-nums;text-align:end}
.catalog-object-icon{display:inline-grid;place-items:center;color:var(--accent);margin-inline-end:9px;font-size:16px}
.catalog-group-heading td{background:var(--header-bg);padding:2px 8px}.catalog-group-line{display:flex;align-items:center;gap:6px}.catalog-group-line>button:first-child{background:none;border:0;color:var(--text);font-weight:600;text-align:start}.object-list-footer{display:flex;justify-content:space-between;padding:6px 10px;font-size:11px;color:var(--muted);border-top:1px solid var(--border)}
</style>
