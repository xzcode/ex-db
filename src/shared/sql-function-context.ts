import {dialectFunctions,sqlFunctionArgs} from './editor-completion'
/** Bounded lexical context for parameter hints. No evaluation or parsing
 * of arbitrary SQL; skip quoted values and comment contents. */
export function sqlFunctionContext(text:string,dialect?:string,version?:string){
 if(text.length>128*1024)return
 const names=new Map(dialectFunctions(dialect,version).map(name=>[name.toUpperCase(),name]))
 const stack:{name?:string;commas:number}[]=[]
 let quote='',comment:'line'|'block'|''='',last=''
 for(let i=0;i<text.length;i++){
  const c=text[i]!,n=text[i+1]
  if(comment==='line'){if(c==='\n')comment='';continue}
  if(comment==='block'){if(c==='*'&&n==='/'){comment='';i++}continue}
  if(quote){if(c==='\\'&&dialect!=='sqlite'){i++;continue}if(c===quote){if(n===quote&&quote!==']')i++;else quote=''}continue}
  if(c==='-'&&n==='-'||c==='#'&&dialect!=='sqlite'){comment='line';i+=c==='-'?1:0;continue}
  if(c==='/'&&n==='*'){comment='block';i++;continue}
  if(c==="'"||c==='"'||c.charCodeAt(0)===96||c==='['&&dialect==='sqlite'){quote=c==='['?']':c;last='';continue}
  if(/\s/.test(c))continue
  if(/[A-Za-z_$]/.test(c)){let end=i+1;while(end<text.length&&/[\w$]/.test(text[end]!))end++;last=text.slice(i,end);i=end-1;continue}
  if(c==='('){stack.push({name:names.get(last.toUpperCase()),commas:0});last='';continue}
  if(c===')'){stack.pop();last='';continue}
  if(c===','&&stack.length)stack[stack.length-1]!.commas++
  if(c===';')stack.length=0
  last=''
 }
 if(quote||comment)return
 const call=stack.at(-1)
 if(!call?.name)return
 const args=sqlFunctionArgs(call.name)
 if(!args.length)return
 return {name:call.name,args,activeParameter:Math.min(call.commas,args.length-1)}
}
