/** Read server-returned ENUM/SET declarations without altering case or evaluating SQL. */
export interface SqlChoiceSpec {kind:'enum'|'set';options:string[]}
export function sqlChoiceSpec(declaration:string):SqlChoiceSpec|undefined{
 const match=/^\s*(enum|set)\s*\(/i.exec(declaration);if(!match)return
 const kind=match[1]!.toLowerCase() as SqlChoiceSpec['kind'],options:string[]=[]
 let at=match[0].length
 const space=()=>{while(/\s/.test(declaration[at]||'')&&at<declaration.length)at++}
 while(at<declaration.length){
  space();if(declaration[at++]!=="'")return
  let value='',closed=false
  while(at<declaration.length){
   const ch=declaration[at++]!
   if(ch==="'"){if(declaration[at]==="'"){value+="'";at++;continue}closed=true;break}
   if(ch==='\\'){
    if(at>=declaration.length)return
    const escaped=declaration[at++]!,escapes:Record<string,string>={'0':'\0','b':'\b','n':'\n','r':'\r','t':'\t','Z':'\x1a'}
    value+=escapes[escaped]??escaped
   }else value+=ch
  }
  if(!closed||value.includes('\0')||kind==='set'&&value.includes(','))return
  options.push(value);if(options.length>65535)return
  space();const next=declaration[at++]
  if(next===')'){space();return at===declaration.length&&options.length&&new Set(options).size===options.length?{kind,options}:undefined}
  if(next!==',')return
 }
}
export function validateSqlChoice(declaration:string,value:string):string{
 const spec=sqlChoiceSpec(declaration)
 if(!spec)throw Error('INVALID_INPUT: ENUM / SET 定义无效')
 if(spec.kind==='enum'){if(!spec.options.includes(value))throw Error('INVALID_INPUT: ENUM / SET 值不在可选范围');return value}
 if(value==='')return ''
 const selected=value.split(',')
 if(new Set(selected).size!==selected.length||selected.some(v=>!spec.options.includes(v)))throw Error('INVALID_INPUT: ENUM / SET 值不在可选范围')
 return spec.options.filter(v=>selected.includes(v)).join(',')
}
export function sqlEditorType(declaration:string){return /^\s*(?:enum|set)\s*\(/i.test(declaration)?declaration:declaration.toUpperCase()}
