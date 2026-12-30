import {expect,test,type Page} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'

test.use({locale:'zh-CN'})
const engines=[
 {kind:'postgresql',name:'PostgreSQL',port:5432,database:'postgres',schema:'public',bind:'$1, $2'},
 {kind:'oracle',name:'Oracle',port:1521,schema:'',bind:':1, :2'},
 {kind:'sqlserver',name:'SQL Server',port:1433,database:'master',schema:'dbo',bind:'@p1, @p2'},
 {kind:'dm',name:'达梦 DM',port:5236,schema:'',bind:'?, ?'},
 {kind:'gaussdb',name:'GaussDB',port:8000,database:'postgres',schema:'public',bind:'$1, $2'},
 {kind:'yashandb',name:'崖山 YashanDB',port:1688,database:'',schema:'',bind:'?, ?'},
]
async function installNativeBridge(page:Page){
 await installBridge(page)
 await page.addInitScript(engines=>{
  const w=window as any,bridge=w.dbex,original={listConnections:bridge.listConnections,roots:bridge.roots,children:bridge.children,execute:bridge.execute,pickConnectionFile:bridge.pickConnectionFile,migrationCatalog:bridge.migrationCatalog}
  localStorage.setItem('dbex.language','zh-CN')
  const connections=original.listConnections().then((all:any[])=>{
   for(const engine of engines)all.push({id:'native-'+engine.kind,name:engine.name+' Native',kind:engine.kind,host:'127.0.0.1',port:engine.port,database:engine.database,sqlOptions:{schema:engine.schema},sshEnabled:false,tlsEnabled:false})
   return all
  })
  bridge.listConnections=()=>connections
  bridge.pickConnectionFile=async(kind:string)=>{if(kind!=='dm-driver-directory')return original.pickConnectionFile(kind);w.__dbexCalls.push({action:'pickConnectionFile',kind});return '/opt/dameng/node_modules/dmdb'}
  bridge.roots=async(id:string)=>id.startsWith('native-')?[{id:id+'-app',label:'app',kind:'database',database:'app'}]:original.roots(id)
  bridge.children=async(id:string,database:string,category?:string)=>id.startsWith('native-')?[{id:database+'-users',label:'users',database,entity:'users',kind:'table'}]:original.children(id,database,category)
  bridge.migrationCatalog=async(id:string,database?:string)=>id.startsWith('native-')?{kind:id.slice(7),databases:['app','other'],...(database?{objects:[{name:'users',type:'BASE TABLE',engine:id.slice(7)},{name:'user_view',type:'VIEW',engine:id.slice(7)}]}:{})}:original.migrationCatalog(id,database)
  const values=[{id:'9007199254740993',name:'Ada',stamp:'2026-12-17 12:34:56.123456789',payload:'base64:AP8='}]
  bridge.execute=async(id:string,op:any)=>{
   if(!id.startsWith('native-'))return original.execute(id,op)
   w.__dbexCalls.push({sessionId:id,...op})
   const kind=id.slice(7)
   if(op.action==='nativeSql.structureReview'){
    const detailed=['postgresql','oracle','sqlserver'].includes(kind)
    return {columns:[],rows:[],nativeStructureReview:{engine:kind,schema:op.database,entity:op.entity,objectType:op.entity==='user_view'?'view':'table',observedAt:Date.now(),
     fields:{availability:'summary',columns:['字段','类型','默认值'],rows:[['id','BIGINT',null],['name','VARCHAR(100)','fixture default']]},
     indexes:{availability:detailed?'native':'summary',columns:['索引名称','索引类型','索引定义'],rows:[['users_pkey','BTREE','CREATE UNIQUE INDEX users_pkey ON app.users(id)'],['name_index','BTREE','CREATE INDEX name_index ON app.users(name)']]},
     constraints:detailed?{availability:'native',columns:['约束名称','约束类型','约束定义'],rows:[['users_pk','PRIMARY KEY','PRIMARY KEY (id)'],['users_ck','CHECK','CHECK (id > 0)']]}:{availability:'unavailable',columns:[],rows:[],note:'当前引擎尚未验收详细约束目录；请使用原生 SQL 核对。'}}}
   }
   if(op.action==='mysql.structure')return {
    columns:['name','type','nullable','key','extra','hasDefault'],
    rows:[{name:'id',type:'BIGINT',nullable:'false',key:'PRI',extra:'',hasDefault:'false'},
     {name:'name',type:'VARCHAR(100)',nullable:'false',key:'',extra:'',hasDefault:'false'},
     {name:'stamp',type:kind==='sqlserver'?'DATETIME2(7)':'TIMESTAMP(9)',nullable:'true',key:'',extra:'',hasDefault:'false'},
     {name:'payload',type:kind==='postgresql'?'BYTEA':'BLOB',nullable:'true',key:'',extra:'',hasDefault:'false'}],
    primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true},
   }
   if(op.action==='mysql.browse')return {columns:['id','name','stamp','payload'],rows:values,rawRows:values.map(({payload,...row})=>row),columnTypes:['BIGINT','VARCHAR',kind==='sqlserver'?'DATETIME2':'TIMESTAMP',kind==='postgresql'?'BYTEA':'BLOB'],binaryCells:[{payload:'AP8='}],nullCells:[[]],primaryKeys:['id'],queryReadOnly:true}
   if(op.action==='mysql.inspect')return {columns:[],rows:[],inspection:{kind:'table',metrics:[{label:'字段数',value:'4'}],definition:'CREATE TABLE app.users (id BIGINT PRIMARY KEY, name VARCHAR(100));'}}
   if(op.action==='mysql.query')return {columns:['answer'],rows:[{answer:String(op.parameters?.[0]??1)}],rawRows:[{answer:op.parameters?.[0]??1}],columnTypes:['BIGINT'],queryReadOnly:true,durationMs:2}
   if(op.action==='mysql.begin')return {columns:[],rows:[],transaction:true}
   if(op.action==='mysql.commit'||op.action==='mysql.rollback')return {columns:[],rows:[],transaction:false}
   if(['mysql.insert','mysql.insertBatch','mysql.import','mysql.update','mysql.updateBatch','mysql.delete','mysql.deleteBatch'].includes(op.action))return {columns:[],rows:[],affectedRows:1}
   throw Error('Unexpected native UI action: '+op.action)
  }
 },engines)
}
async function openUsers(page:Page,name:string){
 await page.locator('.connection-item').filter({hasText:name+' Native'}).getByTitle('连接',{exact:true}).click()
 const tree=page.locator('.resource-list[data-active-session="true"]')
 await tree.locator('.resource-node').filter({hasText:'app'}).first().click()
 await tree.locator('.child-node').filter({hasText:'users'}).click()
 await expect(page.locator('.workbench:visible .data-table tbody tr').first()).toContainText('Ada')
}
async function replaceSql(page:Page,text:string){
 const editor=page.locator('.workbench:visible .query-editor .monaco-editor').last()
 const input=editor.getByRole('textbox');await input.focus();await input.press('ControlOrMeta+A');await page.keyboard.press('Backspace')
 await expect.poll(async()=>(await editor.locator('.view-lines').textContent()||'').trim()).toBe('')
 await page.keyboard.insertText(text)
 await expect.poll(async()=>(await editor.locator('.view-lines').textContent()||'').replace(/\u00a0/g,' ')).toBe(text)
}

