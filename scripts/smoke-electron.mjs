import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, readdir, mkdtemp, mkdir, rm, writeFile, readFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
async function packagedExecutable() {
  const root = resolve('release')
  const candidates = [join(root, 'linux-unpacked/ex-db'), join(root, 'linux-arm64-unpacked/ex-db'), join(root, 'win-unpacked/EX DB.exe'), join(root, 'win-arm64-unpacked/EX DB.exe')]
  for (const directory of await readdir(root)) if (directory.startsWith('mac')) candidates.push(join(root, directory, 'EX DB.app/Contents/MacOS/EX DB'))
  for (const candidate of candidates) { try { await access(candidate); return candidate } catch {} }
  throw new Error('Packaged EX DB executable was not found')
}
const packaged = process.env.DB_EX_PACKAGED === '1'
const userData = await mkdtemp(join(tmpdir(), 'dbex-smoke-'))
let application,page
const startupErrors=[]
const observedPages=new WeakSet()
function observePage(candidate){
  if(observedPages.has(candidate))return
  observedPages.add(candidate)
  candidate.on('pageerror',error=>startupErrors.push(String(error.message).slice(0,1500)))
  candidate.on('console',message=>{if(message.type()==='error')startupErrors.push(message.text().slice(0,1500))})
  candidate.on('requestfailed',request=>startupErrors.push('Request failed: '+request.url().slice(0,300)+' · '+request.failure()?.errorText))
  candidate.on('crash',()=>startupErrors.push('Renderer crashed'))
}
async function launch(){
  const app=await electron.launch({
    ...(packaged ? { executablePath: await packagedExecutable() } : {}),
    args: [...(packaged ? [] : ['.']), '--disable-gpu', '--enable-logging=stderr', '--user-data-dir=' + userData],
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
    timeout: 60000,
  })
  app.on('window',observePage)
  return app
}
async function ready(candidate){
  observePage(candidate)
  await candidate.waitForLoadState('domcontentloaded',{timeout:60000})
  await candidate.locator('.desktop').waitFor({state:'visible',timeout:60000})
  await candidate.waitForFunction(() => typeof window.dbex?.listConnections === 'function',undefined,{timeout:60000})
  return candidate
}
async function approveAutomation(task,accept){
  const child=application.waitForEvent('window',{timeout:15000})
  const result=page.evaluate(({id,revision})=>window.dbex.automation.authorize(id,revision),task).then(value=>({value}),error=>({error:String(error)}))
  const modal=await child,action=accept?'accept':'cancel'
  await modal.locator('a[href="https://dbex-confirm.invalid/'+action+'"]').waitFor({timeout:15000})
  assert.equal(await modal.evaluate(()=>typeof window.dbex),'undefined')
  assert((await modal.locator('body').textContent()).includes('INSERT INTO confirm_smoke'))
  const bounds=await modal.evaluate(action=>{
    const r=document.querySelector('a[href="https://dbex-confirm.invalid/'+action+'"]').getBoundingClientRect()
    return {x:r.x+r.width/2,y:r.y+r.height/2}
  },action)
  await modal.mouse.click(bounds.x,bounds.y)
  return result
}
async function waitForAutomationRun(taskId,runId){
  const deadline=Date.now()+30000
  let last
  do{
    // waitForFunction treats an async predicate's Promise as truthy before
    // its result resolves. Await IPC in the test process before checking state.
    last=await page.evaluate(async({taskId,runId})=>(await window.dbex.automation.history(taskId)).items.find(run=>run.id===runId),{taskId,runId})
    if(last&&last.state!=='running')return last
    await new Promise(resolve=>setTimeout(resolve,100))
  }while(Date.now()<deadline)
  assert.fail('Automation did not reach a terminal state: '+JSON.stringify(last??{taskId,runId}))
}
async function smokeExtendedSqlWorkers(){
  const manifest=JSON.parse(await readFile(resolve('resources/jdbc/bridge-classes.json'),'utf8'))
  const classHashes=Object.fromEntries(Object.entries(manifest.classes).map(([name,base64])=>{
    assert.match(name,/^ExDbJdbc(?:\$[A-Za-z0-9_]+)?\.class$/)
    return [name,createHash('sha256').update(Buffer.from(base64,'base64')).digest('hex')]
  }))
  assert(Object.hasOwn(classHashes,'ExDbJdbc.class'))
  const report=await application.evaluate(async({app,utilityProcess,BrowserWindow},expected)=>{
    // Builtins come from the live Electron main runtime, not the test runner.
    const fs=process.getBuiltinModule('fs'),path=process.getBuiltinModule('path'),net=process.getBuiltinModule('net'),crypto=process.getBuiltinModule('crypto'),childProcess=process.getBuiltinModule('child_process')
    const ensure=(condition,label)=>{if(!condition)throw new Error('B14 native worker smoke: '+label)}
    ensure(app.isPackaged===expected.packaged,'packaging mode mismatch')
    const appRoot=app.getAppPath()
    ensure(!app.isPackaged||/(?:^|[\\/])app\.asar$/.test(appRoot),'app.asar is required for packaged dependency verification')
    const unpackedRoot=app.isPackaged?appRoot.replace(/app\.asar$/,'app.asar.unpacked'):appRoot
    const workerPath=path.join(unpackedRoot,'dist-electron','extended-sql-worker.cjs'),jdbcDirectory=path.join(unpackedRoot,'dist-electron','jdbc')
    const artifact=(file,label)=>{let bytes;try{ensure(fs.statSync(file).isFile(),label+' is not a file');bytes=fs.readFileSync(file)}catch{throw new Error('B14 native worker smoke: missing '+label)}return bytes}
    artifact(workerPath,'extended SQL worker')
    if(app.isPackaged)for(const root of [appRoot,unpackedRoot])ensure(!fs.existsSync(path.join(root,'node_modules','dmdb','package.json')),'dmdb must be installed separately and cannot be redistributed in the app')
    const mainAlive=()=>app.isReady()&&BrowserWindow.getAllWindows().some(win=>!win.isDestroyed()&&!win.webContents.isDestroyed())
    const deadline=async(promise,ms,label)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('B14 native worker smoke: '+label+' timed out')),ms)})])}finally{clearTimeout(timer)}}
    async function closedPort(){
      const server=net.createServer()
      await new Promise((resolveListen,reject)=>{server.once('error',()=>reject(new Error('B14 native worker smoke: loopback port allocation failed')));server.listen(0,'127.0.0.1',resolveListen)})
      const port=server.address().port
      await new Promise((resolveClose,reject)=>server.close(error=>error?reject(new Error('B14 native worker smoke: loopback port release failed')):resolveClose()))
      return port
    }
    async function probe(kind,javaPath){
      // Random synthetic credentials are sent only over IPC. Pipe and inspect
      // both diagnostic streams, but never return or log their contents.
      const privateValues=['b14u_'+crypto.randomBytes(12).toString('hex'),'b14p_'+crypto.randomBytes(12).toString('hex')]
      const tailSize=Math.max(...privateValues.map(value=>value.length))-1
      let leaked=false,oversized=false,spawned=false,exited=false,exitCode,killAccepted=false,closeAcknowledged=false,diagnosticBytes=0
      const pending=new Map()
      let resolveSpawn,rejectSpawn,resolveExit
      const spawnEvent=new Promise((resolveSpawned,reject)=>{resolveSpawn=resolveSpawned;rejectSpawn=reject})
      const exitEvent=new Promise(resolveExited=>{resolveExit=resolveExited})
      const port=await closedPort()
      let worker
      try{worker=utilityProcess.fork(workerPath,[],{stdio:['ignore','pipe','pipe'],serviceName:'EX DB B14 smoke '+kind})}
      catch{throw new Error('B14 native worker smoke: '+kind+' utility process could not start')}
      const failPending=label=>{for(const request of pending.values())request.reject(new Error('B14 native worker smoke: '+kind+' '+label));pending.clear()}
      worker.once('spawn',()=>{spawned=true;resolveSpawn()})
      worker.on('error',()=>{rejectSpawn(new Error('B14 native worker smoke: '+kind+' utility process startup failed'));failPending('utility process failed')})
      worker.once('exit',code=>{exited=true;exitCode=code;resolveExit();if(!spawned)rejectSpawn(new Error('B14 native worker smoke: '+kind+' exited before spawn'));failPending('exited before its response')})
      const diagnosticDrains=[]
      for(const stream of [worker.stdout,worker.stderr]){
        if(stream)diagnosticDrains.push(new Promise(resolveDrain=>{stream.once('end',resolveDrain);stream.once('close',resolveDrain);stream.once('error',resolveDrain)}))
        let tail=''
        stream?.on('data',chunk=>{diagnosticBytes+=chunk.length;const text=tail+chunk.toString('utf8');leaked ||= privateValues.some(value=>text.includes(value));oversized ||= diagnosticBytes>64*1024;tail=text.slice(-tailSize)})
      }
      worker.on('message',message=>{
        let encoded
        try{encoded=JSON.stringify(message)}catch{failPending('invalid IPC response');return}
        leaked ||= privateValues.some(value=>encoded?.includes(value));oversized ||= encoded?.length>64*1024
        const request=pending.get(message?.id)
        if(request){pending.delete(message.id);request.resolve(message)}
      })
      let sequence=0
      async function request(kind,payload={},timeout=10000){
        const id=++sequence
        try{return await deadline(new Promise((resolveReply,reject)=>{
          pending.set(id,{resolve:resolveReply,reject})
          try{worker.postMessage({id,kind,...payload})}catch{pending.delete(id);reject(new Error('B14 native worker smoke: IPC send failed'))}
        }),timeout,'worker '+kind)}finally{pending.delete(id)}
      }
      let result,failure
      try{
        await deadline(spawnEvent,5000,kind+' startup')
        ensure(Number.isInteger(worker.pid),kind+' did not obtain a process ID')
        const reply=await request('init',{config:{kind,host:'127.0.0.1',identity:'127.0.0.1',port,username:privateValues[0],password:privateValues[1],database:kind==='sqlserver'?'master':kind==='yashandb'?'yashan':'postgres',options:{serviceName:'FREEPDB1',...(javaPath?{javaPath}:{})},timeoutMs:1500,tls:{enabled:false},jdbcDirectory}})
        ensure(reply?.ok===false&&typeof reply.error==='string',kind+' unexpectedly connected to a closed loopback port')
        // Bundled drivers must reach a native connection failure. DM is
        // installed by the user and must report its missing path explicitly.
        const match=/^DATABASE_ERROR: (postgresql|oracle|sqlserver|gaussdb) \(([A-Za-z0-9_-]+)\); check connection settings, SQL syntax and server privileges$/.exec(reply.error)
        let code
        if(kind==='dm'){
          ensure(reply.error==='DRIVER_MISSING: Select the locally installed official dmdb package directory with its dependencies','DM did not explain the missing separately installed driver');code='DRIVER_MISSING'
        }else if(kind==='yashandb'){
          ensure(reply.error==='DATABASE_ERROR: YashanDB JDBC operation failed','YashanDB did not return a sanitized native JDBC connection error');code='JDBC_CONNECTION'
        }else{
          ensure(match?.[1]===kind,kind+' did not return a sanitized native connection error')
          code=match[2]
          const nativeCode=kind==='oracle'?/^NJS-5\d\d$/.test(code):kind==='sqlserver'?/^(?:ESOCKET|ETIMEOUT|ECONNREFUSED|ECONNRESET)$/.test(code):/^(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/.test(code)
          ensure(nativeCode,kind+' reported a driver-loading or non-connection failure')
        }
        ensure(!leaked&&!oversized,kind+' returned unsafe or excessive diagnostics')
        const closing=await request('close',{},2000)
        closeAcknowledged=closing?.ok===true||closing?.ok===false&&closing.error==='SESSION_CLOSED: SQL driver'
        ensure(closeAcknowledged,kind+' did not acknowledge close after failed initialization')
        result={kind,code,spawned,closeAcknowledged}
      }catch(error){failure=error instanceof Error&&error.message.startsWith('B14 native worker smoke: ')?error:new Error('B14 native worker smoke: '+kind+' unexpected runtime failure')}
      finally{
        if(!exited){try{killAccepted=worker.kill()}catch{}}
        try{await deadline(exitEvent,3000,kind+' termination')}catch{failure ||= new Error('B14 native worker smoke: '+kind+' utility process remained alive')}
        try{await deadline(Promise.all(diagnosticDrains),1000,kind+' diagnostic stream closure')}catch{failure ||= new Error('B14 native worker smoke: '+kind+' diagnostic streams remained open')}
        if(leaked||oversized)failure=new Error('B14 native worker smoke: '+kind+' diagnostics failed the privacy or size check')
        if(!exited||worker.pid!==undefined)failure ||= new Error('B14 native worker smoke: '+kind+' did not release its process')
      }
      if(failure)throw failure
      ensure(killAccepted,kind+' did not accept termination after close')
      ensure(mainAlive(),kind+' affected the main application')
      return {...result,killAccepted,exited,exitCode,diagnosticBytes}
    }
    const drivers=[]
    for(const kind of ['postgresql','oracle','sqlserver','gaussdb'])drivers.push(await probe(kind))
    const dmMissing=await probe('dm')
    // Verify physical unpacked files independently of the optional local JRE.
    for(const [name,expectedHash] of Object.entries(expected.classHashes)){
      const bytes=artifact(path.join(jdbcDirectory,name),name)
      ensure(crypto.createHash('sha256').update(bytes).digest('hex')===expectedHash,name+' SHA-256 mismatch')
      ensure(bytes.length>=8&&bytes.readUInt32BE(0)===0xcafebabe&&bytes.readUInt16BE(6)===52,name+' is not a Java 8 class')
    }
    const jar=artifact(path.join(jdbcDirectory,'yashandb-jdbc.jar'),'official YashanDB JDBC JAR')
    ensure(crypto.createHash('sha256').update(jar).digest('hex')===expected.jarHash,'official YashanDB JDBC JAR SHA-256 mismatch')
    const javaPath=process.env.EX_DB_JAVA||'java',javaEnv={...process.env}
    for(const name of ['JAVA_TOOL_OPTIONS','_JAVA_OPTIONS','JDK_JAVA_OPTIONS','CLASSPATH'])delete javaEnv[name]
    const java=childProcess.spawnSync(javaPath,['-version'],{stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:4000,maxBuffer:16*1024,env:javaEnv})
    const version=/\b(?:openjdk|java)(?:\s+version)?\s+"?(\d+)(?:\.(\d+))?/i.exec(String(java.stdout||'')+'\n'+String(java.stderr||''))
    const major=version?Number(version[1]==='1'?version[2]:version[1]):0
    const javaAvailable=!java.error&&java.status===0&&major>=8
    if(javaAvailable)drivers.push(await probe('yashandb',javaPath))
    ensure(mainAlive(),'main application did not survive all probes')
    return {drivers,dmMissing,unpacked:app.isPackaged,jdbc:{classes:Object.keys(expected.classHashes).length,verified:true,javaAvailable,javaMajor:javaAvailable?major:undefined},mainAlive:true}
  },{packaged,classHashes,jarHash:'0814694886721c050f2c4a3103dd41733a0426f8cbc18f6a46e9b356c639f5c4'})
  assert.equal(report.unpacked,packaged)
  assert.equal(report.drivers.filter(driver=>driver.kind!=='yashandb').length,4)
  assert.equal(report.dmMissing.code,'DRIVER_MISSING')
  assert([...report.drivers,report.dmMissing].every(driver=>driver.spawned&&driver.closeAcknowledged&&driver.killAccepted&&driver.exited))
  assert.equal(report.jdbc.verified,true)
  assert.equal(await application.evaluate(({app})=>app.getName()),'EX DB')
  assert(Array.isArray(await page.evaluate(()=>window.dbex.listConnections())))
  console.log('Native B14 '+(packaged?'app.asar.unpacked':'built')+' utility-process driver probes passed: '+report.drivers.map(driver=>driver.kind+' '+driver.code).join(', ')+'; DM external driver absence handled; JDBC hashes verified; '+(report.jdbc.javaAvailable?'Java '+report.jdbc.javaMajor+' JDBC probe passed':'optional Java 8+ runtime unavailable, JDBC runtime probe skipped')+'; main app and preload IPC remain alive')
}
try {
  application=await launch()
  page=await application.firstWindow({timeout:60000})
  await ready(page)
  const boundary = await page.evaluate(() => ({ node: typeof window.require, ipc: typeof window.dbex?.execute, title: document.title }))
  assert.equal(boundary.node, 'undefined')
  assert.equal(boundary.ipc, 'function')
  const runtimeArtwork=await application.evaluate(({app,nativeImage})=>{
    const mac=process.platform==='darwin'
    const path=app.isPackaged?process.resourcesPath+'/icons/'+(mac?'ex-db-mac.png':'ex-db.png'):app.getAppPath()+'/build/'+(mac?'icon-mac.png':'icon.png')
    const expected=nativeImage.createFromPath(path)
    const dockAvailable=!mac||typeof app.dock?.setIcon==='function'
    return {empty:expected.isEmpty(),size:expected.getSize(),dockAvailable}
  })
  assert.equal(runtimeArtwork.empty,false)
  assert.equal(runtimeArtwork.size.width,1024)
  assert.equal(runtimeArtwork.size.height,1024)
  assert.equal(runtimeArtwork.dockAvailable,true)
  await page.waitForFunction(()=>{const img=document.querySelector('img.brand-symbol');return img?.complete&&img.naturalWidth===64})
  const logo=await page.locator('img.brand-symbol').evaluate(img=>({width:img.naturalWidth,height:img.naturalHeight,loaded:img.complete}))
  assert.deepEqual(logo,{width:64,height:64,loaded:true})
  assert.equal(await page.evaluate(()=>window.dbex.workspaceWindowId),'primary')
  assert.equal(await page.locator('.empty-workspace').textContent(),'')
  assert.equal(await page.locator('.welcome-mark,.welcome-features').count(),0)
  assert.match(boundary.title, /EX DB/)
  assert.equal(await application.evaluate(({app})=>app.getName()),'EX DB')
  assert.equal(await realpath(await application.evaluate(({app})=>app.getPath('userData'))),await realpath(userData))
  assert(Array.isArray(await page.evaluate(() => window.dbex.listConnections())))
  await smokeExtendedSqlWorkers()
  const preferences = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences())
  assert.equal(preferences.sandbox, true)
  assert.equal(preferences.contextIsolation, true)
  assert.equal(preferences.nodeIntegration, false)
  // Real desktop chrome contract: macOS has native traffic-light placement;
  // Windows and Linux retain the native frame and do not reserve that space.
  const expectedChrome=process.platform==='darwin'?'mac-native-controls':'native'
  await page.waitForFunction(expected=>document.documentElement.dataset.windowChrome===expected,expectedChrome)
  if(process.platform==='darwin'){
    const nativeButtons=await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getWindowButtonPosition())
    assert.deepEqual(nativeButtons,{x:16,y:22})
    const chrome=await page.locator('.topbar').evaluate(el=>{
      const css=node=>{const style=getComputedStyle(node);return style.getPropertyValue('app-region')||style.getPropertyValue('-webkit-app-region')}
      return {padding:getComputedStyle(el).paddingLeft,drag:css(el),button:css(el.querySelector('.preferences-button')),brand:el.querySelector('.brand').getBoundingClientRect().left-el.getBoundingClientRect().left}
    })
    assert.equal(chrome.padding,'100px')
    assert.equal(chrome.drag,'drag')
    assert.equal(chrome.button,'no-drag')
    assert(chrome.brand>=100)
  }else{
    assert.equal(await page.locator('.topbar').evaluate(el=>getComputedStyle(el).paddingLeft),'18px')
  }
  // Exercise the real encrypted store and metadata-only bridge before fixture handlers.
  const profile = await page.evaluate(async () => {
    const saved = await window.dbex.saveConnection({ name: 'Appearance smoke', kind: 'mysql', host: 'localhost', port: 3306, username: 'test', password: 'synthetic-smoke-password', ssh: { enabled: false }, tls: { enabled: false } })
    const updated = await window.dbex.updateConnectionAppearance(saved.id, { color: '#123abc', group: 'Smoke Group' })
    const draft = await window.dbex.editConnection(saved.id)
    return { saved, updated, draft }
  })
  assert.equal(profile.updated.color, '#123abc')
  assert.equal(profile.updated.group, 'Smoke Group')
  assert(profile.draft.secretFields.includes('password'))
  assert.equal(profile.draft.config.password, undefined)
  await page.reload()
  await page.waitForFunction(() => document.querySelector('[data-color="#123abc"]'))
  await page.evaluate(id => window.dbex.deleteConnection(id), profile.saved.id)
  // A real SQLite file via the shipped bridge and packaged child process.
  // The fixture is a new empty file; no user database is touched.
  const sqlitePath=join(userData,'sqlite-smoke.db')
  await writeFile(sqlitePath,'',{flag:'wx',mode:0o600})
  // Two real renderer windows must not share session IDs, privileges or recovery drafts.
  const secondWindow=application.waitForEvent('window',{timeout:15000})
  await page.evaluate(()=>window.dbex.newWorkspaceWindow())
  const second=await secondWindow
  await second.waitForFunction(()=>typeof window.dbex?.workspaceWindowId==='string')
  const secondaryId=await second.evaluate(()=>window.dbex.workspaceWindowId)
  assert.notEqual(secondaryId,'primary')
  const isolated=await page.evaluate(async filePath=>window.dbex.connectTemporary({name:'Primary SQLite',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}}),sqlitePath)
  try{
    assert.equal(await second.evaluate(async id=>{try{await window.dbex.roots(id);return false}catch{return true}},isolated.id),true)
    const secondSession=await second.evaluate(async filePath=>window.dbex.connectTemporary({name:'Secondary SQLite',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}}),sqlitePath)
    assert.notEqual(secondSession.id,isolated.id)
    assert.equal(await page.evaluate(async id=>{try{await window.dbex.roots(id);return false}catch{return true}},secondSession.id),true)
    const closed=second.waitForEvent('close')
    // Electron may omit additionalArguments from getLastWebPreferences().
    // Use Playwright's actual BrowserWindow handle for this exact renderer.
    const secondaryWindow=await application.browserWindow(second)
    await secondaryWindow.evaluate(win=>win.close())
    await closed
    assert.equal((await page.evaluate(id=>window.dbex.roots(id),isolated.id))[0].database,'main')
  }finally{await page.evaluate(id=>window.dbex.disconnect(id),isolated.id)}
  const sqlite=await page.evaluate(async filePath=>{
    const config={name:'SQLite smoke',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}}
    const session=await window.dbex.connectTemporary(config)
    try{
      const roots=await window.dbex.roots(session.id)
      const data=await window.dbex.execute(session.id,{action:'mysql.query',sql:"SELECT 7 AS value, 'text' AS label"})
      let readOnly=false
      try{await window.dbex.execute(session.id,{action:'mysql.query',sql:'CREATE TABLE forbidden(id INTEGER)',confirmed:true})}catch{readOnly=true}
      return {session,roots,data,readOnly}
    }finally{await window.dbex.disconnect(session.id)}
  },sqlitePath)
  assert.equal(sqlite.session.kind,'sqlite')
  assert.equal(sqlite.session.writable,false)
  assert.equal(sqlite.roots[0].database,'main')
  assert.equal(sqlite.data.rows[0].value,'7')
  assert.deepEqual(sqlite.data.sqliteTypes[0],['INTEGER','TEXT'])
  assert.equal(sqlite.readOnly,true)
  // Verify the real main-owned confirmation, not only a renderer mock.
  const confirmSession=await page.evaluate(filePath=>window.dbex.connectTemporary({name:'Confirmation smoke',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}}),sqlitePath)
  try{
    // All three actions prevent navigation in the main process. Do not use
    // locator.click(), which waits for a cancelled navigation after Copy.
    const clickModalAction=async(modal,action)=>{
      const bounds=await modal.evaluate(action=>{
        const el=document.querySelector('a[href="https://dbex-confirm.invalid/'+action+'"]')
        if(!el)throw Error('Confirmation action missing: '+action)
        const r=el.getBoundingClientRect()
        if(r.width<=0||r.height<=0)throw Error('Confirmation action not visible: '+action)
        return {x:r.x+r.width/2,y:r.y+r.height/2}
      },action)
      await modal.mouse.click(bounds.x,bounds.y)
    }
    const invoke=async(fn,arg,accept)=>{
      const child=application.waitForEvent('window',{timeout:15000})
      const result=page.evaluate(fn,arg).then(value=>({value}),error=>({error:String(error)}))
      const modal=await child
      await modal.locator('a[href="https://dbex-confirm.invalid/'+(accept?'accept':'cancel')+'"]').waitFor({timeout:15000})
      assert.equal(await modal.evaluate(()=>typeof window.dbex),'undefined')
      await clickModalAction(modal,accept?'accept':'cancel')
      return await result
    }
    const declined=await invoke(id=>window.dbex.setWriteAccess(id,true),confirmSession.id,false)
    assert.match(declined.error||'',/CONFIRMATION_CANCELLED: DBEX_USER_DECLINED/)
    const accepted=await invoke(id=>window.dbex.setWriteAccess(id,true),confirmSession.id,true)
    assert.equal(accepted.value?.writable,true)
    const sql=Array.from({length:400},(_,i)=>'-- preview '+i).join('\n')+'\nCREATE TABLE confirm_smoke(id INTEGER)'
    const child=application.waitForEvent('window',{timeout:15000})
    const declinedWrite=page.evaluate(({id,sql})=>window.dbex.execute(id,{action:'mysql.query',sql,confirmed:true}),{id:confirmSession.id,sql}).then(value=>({value}),error=>({error:String(error)}))
    const modal=await child
    await modal.locator('pre.code').waitFor({timeout:15000})
    assert((await modal.locator('pre.code').textContent()).includes('-- preview 399'))
    assert((await modal.locator('pre.code').textContent()).includes('CREATE TABLE confirm_smoke'))
    assert(await modal.locator('pre.code').evaluate(el=>el.scrollHeight>el.clientHeight))
    // Copy intentionally prevents navigation; Playwright must not await a page load.
    await clickModalAction(modal,'copy')
    const copyDeadline=Date.now()+5000
    let copied=''
    do{
      copied=await page.evaluate(()=>window.dbex.readClipboardText())
      if(copied===sql)break
      await new Promise(resolve=>setTimeout(resolve,50))
    }while(Date.now()<copyDeadline)
    assert.equal(copied,sql)
    assert.equal(modal.isClosed(),false)

    await clickModalAction(modal,'cancel')
    assert.match((await declinedWrite).error||'',/CONFIRMATION_CANCELLED: DBEX_USER_DECLINED/)
    const before=await page.evaluate(id=>window.dbex.execute(id,{action:'mysql.query',sql:"SELECT name FROM sqlite_master WHERE name='confirm_smoke'"}),confirmSession.id)
    assert.equal(before.rows.length,0)
    const write=await invoke(id=>window.dbex.execute(id,{action:'mysql.query',sql:'CREATE TABLE confirm_smoke(id INTEGER)',confirmed:true}),confirmSession.id,true)
    assert.equal(write.error,undefined)
    const after=await page.evaluate(id=>window.dbex.execute(id,{action:'mysql.query',sql:"SELECT name FROM sqlite_master WHERE name='confirm_smoke'"}),confirmSession.id)
    assert.equal(after.rows[0]?.name,'confirm_smoke')
  }finally{await page.evaluate(id=>window.dbex.disconnect(id),confirmSession.id)}
  // B12 uses the shipped preload, real SQLite worker, native filesystem and
  // encrypted model store. Only the OS file-picker choices are fixture-owned.
  const modelSmoke=await page.evaluate(async filePath=>{
    const session=await window.dbex.connectTemporary({name:'Model smoke',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}})
    try{
      const result=await window.dbex.executeQuery(session.id,{action:'schemaModel.read',database:'main',entities:['confirm_smoke'],name:'Native model smoke'})
      const saved=await window.dbex.saveSchemaModel(result.schemaModel)
      const loaded=await window.dbex.getSchemaModel(saved.id)
      const list=await window.dbex.listSchemaModels()
      return {saved,loaded,list}
    }finally{await window.dbex.disconnect(session.id)}
  },sqlitePath)
  assert.deepEqual(modelSmoke.loaded,modelSmoke.saved)
  assert.equal(modelSmoke.list.find(item=>item.id===modelSmoke.saved.id)?.tableCount,1)
  const modelFile=await readFile(join(userData,'schema-models',modelSmoke.saved.id+'.secure.json'),'utf8')
  assert.equal(JSON.parse(modelFile).version,1)
  assert.match(JSON.parse(modelFile).encrypted,/^dbex:v2:/)
  assert.equal(modelFile.includes('Native model smoke'),false)
  const modelExports={json:join(userData,'model.json'),svg:join(userData,'model.svg'),png:join(userData,'model.png')}
  await application.evaluate(({dialog},paths)=>{
    globalThis.__dbexModelFileDialogs={save:dialog.showSaveDialog,open:dialog.showOpenDialog}
    dialog.showSaveDialog=async(_win,options)=>({canceled:false,filePath:paths[options.filters[0].extensions[0]]})
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths.json]})
  },modelExports)
  try{
    const exported=await page.evaluate(async model=>{
      const json=await window.dbex.exportSchemaModel(model,'json'),svg=await window.dbex.exportSchemaModel(model,'svg')
      const canvas=document.createElement('canvas');canvas.width=24;canvas.height=24;canvas.getContext('2d').fillRect(0,0,24,24)
      const png=await window.dbex.exportSchemaModel(model,'png',canvas.toDataURL('image/png').split(',')[1])
      const imported=await window.dbex.importSchemaModel()
      return {json,svg,png,imported,list:await window.dbex.listSchemaModels()}
    },modelSmoke.saved)
    assert(exported.json&&exported.svg&&exported.png)
    assert.notEqual(exported.imported.id,modelSmoke.saved.id)
    assert.deepEqual(exported.imported.tables,modelSmoke.saved.tables)
    assert.equal(exported.list.length,1)
    assert.equal(JSON.parse(await readFile(modelExports.json,'utf8')).format,'ex-db-schema-model')
    assert.match(await readFile(modelExports.svg,'utf8'),/^<svg /)
    const png=await readFile(modelExports.png)
    assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10])
    assert.equal(png.readUInt32BE(16),24);assert.equal(png.readUInt32BE(20),24)
  }finally{
    await application.evaluate(({dialog})=>{
      dialog.showSaveDialog=globalThis.__dbexModelFileDialogs.save
      dialog.showOpenDialog=globalThis.__dbexModelFileDialogs.open
      delete globalThis.__dbexModelFileDialogs
    })
  }
  console.log('Native B12 model storage, SQLite reverse engineering, JSON/SVG/PNG export and fresh-identity import passed')
  // Exercise the actual packaged preload, scoped saved-query IPC and on-disk encryption.
  const queryFixture=await page.evaluate(async filePath=>{
    const profile=await window.dbex.saveConnection({name:'Saved query smoke',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}})
    const session=await window.dbex.connectSaved(profile.id)
    try{
      const saved=await window.dbex.saveQueryObject(session.id,'main',{draft:{name:'Saved smoke',mode:'sql',text:'SELECT ? AS value',parameters:'["exact query fixture"]'}})
      return {profileId:profile.id,queryId:saved.id}
    }finally{await window.dbex.disconnect(session.id)}
  },sqlitePath)
  await page.reload()
  const restored=await page.evaluate(async fixture=>{
    const session=await window.dbex.connectSaved(fixture.profileId)
    try{
      const list=await window.dbex.listSavedQueries(session.id,'main','sql')
      const saved=await window.dbex.getSavedQuery(session.id,'main',fixture.queryId)
      const result=await window.dbex.execute(session.id,{action:'mysql.query',database:'main',sql:saved.text,parameters:JSON.parse(saved.parameters)})
      return {list,saved,result}
    }finally{await window.dbex.disconnect(session.id);await window.dbex.deleteConnection(fixture.profileId)}
  },queryFixture)
  assert.equal(restored.list[0].name,'Saved smoke')
  assert.equal(restored.saved.parameters,'["exact query fixture"]')
  assert.equal(restored.result.rows[0].value,'exact query fixture')
  assert(!(await readFile(join(userData,'saved-queries.secure.json'),'utf8')).includes('exact query fixture'))
  // Exercise actual quit/restart, not a browser reload. Connect a saved
  // fixture in each window and persist separate recovery drafts. No automatic SQL.
  const restartProfile=await page.evaluate(async filePath=>window.dbex.saveConnection({name:'Workspace restart fixture',kind:'sqlite',host:'',port:0,filePath,ssh:{enabled:false},tls:{enabled:false}}),sqlitePath)
  // B13 uses the actual main-owned approval window and shipped automation
  // bridge, worker and encrypted journal. No executor or authorization mock.
  const automationDirectory=join(userData,'automation-backups')
  await mkdir(automationDirectory,{mode:0o700})
  const automationTask=await page.evaluate(({id,directory})=>window.dbex.automation.save({
    name:'Native B13 smoke',schedule:{kind:'manual'},onError:'stop',notification:'none',steps:[
      {id:'write',name:'One reviewed insert',type:'sql',connectionId:id,write:true,request:{database:'main',text:'INSERT INTO confirm_smoke(id) VALUES (?)',parameters:[13],limit:100}},
      {id:'backup',name:'Backup committed data',type:'backup',connectionId:id,database:'main',directory},
      {id:'read',name:'Read completed data',type:'sql',connectionId:id,write:false,request:{database:'main',text:'SELECT id FROM confirm_smoke',parameters:[],limit:100}},
    ]
  }),{id:restartProfile.id,directory:automationDirectory})
  assert.equal(automationTask.authorized,false)
  assert.equal(await page.evaluate(async({id,revision})=>{try{await window.dbex.automation.run(id,revision);return false}catch{return true}},automationTask),true)
  const declinedAutomation=await approveAutomation(automationTask,false)
  assert.match(declinedAutomation.error||'',/CONFIRMATION_CANCELLED/)
  assert.equal((await page.evaluate(()=>window.dbex.automation.list()))[0].authorized,false)
  const acceptedAutomation=await approveAutomation(automationTask,true)
  assert.equal(acceptedAutomation.error,undefined)
  assert.equal(acceptedAutomation.value.authorized,true)
  const automationRun=await page.evaluate(({id,revision})=>window.dbex.automation.run(id,revision),automationTask)
  assert.equal(automationRun.taskId,automationTask.id)
  const automationFinished=await waitForAutomationRun(automationTask.id,automationRun.id)
  assert.equal(automationFinished.state,'completed',JSON.stringify(automationFinished))
  const automationResult=await page.evaluate(async({taskId,connectionId})=>{
    const history=await window.dbex.automation.history(taskId),session=await window.dbex.connectSaved(connectionId)
    try{return {history,backups:await window.dbex.listBackupHistory(session.id),rows:(await window.dbex.execute(session.id,{action:'mysql.query',sql:'SELECT id FROM confirm_smoke'})).rows}}
    finally{await window.dbex.disconnect(session.id)}
  },{taskId:automationTask.id,connectionId:restartProfile.id})
  assert.equal(automationResult.history.items[0].id,automationRun.id)
  assert.equal(automationResult.history.items[0].state,'completed',JSON.stringify(automationResult.history.items[0]))
  assert(automationResult.history.items[0].steps.every(step=>step.state==='completed'))
  assert.equal(automationResult.backups.length,1)
  assert.equal(automationResult.backups[0].state,'completed')
  assert.equal(automationResult.rows[0].id,'13')
  const automationStored=await readFile(join(userData,'automation.secure.json'),'utf8')
  assert.match(JSON.parse(automationStored).encrypted,/^dbex:v2:/)
  assert.equal(automationStored.includes('Native B13 smoke'),false)
  assert.equal(automationStored.includes('INSERT INTO confirm_smoke'),false)
  console.log('Native B13 approval rejection/acceptance, independent SQL write/read, SQLite backup and encrypted journal passed')
  await page.reload()
  await ready(page)
  const rowFor=(target,id)=>target.locator('.connection-item[data-connection-id="'+id+'"]')
  await rowFor(page,restartProfile.id).locator('.row-connect').click()
  await rowFor(page,restartProfile.id).locator('.connection-indicator.online').waitFor()
  const nextWindow=application.waitForEvent('window',{timeout:60000})
  await page.evaluate(()=>window.dbex.newWorkspaceWindow())
  const secondary=await ready(await nextWindow)
  const restartId=await secondary.evaluate(()=>window.dbex.workspaceWindowId)
  await rowFor(secondary,restartProfile.id).locator('.row-connect').click()
  await rowFor(secondary,restartProfile.id).locator('.connection-indicator.online').waitFor()
  const draftScope={connectionId:restartProfile.id,database:'main',entity:'fixture',kind:'sqlite-query'}
  await page.evaluate(scope=>window.dbex.saveRecovery({...scope,text:'SELECT 101'}),draftScope)
  await secondary.evaluate(scope=>window.dbex.saveRecovery({...scope,text:'SELECT 202'}),draftScope)
  assert.equal((await page.evaluate(scope=>window.dbex.loadRecovery({...scope,text:''}),draftScope)).text,'SELECT 101')
  assert.equal((await secondary.evaluate(scope=>window.dbex.loadRecovery({...scope,text:''}),draftScope)).text,'SELECT 202')
  await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('dbex.preferences.v1')||'{}');p.startup='workspace';localStorage.setItem('dbex.preferences.v1',JSON.stringify(p))})
  for(const [target,id] of [[page,'primary'],[secondary,restartId]]){
    await target.waitForFunction(({id,profile})=>JSON.parse(localStorage.getItem(id==='primary'?'dbex.workspace.v1':'dbex.workspace.v1.'+id)||'{}').ids?.includes(profile),{id,profile:restartProfile.id})
  }
  await application.close()
  application=undefined
  const stored=JSON.parse(await readFile(join(userData,'workspace-windows.json'),'utf8'))
  assert(stored.some(w=>w.id==='primary')&&stored.some(w=>w.id===restartId),'both native windows must be persisted')
  application=await launch()
  page=await ready(await application.firstWindow({timeout:60000}))
  await rowFor(page,restartProfile.id).locator('.connection-indicator.online').waitFor({timeout:60000})
  const deadline=Date.now()+60000
  let restoredWindow
  while(Date.now()<deadline&&!restoredWindow){
    for(const candidate of application.windows()){
      if(candidate===page||candidate.isClosed())continue
      try{if(await candidate.evaluate(()=>window.dbex?.workspaceWindowId)===restartId){restoredWindow=candidate;break}}catch{}
    }
    if(!restoredWindow)await new Promise(resolve=>setTimeout(resolve,100))
  }
  assert(restoredWindow,'secondary workspace did not restore')
  await ready(restoredWindow)
  await rowFor(restoredWindow,restartProfile.id).locator('.connection-indicator.online').waitFor({timeout:60000})
  const primarySessionId=await page.locator('.resource-list[data-active-session="true"]').getAttribute('data-resource-session')
  const restoredSessionId=await restoredWindow.locator('.resource-list[data-active-session="true"]').getAttribute('data-resource-session')
  assert(primarySessionId&&restoredSessionId&&primarySessionId!==restoredSessionId)
  assert.equal(await page.locator('.tiny-badge.write,.tiny-badge:has-text("TX")').count(),0)
  assert.equal(await restoredWindow.locator('.tiny-badge.write,.tiny-badge:has-text("TX")').count(),0)
  assert.equal((await page.evaluate(scope=>window.dbex.loadRecovery({...scope,text:''}),draftScope)).text,'SELECT 101')
  assert.equal((await restoredWindow.evaluate(scope=>window.dbex.loadRecovery({...scope,text:''}),draftScope)).text,'SELECT 202')
  assert.equal(await restoredWindow.evaluate(async id=>{try{await window.dbex.roots(id);return false}catch{return true}},primarySessionId),true)
  const restoredClosed=restoredWindow.waitForEvent('close')
  await (await application.browserWindow(restoredWindow)).evaluate(win=>win.close())
  await restoredClosed
  await page.evaluate(async fixture=>{
    await window.dbex.deleteConnection(fixture.id)
    const p=JSON.parse(localStorage.getItem('dbex.preferences.v1')||'{}');p.startup='welcome';localStorage.setItem('dbex.preferences.v1',JSON.stringify(p))
  },restartProfile)
  console.log('Native workspace restart passed: two persisted windows, isolated sessions and drafts, no restored write access')
  const restoredAutomation=await page.evaluate(async id=>({tasks:await window.dbex.automation.list(),history:await window.dbex.automation.history(id)}),automationTask.id)
  assert.equal(restoredAutomation.history.items.length,1,'completed automation must not be replayed on app restart')
  assert.equal(restoredAutomation.history.items[0].state,'completed')
  assert(restoredAutomation.tasks.some(task=>task.id===automationTask.id))
  console.log('Native B13 persisted task and terminal run survive application restart without replay')
  assert.deepEqual(await page.evaluate(id=>window.dbex.getSchemaModel(id),modelSmoke.saved.id),modelSmoke.saved)
  console.log('Native B12 model persistence across application restart passed')
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  // Only test handlers are replaced, in this smoke process. Shipped application code has no mocks.
  await application.evaluate(({ ipcMain }) => {
    const fixture = { id: 'smoke', name: 'Smoke MySQL', kind: 'mysql', host: 'localhost', port: 3306, sshEnabled: false, tlsEnabled: false }
    const handlers = {
      'connections:list': () => [fixture],
      'connections:connect-saved': () => ({ ...fixture, displayHost: 'localhost', writable: false, transaction: false }),
      'explorer:roots': () => [{ id: 'db', label: 'smoke', kind: 'database', database: 'smoke' }],
      'sessions:execute': () => ({ columns: ['value'], rows: [{ value: '1' }], durationMs: 1 }),
    }
    for (const [name, handler] of Object.entries(handlers)) { ipcMain.removeHandler(name); ipcMain.handle(name, handler) }
  })
  await page.reload()
  // The top toolbar exposes migration tools and settings. Language changes go through the
  // real preferences dialog and must persist after reload.
  // B10 adds sidebar visibility and the command palette. Assert named controls
  // instead of coupling the desktop smoke to an incidental toolbar child count.
  assert.equal(await page.locator('.top-actions .sidebar-toggle-button').count(), 1)
  assert.equal(await page.locator('.top-actions .command-palette-button').count(), 1)
  assert.equal(await page.locator('.top-actions .preferences-button').count(), 1)
  assert.equal(await page.locator('.migration-toolbar-button').count(), 2)
  assert.equal(await page.locator('.compare-toolbar-button').count(),1)
  const settings=page.locator('.preferences-button')
  const prefs=page.locator('.preferences-dialog')
  const select=prefs.locator('[data-preference="language"]')
  const save=prefs.locator('[data-action="save-preferences"]')
  await settings.click()
  await select.waitFor({state:'visible'})
  assert.equal(await select.inputValue(),'system')
  assert.equal(await select.locator('option').count(),15)
  const systemLocale=await page.evaluate(()=>window.dbex.getSystemLanguage())
  assert.equal(typeof systemLocale,'string')
  assert(systemLocale.length>0)
  assert(await page.locator('html').getAttribute('lang'))
  await select.selectOption('en')
  await save.click()
  await page.waitForFunction(()=>document.documentElement.lang==='en')
  await page.getByRole('button',{name:'+ New connection',exact:true}).waitFor({state:'visible'})
  await settings.click()
  await select.selectOption('zh-CN')
  await save.click()
  await page.waitForFunction(()=>document.documentElement.lang==='zh-CN')
  await page.reload()
  await page.waitForFunction(()=>document.documentElement.lang==='zh-CN')
  await settings.click()
  assert.equal(await select.inputValue(),'zh-CN')
  await prefs.getByRole('button',{name:'取消',exact:true}).click()
  await page.locator('.connection-item').filter({ hasText: 'Smoke MySQL' }).getByTitle('连接', { exact: true }).click()
  await page.getByRole('button', { name: 'SQL 编辑器', exact: true }).click()
  await page.locator('.query-editor .monaco-editor').waitFor({ state: 'visible' })
  await page.getByRole('button', { name: /运行选中/ }).click()
  await page.locator('.workbench:visible .data-table tbody tr').first().waitFor()
  assert.deepEqual(pageErrors, [])
  await page.screenshot({ path: 'electron-smoke.png', fullPage: true })
  console.log(`${packaged ? 'Packaged' : 'Built'} Electron smoke passed: desktop launch, sandbox, real preload IPC, Monaco and query UI`)
} catch(error) {
  console.error('Desktop smoke diagnostics:',JSON.stringify({errors:startupErrors.slice(-25)}))
  if(page&&!page.isClosed()){
    try{console.error('Renderer startup state:',await page.evaluate(()=>({url:location.href,readyState:document.readyState,bridge:typeof window.dbex,appChildren:document.querySelector('#app')?.childElementCount??-1})))}
    catch{}
    await page.screenshot({path:'electron-smoke.png',timeout:5000}).catch(()=>{})
  }
  throw error
} finally {
  if (application) await application.close()
  await rm(userData, { recursive: true, force: true })
}
