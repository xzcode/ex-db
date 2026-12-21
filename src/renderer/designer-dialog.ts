import type {Directive} from 'vue'

type DialogState={previous:HTMLElement|null;keydown:(event:KeyboardEvent)=>void;sequence:number}
const states=new WeakMap<HTMLElement,DialogState>()
let sequence=0
const visible=(el:HTMLElement)=>el.isConnected&&!el.hidden&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'
const enabled=(el:HTMLElement)=>visible(el)&&!el.matches(':disabled,[aria-disabled=true]')&&!el.closest('[inert]')
function topDialog(){return [...document.querySelectorAll<HTMLElement>('[aria-modal=true][role=dialog],[aria-modal=true][role=alertdialog]')].filter(visible).at(-1)}
function tabs(el:HTMLElement){
 const state=states.get(el);if(!state)return
 const bar=el.querySelector<HTMLElement>('.object-designer-tabs');if(!bar)return
 bar.setAttribute('role','tablist')
 let i=0
 for(const child of bar.children){
  if(child.classList.contains('toolbar-spacer'))break
  if(!(child instanceof HTMLButtonElement))continue
  child.setAttribute('role','tab');child.id ||= 'designer-tab-'+state.sequence+'-'+i++
  const active=child.classList.contains('active');child.setAttribute('aria-selected',String(active));child.tabIndex=active?0:-1
 }
}
/** Shared desktop-dialog keyboard behavior for every native object designer. */
export const vDesignerDialog:Directive<HTMLElement>={
 mounted(el){
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null
  const keydown=(event:KeyboardEvent)=>{
   // IME confirmation and a child editor's consumed shortcut are not dialog
   // commands. Consumed Escape must also not reach the backdrop close handler.
   if(event.isComposing||event.defaultPrevented){if(event.key==='Escape')event.stopPropagation();return}
   if(topDialog()!==el)return
   if(event.key==='Tab'){
    const all=[...el.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')].filter(e=>e.tabIndex>=0&&enabled(e))
    if(!all.length){event.preventDefault();el.focus();return}
    const first=all[0]!,last=all.at(-1)!,active=document.activeElement
    if(event.shiftKey&&(active===first||!el.contains(active))){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&(active===last||!el.contains(active))){event.preventDefault();first.focus()}
   }
   const target=event.target instanceof HTMLElement?event.target:undefined
   if(!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)&&target?.matches('.object-designer-tabs [role="tab"]')){
    const all=[...target.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')].filter(enabled),i=all.indexOf(target as HTMLButtonElement),rtl=getComputedStyle(target.parentElement!).direction==='rtl'
    const next=event.key==='Home'?0:event.key==='End'?all.length-1:(i+(event.key==='ArrowRight'!==rtl?1:-1)+all.length)%all.length
    event.preventDefault();all[next]?.click();all[next]?.focus()
   }
   if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&!event.repeat){
    const save=el.querySelector<HTMLButtonElement>('.dialog-footer .btn.primary:not(:disabled)')
    if(save){event.preventDefault();save.click()}
   }
  }
  states.set(el,{previous,keydown,sequence:++sequence});el.classList.add('designer-surface');el.addEventListener('keydown',keydown);el.tabIndex=-1;tabs(el)
  queueMicrotask(()=>{if(!visible(el)||topDialog()!==el)return;const focus=[...el.querySelectorAll<HTMLElement>('[autofocus],input,textarea,select,button')].filter(enabled);(focus.find(e=>e.hasAttribute('autofocus'))||focus[0]||el).focus({preventScroll:true})})
 },
 updated:tabs,
 beforeUnmount(el){
  const state=states.get(el);if(!state)return
  el.removeEventListener('keydown',state.keydown);states.delete(el)
  const origin=state.previous,owned=el.contains(document.activeElement)
  if(owned&&origin)queueMicrotask(()=>{
   if(!enabled(origin))return
   const top=topDialog(),active=document.activeElement
   if(top&&!top.contains(origin))return
   if(!active||active===document.body||!(active instanceof HTMLElement)||!visible(active))origin.focus({preventScroll:true})
  })
 }
}
