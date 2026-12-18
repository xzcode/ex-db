import {expect,test,type Page} from '@playwright/test'
test.use({locale:'zh-CN'})

async function installAdvancedBridge(page:Page){
 await page.addInitScript(()=>{
  localStorage.setItem('dbex.language','zh-CN');localStorage.setItem('dbex.preferences.v1',JSON.stringify({startup:'empty'}))
  const config={id:'advanced-fixture',name:'B11 MySQL',kind:'mysql',host:'127.0.0.1',port:3306,sshEnabled:false,tlsEnabled:false}
  let session={...config,connectionId:config.id,displayHost:config.host,writable:false,transaction:false},event:any
  let rejectCall:((error:Error)=>void)|undefined
  const calls:any[]=[],empty={columns:[],rows:[]}
  const routine={engine:'mysql',database:'app',name:'typed_proc',definition:'CREATE DEFINER=`owner`@`localhost` PROCEDURE `typed_proc`(IN p_text VARCHAR(255), IN p_big BIGINT, INOUT p_acc DECIMAL(30,5), OUT p_output TEXT, IN p_nullable TEXT) BEGIN SELECT p_text; END',parameters:[{ordinal:1,name:'p_text',mode:'IN',type:'varchar(255)',dataType:'varchar'},{ordinal:2,name:'p_big',mode:'IN',type:'bigint',dataType:'bigint'},{ordinal:3,name:'p_acc',mode:'INOUT',type:'decimal(30,5)',dataType:'decimal'},{ordinal:4,name:'p_output',mode:'OUT',type:'text',dataType:'text'},{ordinal:5,name:'p_nullable',mode:'IN',type:'text',dataType:'text'}],definer:'owner@localhost',security:'DEFINER',dataAccess:'MODIFIES SQL DATA',context:{sqlMode:'STRICT_TRANS_TABLES',charset:'utf8mb4',collation:'utf8mb4_general_ci',databaseCollation:'utf8mb4_general_ci'},revision:'routine-revision'}
  ;(window as any).__advancedCalls=calls
  ;(window as any).dbex={
   windowChrome:'native',workspaceWindowId:'primary',async getSystemLanguage(){return 'zh-CN'},async setLocale(){},async restoreWorkspaceWindows(){},
   async listConnections(){return [config]},async connectSaved(){return session},async disconnect(){calls.push({action:'disconnect'})},
   async roots(){return [{id:'app',label:'app',kind:'database',database:'app'}]},async children(){return []},
   async setWriteAccess(_id:string,writable:boolean){calls.push({action:'setWriteAccess',writable});session={...session,writable};return session},
   async execute(_id:string,op:any){
    calls.push(structuredClone(op))
    if(op.action==='mysql.eventList')return {...empty,mysqlEvents:{items:event?[{name:event.name,status:event.status,eventType:'ONE TIME',timeZone:'+08:00',definer:'owner@localhost',lastExecuted:''}]:[],scheduler:'OFF',timeZone:'+08:00',serverTime:'2030-01-01 00:00:00'}}
    if(op.action==='mysql.eventLoad')return {...empty,mysqlEvent:structuredClone(event)}
    if(op.action==='mysql.eventSave'){
     if((window as any).__declineAdvanced)throw Error('CONFIRMATION_CANCELLED: DBEX_USER_DECLINED')
     event={engine:'mysql',database:'app',name:op.draft.name,draft:structuredClone(op.draft),status:'DISABLED',definition:'CREATE EVENT `app`.`'+op.draft.name+'` ON SCHEDULE AT \'2035-01-02 03:04:05\' DISABLE DO BEGIN SELECT 1; END',definer:{user:'owner',host:'localhost'},context:{timeZone:'+08:00',sqlMode:'STRICT_TRANS_TABLES',charset:'utf8mb4',collation:'utf8mb4_general_ci',databaseCollation:'utf8mb4_general_ci'},manageable:true,editable:true,revision:'event-revision',lastExecuted:''}
     return empty
    }
    if(op.action==='mysql.eventStatus'){event.status=op.enabled?'ENABLED':'DISABLED';event.revision+='-next';return empty}
    if(op.action==='mysql.eventDrop'){event=undefined;return empty}
    if(op.action==='mysql.routineList')return {...empty,mysqlRoutines:{items:[{name:routine.name,definer:routine.definer,security:routine.security,dataAccess:routine.dataAccess,comment:''}]}}
    if(op.action==='mysql.routineLoad')return {...empty,mysqlRoutine:structuredClone(routine)}
    if(op.action==='mysql.routineCall'){
     if((window as any).__hangAdvanced)return new Promise((_resolve,reject)=>{rejectCall=reject})
     return {...empty,mysqlRoutineResult:{sets:[{columns:['v'],rows:[{v:'ok'}],rawRows:[{v:'ok'}],nullCells:[[]],columnTypes:['VARCHAR']},{columns:['answer'],rows:[{answer:'42'}],rawRows:[{answer:42}],nullCells:[[]],columnTypes:['INT']}],outputs:[{name:'p_acc',mode:'INOUT',type:'decimal(30,5)',value:'4.50000'},{name:'p_output',mode:'OUT',type:'text',value:null}],affectedRows:'1',warningCount:0,truncated:false,completion:'completed',transactionRolledBack:false}}
    }
    return empty
   },
   async cancelQuery(){calls.push({action:'cancelQuery'});rejectCall?.(Error('ROUTINE_CANCELLED: 已取消存储过程调用，原连接保留；服务端可能继续执行或已提交修改，请核对结果。'));rejectCall=undefined;return true},
   async listSnippets(){return []},async listSavedQueries(){return []},async loadRecovery(){return null},async deleteRecovery(){},async getCatalogOrganization(){return {groups:[],assignments:{}}},async readClipboardText(){return ''},
  }
 })
}
async function openAdvanced(page:Page,kind:'events'|'routines'){
 await installAdvancedBridge(page);await page.goto('/')
 await page.locator('.connection-item').filter({hasText:'B11 MySQL'}).getByTitle('连接',{exact:true}).click()
 await page.locator('.resource-node[data-object-kind="database"]').first().click({button:'right'})
 await page.locator('.database-context-menu').getByRole('button',{name:kind==='events'?'事件管理…':'运行存储过程…',exact:true}).click()
 return page.getByRole('dialog',{name:kind==='events'?'事件管理':'执行存储过程',exact:true})
}

