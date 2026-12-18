/** Only a leading NAME comment is a tab label. Never interpret SQL strings
 * or comments inside a statement as metadata. */
export function queryResultName(sql:string):string|undefined{
 if(typeof sql!=='string')return
 const text=sql.trimStart(),match=/^--[ \t]+NAME:[ \t]*([^\r\n]+)(?:\r?\n|$)/i.exec(text)||/^\/\*[ \t]*NAME:[ \t]*([^*]*(?:\*(?!\/)[^*]*)*)\*\//i.exec(text)
 const label=match?.[1]?.trim()
 if(!label||label.length>80||/[\u0000-\u001f\u007f]/.test(label))return
 return label
}
export function resultTabLabel(sql:string,index:number,fallback:string){return queryResultName(sql)||fallback+' '+index}