test('B14 connection picker exposes six native engines and preserves database, owner and service semantics',async({page})=>{
 await installNativeBridge(page);await page.goto('/')
 await page.getByRole('button',{name:'＋ 新建连接',exact:true}).click()
 for(const engine of engines){
  const picker=page.getByRole('dialog',{name:'选择数据库类型',exact:true})
  await picker.getByRole('button',{name:engine.name,exact:true}).click()
  const form=page.getByRole('dialog',{name:'创建数据库连接',exact:true})
  await expect(form.getByLabel('端口',{exact:true})).toHaveValue(String(engine.port))
  await expect(form.getByLabel('默认模式 / 所有者',{exact:true})).toHaveValue(engine.schema)
  await expect(form.getByLabel('用户名',{exact:true})).toBeVisible()
  if(engine.database!==undefined)await expect(form.getByLabel('数据库名称',{exact:true})).toHaveValue(engine.database)
  if(engine.kind==='oracle'){
   await expect(form.getByLabel('服务名称',{exact:true})).toHaveValue('FREEPDB1')
   await form.getByLabel('连接标识',{exact:true}).selectOption('true')
   await form.getByLabel('SID',{exact:true}).fill('ORCL')
  }
  if(engine.kind==='dm'){
   await expect(form.getByText('达梦官方驱动需单独安装；请选择包含 package.json 的 dmdb 目录。',{exact:true})).toBeVisible()
   await form.getByRole('button',{name:'选择目录',exact:true}).click()
   await expect(form.getByLabel('达梦官方驱动目录',{exact:true})).toHaveValue('/opt/dameng/node_modules/dmdb')
   expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='pickConnectionFile').at(-1)?.kind)).toBe('dm-driver-directory')
  }
  if(engine.kind==='yashandb'){
   await form.getByRole('button',{name:'高级设置',exact:true}).click()
   await form.getByLabel('Java 可执行文件',{exact:true}).fill('/usr/bin/java')
   await form.getByLabel('YashanDB JDBC 驱动',{exact:true}).fill('/opt/yashandb-jdbc.jar')
  }
  await form.getByRole('button',{name:'测试连接',exact:true}).click()
  await expect(form.getByRole('status')).toHaveText('连接成功')
  const config=await page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='testConnection').at(-1).config)
  expect(config.kind).toBe(engine.kind)
  expect(config.port).toBe(engine.port)
  if(engine.kind==='oracle'){expect(config.sqlOptions.oracleSid).toBe(true);expect(config.sqlOptions.serviceName).toBe('ORCL')}
  if(engine.kind==='dm')expect(config.sqlOptions.dmDriverPath).toBe('/opt/dameng/node_modules/dmdb')
  if(engine.kind==='yashandb'){expect(config.sqlOptions.javaPath).toBe('/usr/bin/java');expect(config.sqlOptions.jdbcJarPath).toBe('/opt/yashandb-jdbc.jar')}
  await form.getByRole('button',{name:'返回',exact:true}).click()
 }
})

