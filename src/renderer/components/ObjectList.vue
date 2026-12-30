<script setup lang="ts">
import ObjectTreeIcon from "./ObjectTreeIcon.vue"
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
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
const query=ref(''),selected=computed(()=>props.selectedId||''),selection=ref<string[]>([]),anchor=ref(''),focusedId=ref(''),sortKey=ref('name'),direction=ref<1|-1>(1)
const searchInput=ref<HTMLInputElement>()
function clearSearch(){query.value='';searchInput.value?.focus()}
function searchKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing)return
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();clearSearch();return}
 if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!['ArrowDown','ArrowUp'].includes(event.key))return
 const node=event.key==='ArrowDown'?visibleRows.value[0]:visibleRows.value.at(-1)
 if(!node)return
 event.preventDefault();event.stopPropagation();select(node);focusRow(node.id)
}
function commandKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||!(event.target instanceof HTMLButtonElement))return
 const host=event.currentTarget as HTMLElement,buttons=Array.from(host.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button=>button.getClientRects().length)
 const index=buttons.indexOf(event.target);if(index<0)return
 const step=(event.key==='ArrowRight'?1:-1)*(document.documentElement.dir==='rtl'?-1:1)
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+step+buttons.length)%buttons.length
 event.preventDefault();event.stopPropagation();buttons[next]?.focus({preventScroll:true})
}
const scope=computed(()=>[props.kind,props.node?.category||props.node?.kind||'root'].join(':'))
const scrollHost=ref<HTMLElement>(),viewport=ref(0),viewportHeight=ref(400),scrollTop=ref(0),headerHeight=ref(32),draftWidth=ref<{key:string;width:number}>()
const CATALOG_ROW_HEIGHT=30,CATALOG_OVERSCAN=8
let observer:ResizeObserver|undefined,stopResize:(()=>void)|undefined,scrollFrame=0
function measureCatalog(){
 const host=scrollHost.value;if(!host)return
 viewport.value=host.clientWidth;viewportHeight.value=host.clientHeight
 headerHeight.value=host.querySelector('thead')?.getBoundingClientRect().height||32
 scrollTop.value=host.scrollTop
}
function onCatalogScroll(){if(scrollFrame)return;scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;scrollTop.value=scrollHost.value?.scrollTop||0})}
onMounted(()=>{if(scrollHost.value){measureCatalog();observer=new ResizeObserver(measureCatalog);observer.observe(scrollHost.value);const header=scrollHost.value.querySelector('thead');if(header)observer.observe(header)}})
onBeforeUnmount(()=>{observer?.disconnect();stopResize?.();if(scrollFrame)cancelAnimationFrame(scrollFrame)})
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
const visibleIdSet=computed(()=>new Set(visibleIds.value))
const visibleIndex=computed(()=>new Map(visibleIds.value.map((id,index)=>[id,index])))
const selectedIdSet=computed(()=>new Set(selection.value))
const selectedNodes=computed(()=>visibleRows.value.filter(n=>selectedIdSet.value.has(n.id)))
// The fixed-height flat catalog preserves logical selection and row order
// while mounting only a window of rows. Group headings keep their original
// layout/drag behavior until a variable-height virtualizer is warranted.
const catalogVirtual=computed(()=>!organization.value.groups.length&&visibleRows.value.length>200)
const catalogRange=computed(()=>{
 const total=visibleRows.value.length
 if(!catalogVirtual.value)return {start:0,end:total}
 const count=Math.max(1,Math.ceil((viewportHeight.value-headerHeight.value)/CATALOG_ROW_HEIGHT))
 const first=Math.min(Math.max(0,Math.floor(scrollTop.value/CATALOG_ROW_HEIGHT)),Math.max(0,total-count))
 return {start:Math.max(0,first-CATALOG_OVERSCAN),end:Math.min(total,first+count+CATALOG_OVERSCAN)}
})
const renderGroups=computed(()=>catalogVirtual.value?[{id:'',name:'',nodes:visibleRows.value.slice(catalogRange.value.start,catalogRange.value.end)}]:grouped.value)
const topSpace=computed(()=>catalogVirtual.value?catalogRange.value.start*CATALOG_ROW_HEIGHT:0)
const bottomSpace=computed(()=>catalogVirtual.value?(visibleRows.value.length-catalogRange.value.end)*CATALOG_ROW_HEIGHT:0)
const tabStop=computed(()=>{
 const preferred=visibleIdSet.value.has(focusedId.value)?focusedId.value:visibleIdSet.value.has(selected.value)?selected.value:visibleIds.value[0]
 if(!catalogVirtual.value)return preferred
 const index=preferred?visibleIndex.value.get(preferred):undefined
 return index!==undefined&&index>=catalogRange.value.start&&index<catalogRange.value.end?preferred:visibleIds.value[catalogRange.value.start]
})
function resetCatalogScroll(){scrollTop.value=0;if(scrollHost.value)scrollHost.value.scrollTop=0}
watch([query,sortKey,direction,()=>props.connectionId,()=>props.kind,()=>props.node?.id],resetCatalogScroll)
function focusRow(id:string){
 const index=visibleIndex.value.get(id)
 if(index===undefined)return
 focusedId.value=id
 const host=scrollHost.value
 if(catalogVirtual.value&&host){
  const top=index*CATALOG_ROW_HEIGHT,height=Math.max(CATALOG_ROW_HEIGHT,host.clientHeight-headerHeight.value)
  if(top<host.scrollTop)host.scrollTop=top
  else if(top+CATALOG_ROW_HEIGHT>host.scrollTop+height)host.scrollTop=top+CATALOG_ROW_HEIGHT-height
  scrollTop.value=host.scrollTop
 }
 void nextTick(()=>{
  if(!visibleIdSet.value.has(id))return
  const el=[...scrollHost.value?.querySelectorAll<HTMLElement>('[data-catalog-id]')||[]].find(el=>el.dataset.catalogId===id)
  el?.focus({preventScroll:true});el?.scrollIntoView({block:'nearest'})
 })
}
function select(node:ExplorerNode,event?:Pick<MouseEvent,'shiftKey'|'ctrlKey'|'metaKey'>){
 const mode=event?.shiftKey?(event.ctrlKey||event.metaKey?'extend':'range'):event?.ctrlKey||event?.metaKey?'toggle':'single'
 selection.value=selectCatalogRows(visibleIds.value,selection.value,node.id,anchor.value,mode)
 if(visibleIdSet.value.has(node.id))focusedId.value=node.id
 if(!event?.shiftKey)anchor.value=node.id
 emit('select',selection.value.includes(node.id)?node:selectedNodes.value.at(-1))
}
function menu(event:MouseEvent|KeyboardEvent,node:ExplorerNode){
 event.preventDefault();event.stopPropagation()
 if(!selection.value.includes(node.id))select(node)
 emit('menu',event,node,selectedNodes.value.length?selectedNodes.value:[node])
}
// Selection is local UI state and remains available while a read-only preview runs.
function selectAll(){selection.value=[...visibleIds.value];anchor.value=visibleIds.value[0]||'';emit('select',visibleRows.value.find(node=>node.id===focusedId.value)||visibleRows.value[0])}
function keyRow(event:KeyboardEvent,node:ExplorerNode){
 if(event.defaultPrevented||event.isComposing||event.altKey)return
 if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();event.stopPropagation();selectAll();return}
 if(event.key===' '){
  event.preventDefault();event.stopPropagation()
  // KeyboardEvent modifiers are prototype properties, so spreading the event loses Shift.
  select(node,{shiftKey:event.shiftKey,ctrlKey:event.shiftKey?event.ctrlKey:true,metaKey:event.metaKey});return
 }
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return
 const i=visibleIndex.value.get(node.id)??-1,next=visibleRows.value[event.key==='Home'?0:event.key==='End'?visibleRows.value.length-1:i+(event.key==='ArrowDown'?1:-1)]
 event.preventDefault();event.stopPropagation()
 if(!next)return
 if(event.shiftKey||!event.ctrlKey&&!event.metaKey)select(next,event)
 focusRow(next.id)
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
watch(visibleIds,ids=>{
 const visibleSet=new Set(ids)
 selection.value=selection.value.filter(id=>visibleSet.has(id))
 const survivor=selectedNodes.value.at(-1)
 if(!visibleSet.has(focusedId.value))focusedId.value=survivor?.id||ids[0]||''
 if(!visibleSet.has(anchor.value))anchor.value=survivor?.id||''
 // A hidden active row must not clear other selected objects that survived the filter.
 if(selected.value&&!visibleSet.has(selected.value))emit('select',survivor)
})
watch(()=>props.selectedId,id=>{if(id&&visibleIdSet.value.has(id)&&!selectedIdSet.value.has(id))selection.value=[id];else if(!id)selection.value=[]},{immediate:true})
const incomplete=computed(()=>columns.value.length>1&&props.nodes.some(n=>!n.metrics?.length))
watch([()=>props.connectionId,()=>props.kind,()=>props.node?.id],()=>{query.value='';sortKey.value='name';direction.value=1;selection.value=[];anchor.value='';focusedId.value='';groupDialog.value=false;renameOpen.value=false})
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
  <header class="object-list-heading">
   <div class="catalog-breadcrumb"><ObjectTreeIcon v-if="node" :node="node"/><UiIcon v-else name="database"/><span v-if="node?.database&&node.database!==node.label" class="catalog-database" :title="node.database">{{node.database}}</span><UiIcon v-if="node?.database&&node.database!==node.label" class="catalog-path-separator" name="chevron-right"/><strong :title="node?title(node):t('对象')">{{node?title(node):t('对象')}}</strong><span class="catalog-count">{{nodes.length}}</span></div>
   <label class="object-list-search"><UiIcon name="search"/><input ref="searchInput" v-model="query" :placeholder="t('查找数据库对象')" :aria-label="t('查找数据库对象')" @keydown="searchKey"/><button v-if="query" type="button" class="ghost-icon" :aria-label="t('清除搜索')" :title="t('清除搜索')" @click="clearSearch"><UiIcon name="close"/></button></label>
  </header>
  <div class="object-list-toolbar ui-toolbar" role="toolbar" :aria-label="t('对象工具栏')" @keydown="commandKey">
   <div class="ui-tool-group">
    <UiToolButton icon="view" :label="t('打开')" :disabled="openBlocked||!selectedNodes.length||selectedNodes.length>1&&!selectedNodes.every(batchOpenSupported)" @click="selectedNodes.length>1?emit('openBatch',selectedNodes):open(selectedNode)"/>
    <UiToolButton v-if="canCreateObject(kind,node)" icon="add" :label="t(kind==='mongodb'?'新建集合':'新建表')" :disabled="busy||transaction" @click="emit('createObject')"/>
    <template v-if="kind==='mongodb'&&node?.category==='views'&&!protectedDatabase(kind,node.database||'')"><UiToolButton icon="add" :label="t('新建视图')" :disabled="busy||transaction" @click="emit('createView')"/><UiToolButton icon="edit" :label="t('设计视图')" :disabled="busy||transaction||selectedNode?.kind!=='view'" @click="selectedNode&&emit('designView',selectedNode)"/><UiToolButton icon="trash" variant="danger" :label="t('删除视图')" :disabled="busy||transaction||selectedNode?.kind!=='view'" @click="selectedNode&&emit('dropView',selectedNode)"/></template>
    <UiToolButton v-if="designAvailable" icon="edit" :label="t(kind==='mongodb'?'设计集合':'设计表')" :disabled="busy||transaction||!canDesignObject(kind,selectedNode)" @click="selectedNode&&emit('designObject',selectedNode)"/>
    <UiToolButton v-if="node?.database&&programKinds(kind).length&&!queryCatalog" icon="code" :label="t('视图与程序对象')" :disabled="busy||transaction" @click="emit('programs',selectedNode?.kind==='view'||selectedNode?.kind==='sql-program'?selectedNode:node)"/>
    <UiToolButton v-if="node?.database" icon="document" :label="t('新建查询')" :disabled="busy" @click="emit('query')"/>
   </div>
   <template v-if="queryCatalog"><span class="ui-tool-separator" aria-hidden="true"/><div class="ui-tool-group">
    <UiToolButton icon="edit" :label="t('重命名')" :disabled="busy||!selectedNode||!canSaveQueries" @click="rename"/>
    <UiToolButton icon="copy" :label="t('复制')" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','copy',selectedNode)"/>
    <UiToolButton icon="trash" variant="danger" :label="t('删除')" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','delete',selectedNode)"/>
    <UiToolButton icon="import" :label="t('导入查询')" :disabled="busy||!canSaveQueries" @click="emit('queryAction','import')"/>
    <UiToolButton icon="export" :label="t('导出查询')" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','export',selectedNode)"/>
    <UiToolButton v-if="node&&folderQueryMode(node)==='sql'" icon="code" :label="t('导出 SQL')" :disabled="busy||!selectedNode||!canSaveQueries" @click="emit('queryAction','export-sql',selectedNode)"/>
   </div></template>
   <template v-if="orgScope"><span class="ui-tool-separator" aria-hidden="true"/><div class="ui-tool-group">
    <UiToolButton icon="folder" :label="t('新建对象分组')" :disabled="busy" @click="showGroups('create')"/>
    <UiToolButton icon="transfer" :label="t('移动到对象分组')" :disabled="busy||!selectedNodes.length||!selectedNodes.every(objectIdentity)" @click="showGroups('move')"/>
    <UiToolButton v-if="organization.groups.length" icon="columns" :label="t('扁平对象列表')" :active="organization.flatten" @click="saveOrganization({...organization,flatten:!organization.flatten})"/>
   </div></template>
   <span class="toolbar-spacer"/><div class="ui-tool-group catalog-view-tools">
    <UiToolButton icon="refresh" :label="t('刷新')" :disabled="busy" @click="emit('refresh')"/>
    <template v-if="inspectorAvailable&&!globalInspectorTab"><UiToolButton icon="info" :label="t('对象信息')" @click="openGlobalInspector('info')"/><UiToolButton icon="code" label="DDL" @click="openGlobalInspector('ddl')"/></template>
   </div>
  </div>
  <div ref="scrollHost" class="object-list-scroll" @scroll.passive="onCatalogScroll">
   <table class="object-list-table" :class="{'catalog-virtual':catalogVirtual}" :aria-rowcount="catalogVirtual?visibleRows.length+1:undefined" :aria-label="node?title(node):t('对象')" :style="{width:tableWidth+'px'}">
    <colgroup><col v-for="column in columns" :key="column.key" :style="{width:columnWidth(column)+'px'}"/></colgroup>
    <thead><tr><th v-for="column in columns" :key="column.key" :aria-sort="sortKey===column.key?(direction===1?'ascending':'descending'):undefined"><button type="button" @click="sortBy(column)">{{ t(column.label) }}<span v-if="sortKey===column.key" aria-hidden="true">{{ direction===1?'↑':'↓' }}</span></button><span class="catalog-column-resize" role="separator" aria-orientation="vertical" :aria-label="t('调整列宽')+': '+t(column.label)" :aria-valuemin="catalogWidthMin" :aria-valuemax="catalogWidthMax" :aria-valuenow="columnWidth(column)" tabindex="0" @pointerdown.stop="resize($event,column)" @keydown.stop="resizeKey($event,column)" @dblclick.stop="autoFit(column)"/></th></tr></thead>
    <tbody>
      <tr v-if="topSpace" class="catalog-spacer" aria-hidden="true"><td :colspan="columns.length" :style="{height:topSpace+'px'}"/></tr>
      <template v-for="group in renderGroups" :key="group.id">
      <tr v-if="group.id||dragMembers.length&&organization.groups.length" class="catalog-group-heading" @dragover.prevent @drop.prevent="dropGroup($event,group.id)"><td :colspan="columns.length"><div class="catalog-group-line"><button v-if="group.id" class="catalog-group-toggle" type="button" :aria-expanded="!organization.collapsed.includes(group.id)||!!query.trim()" @click="toggleGroup(group.id)"><UiIcon :name="organization.collapsed.includes(group.id)&&!query.trim()?(locale==='ar'?'chevron-left':'chevron-right'):'chevron-down'"/><span>{{group.name}} ({{group.nodes.length}})</span></button><span v-else>{{t('未分组')}}</span><span class="toolbar-spacer"/><template v-if="group.id"><button class="ghost-icon" :title="t('重命名分组')+' '+group.name" :aria-label="t('重命名分组')+' '+group.name" @click="showGroups('rename',group.id)"><UiIcon name="edit"/></button><button class="ghost-icon" :title="t('删除对象分组')+' '+group.name" :aria-label="t('删除对象分组')+' '+group.name" @click="showGroups('remove',group.id)"><UiIcon name="close"/></button></template></div></td></tr>
      <template v-if="!organization.collapsed.includes(group.id)||query.trim()||organization.flatten">
      <tr v-for="item in group.nodes" :key="item.id" :data-catalog-id="item.id" :aria-selected="selectedIdSet.has(item.id)" :aria-rowindex="catalogVirtual?(visibleIndex.get(item.id)??0)+2:undefined" :class="{selected:selectedIdSet.has(item.id),'virtual-even':catalogVirtual&&((visibleIndex.get(item.id)??0)%2===1)}" :tabindex="tabStop===item.id?0:-1" :draggable="!!orgScope&&!!objectIdentity(item)&&!busy" @focus="focusedId=item.id" @dragstart="dragStart($event,item)" @dragend="dragMembers=[]" @click="select(item,$event)" @contextmenu="menu($event,item)" @keydown.shift.f10.prevent="menu($event,item)" @keydown="keyRow($event,item)" @dblclick.prevent.stop="open(item)" @keydown.enter.prevent="!$event.isComposing&&open(item)">
       <td v-for="column in columns" :key="column.key" :class="{'catalog-numeric':column.kind==='number'}" :title="column.kind==='name'?title(item):objectMetric(item,column.key)?.value">
        <template v-if="column.kind==='name'"><ObjectTreeIcon class="catalog-object-icon" :node="item"/>{{ title(item) }}</template><template v-else>{{ value(item,column) }}</template>
       </td>
      </tr>
      </template></template>
      <tr v-if="bottomSpace" class="catalog-spacer" aria-hidden="true"><td :colspan="columns.length" :style="{height:bottomSpace+'px'}"/></tr>
      <tr v-if="!rows.length" @contextmenu="node&&menu($event,node)"><td :colspan="columns.length" class="empty-grid"><div class="catalog-empty-state"><UiIcon :name="query.trim()?'search':'folder'"/><strong>{{busy?t('正在加载资源…'):t('无可见对象')}}</strong><UiToolButton v-if="query.trim()" icon="close" :label="t('清除搜索')" @click="clearSearch"/></div></td></tr>
    </tbody>
   </table>
  </div>
  <footer class="object-list-footer"><span class="catalog-selection-summary" role="status"><span>{{ rows.length }} / {{ nodes.length }}</span><span class="catalog-selected-count" :class="{'has-selection':selection.length>0}">{{t('已选中 {0} 个对象',[selection.length])}}</span></span><span v-if="incomplete">{{ t('统计信息仅对已读取的对象可用。') }}</span></footer>
  <Teleport to="body"><div v-if="groupDialog" class="modal-backdrop" @keydown.esc.stop="groupDialog=false"><section class="dialog" role="dialog" :aria-label="t('对象分组管理')"><header class="dialog-header"><h2>{{t(groupMode==='create'?'新建对象分组':groupMode==='rename'?'重命名分组':groupMode==='remove'?'删除对象分组':'移动到对象分组')}}</h2></header><div class="dialog-body"><label v-if="groupMode==='create'||groupMode==='rename'" class="field field-wide">{{t('分组名称')}}<input v-model="groupName" :aria-label="t('分组名称')" maxlength="80" @keydown.enter.prevent="applyGroup"/></label><label v-else-if="groupMode==='move'" class="field field-wide">{{t('分组名称')}}<select v-model="groupTarget" :aria-label="t('分组名称')"><option value="">{{t('未分组')}}</option><option v-for="g in organization.groups" :key="g.id" :value="g.id">{{g.name}}</option></select><small>{{t('已选中 {0} 个对象',[groupMembers.length])}}</small></label><p v-else class="helper">{{t('删除分组仅移除本地分类，不会删除数据库对象。')}}</p><p v-if="groupError" class="inline-message error" role="alert">{{localize(groupError)}}</p></div><footer class="dialog-footer"><button class="btn secondary" @click="groupDialog=false">{{t('取消')}}</button><button class="btn primary" @click="applyGroup">{{t('确认')}}</button></footer></section></div></Teleport>
  <div v-if="renameOpen" class="modal-backdrop"><section class="dialog" role="dialog" :aria-label="t('重命名')"><header class="dialog-header"><h2>{{ t('重命名') }}</h2></header><div class="dialog-body"><label class="field field-wide">{{ t('名称') }}<input v-model="renameValue" :aria-label="t('名称')" maxlength="100" @keydown.enter.prevent="applyRename" /></label></div><footer class="dialog-footer"><button class="btn secondary" @click="renameOpen=false">{{ t('取消') }}</button><button class="btn primary" :disabled="!renameValue.trim()" @click="applyRename">{{ t('确认') }}</button></footer></section></div>
 </section>
