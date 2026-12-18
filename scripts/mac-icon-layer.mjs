// The locked EX Brand input is a non-interlaced 8-bit RGBA PNG.
// Keep the build offline and deterministic: use Node's built-in zlib,
// and never alter the shared brand exports or the legacy ICNS.
import {inflateSync,deflateSync} from 'node:zlib'
const signature=Buffer.from('89504e470d0a1a0a','hex')
const paeth=(a,b,c)=>{
 const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c)
 return pa<=pb&&pa<=pc?a:pb<=pc?b:c
}
export function decodeRgbaPng(data){
 if(!data.subarray(0,8).equals(signature))throw Error('Expected PNG')
 let width=0,height=0;const chunks=[]
 for(let i=8;i+12<=data.length;){
  const n=data.readUInt32BE(i),type=data.toString('ascii',i+4,i+8),start=i+8,end=start+n
  if(end+4>data.length)throw Error('Invalid PNG chunk')
  if(type==='IHDR'){
   width=data.readUInt32BE(start);height=data.readUInt32BE(start+4)
   if(n!==13||data[start+8]!==8||data[start+9]!==6||data[start+10]||data[start+11]||data[start+12]||!width||!height||width>4096||height>4096)throw Error('Expected 8-bit RGBA non-interlaced PNG')
  }else if(type==='IDAT')chunks.push(data.subarray(start,end))
  else if(type==='IEND')break
  i=end+4
 }
 if(!width||!height||!chunks.length)throw Error('Missing PNG image')
 const stride=width*4,raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:(stride+1)*height})
 if(raw.length!==(stride+1)*height)throw Error('Invalid PNG scanline length')
 const pixels=Buffer.alloc(stride*height)
 for(let y=0;y<height;y++){
  const filter=raw[y*(stride+1)]
  if(filter>4)throw Error('Invalid PNG filter')
  for(let x=0;x<stride;x++){
   const i=y*stride+x,a=x>=4?pixels[i-4]:0,b=y?pixels[i-stride]:0,c=y&&x>=4?pixels[i-stride-4]:0
   const predictor=filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?paeth(a,b,c):0
   pixels[i]=(raw[y*(stride+1)+x+1]+predictor)&255
  }
 }
 return {width,height,pixels}
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 let n=i;for(let k=0;k<8;k++)n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);return n>>>0
})
function chunk(type,content){
 const name=Buffer.from(type),out=Buffer.alloc(content.length+12)
 out.writeUInt32BE(content.length,0);name.copy(out,4);content.copy(out,8)
 let crc=0xffffffff
 for(const b of out.subarray(4,out.length-4))crc=crcTable[(crc^b)&255]^(crc>>>8)
 out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4)
 return out
}
export function encodeRgbaPng({width,height,pixels}){
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6
 const stride=width*4,raw=Buffer.alloc((stride+1)*height)
 for(let y=0;y<height;y++){
  const at=y*(stride+1);raw[at]=1
  for(let x=0;x<stride;x++){const i=y*stride+x;raw[at+x+1]=(pixels[i]-(x>=4?pixels[i-4]:0))&255}
 }
 return Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))])
}
export function opaqueBounds({width,height,pixels},threshold=250){
 let left=width,top=height,right=-1,bottom=-1
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(pixels[(y*width+x)*4+3]>=threshold){
  left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
 }
 if(right<left||bottom<top)throw Error('No opaque brand artwork')
 return {left,top,right,bottom,width:right-left+1,height:bottom-top+1}
}
// An already-masked rounded tile is not an Icon Composer foreground layer.
// Center-crop to the visible tile with uniform scale (no aspect distortion),
// then extend its actual edge colors into the corners and subpixel alpha.
// Only the system masks the final square. Pixels inside the original artwork
// retain their original colors, including the database mark and blue ribbon.
export function fullBleedMacLayer(source,size=1024){
 const im=decodeRgbaPng(source),bounds=opaqueBounds(im)
 const cx=(bounds.left+bounds.right)/2,cy=(bounds.top+bounds.bottom)/2
 const span=Math.min(bounds.width,bounds.height),scale=span/size
 const pixels=Buffer.alloc(size*size*4)
 const at=(x,y)=>4*(Math.round(Math.max(0,Math.min(im.height-1,y)))*im.width+Math.round(Math.max(0,Math.min(im.width-1,x))))
 const opaque=(x,y)=>im.pixels[at(x,y)+3]>=250
 if(!opaque(cx,cy)||span<im.width*.65||Math.abs(bounds.width-bounds.height)>span*.1)throw Error('Unexpected EX DB tile geometry')
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  let sx=cx+(x-(size-1)/2)*scale,sy=cy+(y-(size-1)/2)*scale
  if(!opaque(sx,sy)){
   // Extend the nearest radial opaque edge texel. Transparent corners must
   // not reveal a second opaque background enclosure under the brand tile.
   const dx=sx-cx,dy=sy-cy
   let lo=0,hi=1
   for(let i=0;i<12;i++){const m=(lo+hi)/2;if(opaque(cx+dx*m,cy+dy*m))lo=m;else hi=m}
   sx=cx+dx*lo;sy=cy+dy*lo
  }
  const src=at(sx,sy),dst=(y*size+x)*4
  pixels[dst]=im.pixels[src];pixels[dst+1]=im.pixels[src+1];pixels[dst+2]=im.pixels[src+2];pixels[dst+3]=255
 }
 return {png:encodeRgbaPng({width:size,height:size,pixels}),bounds}
}
