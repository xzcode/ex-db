const MAX=512*1024
export interface CellBinary {base64:string;subType:string}
const bad=()=>new Error('INVALID_INPUT: 无效的二进制数据')
export function checkedBinary(base64:string,subType:string,max=MAX):CellBinary{
 if(!/^[0-9a-f]{2}$/i.test(subType)||typeof base64!=='string'||base64.length>Math.ceil(max/3)*4||base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw bad()
 const raw=atob(base64)
 if(raw.length>max||btoa(raw)!==base64)throw bad()
 if(['04','03','05'].includes(subType.toLowerCase())&&raw.length!==16)throw bad()
 return {base64,subType:subType.toLowerCase()}
}
export function binaryFromHex(text:string,subType:string):CellBinary{
 const hex=text.replace(/\s+/g,'')
 if(hex.length>MAX*2||hex.length%2||!/^[0-9a-f]*$/i.test(hex))throw bad()
 let raw=''
 for(let i=0;i<hex.length;i+=2)raw+=String.fromCharCode(parseInt(hex.slice(i,i+2),16))
 return checkedBinary(btoa(raw),subType)
}
export function binaryFromBytes(bytes:Uint8Array,subType:string):CellBinary{
 if(bytes.length>MAX)throw bad()
 let raw=''
 for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
 return checkedBinary(btoa(raw),subType)
}
export function binaryHex(binary:CellBinary){return Array.from(atob(binary.base64),v=>v.charCodeAt(0).toString(16).padStart(2,'0')).join(' ')}
export function binaryImageUrl(binary:CellBinary):string{
 try{
  const raw=atob(binary.base64)
  const mime=raw.startsWith('\x89PNG\r\n\x1a\n')?'png':raw.startsWith('\xff\xd8\xff')?'jpeg':/^GIF8[79]a/.test(raw)?'gif':raw.startsWith('RIFF')&&raw.slice(8,12)==='WEBP'?'webp':raw.startsWith('BM')?'bmp':''
  return mime?'data:image/'+mime+';base64,'+binary.base64:''
 }catch{return ''}
}
