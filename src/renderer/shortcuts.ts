import {preferences} from './preferences'
import {eventShortcut,shortcutLabel,type ShortcutAction} from '../shared/shortcuts'
export const isMacShortcut=()=>window.dbex?.windowChrome==='mac-native-controls'||(!window.dbex?.windowChrome&&/Mac/.test(navigator.platform))
export const bindingLabel=(action:ShortcutAction)=>shortcutLabel(preferences.value.shortcuts[action],isMacShortcut())
export function matchesShortcut(event:KeyboardEvent,action:ShortcutAction){
 return !!preferences.value.shortcuts[action]&&eventShortcut(event,isMacShortcut())===preferences.value.shortcuts[action]
}
export function visibleModal(){
 return [...document.querySelectorAll<HTMLElement>('[role=dialog],[role=alertdialog],.modal-backdrop')].some(el=>el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden')
}
export function editingTarget(event:KeyboardEvent){
 return event.target instanceof Element&&!!event.target.closest('input,textarea,select,[contenteditable=true],.monaco-editor')
}
