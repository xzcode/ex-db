<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {popupPlacement} from '../../shared/popup-placement'
import UiIcon from './UiIcon.vue'
import { toolbarMenuId, type UiToolMenuItem } from './toolbar-types'
import { advanceModalFocus } from '../dialog-focus'

defineOptions({ inheritAttrs:false })
const props=withDefaults(defineProps<{label:string;icon?:string;items:readonly UiToolMenuItem[];compact?:boolean;disabled?:boolean;placement?:'start'|'end'}>(),{icon:'more',compact:false,disabled:false,placement:'start'})
const emit=defineEmits<{select:[id:string]}>()
const id=toolbarMenuId(), opened=ref(false), positioned=ref(false), trigger=ref<HTMLButtonElement>(), popup=ref<HTMLDivElement>()
const point=ref({left:0,top:0}), popupStyle=computed(()=>({left:point.value.left+'px',top:point.value.top+'px',visibility:positioned.value?'visible' as const:'hidden' as const}))
let openingGeneration=0,placementFrame=0,observing=false,resizeObserver:ResizeObserver|undefined

function entries(){return Array.from(popup.value?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)')||[])}
function focusItem(button:HTMLButtonElement|undefined){if(button){button.focus({preventScroll:true});button.scrollIntoView({block:'nearest',inline:'nearest'})}}
function focusMenu(last=false){
  const available=entries(), button=last?available.at(-1):available[0]
  if(button)focusItem(button)
  else popup.value?.focus({preventScroll:true})
}
function anchorVisible(anchor:HTMLElement){
 if(!anchor.isConnected||!anchor.getClientRects().length||getComputedStyle(anchor).visibility!=='visible'||anchor.closest('[inert]'))return false
 const r=anchor.getBoundingClientRect()
 let left=Math.max(r.left,0),right=Math.min(r.right,window.innerWidth),top=Math.max(r.top,0),bottom=Math.min(r.bottom,window.innerHeight)
 for(let parent=anchor.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
  const css=getComputedStyle(parent),bounds=parent.getBoundingClientRect()
  if(/auto|scroll|hidden|clip/.test(css.overflowX)){left=Math.max(left,bounds.left);right=Math.min(right,bounds.right)}
  if(/auto|scroll|hidden|clip/.test(css.overflowY)){top=Math.max(top,bounds.top);bottom=Math.min(bottom,bounds.bottom)}
 }
 return right>left&&bottom>top
}
function place(){
 if(!opened.value||!trigger.value||!popup.value)return
 if(!anchorVisible(trigger.value)){close();return}
 const origin=trigger.value.getBoundingClientRect(),box=popup.value.getBoundingClientRect()
 point.value=popupPlacement(origin,box,{width:window.innerWidth,height:window.innerHeight},props.placement,getComputedStyle(trigger.value).direction==='rtl')
 positioned.value=true
}
function schedulePlace(){
 if(!opened.value||placementFrame)return
 placementFrame=requestAnimationFrame(()=>{placementFrame=0;place()})
}
function observeOpen(){
 if(observing)return
 observing=true
 document.addEventListener('pointerdown',outside,true)
 document.addEventListener('exdb-toolbar-menu-open',anotherMenu)
 document.addEventListener('focusin',focusOutside,true)
 window.addEventListener('resize',schedulePlace)
 document.addEventListener('scroll',scrolled,true)
 resizeObserver=new ResizeObserver(schedulePlace)
 if(trigger.value)resizeObserver.observe(trigger.value)
 if(popup.value)resizeObserver.observe(popup.value)
}
function stopObserving(){
 if(placementFrame){cancelAnimationFrame(placementFrame);placementFrame=0}
 if(!observing)return
 observing=false
 document.removeEventListener('pointerdown',outside,true)
 document.removeEventListener('exdb-toolbar-menu-open',anotherMenu)
 document.removeEventListener('focusin',focusOutside,true)
 window.removeEventListener('resize',schedulePlace)
 document.removeEventListener('scroll',scrolled,true)
 resizeObserver?.disconnect();resizeObserver=undefined
}
function close(restoreFocus=false){
 if(!opened.value)return
 openingGeneration++
 opened.value=false;positioned.value=false;stopObserving()
 if(restoreFocus&&trigger.value&&anchorVisible(trigger.value)&&!props.disabled)trigger.value.focus({preventScroll:true})
}
async function open(last=false){
  if(props.disabled||!props.items.some(item=>!item.separator))return
  document.dispatchEvent(new CustomEvent('exdb-toolbar-menu-open',{detail:id}))
  const generation=++openingGeneration
  opened.value=true;positioned.value=false
  await nextTick();if(!opened.value||generation!==openingGeneration)return
  place();await nextTick();if(!opened.value||generation!==openingGeneration)return
  observeOpen();focusMenu(last)
}
function toggle(){if(opened.value)close(true);else void open()}
function choose(id:string){
  // Recheck current props: a write lock or busy state can change while open.
  const item=props.items.find(item=>item.id===id)
  if(props.disabled||!item||item.disabled||item.separator)return
  close(true);emit('select',id)
}
function triggerKey(event:KeyboardEvent){
  if(event.defaultPrevented||event.isComposing)return
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault();event.stopPropagation();void open(event.key==='ArrowUp')
  }else if(event.key==='Escape'&&opened.value){event.preventDefault();event.stopPropagation();close(true)}
}
function menuKey(event:KeyboardEvent){
  event.stopPropagation()
  if(event.defaultPrevented||event.isComposing)return
  if(event.key==='Escape'){event.preventDefault();close(true);return}
  if(event.key==='Tab'){close(true);if(advanceModalFocus(trigger.value,event.shiftKey))event.preventDefault();return}
  const available=entries();if(!available.length)return
  const at=available.indexOf(document.activeElement as HTMLButtonElement)
  let next:number|undefined
  if(event.key==='ArrowDown')next=at<0?0:(at+1)%available.length
  else if(event.key==='ArrowUp')next=at<0?available.length-1:(at+available.length-1)%available.length
  else if(event.key==='Home')next=0
  else if(event.key==='End')next=available.length-1
  else if(event.key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
    const query=event.key.toLocaleLowerCase(), from=[...available.slice(at+1),...available.slice(0,at+1)]
    const match=from.find(button=>button.getAttribute('aria-label')?.toLocaleLowerCase().startsWith(query))
    if(match){event.preventDefault();focusItem(match)}return
  }
  if(next!==undefined){event.preventDefault();focusItem(available[next])}
}
function outside(event:PointerEvent){const target=event.target as Node|null;if(target&&!trigger.value?.contains(target)&&!popup.value?.contains(target))close()}
function anotherMenu(event:Event){if((event as CustomEvent).detail!==id)close()}
function focusOutside(event:FocusEvent){const target=event.target as Node|null;if(target&&!trigger.value?.contains(target)&&!popup.value?.contains(target))close()}
function scrolled(event:Event){if(opened.value&&!popup.value?.contains(event.target as Node))schedulePlace()}
watch(()=>props.disabled,value=>{if(value)close()})
watch(()=>props.items,async()=>{
  if(!opened.value)return
  // Capture before Vue patches a disabled/removed item and the browser drops focus.
  const focused=document.activeElement
  const previous=focused instanceof HTMLButtonElement&&popup.value?.contains(focused)?focused:undefined
  const generation=openingGeneration
  await nextTick();if(!opened.value||generation!==openingGeneration)return
  place()
  if(!previous||popup.value?.contains(previous)&&!previous.disabled)return
  // Respect deliberate focus movement to another control or a newly opened dialog.
  const current=document.activeElement
  if(current&&current!==document.body&&current!==previous)return
  focusMenu()
},{deep:true})
onBeforeUnmount(()=>{close();stopObserving()})
</script>

