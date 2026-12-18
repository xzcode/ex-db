import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultPreferences,normalizePreferences,normalizeNativePreferences,gridRowHeight,pageSizeFor,normalizeRecoveryDraft,recoveryKey} from '../src/shared/preferences'
test('preferences retain safe defaults and reject out-of-range settings',()=>{
 const p=normalizePreferences({theme:'system',language:'ja',editor:{tabSize:8,fontSize:99,colors:{keyword:'#ABCDEF',background:'url(evil)'}},records:{mysqlPageSize:500,mongoPageSize:800,rowHeight:26,fontSize:22},recoverySeconds:30})
 assert.equal(p.theme,'system');assert.equal(p.language,'ja');assert.equal(p.editor.tabSize,8);assert.equal(p.editor.fontSize,13)
 assert.equal(p.editor.colors.keyword,'#abcdef');assert.equal(p.editor.colors.background,defaultPreferences().editor.colors.background)
 assert.equal(pageSizeFor(p,'mysql'),500);assert.equal(pageSizeFor(p,'mongodb'),200)
 assert.equal(gridRowHeight(p,true),32);assert.equal(p.recoverySeconds,30)
 assert.deepEqual(normalizeNativePreferences({tools:{mongodump:'/opt/bin/mongodump',fake:'/evil',mongoexport:'bad\0path'},diagnostics:true}),{tools:{mongodump:'/opt/bin/mongodump'},diagnostics:true})
})
test('recovery scope is isolated by connection, database, object and editor mode',()=>{
 const v=normalizeRecoveryDraft({connectionId:'abc',database:'app',entity:'users',kind:'mysql-query',text:'SELECT 1',unused:'secret'})
 assert.equal(v.text,'SELECT 1');assert.equal(Object.hasOwn(v,'unused'),false)
 assert.notEqual(recoveryKey(v),recoveryKey({...v,connectionId:'def'}))
 assert.throws(()=>normalizeRecoveryDraft({...v,connectionId:'../bad'}),/INVALID_RECOVERY/)
 assert.throws(()=>normalizeRecoveryDraft({...v,text:'x'.repeat(100001)}),/INVALID_RECOVERY/)
})

import {defaultShortcuts,normalizeShortcuts,shortcutConflicts,canonicalShortcut,eventShortcut} from '../src/shared/shortcuts'
test('B10 shortcut migration preserves defaults, disables bindings, rejects conflicts and reserved chords',()=>{
 const d=defaultShortcuts()
 assert.equal(shortcutConflicts(d).length,0)
 assert.equal(normalizePreferences({}).shortcuts.preferences,d.preferences)
 assert.equal(normalizeShortcuts({preferences:''}).preferences,'')
 assert.equal(canonicalShortcut('Shift+Primary+KeyM'),'Primary+Shift+KeyM')
 assert.equal(canonicalShortcut('Primary+KeyC'),undefined)
 assert.equal(canonicalShortcut('KeyA'),undefined)
 assert.deepEqual(normalizeShortcuts({newConnection:d.preferences}),d)
 assert(shortcutConflicts({...d,newConnection:d.preferences}).includes('preferences'))
 const event={code:'KeyP',ctrlKey:true,metaKey:false,altKey:false,shiftKey:true}
 assert.equal(eventShortcut(event,false),'Primary+Shift+KeyP')
 assert.equal(eventShortcut({...event,repeat:true},false),undefined)
 assert.equal(eventShortcut({...event,ctrlKey:false,metaKey:true},true),'Primary+Shift+KeyP')
 assert.equal(eventShortcut(event,true),undefined)
})

test('B10 appearance preferences are independent of editor and data grid fonts',()=>{
 const p=normalizePreferences({layout:{density:'compact',fontFamily:'Arial',fontSize:15,sidebarVisible:false,showToolbarLabels:false},editor:{fontSize:18},records:{fontSize:11}})
 assert.deepEqual(p.layout,{density:'compact',fontFamily:'Arial',fontSize:15,sidebarVisible:false,showToolbarLabels:false})
 assert.equal(p.editor.fontSize,18);assert.equal(p.records.fontSize,11)
 assert.deepEqual(normalizePreferences({layout:{density:'giant',fontFamily:'url(evil)',fontSize:99,sidebarVisible:1}}).layout,defaultPreferences().layout)
})
