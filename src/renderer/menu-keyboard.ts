/** Shared keyboard movement for native-style menus. Keep Tab and inputs
 * native, never activate an unavailable action, and let Escape close once. */
export function menuKeyboard(event:KeyboardEvent,host:HTMLElement|undefined,close:()=>void){
 if(!host||event.defaultPrevented||event.isComposing)return
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return}
 if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key)||event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable=true]'))return
 const buttons=[...host.querySelectorAll<HTMLButtonElement>('button.context-action:not(:disabled)')].filter(b=>b.getClientRects().length>0)
 if(!buttons.length)return
 event.preventDefault();event.stopPropagation()
 const index=buttons.indexOf(document.activeElement as HTMLButtonElement)
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:event.key==='ArrowDown'?(index+1)%buttons.length:(index<0?buttons.length-1:(index-1+buttons.length)%buttons.length)
 buttons[next]?.focus({preventScroll:true});buttons[next]?.scrollIntoView({block:'nearest'})
}