<template>
  <div v-bind="$attrs" class="ui-tool-menu">
    <button ref="trigger" type="button" class="ui-tool-button ui-menu-trigger" :class="{'is-compact':compact,'is-active':opened}" :disabled="disabled" :aria-label="label" :title="label" aria-haspopup="menu" :aria-expanded="opened" :aria-controls="opened?id:undefined" data-ui-tool-menu-trigger @click="toggle" @keydown="triggerKey"><UiIcon :name="icon"/><span class="ui-tool-label">{{label}}</span><UiIcon v-if="!compact" name="chevron-down" class="ui-menu-chevron"/></button>
    <Teleport to="body">
      <div v-if="opened" :id="id" ref="popup" class="ui-tool-popup" role="menu" tabindex="-1" :aria-label="label" :style="popupStyle" data-ui-tool-menu @keydown="menuKey" @contextmenu.prevent>
        <template v-for="item in items" :key="item.id">
          <div v-if="item.separator" class="ui-tool-menu-divider" role="separator"><span v-if="item.label">{{item.label}}</span></div>
          <button v-else type="button" class="ui-tool-menu-item" :class="{'is-danger':item.danger}" :role="typeof item.checked==='boolean'?'menuitemcheckbox':'menuitem'" :aria-label="item.label" :aria-checked="item.checked" :disabled="item.disabled||disabled" :title="item.title" @click="choose(item.id)"><UiIcon :name="item.icon||'more'"/><span class="ui-tool-menu-label">{{item.label}}</span><kbd v-if="item.shortcut">{{item.shortcut}}</kbd><UiIcon v-if="item.checked" name="check" class="ui-menu-check"/></button>
        </template>
      </div>
    </Teleport>
  </div>
</template>