</template>
<style scoped>
.object-list-panel{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;background:var(--panel);container:object-catalog / inline-size}
.object-list-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:7px 10px;border-bottom:1px solid var(--border-soft);flex:none}
.catalog-breadcrumb{display:flex;align-items:center;gap:7px;min-width:0;font-size:12px}
.catalog-breadcrumb>.ui-icon{width:17px;height:17px;flex:none;color:var(--accent)}
.catalog-breadcrumb strong,.catalog-database{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.catalog-database{color:var(--muted);max-width:170px}
.catalog-breadcrumb .catalog-path-separator{color:var(--muted);width:11px;height:11px}
.catalog-count{flex:none;padding:1px 5px;min-width:22px;text-align:center;background:var(--panel-raised);border:1px solid var(--border-soft);border-radius:3px;color:var(--muted);font-size:10px;font-variant-numeric:tabular-nums}
.object-list-toolbar{display:flex;gap:3px;align-items:center;padding:4px 8px;min-height:38px;flex-wrap:wrap;border-bottom:1px solid var(--border);background:var(--toolbar-bg);flex:none}
.object-list-search{display:flex;align-items:center;gap:6px;border:1px solid var(--border);border-radius:4px;padding-inline-start:8px;width:220px;max-width:48%;min-width:100px;flex:none;background:var(--input)}
.object-list-search>.ui-icon{width:14px;height:14px;color:var(--muted);flex:none}
.object-list-search:focus-within{outline:1px solid var(--accent);border-color:var(--accent)}
.object-list-search input{border:0;background:transparent;min-width:0;width:100%;padding:5px 3px;font-size:12px;outline:0}
.object-list-search .ghost-icon{width:23px;height:25px;margin-inline-end:2px}
.object-list-search .ghost-icon .ui-icon{width:13px;height:13px}
.object-list-scroll{min-height:0;overflow:auto;flex:1}
.object-list-table{table-layout:fixed;min-width:0;border-collapse:separate;border-spacing:0;font-size:12px}
.object-list-table th{position:sticky;top:0;background:var(--header-bg);text-align:start;z-index:1;border-bottom:1px solid var(--border);border-inline-end:1px solid var(--border-soft)}
.object-list-table th button{display:flex;align-items:center;gap:8px;justify-content:space-between;width:100%;background:transparent;color:var(--text);border:0;border-radius:0;padding:7px 10px;white-space:nowrap}
.object-list-table th button{padding-inline-end:14px;overflow:hidden;text-overflow:ellipsis}
.catalog-column-resize{position:absolute;inset-block:0;inset-inline-end:0;width:7px;cursor:col-resize;touch-action:none;z-index:2}.catalog-column-resize:hover,.catalog-column-resize:focus-visible{background:var(--accent)}
.object-list-table th button span{color:var(--accent)}
.object-list-table td{height:29px;padding:4px 10px;white-space:nowrap;border-bottom:1px solid var(--border-soft);color:var(--text);overflow:hidden;text-overflow:ellipsis}
.object-list-table:not(.catalog-virtual) tbody tr:nth-child(even),.catalog-virtual tbody tr.virtual-even{background:color-mix(in srgb,var(--panel-raised) 45%,var(--panel))}
.catalog-virtual tbody tr[data-catalog-id] td{box-sizing:border-box;height:30px;padding-block:3px;line-height:18px}
.catalog-virtual tbody .catalog-spacer td{box-sizing:border-box;border:0;padding:0;line-height:0;background:transparent}
.catalog-virtual tbody .catalog-spacer{pointer-events:none}
.object-list-table tbody tr:hover,.object-list-table tbody tr.selected{background:var(--selected)}
.object-list-table tbody tr[data-catalog-id]:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.catalog-numeric{font-variant-numeric:tabular-nums;text-align:end}
.catalog-object-icon{display:inline-grid;place-items:center;color:var(--accent);margin-inline-end:9px;font-size:16px}
.catalog-group-heading td{background:var(--header-bg);padding:2px 8px}.catalog-group-line{display:flex;align-items:center;gap:6px}.catalog-group-toggle{display:flex;align-items:center;gap:6px;min-width:0;background:none;border:0;color:var(--text);font-weight:600;text-align:start;padding:4px 2px}.catalog-group-toggle span{overflow:hidden;text-overflow:ellipsis}.catalog-group-toggle>.ui-icon,.catalog-group-line .ghost-icon>.ui-icon{width:14px;height:14px;flex:none}.catalog-group-line .ghost-icon{width:24px;height:24px;flex:none}.object-list-footer{display:flex;justify-content:space-between;padding:6px 10px;font-size:11px;color:var(--muted);border-top:1px solid var(--border)}
.object-list-footer{gap:10px;min-height:28px;background:var(--toolbar-bg);font-variant-numeric:tabular-nums;flex-wrap:wrap}
.catalog-selection-summary{display:flex;align-items:center;gap:8px;white-space:nowrap}.catalog-selected-count{padding-inline-start:8px;border-inline-start:1px solid var(--border)}.catalog-selected-count.has-selection{color:var(--accent);font-weight:500}
.object-list-footer>span:last-child:not(:first-child){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.catalog-empty-state{display:flex;flex-direction:column;align-items:center;gap:12px;padding:36px 10px;color:var(--muted);white-space:normal}
.catalog-empty-state>.ui-icon{height:30px;width:30px;opacity:.65}
.catalog-empty-state strong{font-size:12px;font-weight:400}
@container object-catalog (max-width:1000px){
 .object-list-toolbar :deep(.ui-tool-label){display:none}
 .object-list-toolbar :deep(.ui-tool-button){width:30px;padding-inline:5px}
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-button){width:auto}
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-label){display:inline}
}
@container object-catalog (max-width:700px){
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-button){width:30px}
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-label){display:none}
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-button:first-child){width:auto}
 .object-list-toolbar .ui-tool-group:first-child :deep(.ui-tool-button:first-child .ui-tool-label){display:inline}
}
@container object-catalog (max-width:480px){
 .catalog-database,.catalog-path-separator{display:none}
 .object-list-heading{gap:6px;padding-inline:8px}
 .object-list-toolbar{padding-inline:5px;gap:2px}
 .object-list-toolbar .ui-tool-separator{margin-inline:2px}
 .object-list-toolbar .ui-tool-group{gap:0;max-width:100%;flex-wrap:wrap}
 .object-list-search{max-width:52%;min-width:100px;width:180px}
}
</style>
