import {expect,test,type Page,type Locator} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'
import type {BackupRecord} from '../src/shared/backup-history'
test.use({locale:'zh-CN'})

const sha='a'.repeat(64)
function record(id:string,kind:BackupRecord['kind']='mysql',patch:Partial<BackupRecord>={}):BackupRecord{
 const connectionId=kind==='mysql'?'sql':kind==='mongodb'?'mongo':kind==='redis'?'redis':kind==='sqlite'?'sqlite':'ch'
 return {id,kind,format:kind==='mysql'?'sql':kind==='mongodb'?'archive':kind==='redis'?'redis':kind==='sqlite'?'sqlite':'clickhouse',connectionId,sessionId:connectionId,connectionName:'Recorded '+connectionId,host:'127.0.0.1',database:kind==='redis'?'0':kind==='sqlite'?'main':'app',direction:'backup',state:'completed',startedAt:Date.now()-2000,endedAt:Date.now()-1000,file:'/tmp/'+id+'.backup',review:{bytes:65536,sha256:sha,gzip:false,modifiedMs:1},...patch}
}
async function start(page:Page,name:string,rows:BackupRecord[]){
 await installBridge(page)
 await page.addInitScript(()=>{localStorage.setItem('dbex.language','zh-CN');localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'zh-CN',theme:'classic-light',startup:'empty'}))})
 await page.goto('/')
 if(name==='SQLite Local'){
  // Add just the SQLite session to the existing bridge; real file behavior is
  // covered by the isolated backend tests, not by this mock.
  await page.evaluate(()=>{
   const api=(window as any).dbex,ls=api.listConnections.bind(api),connect=api.connectSaved.bind(api),roots=api.roots.bind(api)
   const sqlite={id:'sqlite',name:'SQLite Local',kind:'sqlite',host:'127.0.0.1',port:0,displayHost:'127.0.0.1',connectionId:'sqlite',writable:false,transaction:false,sshEnabled:false,tlsEnabled:false}
   api.listConnections=async()=>[...await ls(),sqlite]
   api.connectSaved=async(id:string)=>id==='sqlite'?sqlite:connect(id)
   api.roots=async(id:string)=>id==='sqlite'?[{id:'main',label:'main',database:'main',kind:'database'}]:roots(id)
  })
  await page.getByRole('button',{name:'刷新连接',exact:true}).click()
 }
 await page.evaluate(rows=>{(window as any).__dbexBackupRows=rows},rows)
 await page.locator('.connection-item').filter({hasText:name}).getByTitle('连接',{exact:true}).click()
 await page.getByRole('button',{name:'备份管理',exact:true}).click()
 const panel=page.getByRole('dialog',{name:'备份管理',exact:true})
 await expect(panel.locator('.backup-history-scroll tbody tr')).toHaveCount(rows.length)
 return panel
}
const restoreButton=(panel:Locator)=>panel.getByRole('button',{name:'从记录恢复',exact:true})
const calls=(page:Page,action:string)=>page.evaluate(action=>((window as any).__dbexCalls as any[]).filter(c=>c.action===action),action)

test('B19 filters clear hidden selection and do not act on an invisible backup',async({page})=>{
 const panel=await start(page,'MySQL Local',[record('first','mysql',{database:'app',file:'/tmp/first.sql'}),record('second','mysql',{database:'archive',connectionId:'sql2',host:'127.0.0.2',file:'/tmp/second.sql'})])
 await expect(panel.locator('.backup-history-detail')).toContainText('first.sql')
 await panel.getByLabel('搜索',{exact:true}).fill('second.sql')
 await expect(panel.locator('.backup-history-scroll tbody tr')).toHaveCount(1)
 await expect(panel.getByRole('button',{name:'校验备份文件',exact:true})).toHaveCount(0)
 await expect(restoreButton(panel)).toHaveCount(0)
 await panel.locator('.backup-history-scroll tbody tr').first().press('Enter')
 await expect(panel.locator('.backup-history-detail')).toContainText('second.sql')
 await panel.getByLabel('历史连接范围',{exact:true}).selectOption('current')
 await expect(panel.locator('.backup-history-scroll tbody tr')).toHaveCount(0)
 await panel.getByLabel('搜索',{exact:true}).fill('')
 await expect(panel.locator('.backup-history-scroll tbody tr')).toHaveCount(1)
 await expect(restoreButton(panel)).toHaveCount(0)
 expect(await calls(page,'restoreBackup')).toHaveLength(0)
})