test('native default schema keeps business schemas visible and preserves the selected query scope across refresh',async({page})=>{
 await installNativeBridge(page)
 await page.addInitScript(()=>{
  const w=window as any,roots=w.dbex.roots,children=w.dbex.children
  // The native backend owns schema discovery and default-first ordering. This
  // fixture exercises the renderer's consumption of that complete IPC result.
  w.dbex.roots=async(id:string)=>{
   if(id!=='native-postgresql')return roots(id)
   w.__dbexCalls.push({action:'roots',sessionId:id})
   return ['public','business'].map(schema=>({id:id+'-'+schema,label:schema,kind:'database',database:schema}))
  }
  w.dbex.children=async(id:string,database:string,category?:string)=>{
   if(id==='native-postgresql')w.__dbexCalls.push({action:'children',sessionId:id,database})
   return children(id,database,category)
  }
 })
 await page.goto('/')
 expect(await page.evaluate(async()=>(await (window as any).dbex.listConnections()).find((c:any)=>c.id==='native-postgresql').sqlOptions.schema)).toBe('public')
 await page.locator('.connection-item').filter({hasText:'PostgreSQL Native'}).getByTitle('连接',{exact:true}).click()
 const tree=page.locator('.resource-list[data-active-session="true"]'),schemas=tree.locator('[data-object-kind="database"]')
 await expect(schemas.locator('span.ellipsis')).toHaveText(['public','business'])
 await page.keyboard.press('ControlOrMeta+Shift+Q')
 const query=page.locator('.saved-query-editor:visible')
 await expect(query.locator('.query-context-label')).toHaveText('PostgreSQL Native / public')
 await replaceSql(page,'SELECT $1 AS answer;')
 await query.getByLabel('SQL 参数 JSON 数组',{exact:true}).fill('["default scope"]')
 await query.getByRole('button',{name:'运行选中 / 全部',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='mysql.query').at(-1))).toMatchObject({sessionId:'native-postgresql',database:'public',parameters:['default scope']})
 await tree.locator('[data-node-id="native-postgresql-business"]').click()
 await tree.locator('[data-object-kind="table"]').filter({hasText:'users'}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='mysql.browse').at(-1))).toMatchObject({sessionId:'native-postgresql',database:'business',entity:'users'})
 await page.keyboard.press('ControlOrMeta+Shift+Q')
 await expect(query.locator('.query-context-label')).toHaveText('PostgreSQL Native / business')
 await replaceSql(page,'SELECT $1 AS answer;')
 await query.getByLabel('SQL 参数 JSON 数组',{exact:true}).fill('["business scope"]')
 await query.getByRole('button',{name:'运行选中 / 全部',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='mysql.query').at(-1))).toMatchObject({sessionId:'native-postgresql',database:'business',parameters:['business scope']})
 await page.locator('.connection-item').filter({hasText:'PostgreSQL Native'}).click({button:'right'})
 await page.locator('.connection-context-menu').getByRole('button',{name:'刷新数据库',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='roots'&&c.sessionId==='native-postgresql').length)).toBeGreaterThan(1)
 await expect(schemas.locator('span.ellipsis')).toHaveText(['public','business'])
 await expect(query.locator('.query-context-label')).toHaveText('PostgreSQL Native / business')
})

