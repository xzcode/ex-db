import {nextTick,onMounted,onBeforeUnmount,type Ref} from 'vue'
function visible(el:HTMLElement){return el.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'}
function modalRoot(){
 const modals=[...document.querySelectorAll<HTMLElement>('[aria-modal=true][role=dialog],[aria-modal=true][role=alertdialog]')].filter(visible)
 // Nested dialogs and teleports share the existing overlay stacking policy.
 return modals[modals.length-1]
}
function focusable(root:HTMLElement){
 return [...root.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex],[contenteditable=true]')].filter(el=>visible(el)&&el.tabIndex>=0&&!el.matches(':disabled,[aria-disabled=true]')&&!el.closest('[inert]'))
}
/** Trap Tab within the topmost modal without making Enter accept any action.
 * Existing component-specific Escape, validation and close rules remain. */
export function installModalKeyboard(){
 document.addEventListener('keydown',event=>{
  if(event.key!=='Tab'||event.defaultPrevented||event.isComposing)return
  const root=modalRoot();if(!root)return
  const list=focusable(root);if(!list.length)return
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
  void nextTick(()=>{const el=root.value;if(!el||!visible(el)||modalRoot()!==el)return;const target=initial()||focusable(el)[0];if(target&&visible(target))target.focus({preventScroll:true})})
 })
 onBeforeUnmount(()=>{
  const origin=previous,dialog=root.value
  void nextTick(()=>{
   if(!origin||!visible(origin))return
   const active=document.activeElement,top=modalRoot()
   if(top&&!top.contains(origin))return
   if(active===document.body||active===null||dialog?.contains(active)||!(active instanceof HTMLElement)||!visible(active))origin.focus({preventScroll:true})
  })
 })
}