test('B19 failed history refresh disables stale actions and retry restores only the current rows',async({page})=>{
 const panel=await start(page,'MySQL Local',[record('old')])
 await expect(panel.locator('.backup-history-detail')).toContainText('old.backup')
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.listBackupHistory.bind(api)
  let failed=false
  api.listBackupHistory=async(id:string)=>{if(!failed){failed=true;throw Error('B19 history failed')}return original(id)}
 })
 await panel.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(panel.getByRole('alert')).toContainText('备份记录刷新失败，历史操作已停用。')
 await expect(panel.getByRole('button',{name:'校验备份文件',exact:true})).toHaveCount(0)
 await expect(panel.getByRole('button',{name:'移除记录',exact:true})).toHaveCount(0)
 await panel.getByRole('button',{name:'重试',exact:true}).click()
 await expect(panel.getByRole('button',{name:'校验备份文件',exact:true})).toBeEnabled()
 expect(await calls(page,'restoreBackup')).toHaveLength(0)
})

test('B19 cross-connection recovery names the real target and requires a fresh acknowledgement',async({page})=>{
 const panel=await start(page,'MySQL Local',[record('other1','mysql',{connectionId:'sql2',host:'127.0.0.2',connectionName:'Remote backup',database:'archive'}),record('other2','mysql',{connectionId:'sql2',host:'127.0.0.2',connectionName:'Remote backup',database:'audit'})])
 await expect(panel.locator('[data-test=restore-target]')).toContainText('MySQL Local · 127.0.0.1 / archive')
 await panel.getByRole('button',{name:'启用写入',exact:true}).click()
 await expect(restoreButton(panel)).toBeDisabled()
 const ack=panel.getByLabel('已核对恢复将作用于当前连接',{exact:true})
 await ack.check()
 await expect(restoreButton(panel)).toBeEnabled()
 await panel.locator('.backup-history-scroll tbody tr').filter({hasText:'audit'}).click()
 await expect(ack).not.toBeChecked()
 await expect(restoreButton(panel)).toBeDisabled()
 await expect(panel.locator('[data-test=restore-target]')).toContainText('/ audit')
 await ack.check()
 await restoreButton(panel).click()
 await expect.poll(async()=>await calls(page,'restoreBackup')).toMatchObject([{id:'sql',recordId:'other2',replace:false}])
})

test('B19 Mongo namespace preflight evidence expires when the draft target changes',async({page})=>{
 const panel=await start(page,'Mongo Local',[record('mongo1','mongodb',{entity:'users',connectionId:'remote',host:'127.0.0.2'})])
 await panel.getByLabel('恢复目标数据库',{exact:true}).fill('recovery')
 await panel.getByLabel('恢复目标集合',{exact:true}).fill('users_copy')
 await panel.getByRole('button',{name:'恢复预检',exact:true}).click()
 await expect(panel.locator('.backup-check-result')).toContainText('原生恢复预检已完成，未写入数据。')
 await expect.poll(async()=>await calls(page,'restoreBackup')).toMatchObject([{target:{database:'recovery',entity:'users_copy',checkOnly:true}}])
 await panel.getByLabel('恢复目标集合',{exact:true}).fill('')
 await expect(panel.locator('.backup-check-result')).toHaveCount(0)
 await expect(panel.getByRole('button',{name:'恢复预检',exact:true})).toBeDisabled()
 await panel.getByLabel('恢复目标集合',{exact:true}).fill('users_other')
 await expect(panel.getByRole('button',{name:'恢复预检',exact:true})).toBeEnabled()
 await expect(restoreButton(panel)).toBeDisabled()
})

test('B19 Redis history replacement is record-specific and does not change external restore defaults',async({page})=>{
 const panel=await start(page,'Redis Local',[record('redis1','redis',{file:'/tmp/one.jsonl'}),record('redis2','redis',{file:'/tmp/two.jsonl'}),record('redis3','redis',{database:'1',file:'/tmp/three.jsonl'})])
 const external=panel.getByLabel('允许覆盖同名 Key',{exact:true}),history=panel.getByLabel('允许此记录覆盖同名 Key',{exact:true})
 await expect(external).not.toBeChecked()
 await history.check()
 await expect(external).not.toBeChecked()
 await panel.getByLabel('搜索',{exact:true}).fill('two.jsonl')
 await panel.locator('.backup-history-scroll tbody tr').first().click()
 await expect(history).not.toBeChecked()
 await panel.getByRole('button',{name:'启用写入',exact:true}).click()
 await restoreButton(panel).click()
 await expect.poll(async()=>await calls(page,'restoreBackup')).toMatchObject([{recordId:'redis2',replace:false}])
 await panel.getByLabel('搜索',{exact:true}).fill('three.jsonl')
 await panel.locator('.backup-history-scroll tbody tr').first().click()
 await expect(restoreButton(panel)).toBeDisabled()
 await expect(panel).toContainText('请连接备份记录对应的 Redis 数据库后恢复。')
})