test('native file transfer exposes supported formats, append imports and protects identity fields from preset mappings',async({page})=>{
 await installNativeBridge(page)
 await page.addInitScript(()=>{
  const w=window as any,execute=w.dbex.execute
  w.dbex.execute=async(id:string,op:any)=>{
   const result=await execute(id,op)
   if(id==='native-postgresql'&&op.action==='mysql.structure')result.rows=result.rows.filter((r:any)=>['id','name'].includes(r.name)).map((r:any)=>({...r,extra:r.name==='id'?'IDENTITY':''}))
   return result
  }
  localStorage.setItem('mock.file-presets',JSON.stringify([
   {id:'legacy-sql',name:'Legacy SQL',options:{format:'sql',delimiter:',',policy:'append'}},
   {id:'legacy-upsert',name:'Legacy upsert',options:{format:'csv',delimiter:',',policy:'upsert'}},
  ].map(p=>({...p,connectionId:'native-postgresql',kind:'postgresql',database:'app',entity:'users',direction:'import',useCurrentFilter:false}))))
 })
 await page.goto('/');await openUsers(page,'PostgreSQL')
 const workbench=page.locator('.workbench:visible')
 await workbench.locator('.browser-top-toolbar').getByRole('button',{name:'导入',exact:true}).click()
 await page.getByRole('menu',{name:'导入',exact:true}).getByRole('menuitem',{name:'流式导入向导',exact:true}).click()
 const wizard=page.getByRole('dialog',{name:'流式导入向导',exact:true}),formats=wizard.getByLabel('格式',{exact:true})
 await expect.poll(()=>formats.locator('option').evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value))).toEqual(['jsonl','csv','xlsx','parquet'])
 for(const preset of ['legacy-sql','legacy-upsert']){
  await wizard.getByLabel('文件传输配置',{exact:true}).selectOption(preset)
  await wizard.getByRole('button',{name:'应用配置',exact:true}).click()
  await expect(wizard.getByRole('alert')).toContainText('FILE_TRANSFER:')
  await expect(formats).toHaveValue('jsonl')
 }
 await wizard.getByRole('button',{name:'选择数据文件',exact:true}).click()
 await expect.poll(()=>wizard.getByLabel('写入模式',{exact:true}).locator('option').evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value))).toEqual(['append'])
 await expect(wizard.locator('.file-mapping select option[value="id"]')).toHaveCount(0)
 await expect(wizard.locator('.file-mapping select option[value="name"]')).toHaveCount(1)
 await wizard.getByRole('button',{name:'关闭',exact:true}).click()
 await workbench.locator('.browser-top-toolbar').getByRole('button',{name:'导出',exact:true}).click()
 await page.getByRole('menu',{name:'导出',exact:true}).getByRole('menuitem',{name:'流式导出向导',exact:true}).click()
 const exporter=page.getByRole('dialog',{name:'流式导出向导',exact:true})
 await exporter.getByLabel('格式',{exact:true}).selectOption('csv')
 await expect(exporter.getByRole('checkbox',{name:'id',exact:true})).toBeChecked()
 await expect(exporter.getByRole('checkbox',{name:'name',exact:true})).toBeChecked()
})