test('B11 event UI previews the selected time zone, stays disabled by default and honors confirmation cancellation',async({page})=>{
 const dialog=await openAdvanced(page,'events')
 await expect(dialog.getByText('OFF',{exact:true})).toBeVisible()
 await dialog.getByLabel('事件名称',{exact:true}).fill('safe_event')
 await dialog.getByLabel('执行计划',{exact:true}).selectOption('once')
 await dialog.getByLabel('执行时间',{exact:true}).fill('2035-01-02T03:04:05')
 await dialog.getByRole('tab',{name:'SQL 预览',exact:true}).click()
 await expect(dialog.locator('.advanced-preview')).toContainText("SET SESSION time_zone = '+08:00'")
 await expect(dialog.locator('.advanced-preview')).toContainText('DISABLE')
 await expect(dialog.getByRole('button',{name:'保存事件',exact:true})).toBeDisabled()
 await dialog.getByRole('button',{name:'启用写入',exact:true}).click()
 await page.evaluate(()=>{(window as any).__declineAdvanced=true})
 await dialog.getByRole('button',{name:'保存事件',exact:true}).click()
 await expect(dialog.getByRole('alert')).toHaveCount(0)
 await expect(dialog.getByRole('button',{name:'启用事件',exact:true})).toHaveCount(0)
 await page.evaluate(()=>{(window as any).__declineAdvanced=false})
 await dialog.getByRole('button',{name:'保存事件',exact:true}).click()
 await expect(dialog.getByRole('status')).toContainText('事件已保存')
 await expect(dialog.getByLabel('事件名称',{exact:true})).toBeDisabled()
 const writes=await page.evaluate(()=>(window as any).__advancedCalls.filter((call:any)=>call.action==='mysql.eventSave'))
 expect(writes).toHaveLength(2)
 expect(writes[1]).toMatchObject({database:'app',confirmed:true,timeZone:'+08:00',draft:{name:'safe_event',schedule:{kind:'once',at:'2035-01-02 03:04:05'},completion:'PRESERVE'}})
 expect(await page.evaluate(()=>(window as any).__advancedCalls.filter((call:any)=>call.action==='mysql.eventStatus'))).toEqual([])
 await dialog.getByRole('button',{name:'启用事件',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'停用事件',exact:true})).toBeVisible()
 const enable=await page.evaluate(()=>(window as any).__advancedCalls.find((call:any)=>call.action==='mysql.eventStatus'))
 expect(enable).toMatchObject({database:'app',entity:'safe_event',enabled:true,confirmed:true,baseline:{revision:'event-revision',status:'DISABLED'}})
})