test('B19 local checksum verification cannot accidentally disconnect the database session',async({page})=>{
 const panel=await start(page,'MySQL Local',[record('verify1')])
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.verifyBackup.bind(api)
  api.verifyBackup=async(...args:any[])=>{await new Promise(r=>setTimeout(r,900));return original(...args)}
 })
 await panel.getByRole('button',{name:'校验备份文件',exact:true}).click()
 await expect(panel.locator('.backup-operation')).toContainText('正在校验备份文件')
 await expect(panel.getByRole('button',{name:'取消并断开',exact:true})).toHaveCount(0)
 await expect(panel.getByRole('button',{name:'刷新',exact:true})).toBeDisabled()
 await expect(panel.locator('.backup-integrity')).toContainText('校验一致')
 expect(await calls(page,'cancel')).toHaveLength(0)
})

test('B19 ClickHouse failed job page cannot leave previous server tasks under the new offset',async({page})=>{
 const panel=await start(page,'ClickHouse Local',[])
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.execute.bind(api)
  let fail=true
  api.execute=async(id:string,op:any)=>{
   if(op.action==='clickhouse.backupCatalog'&&op.view==='jobs'){
    if(op.offset===100&&fail){fail=false;throw Error('B19 server page failed')}
    return {columns:['id','status','start_time','total_size'],rows:[{id:op.offset===100?'second-job':'first-job',status:'BACKUP_CREATED',start_time:'2026-12-30',total_size:'42'}],nextOffset:op.offset===100?undefined:100}
   }
   return original(id,op)
  }
 })
 await panel.getByRole('button',{name:'查看服务端备份任务',exact:true}).click()
 await expect(panel.locator('.server-backup-jobs')).toContainText('first-job')
 await panel.getByRole('button',{name:'下一页',exact:true}).click()
 await expect(panel.locator('.server-backup-jobs')).toContainText('B19 server page failed')
 await expect(panel.locator('.server-backup-jobs')).not.toContainText('first-job')
 await panel.locator('.server-backup-jobs').getByRole('button',{name:'重试',exact:true}).click()
 await expect(panel.locator('.server-backup-jobs')).toContainText('second-job')
})

test('B19 SQLite integrity check is distinct from restoration and does not change the record selection',async({page})=>{
 const panel=await start(page,'SQLite Local',[record('sqlite1','sqlite',{file:'/tmp/one.sqlite'})])
 await expect(panel.locator('[data-test=restore-target]')).toHaveText('恢复到新文件')
 await panel.getByRole('button',{name:'检查 SQLite 备份完整性',exact:true}).click()
 await expect(panel.locator('.backup-check-result')).toContainText('独立 SQLite 副本完整性检查通过，未恢复数据库。')
 await expect.poll(async()=>await calls(page,'checkSqliteBackup')).toMatchObject([{recordId:'sqlite1'}])
 expect(await calls(page,'restoreBackup')).toHaveLength(0)
 expect(await calls(page,'restoreSqliteFile')).toHaveLength(0)
})

test('B19 compact backup review and footer are reachable in a translated dark workspace',async({page},info)=>{
 await page.setViewportSize({width:1024,height:768})
 const panel=await start(page,'MySQL Local',[record('layout1','mysql',{connectionId:'sql2',host:'127.0.0.2',connectionName:'Archive server',file:'/tmp/backups/customer-ledger-2026-12-30.sql',review:{bytes:123456789,sha256:sha,gzip:false,modifiedMs:1},integrity:'match',verifiedAt:Date.now()})])
 await expect(panel.locator('.dialog-footer')).toBeInViewport({ratio:1})
 const rect=await panel.boundingBox();expect(rect!.x).toBeGreaterThanOrEqual(0);expect(rect!.y+rect!.height).toBeLessThanOrEqual(769)
 await page.evaluate(()=>{
  const key='dbex.preferences.v1',prefs=JSON.parse(localStorage.getItem(key)||'{}')
  const value=JSON.stringify({...prefs,language:'en',theme:'dark'});localStorage.setItem(key,value);window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))
 })
 const english=page.getByRole('dialog',{name:'Backup center',exact:true})
 await expect(english).toBeVisible()
 await expect(english.locator('.backup-restore-review')).toContainText('Actual restore destination')
 await expect(english.locator('.dialog-footer')).toBeInViewport({ratio:1})
 await english.getByLabel('I have checked that restoration will use the current connection',{exact:true}).scrollIntoViewIfNeeded()
 await expect(english.locator('.backup-detail-actions')).toBeInViewport({ratio:1})
 await expect(english.locator('.backup-state')).toHaveText('Completed')
 await page.screenshot({path:info.outputPath('backup-review-en-dark.png')})
 await english.getByRole('button',{name:'Enable writes',exact:true}).click()
 await english.getByLabel('I have checked that restoration will use the current connection',{exact:true}).check()
 await expect(english.getByRole('button',{name:'Restore from history',exact:true})).toBeEnabled()
})