test('native data transfer lists native tables, defaults to append data and keeps comparison read only',async({page})=>{
 await installNativeBridge(page);await page.goto('/');await openUsers(page,'PostgreSQL')
 const toolbar=page.getByRole('toolbar',{name:'工作区工具栏',exact:true})
 await expect(toolbar.getByRole('button',{name:'结构同步',exact:true})).toHaveCount(0)
 await toolbar.getByRole('button',{name:'数据传输',exact:true}).click()
 const transfer=page.getByRole('dialog',{name:'数据库同步与迁移',exact:true})
 await expect(transfer.getByRole('button',{name:'结构同步',exact:true})).toHaveCount(0)
 await expect(transfer.getByRole('button',{name:'导出结构脚本',exact:true})).toHaveCount(0)
 await expect(transfer.getByLabel('传输模式',{exact:true})).toHaveValue('data')
 await expect(transfer.getByLabel('传输模式',{exact:true}).locator('option')).toHaveCount(1)
 const target=transfer.locator('.migration-endpoint').nth(1)
 await target.getByLabel('连接名称',{exact:true}).selectOption('native-postgresql')
 await target.getByLabel('模式 / 所有者',{exact:true}).selectOption('other')
 await expect(transfer.getByLabel('写入模式',{exact:true}).locator('option')).toHaveCount(1)
 await transfer.locator('.migration-object-picker').getByRole('checkbox',{name:/^users/}).check()
 await expect(transfer.locator('.migration-object-picker').getByRole('checkbox',{name:/user_view/})).toHaveCount(0)
 await transfer.getByRole('button',{name:'比较 / 生成计划',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='previewMigration').at(-1)?.request)).toMatchObject({mode:'data',source:{connectionId:'native-postgresql',database:'app'},target:{connectionId:'native-postgresql',database:'other'},objects:['users']})
 await transfer.getByRole('button',{name:'关闭',exact:true}).last().click()
 await toolbar.getByRole('button',{name:'数据比较',exact:true}).click()
 const compare=page.getByRole('dialog',{name:'数据差异比较',exact:true})
 await compare.getByLabel('目标连接',{exact:true}).selectOption('native-postgresql')
 await compare.getByLabel('目标模式 / 所有者',{exact:true}).selectOption('other')
 await compare.getByLabel('目标对象',{exact:true}).selectOption('users')
 await compare.getByRole('button',{name:'开始比较',exact:true}).click()
 await expect(compare).toContainText('比较完成')
 await expect(compare).toContainText('原生数据库当前仅提供只读差异比较，不支持差异回写。')
 await expect(compare.getByRole('button',{name:'生成同步计划',exact:true})).toHaveCount(0)
})

test('native scheduled transfers expose append data and are absent from structure and synchronization connection choices',async({page})=>{
 await installNativeBridge(page)
 await page.addInitScript(()=>{(window as any).dbex.automation={async list(){return []},async preview(){return []},async history(){return {items:[],total:0,offset:0,limit:50}}}})
 await page.goto('/');await page.getByRole('button',{name:'自动化中心',exact:true}).click()
 const center=page.getByRole('dialog',{name:'自动化中心',exact:true})
 await center.getByRole('button',{name:'新建任务',exact:true}).first().click()
 async function add(label:string){await center.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByRole('menuitem',{name:label,exact:true}).click()}
 await add('数据传输')
 await center.getByLabel('目标连接',{exact:true}).selectOption('sql2')
 await center.getByLabel('目标写入方式',{exact:true}).selectOption('upsert')
 await center.getByLabel('源连接',{exact:true}).selectOption('native-postgresql')
 await expect(center.getByLabel('迁移方式',{exact:true})).toHaveValue('data')
 await expect(center.getByLabel('迁移方式',{exact:true}).locator('option')).toHaveCount(1)
 await expect(center.getByLabel('目标写入方式',{exact:true})).toHaveValue('append')
 await expect(center.getByLabel('目标写入方式',{exact:true}).locator('option')).toHaveCount(1)
 await add('结构同步')
 await expect(center.getByLabel('源连接',{exact:true}).locator('option[value^="native-"]')).toHaveCount(0)
 await expect(center.getByLabel('目标连接',{exact:true}).locator('option[value^="native-"]')).toHaveCount(0)
 await add('数据同步')
 await expect(center.getByLabel('源连接',{exact:true}).locator('option[value^="native-"]')).toHaveCount(0)
 await expect(center.getByLabel('目标连接',{exact:true}).locator('option[value^="native-"]')).toHaveCount(0)
 await add('SQL 任务')
 await center.getByLabel('连接',{exact:true}).selectOption('native-postgresql')
 await expect(center.getByLabel('模式 / 所有者',{exact:true})).toBeVisible()
 await expect(center).toContainText('绑定参数按数组顺序对应 $1, $2, …')
})

