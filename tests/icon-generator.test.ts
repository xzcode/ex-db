import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {decodeRgbaPng,opaqueBounds,fullBleedMacLayer} from '../scripts/mac-icon-layer.mjs'
const expected: Record<string,string> = {
  "icon.png": "60027efc1efc06268222075637be267a7828ebe200d1e349a2b46054b7c6ec8e",
  "icon-brand.png": "e1cf3ee480c8e657638630501515137b2242d97fe8427af2756027b8de89b6c8",
  "icon.ico": "056faadc1ca438e79ab42bcaf3e224dfc3f3e549f98cee21c40a8c75e973c233",
  "icon.icns": "7bf632e384b68d8da98ecb80842e17b432341cf111530e81fd234f0531aa7586",
  "icon-mac.png": "80d1199ca51f0e1a87730e5f2175af53905b1251b6ba655de1c730eb795b3728"
}
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
test('native application icons match the pinned EX Brand exports',()=>{
 const result=spawnSync(process.execPath,['scripts/generate-icons.mjs'],{encoding:'utf8'})
 assert.equal(result.status,0,result.stderr||result.stdout)
 for(const [name,hash] of Object.entries(expected))assert.equal(sha(readFileSync('build/'+name)),hash,name)
 for(const [name,size] of [['icon.png',1024],['icon-mac.png',1024],['icon-brand.png',64]] as const){
  const b=readFileSync('build/'+name);assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size);assert.equal(b[25],6)
 }
 const ico=readFileSync('build/icon.ico');assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),7)
 const icns=readFileSync('build/icon.icns');assert.equal(icns.toString('ascii',0,4),'icns');assert.equal(icns.readUInt32BE(4),icns.length)
 let found=false;for(let at=8;at+8<=icns.length;){const len=icns.readUInt32BE(at+4);assert(len>=8&&at+len<=icns.length);if(icns.toString('ascii',at,at+4)==='ic10'){assert.deepEqual(icns.subarray(at+8,at+len),readFileSync('build/icon-mac.png'));found=true}at+=len}
 assert(found)
})

test('macOS composition uses a single opaque full-bleed layer derived from the locked brand',()=>{
 const composition=JSON.parse(readFileSync('build/DBEX.icon/icon.json','utf8'))
 const original=readFileSync('build/icon.png'),layer=readFileSync('build/DBEX.icon/Assets/DBEX.png')
 assert.deepEqual(layer,fullBleedMacLayer(original).png)
 const source=decodeRgbaPng(original),image=decodeRgbaPng(layer)
 assert(opaqueBounds(source).width<source.width,'regression fixture has transparent inset')
 assert.deepEqual(opaqueBounds(image),{left:0,top:0,right:1023,bottom:1023,width:1024,height:1024})
 for(let i=3;i<image.pixels.length;i+=4)assert.equal(image.pixels[i],255,'no background can show through the native layer')
 const center=(512*1024+512)*4,visible=opaqueBounds(source),originalCenter=(Math.round((visible.top+visible.bottom)/2)*1024+Math.round((visible.left+visible.right)/2))*4
 for(let i=0;i<3;i++)assert(Math.abs(image.pixels[center+i]!-source.pixels[originalCenter+i]!)<12,'original mark center retained')
 assert.equal(composition.groups[0].layers[0]['image-name'],'DBEX.png')
 assert.equal(composition['supported-platforms'].squares,'shared')
 assert.equal(composition.groups[0].translucency.enabled,false)
 assert.deepEqual(composition.groups[0].layers[0].position,{scale:1,'translation-in-points':[0,0]})
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 assert.equal(pkg.build.mac.icon,'build/DBEX.icon')
 assert.equal(pkg.build.dmg.icon,'build/icon.icns')
})
