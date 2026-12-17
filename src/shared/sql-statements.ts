/** Lexical boundaries only, not an execution policy. Every selected statement
 * still goes through the engine parser, bound parameters and confirmation. */
export interface StatementSpan {start:number;end:number;text:string;parameters:number}
export function sqlStatements(text:string,dialect:string='mysql'):StatementSpan[]{
 const spans:StatementSpan[]=[];let start=0,i=0,quote='',comment:'line'|'block'|'',depth=0,hasCode=false,parameters=0;let numbered=new Set<string>()
 const mysql=dialect==='mysql'||dialect==='mariadb'
 comment=''
 function push(end:number){const raw=text.slice(start,end);if(hasCode)spans.push({start,end,text:raw.trim(),parameters:parameters+numbered.size});start=end+1;hasCode=false;parameters=0;numbered=new Set()}
 while(i<text.length){
  const c=text[i]!,n=text[i+1]
  if(comment==='line'){if(c==='\n')comment='';i++;continue}
  if(comment==='block'){if(c==='/'&&n==='*'&&dialect==='clickhouse'){depth++;i+=2;continue}if(c==='*'&&n==='/'){if(--depth===0)comment='';i+=2;continue}i++;continue}
  if(quote){if(c==='\\'&&(mysql||dialect==='clickhouse')){i+=2;continue}if(c===quote){if(n===quote&&(quote!==']'||dialect==='sqlserver')){i+=2;continue}quote=''}i++;continue}
  if(c==="'"||c==='"'||c==='`'){hasCode=true;quote=c;i++;continue}
  if(c==='['&&(dialect==='sqlite'||dialect==='sqlserver')){hasCode=true;quote=']';i++;continue}
  if(c==='-'&&n==='-'&&(!mysql||/\s/.test(text[i+2]??' '))||c==='#'&&(mysql||dialect==='clickhouse')){comment='line';i++;continue}
  if(c==='/'&&n==='*'){if(mysql&&(text[i+2]==='!'||/^\/\*M!/i.test(text.slice(i,i+4))))hasCode=true;comment='block';depth=1;i+=2;continue}
  if(c===';'){push(i);i++;continue}
  const marker=(dialect==='postgresql'||dialect==='gaussdb')?/^\$[1-9]\d*/.exec(text.slice(i))?.[0]:dialect==='oracle'?/^:[1-9]\d*/.exec(text.slice(i))?.[0]:dialect==='sqlserver'?/^@p[1-9]\d*/i.exec(text.slice(i))?.[0]:undefined
  if(marker){numbered.add(marker.toLowerCase());hasCode=true;i+=marker.length;continue}
  if(c==='?'&&dialect!=='clickhouse')parameters++
  if(!/\s/.test(c))hasCode=true
  i++
 }
 if(quote||comment==='block')throw new Error('SQL_POLICY: SQL 引号或注释未闭合')
 push(text.length)
 return spans
}
export function currentSqlStatement(text:string,offset:number,dialect?:string){
 const spans=sqlStatements(text,dialect);return (spans.find(s=>offset>=s.start&&offset<=s.end)||spans.find(s=>s.start>offset)||spans.at(-1))?.text||''
}