test('B11 routine UI binds typed NULL/INOUT values, shows multiple sets and preserves the session on cancellation',async({page})=>{
 page.on('dialog',dialog=>void dialog.accept())
 const dialog=await openAdvanced(page,'routines')
 await dialog.locator('.routine-object').filter({hasText:'typed_proc'}).click()
 await dialog.getByLabel('参数值 p_text',{exact:true}).fill("x'); DROP TABLE x; --")
 await dialog.getByLabel('参数值 p_big',{exact:true}).fill('9007199254740993')
 await dialog.getByLabel('参数值 p_acc',{exact:true}).fill('3.50000')
 await dialog.getByLabel('输入类型 p_nullable',{exact:true}).selectOption('null')
 await expect(dialog.getByLabel('输入类型 p_output',{exact:true})).toBeDisabled()
 await expect(dialog.getByLabel('参数值 p_nullable',{exact:true})).toHaveCount(0)
 await expect(dialog.getByRole('button',{name:'执行存储过程',exact:true})).toBeDisabled()
 expect(await page.evaluate(()=>(window as any).__advancedCalls.filter((call:any)=>call.action==='mysql.routineCall'))).toEqual([])
 await dialog.getByRole('button',{name:'启用写入',exact:true}).click()
 await dialog.getByRole('button',{name:'执行存储过程',exact:true}).click()
 await expect(dialog.getByRole('status')).toContainText('存储过程已执行')
 await expect(dialog.locator('.routine-output')).toContainText('4.50000')
 await expect(dialog.locator('.routine-output')).toContainText('NULL')
 await dialog.getByLabel('结果集',{exact:true}).selectOption('1')
 await expect(dialog.locator('.routine-results')).toContainText('42')
 const call=await page.evaluate(()=>(window as any).__advancedCalls.find((item:any)=>item.action==='mysql.routineCall'))
 expect(call).toMatchObject({database:'app',entity:'typed_proc',confirmed:true,baseline:{revision:'routine-revision'},arguments:[{kind:'text',value:"x'); DROP TABLE x; --"},{kind:'integer',value:'9007199254740993'},{kind:'decimal',value:'3.50000'},{kind:'null'},{kind:'null'}]})
 await page.evaluate(()=>{(window as any).__hangAdvanced=true})
 await dialog.getByRole('button',{name:'执行存储过程',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'关闭',exact:true}).last()).toBeDisabled()
 await page.keyboard.press('Escape');await expect(dialog).toBeVisible()
 await dialog.getByRole('button',{name:'取消等待',exact:true}).click()
 await expect(dialog.getByRole('alert')).toContainText('服务端可能继续执行')
 await expect(dialog.getByRole('button',{name:'执行存储过程',exact:true})).toBeDisabled()
 expect(await page.evaluate(()=>(window as any).__advancedCalls.filter((item:any)=>item.action==='disconnect'))).toEqual([])
 expect(await page.evaluate(()=>(window as any).__advancedCalls.filter((item:any)=>item.action==='cancelQuery'))).toHaveLength(1)
 await page.evaluate(()=>{(window as any).__hangAdvanced=false})
 await dialog.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'执行存储过程',exact:true})).toBeEnabled()
 expect(await page.evaluate(()=>(window as any).__advancedCalls.filter((item:any)=>item.action==='mysql.routineCall'))).toHaveLength(2)
})
