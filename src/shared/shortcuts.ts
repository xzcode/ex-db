/** Portable physical-key chords; Primary is Ctrl on Windows/Linux and
 * Command on macOS. No shell, command strings, or arbitrary actions. */
export const shortcutActions=[
 ['preferences','偏好设置','Primary+Comma','workspace'],
 ['newWindow','新建工作区窗口','Primary+Shift+KeyN','workspace'],
 ['newConnection','新建连接','Primary+Alt+KeyN','workspace'],
 ['commandPalette','命令面板','Primary+Shift+KeyP','workspace'],
 ['searchNavigation','定位导航搜索','Primary+Shift+KeyF','workspace'],
 ['newQuery','新建查询','Primary+Shift+KeyQ','workspace'],
 ['refresh','刷新连接与对象','F5','workspace'],
 ['locate','定位当前对象','Primary+Shift+KeyL','workspace'],
 ['nextObject','下一个对象标签页','Primary+PageDown','workspace'],
 ['previousObject','上一个对象标签页','Primary+PageUp','workspace'],
 ['nextConnection','下一个连接标签页','Primary+Shift+BracketRight','workspace'],
 ['previousConnection','上一个连接标签页','Primary+Shift+BracketLeft','workspace'],
 ['closeObject','关闭当前对象标签页','Primary+Shift+KeyX','workspace'],
 ['backup','备份管理','Primary+Shift+KeyB','workspace'],
 ['accounts','用户与权限','Primary+Shift+KeyU','workspace'],
 ['maintenance','数据库维护','','workspace'],
 ['events','事件管理','','workspace'],
 ['routines','运行存储过程','','workspace'],
 ['dataSearch','搜索数据','','workspace'],
 ['serverActivity','会话监控','','workspace'],
 ['schemaModel','数据库模型','','workspace'],
 ['automation','自动化中心','','workspace'],
 ['structureSync','结构同步','','workspace'],
 ['dataTransfer','数据传输','','workspace'],
 ['dataCompare','数据比较','','workspace'],
 ['catalog','显示对象列表','','workspace'],
 ['toggleSidebar','切换连接侧栏','Primary+Shift+KeyD','workspace'],
 ['execute','执行查询','Primary+Enter','editor'],
 ['executeAlternate','执行查询（备用）','Primary+KeyR','query'],
 ['executeCurrent','执行当前语句','Primary+Shift+KeyR','query'],
 ['stopQuery','停止查询','Primary+KeyT','query'],
 ['selectStatement','选择当前 SQL 语句','Primary+KeyE','query'],
 ['saveQuery','保存查询','Primary+KeyS','savedQuery'],
 ['saveQueryAs','另存为','Primary+Shift+KeyS','savedQuery']
] as const
export type ShortcutAction=typeof shortcutActions[number][0]
export type ShortcutBindings=Record<ShortcutAction,string>
const modifiers=['Primary','Alt','Shift'] as const
const keys=/^(?:Key[A-Z]|Digit[0-9]|Comma|Period|Slash|BracketLeft|BracketRight|Enter|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|F[5-9]|F10|F11|F12)$/
const reserved=new Set(['Primary+KeyA','Primary+KeyC','Primary+KeyV','Primary+KeyX','Primary+KeyZ','Primary+KeyY','Primary+KeyF','Primary+KeyH','Primary+KeyW','Primary+KeyQ','Primary+KeyL','Primary+KeyP','Primary+Digit0','Primary+Shift+KeyZ','Primary+Shift+KeyV','Primary+Alt+KeyI','Primary+Shift+KeyI','F11','F12'])
export function defaultShortcuts():ShortcutBindings{return Object.fromEntries(shortcutActions.map(([id,,chord])=>[id,chord])) as ShortcutBindings}
export function canonicalShortcut(value:unknown):string|undefined{
 if(value==='')return ''
 if(typeof value!=='string'||value.length>80)return
 const parts=value.split('+'),key=parts.pop()!
 if(!keys.test(key)||new Set(parts).size!==parts.length||parts.some(v=>!(modifiers as readonly string[]).includes(v)))return
 if(!parts.includes('Primary')&&(!/^F\d+$/.test(key)||parts.length>0))return
 const chord=[...modifiers.filter(v=>parts.includes(v)),key].join('+')
 if(reserved.has(chord))return
 return chord
}
export function shortcutConflicts(input:ShortcutBindings):ShortcutAction[]{
 const seen=new Map<string,ShortcutAction>(),conflicts=new Set<ShortcutAction>()
 for(const [action] of shortcutActions){
  const value=input[action],c=canonicalShortcut(value)
  if(c===undefined){conflicts.add(action);continue}
  if(!c)continue
  const previous=seen.get(c)
  if(previous){conflicts.add(previous);conflicts.add(action)}else seen.set(c,action)
 }
 return [...conflicts]
}
export function normalizeShortcuts(input:unknown):ShortcutBindings{
 const result=defaultShortcuts()
 if(!input||typeof input!=='object'||Array.isArray(input))return result
 const raw=input as Record<string,unknown>
 for(const [id] of shortcutActions)if(Object.hasOwn(raw,id)){const value=canonicalShortcut(raw[id]);if(value===undefined)return defaultShortcuts();result[id]=value}
 return shortcutConflicts(result).length?defaultShortcuts():result
}
export interface ShortcutEvent{code:string;ctrlKey:boolean;metaKey:boolean;altKey:boolean;shiftKey:boolean;isComposing?:boolean;repeat?:boolean}
export function eventShortcut(event:ShortcutEvent,mac:boolean):string|undefined{
 if(event.isComposing||event.repeat||event.ctrlKey&&event.metaKey||mac&&event.ctrlKey||!mac&&event.metaKey)return
 return canonicalShortcut([...((mac?event.metaKey:event.ctrlKey)?['Primary']:[]),...(event.altKey?['Alt']:[]),...(event.shiftKey?['Shift']:[]),event.code].join('+'))||undefined
}
export function shortcutLabel(value:string,mac:boolean){
 return value.split('+').filter(Boolean).map(v=>v==='Primary'?(mac?'⌘':'Ctrl'):v==='Alt'?(mac?'⌥':'Alt'):v==='Shift'?(mac?'⇧':'Shift'):v.startsWith('Key')?v.slice(3):v.startsWith('Digit')?v.slice(5):({Comma:',',Period:'.',Slash:'/',BracketLeft:'[',BracketRight:']',ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓'} as Record<string,string>)[v]||v).join(mac?' ':'+')
}
