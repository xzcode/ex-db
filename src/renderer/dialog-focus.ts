import {nextTick,onMounted,onBeforeUnmount,type Ref} from 'vue'
function visible(el:HTMLElement){return el.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'}
function modalRoot(){
 const modals=[...document.querySelectorAll<HTMLElement>('[aria-modal=true][role=dialog],[aria-modal=true][role=alertdialog]')].filter(visible)
 // Nested dialogs and teleports share the existing overlay stacking policy.
 return modals[modals.length-1]
}
function enabled(el:HTMLElement){return visible(el)&&!el.matches(':disabled,[aria-disabled=true]')&&!el.closest('[inert],[aria-hidden=true]')}
function focusable(root:HTMLElement){
 const nodes=[...root.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex],[contenteditable=true]')].filter(el=>el.tabIndex>=0&&enabled(el))
 // Match native positive-tabindex order, followed by the ordinary DOM order.
 return nodes.sort((a,b)=>(a.tabIndex||Number.MAX_SAFE_INTEGER)-(b.tabIndex||Number.MAX_SAFE_INTEGER))
}
/** A teleported command menu returns Tab to its owning dialog's focus order. */
export function advanceModalFocus(anchor:HTMLElement|undefined,backwards:boolean){
 const root=modalRoot();if(!root||!anchor||!root.contains(anchor))return false
 const list=focusable(root);if(!list.length)return false
 const index=list.indexOf(anchor),next=index<0?(backwards?list.length-1:0):(index+(backwards?-1:1)+list.length)%list.length
 list[next]?.focus({preventScroll:true});return true
}
/** Trap Tab within the topmost modal without making Enter accept any action.
 * Existing component-specific Escape, validation and close rules remain. */
export function installModalKeyboard(){
 document.addEventListener('keydown',event=>{
  if(event.key!=='Tab'||event.defaultPrevented||event.isComposing)return
  if(event.target instanceof Element&&event.target.closest('[data-ui-tool-menu]'))return
  const root=modalRoot();if(!root)return
  const list=focusable(root)
  if(!list.length){
   // A pending native operation can disable every control. Keep keyboard focus
   // inside that dialog until its controls become available again.
   event.preventDefault();event.stopPropagation()
   if(!root.hasAttribute('tabindex'))root.tabIndex=-1
   root.focus({preventScroll:true});return
  }
  const current=document.activeElement,index=list.indexOf(current as HTMLElement)
  if(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===list.length-1){
   event.preventDefault();event.stopPropagation();(event.shiftKey?list[list.length-1]:list[0])?.focus({preventScroll:true})
  }
 },true)
}
/** Core dialogs choose a safe initial focus and restore only when focus has
 * not already moved to the next dialog or another active workbench. */
export function useDialogFocus(root:Ref<HTMLElement|undefined>,initial:()=>HTMLElement|undefined){
 let previous:HTMLElement|undefined
 onMounted(()=>{
  previous=document.activeElement instanceof HTMLElement?document.activeElement:undefined
  void nextTick(()=>{const el=root.value;if(!el||!visible(el)||modalRoot()!==el)return;const preferred=initial(),target=preferred&&el.contains(preferred)&&enabled(preferred)?preferred:focusable(el)[0];if(target)target.focus({preventScroll:true});else{el.tabIndex=-1;el.focus({preventScroll:true})}})
 })
 onBeforeUnmount(()=>{
  const origin=previous,dialog=root.value
  void nextTick(()=>{
   if(!origin||!enabled(origin))return
   const active=document.activeElement,top=modalRoot()
   if(top&&!top.contains(origin))return
   if(active===document.body||active===null||dialog?.contains(active)||!(active instanceof HTMLElement)||!visible(active))origin.focus({preventScroll:true})
  })
 })
}