for(const engine of engines)test(`B14 ${engine.name} browses, binds native parameters and guards unsupported administration`,async({page})=>{
 await installNativeBridge(page);await page.goto('/');await openUsers(page,engine.name)
 const workbench=page.locator('.workbench:visible')
 await expect(workbench.getByRole('button',{name:'新增',exact:true})).toBeDisabled()
 await expect(page.getByRole('button',{name:'用户与权限',exact:true})).toHaveCount(0)
 await expect(page.getByRole('button',{name:'备份管理',exact:true})).toHaveCount(0)
 await workbench.getByRole('button',{name:'SQL 编辑器',exact:true}).click()
 await expect(workbench.locator('.parameter-line')).toContainText(engine.bind)
 if(engine.kind==='sqlserver')await expect(workbench.locator('.query-editor')).toContainText('[app].[users]')
 if(engine.kind==='postgresql')await expect(workbench.locator('.query-editor')).toContainText('"app"."users"')
 const bind=engine.bind.split(',')[0],sql=`SELECT ${bind} AS answer${['oracle','dm','yashandb'].includes(engine.kind)?' FROM dual':''};`
 await replaceSql(page,sql)
 await workbench.getByLabel('SQL 参数 JSON 数组').fill('["9007199254740993"]')
 await workbench.getByRole('button',{name:/运行选中/}).click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='mysql.query').at(-1)?.parameters?.[0])).toBe('9007199254740993')
 await page.getByRole('button',{name:'只读 · 启用写入',exact:true}).click()
 await workbench.getByRole('button',{name:'开始事务',exact:true}).click()
 await expect(workbench.getByText('事务进行中',{exact:true})).toBeVisible()
 await workbench.getByRole('button',{name:'回滚',exact:true}).click()
 await workbench.getByRole('button',{name:'数据',exact:true}).click()
 await workbench.locator('tr[data-row-index="0"] [data-grid-field="name"]').click()
 await workbench.getByRole('button',{name:'记录操作',exact:true}).click()
 await expect(page.getByRole('menuitem',{name:'复制记录',exact:true})).toBeDisabled()
 await page.keyboard.press('Escape')
 await workbench.getByRole('button',{name:'查询条件',exact:true}).click()
 await expect(workbench.getByRole('button',{name:'创建工具',exact:true})).toBeVisible()
 await expect(workbench.getByRole('button',{name:'SQL 条件',exact:true})).toHaveCount(0)
 await workbench.getByRole('button',{name:'新增',exact:true}).click()
 await expect(workbench.getByLabel('新增 id',{exact:true})).toBeEditable()
 await expect(workbench.getByLabel('新增 payload',{exact:true})).toBeDisabled()
 await workbench.getByLabel('新增 id',{exact:true}).fill('9007199254740994')
 await workbench.getByLabel('新增 name',{exact:true}).fill('Native exact value')
 await workbench.getByLabel('新增 stamp',{exact:true}).fill('2026-12-17 12:34:56.123456789')
 if(engine.kind==='postgresql'){
  await workbench.getByRole('button',{name:'编辑 stamp',exact:true}).click()
  const field=page.getByRole('dialog',{name:'字段编辑器',exact:true})
  await expect(field.getByRole('button',{name:'日期时间',exact:true})).toHaveCount(0)
  await expect(field.locator('.view-lines')).toContainText('2026-12-17 12:34:56.123456789')
  await field.getByRole('button',{name:'关闭',exact:true}).last().click()
 }
 await workbench.getByLabel('新增 name',{exact:true}).press('Enter')
 await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='mysql.insert').at(-1)?.values)).toEqual({id:'9007199254740994',name:'Native exact value',stamp:'2026-12-17 12:34:56.123456789'})
})

