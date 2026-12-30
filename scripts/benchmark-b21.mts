import {chromium,type Page} from 'playwright'
import {createServer,preview} from 'vite'
import {installBridge} from '../tests/fixtures/workbench-bridge'
import {performance} from 'node:perf_hooks'
import {navigationRows,type NavigationState} from '../src/shared/navigation-tree'
import type {ExplorerNode} from '../src/shared/types'
import {statSync,readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {join} from 'node:path'
const sizes=['cold','catalog'].includes(process.env.B21_MODE||'')?[]:(process.env.B21_ROWS||'10000,100000').split(',').map(Number)
if(sizes.some(n=>!Number.isSafeInteger(n)||n<1||n>100000))throw Error('Invalid fixture size')
const samples=Number(process.env.B21_SAMPLES||3)
if(!Number.isSafeInteger(samples)||samples<1||samples>30)throw Error('Invalid sample count')
function stats(values:number[]){const v=[...values].sort((a,b)=>a-b);return {p50:+v[Math.ceil(v.length*.5)-1]!.toFixed(2),p95:+v[Math.ceil(v.length*.95)-1]!.toFixed(2),samples:v.map(n=>+n.toFixed(2))}}
const root:ExplorerNode={id:'db',kind:'database',database:'fixture',label:'fixture'}
const objects:ExplorerNode[]=Array.from({length:10000},(_,i)=>({id:'t'+i,kind:'table',entity:'t'+i,database:'fixture',label:'table_'+i}))
const state:NavigationState={roots:[root],children:{db:objects},expanded:[]}
function benchTree(query:string,expanded:string[]){
 state.expanded=expanded
 const results:number[]=[]
 let count=0
 for(let i=0;i<30;i++){const start=performance.now();const rows=navigationRows(state,query,false,n=>n.label,n=>n.kind==='database');if(i>=5)results.push(performance.now()-start);count=rows.length}
 return {count,...stats(results)}
}
const index=readFileSync('dist/index.html','utf8')
const assets=[...index.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map(m=>m[1]!)
const startup=assets.map(file=>({file,bytes:statSync(join('dist',file)).size,gzip:gzipSync(readFileSync(join('dist',file))).length}))
const production=await preview({preview:{host:'127.0.0.1',port:4186,strictPort:true},logLevel:'error'})
const server=await createServer({server:{host:'127.0.0.1',port:4185,strictPort:true},logLevel:'error'})
await server.listen()
const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})})
try{
 const coldTimes:number[]=[],coldBytes:number[]=[],coldResources:string[][]=[]
 for(let i=0;i<(process.env.B21_MODE==='catalog'?0:samples);i++){
  const context=await browser.newContext({viewport:{width:1280,height:800}})
  const page=await context.newPage();page.on('pageerror',e=>console.error('Cold page:',e.message));await installBridge({addInitScript:async(fn:Function)=>page.addInitScript({content:"{ const __name=(target)=>target; localStorage.setItem('dbex.language','en');localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'en',startup:'empty'})); ("+fn.toString()+")(); }"})} as unknown as Page)
  const start=performance.now()
  await page.goto('http://127.0.0.1:4186/',{waitUntil:'load'})
  await page.locator('.connection-item').first().waitFor({state:'visible',timeout:12000})
  coldTimes.push(performance.now()-start)
  const resources=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>({name:r.name,bytes:(r as PerformanceResourceTiming).decodedBodySize})).filter(r=>/\.(?:js|css)$/.test(r.name)))
  coldBytes.push(resources.reduce((n,r)=>n+r.bytes,0))
  coldResources.push(resources.map(r=>new URL(r.name).pathname))
  await context.close()
 }
 const grids=[]
 for(const count of sizes){
  const mounts:number[]=[],scrolls:number[]=[],heaps:number[]=[];let rendered=0
  for(let i=0;i<samples;i++){
   const context=await browser.newContext({viewport:{width:1280,height:800}})
   const page=await context.newPage()
   await page.goto('http://127.0.0.1:4185/tests/fixtures/b21-grid.html')
   await page.waitForFunction(()=>!!(window as any).b21)
   const m=await page.evaluate(n=>(window as any).b21.mountGrid(n),count)
   const s=await page.evaluate(()=>(window as any).b21.scrollEnd())
   if(!s.tail||m.rendered>100||s.rendered>100)throw Error(JSON.stringify({count,m,s}))
   const cdp=await context.newCDPSession(page);await cdp.send('HeapProfiler.collectGarbage')
   const heap=await cdp.send('Runtime.getHeapUsage')
   mounts.push(m.mountMs);scrolls.push(s.scrollMs);heaps.push(heap.usedSize/1024/1024);rendered=Math.max(rendered,m.rendered,s.rendered)
   await context.close()
  }
  grids.push({count,mountMs:stats(mounts),scrollMs:stats(scrolls),heapMiB:stats(heaps),maxRendered:rendered})
 }
 const catalogMounts:number[]=[],catalogHeaps:number[]=[],catalogScrolls:number[]=[];let catalogRendered=0
 if(process.env.B21_MODE!=='cold')for(let i=0;i<samples;i++){
  const context=await browser.newContext({viewport:{width:1280,height:800}})
  const page=await context.newPage();await page.goto('http://127.0.0.1:4185/tests/fixtures/b21-grid.html')
  await page.waitForFunction(()=>!!(window as any).b21)
  const m=await page.evaluate(()=>(window as any).b21.mountCatalog(10000))
  const s=await page.evaluate(()=>(window as any).b21.scrollCatalogEnd())
  if(!s.tail)throw Error(JSON.stringify(s))
  const cdp=await context.newCDPSession(page);await cdp.send('HeapProfiler.collectGarbage');const heap=await cdp.send('Runtime.getHeapUsage')
  catalogMounts.push(m.mountMs);catalogScrolls.push(s.scrollMs);catalogHeaps.push(heap.usedSize/1024/1024);catalogRendered=Math.max(catalogRendered,m.rendered,s.rendered)
  await context.close()
 }
 const catalog=catalogMounts.length?{count:10000,mountMs:stats(catalogMounts),scrollMs:stats(catalogScrolls),heapMiB:stats(catalogHeaps),maxRendered:catalogRendered}:null
 console.log(JSON.stringify({startup,catalog,cold:coldTimes.length?{readyMs:stats(coldTimes),decodedBytes:stats(coldBytes),resources:coldResources[0]}:null,tree:{collapsed:benchTree('',[]),expanded:benchTree('',['db']),search:benchTree('table_9999',[])},grids},null,2))
}finally{await browser.close();await server.close();await new Promise<void>(resolve=>production.httpServer.close(()=>resolve()))}