test('B23 native review is scoped, searchable, exportable and clears stale metadata after failure',async({page},info)=>{
 await installNativeBridge(page);await page.goto('/');await openUsers(page,'PostgreSQL')
 const w=page.locator('.workbench:visible')
 await w.getByRole('button',{name:'结构与索引',exact:true}).click()
 await w.getByRole('button',{name:'原生结构审阅',exact:true}).click()
 const d=page.getByRole('dialog',{name:'原生结构审阅',exact:true})
 await expect(d.locator('.native-review-scope')).toContainText('app.users')
 await expect(d.locator('.native-review-table tbody tr')).toHaveCount(2)
 await d.getByRole('tab',{name:/索引/}).click()
 await expect(d.locator('.native-review-table')).toContainText('users_pkey')
 await d.getByLabel('搜索本页元数据',{exact:true}).fill('name_index')
 await expect(d.locator('.native-review-table tbody tr')).toHaveCount(1)
 await d.locator('.native-review-table tbody tr').first().press('Enter')
 await expect(d.locator('.native-review-detail')).toContainText('CREATE INDEX name_index')
 await d.locator('.native-review-detail').scrollIntoViewIfNeeded()
 await page.evaluate(()=>document.fonts.ready)
 await expect(d.locator('.dialog-footer')).toBeInViewport({ratio:1})
 await page.screenshot({path:info.outputPath('native-index-review.png')})
 await d.getByRole('button',{name:'复制审阅 JSON',exact:true}).click()
 await expect.poll(()=>page.evaluate(()=>JSON.parse((window as any).__dbexCalls.filter((c:any)=>c.action==='copyText').at(-1).value))).toMatchObject({engine:'postgresql',schema:'app',entity:'users',constraints:{availability:'native'}})
 await d.getByLabel('搜索本页元数据',{exact:true}).fill('')
 await d.getByRole('tab',{name:/约束/}).click()
 await expect(d.locator('.native-review-table')).toContainText('users_ck')
 await page.screenshot({path:info.outputPath('native-constraint-review.png')})
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.execute.bind(api);let fail=true
  api.execute=async(id:string,op:any)=>{if(op.action==='nativeSql.structureReview'&&fail){fail=false;throw Error('B23 catalog fixture failed')}return original(id,op)}
 })
 await d.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(d.getByRole('alert')).toContainText('B23 catalog fixture failed')
 await expect(d.locator('.native-review-table')).toHaveCount(0)
 await expect(d.getByRole('button',{name:'导出审阅 JSON',exact:true})).toBeDisabled()
 await d.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(d.locator('.native-review-table')).toContainText('users_ck')
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='nativeSql.structureReview').every((c:any)=>c.database==='app'&&c.entity==='users'&&c.sessionId==='native-postgresql'))).toBe(true)
})

test('B23 vendor summary discloses unavailable constraints instead of claiming an empty catalog',async({page})=>{
 await installNativeBridge(page);await page.goto('/');await openUsers(page,'崖山 YashanDB')
 const w=page.locator('.workbench:visible')
 await w.getByRole('button',{name:'结构与索引',exact:true}).click()
 await w.getByRole('button',{name:'原生结构审阅',exact:true}).click()
 const d=page.getByRole('dialog',{name:'原生结构审阅',exact:true})
 await d.getByRole('tab',{name:/约束/}).click()
 await expect(d).toContainText('当前引擎未提供此详细目录。')
 await expect(d.locator('.native-review-table')).toHaveCount(0)
 await d.getByRole('tab',{name:/索引/}).click()
 await expect(d.locator('.native-review-summary')).toContainText('基础摘要')
})

test('B23 read-only native views expose structure review but not a write designer',async({page})=>{
 await installNativeBridge(page)
 await page.addInitScript(()=>{
  const api=(window as any).dbex,children=api.children.bind(api)
  api.children=async(id:string,database:string,category?:string)=>{
   const result=await children(id,database,category)
   return id==='native-postgresql'?[...result,{id:'app-view',label:'user_view',database,entity:'user_view',kind:'view',readOnly:true}]:result
  }
 })
 await page.goto('/')
 await page.locator('.connection-item').filter({hasText:'PostgreSQL Native'}).getByTitle('连接',{exact:true}).click()
 const tree=page.locator('.resource-list[data-active-session="true"]')
 await tree.locator('[data-object-kind="database"]').first().click()
 await tree.locator('[data-object-kind="view"]').filter({hasText:'user_view'}).click()
 const w=page.locator('.workbench:visible')
 await w.getByRole('button',{name:'结构与索引',exact:true}).click()
 await expect(w.getByRole('button',{name:'设计表',exact:true})).toHaveCount(0)
 await w.getByRole('button',{name:'原生结构审阅',exact:true}).click()
 const d=page.getByRole('dialog',{name:'原生结构审阅',exact:true})
 await expect(d.locator('.native-review-scope')).toContainText('app.user_view')
 await expect(d.locator('.native-review-table tbody tr')).toHaveCount(2)
})
