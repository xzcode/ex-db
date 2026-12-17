import type { ExtendedSqlKind } from '../../shared/extended-sql'
import type { SqlValue } from '../../shared/types'
import { boundedText, resourceName, sqlRow } from './common'

export interface ExtendedSqlPolicy { sql: string; mode: 'read' | 'write'; select: boolean; ddl: boolean }
export interface SqlToken { kind: 'word' | 'identifier' | 'string' | 'number' | 'symbol' | 'parameter'; value: string; start: number; end: number; depth: number }
const fail = (reason = '不支持此语句；请使用单条原生 SQL 和绑定参数'): never => { throw Error('SQL_POLICY: '+reason) }
const wordChar = /[A-Za-z_0-9$\u0080-\uffff]/
/** Deliberately bounded lexical grammar. No executable/hint comments, dollar/q
 * strings, procedural blocks, escaped-literal modes or stacked statements. */
export function extendedSqlTokens(kind: ExtendedSqlKind, sql: string): SqlToken[] {
  const out: SqlToken[] = []; let depth = 0
  for (let i=0; i<sql.length;) {
    const start=i,c=sql[i]!
    if (/\s/.test(c)) { i++; continue }
    if (c==='\0'||/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(c)) fail()
    if (sql.startsWith('--',i)) { const end=/[\r\n\u0085\u2028\u2029]/.exec(sql.slice(i+2));i=end?i+2+end.index+1:sql.length;continue }
    if (sql.startsWith('/*',i)) {
      const n=sql.indexOf('*/',i+2)
      if(n<0||sql[i+2]==='+'||sql[i+2]==='!'||sql.slice(i+2,n).includes('/*'))fail('不支持优化器提示或嵌套注释')
      i=n+2;continue
    }
    if(c==="'"||c==='"'||c==='['&&kind==='sqlserver') {
      if(c==="'"&&i>0&&wordChar.test(sql[i-1]!))fail('请使用绑定参数代替方言特有的字符串前缀')
      const close=c==='['?']':c;let value='',closed=false;i++
      while(i<sql.length){
        const current=sql[i++]!
        if(current==='\\')fail('请使用绑定参数代替反斜杠转义')
        if(current===close){if(sql[i]===close){value+=close;i++;continue}closed=true;break}
        value+=current
      }
      if(!closed)fail('SQL 引号未闭合')
      out.push({kind:c==="'"?'string':'identifier',value,start,end:i,depth});continue
    }
    const marker=/^(?:\$[1-9]\d*|:[1-9]\d*|@p[1-9]\d*|\?)/i.exec(sql.slice(i))?.[0]
    if(marker){i+=marker.length;out.push({kind:'parameter',value:marker,start,end:i,depth});continue}
    if(c==='$'&&(kind==='postgresql'||kind==='gaussdb'))fail('请使用绑定参数代替 dollar 引号')
    if(/[A-Za-z_\u0080-\uffff]/.test(c)){
      i++;while(i<sql.length&&wordChar.test(sql[i]!))i++
      out.push({kind:'word',value:sql.slice(start,i).toUpperCase(),start,end:i,depth});continue
    }
    const num=/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(sql.slice(i))?.[0]
    if(num){i+=num.length;out.push({kind:'number',value:num,start,end:i,depth});continue}
    if(c==='('){out.push({kind:'symbol',value:c,start,end:++i,depth});if(++depth>64)fail();continue}
    if(c===')'){if(--depth<0)fail('SQL 括号不匹配');out.push({kind:'symbol',value:c,start,end:++i,depth});continue}
    if(!/[;,.+*/%<>=!|:&~-]/.test(c))fail()
    out.push({kind:'symbol',value:c,start,end:++i,depth})
    if(out.length>40000)fail()
  }
  if(depth)fail('SQL 括号不匹配')
  return out
}
const safeFunctions=new Set(`ABS ACOS ASIN ATAN ATAN2 CEIL CEILING COS EXP FLOOR LN LOG LOG10 MOD POWER ROUND SIGN SIN SQRT TAN TRUNC
LOWER UPPER LENGTH CHAR_LENGTH CHARACTER_LENGTH OCTET_LENGTH CONCAT CONCAT_WS SUBSTR SUBSTRING TRIM LTRIM RTRIM REPLACE REVERSE POSITION INSTR LPAD RPAD LEFT RIGHT ASCII CHR CHAR LEN DATALENGTH
COUNT SUM AVG MIN MAX STDDEV STDDEV_POP STDDEV_SAMP VAR_POP VAR_SAMP VARIANCE ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE LAST_VALUE
COALESCE NULLIF GREATEST LEAST NVL NVL2 ISNULL NULLIF CAST CONVERT TO_CHAR TO_DATE TO_TIMESTAMP TO_NUMBER DATE_TRUNC DATE_PART EXTRACT
CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP LOCALTIMESTAMP NOW GETDATE GETUTCDATE SYSDATETIME SYSUTCDATETIME YEAR MONTH DAY DATEADD DATEDIFF DATEPART DATENAME CURRENT_DATABASE CURRENT_SCHEMA VERSION DB_NAME SCHEMA_NAME OBJECT_NAME USER_NAME SYS_CONTEXT
JSON_VALUE JSON_QUERY JSON_EXISTS JSON_TYPEOF JSONB_TYPEOF JSON_ARRAY_LENGTH JSONB_ARRAY_LENGTH`.split(/\s+/))
const parenKeywords=new Set('AS IN NOT EXISTS AND OR OVER PARTITION BY SELECT FROM WHERE ON HAVING CASE WHEN THEN ELSE DISTINCT ALL ANY SOME UNION INTERSECT EXCEPT VALUES TABLE KEY CHECK UNIQUE PRIMARY CAST CONVERT'.split(' '))
const syntaxFunctions=new Set('CAST EXTRACT POSITION SUBSTRING TRIM COALESCE NULLIF GREATEST LEAST CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP LOCALTIMESTAMP'.split(' '))
const forbiddenRead=new Set(`INSERT UPDATE DELETE MERGE CREATE ALTER DROP TRUNCATE INTO OUTFILE DUMPFILE RETURNING OUTPUT LOCK FOR CALL EXEC EXECUTE DO DECLARE BEGIN COMMIT ROLLBACK SAVEPOINT RELEASE SET RESET USE COPY LOAD IMPORT EXPORT GRANT REVOKE
NEXTVAL CURRVAL NEXT_VALUE FOR_UPDATE OPERATOR COLLATE OPENROWSET OPENQUERY OPENDATASOURCE DBLINK PG_READ_FILE PG_READ_BINARY_FILE PG_LS_DIR PG_WRITE_FILE LO_IMPORT LO_EXPORT XP_CMDSHELL EXTERNAL`.split(/\s+/))
const forbiddenAny=new Set(`GRANT REVOKE EXEC EXECUTE CALL DO DECLARE COPY LOAD OUTFILE DUMPFILE OPENROWSET OPENQUERY OPENDATASOURCE DBLINK XP_CMDSHELL EXTERNAL PROGRAM EXTENSION SERVER DATABASE USER ROLE DIRECTORY LIBRARY TABLESPACE TRIGGER PROCEDURE FUNCTION PACKAGE AUTHORIZATION LOGIN CREDENTIAL BULK ATTACH DETACH SECURITY FOREIGN WRAPPER
KILL DBCC CHECKPOINT SHUTDOWN DENY BACKUP RESTORE RECONFIGURE WAITFOR RAISERROR THROW PRINT GOTO BREAK CONTINUE WHILE IF BEGIN COMMIT ROLLBACK SAVEPOINT RELEASE RESET USE SETUSER REVERT RETURN DEALLOCATE FETCH CLOSE OPEN RECEIVE SEND READTEXT UPDATETEXT WRITETEXT DISABLE ENABLE CONVERSATION`.split(/\s+/))
const builtinCastTypes=new Set('TEXT VARCHAR VARCHAR2 NVARCHAR NVARCHAR2 CHAR NCHAR CHARACTER BOOLEAN BOOL SMALLINT INTEGER INT INT2 INT4 INT8 BIGINT TINYINT NUMBER NUMERIC DECIMAL REAL FLOAT DOUBLE BINARY_FLOAT BINARY_DOUBLE DATE TIME TIMESTAMP DATETIME DATETIME2 DATETIMEOFFSET SMALLDATETIME UUID UNIQUEIDENTIFIER JSON JSONB'.split(' '))
const declarationTypes=new Set([...builtinCastTypes,...'BINARY VARBINARY BIT VARBIT VARYING'.split(' ')])
const oracleFunctions=new Set(`ABS ACOS ASIN ATAN ATAN2 CEIL COS EXP FLOOR LN LOG MOD POWER ROUND SIGN SIN SQRT TAN TRUNC LOWER UPPER LENGTH CONCAT SUBSTR TRIM LTRIM RTRIM REPLACE INSTR LPAD RPAD ASCII CHR COUNT SUM AVG MIN MAX STDDEV STDDEV_POP STDDEV_SAMP VAR_POP VAR_SAMP VARIANCE ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE LAST_VALUE COALESCE NULLIF GREATEST LEAST NVL NVL2 CAST TO_CHAR TO_DATE TO_TIMESTAMP TO_NUMBER EXTRACT CURRENT_DATE CURRENT_TIMESTAMP LOCALTIMESTAMP SYS_CONTEXT JSON_VALUE JSON_QUERY JSON_EXISTS`.split(/\s+/))
export function isExtendedBuiltinFunction(kind:ExtendedSqlKind,name:string){return (['oracle','dm','yashandb'].includes(kind)?oracleFunctions:safeFunctions).has(name)}
const oracleCastTypes=new Set('CHAR NCHAR VARCHAR VARCHAR2 NVARCHAR2 NUMBER NUMERIC DECIMAL INTEGER INT SMALLINT FLOAT REAL DOUBLE BINARY_FLOAT BINARY_DOUBLE DATE TIMESTAMP'.split(' '))
const postgresCastTypes=new Set('TEXT VARCHAR CHAR CHARACTER BOOLEAN BOOL SMALLINT INTEGER INT INT2 INT4 INT8 BIGINT NUMERIC DECIMAL REAL FLOAT DOUBLE DATE TIME TIMESTAMP UUID JSON JSONB'.split(' '))
const mssqlCastTypes=new Set('TEXT VARCHAR NVARCHAR CHAR NCHAR BIT SMALLINT INT BIGINT TINYINT DECIMAL NUMERIC REAL FLOAT DATE TIME DATETIME DATETIME2 DATETIMEOFFSET SMALLDATETIME UNIQUEIDENTIFIER'.split(' '))
export function isExtendedBuiltinType(kind:ExtendedSqlKind,name:string){return (['oracle','dm','yashandb'].includes(kind)?oracleCastTypes:kind==='sqlserver'?mssqlCastTypes:postgresCastTypes).has(name)}

export function inspectExtendedSql(kind: ExtendedSqlKind, input: unknown): ExtendedSqlPolicy {
  let sql=boundedText(input,'SQL',128*1024).trim(),tokens=extendedSqlTokens(kind,sql)
  if(!tokens.length)fail('SQL 不能为空')
  const separators=tokens.filter(t=>t.kind==='symbol'&&t.value===';')
  if(separators.length>1||separators.length&&tokens.at(-1)!==separators[0])fail('每次只允许执行一条语句')
  if(separators.length){sql=sql.slice(0,separators[0]!.start).trim();tokens=extendedSqlTokens(kind,sql)}
  const first=tokens[0]
  if(!first||first.kind!=='word')fail()
  const select=first.value==='SELECT'||first.value==='WITH'
  const ddl=['CREATE','ALTER','DROP','TRUNCATE'].includes(first.value)
  const functions=['oracle','dm','yashandb'].includes(kind)?oracleFunctions:safeFunctions
  const typePosition=(i:number)=>{
    const before=tokens[i-1],previous=tokens[i-2]
    if(tokens[i+1]?.value!=='('||!declarationTypes.has(tokens[i]!.value))return false
    if(before?.value==='AS'||before?.value===':'&&previous?.value===':'||before?.value==='('&&['CONVERT','TRY_CONVERT'].includes(previous?.value||''))return true
    if(!ddl)return false
    if(first.value==='ALTER'&&before?.value==='TYPE')return true
    return !!before&&['word','identifier'].includes(before.kind)&&['(',',','ADD','COLUMN','ALTER'].includes(previous?.value||'')
  }
  if(!select&&!['INSERT','UPDATE','DELETE'].includes(first.value)&&!ddl)fail('请使用事务按钮；仅支持 SELECT/WITH 和授权的 DML/表结构 SQL')
  if(tokens.some((t,i)=>{
    if(t.kind!=='word'||!forbiddenAny.has(t.value))return false
    if(t.value==='FETCH'&&['FIRST','NEXT'].includes(tokens[i+1]?.value||'')&&['number','parameter'].includes(tokens[i+2]?.kind||'')&&['ROW','ROWS'].includes(tokens[i+3]?.value||'')&&tokens[i+4]?.value==='ONLY')return false
    if(t.value==='IF'&&ddl&&['TABLE','INDEX','VIEW'].includes(tokens[i-1]?.value||'')&&(tokens[i+1]?.value==='EXISTS'||tokens[i+1]?.value==='NOT'&&tokens[i+2]?.value==='EXISTS'))return false
    return true
  }))fail('不支持程序、账户、外部数据源或服务器管理语句')
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i]!
    if(t.kind!=='word'||!['CAST','CONVERT','TRY_CAST','TRY_CONVERT'].includes(t.value)||tokens[i+1]?.value!=='(')continue
    let typeIndex=i+2
    if(t.value.endsWith('CAST')){
      typeIndex=tokens.findIndex((candidate,j)=>j>i+1&&candidate.depth===t.depth+1&&candidate.kind==='word'&&candidate.value==='AS')+1
      const close=tokens.findIndex((candidate,j)=>j>i+1&&candidate.depth===t.depth&&candidate.value===')')
      if(typeIndex<=0||close<0||typeIndex>=close)fail('CAST 类型声明无效')
    }
    const type=tokens[typeIndex]
    if(!type||type.kind!=='word'||!isExtendedBuiltinType(kind,type.value)||tokens[typeIndex+1]?.value==='.')fail('不支持自定义类型转换')
  }
  if(!select&&tokens.some((t,i)=>['word','identifier'].includes(t.kind)&&tokens[i+1]?.value==='.'&&(!(kind==='dm'&&t.value.toUpperCase()==='SYSDBA')&&(/^(?:PG_|SYS(?:$|TEM$|DBA$|AUDITOR$|SSO$|CAT$))/.test(t.value.toUpperCase())||['INFORMATION_SCHEMA','MDSYS','CTXSYS','XDB','AUDSYS','DBSNMP','OUTLN'].includes(t.value.toUpperCase())))))fail('系统模式不支持数据写入')
  if(!select){
    // T-SQL permits multiple statements without semicolons. Validate statement
    // leaders as well as lexical separators, including session commands.
    const leaders=new Set('INSERT UPDATE DELETE MERGE CREATE ALTER DROP TRUNCATE'.split(' '))
    const session=new Set('BEGIN COMMIT ROLLBACK SAVEPOINT RELEASE RESET USE DBCC CHECKPOINT WAITFOR BACKUP RESTORE SHUTDOWN RETURN RAISERROR THROW PRINT IF WHILE GOTO DENY RECONFIGURE'.split(' '))
    if(tokens.some((t,i)=>t.kind==='word'&&(session.has(t.value)||i>0&&leaders.has(t.value)&&!(first.value==='ALTER'&&t.value==='DROP'&&tokens[i+1]?.value==='COLUMN'))))fail('每次只允许执行一条表级写入语句')
    const sets=tokens.filter(t=>t.kind==='word'&&t.value==='SET')
    if(sets.length>(first.value==='UPDATE'||first.value==='ALTER'?1:0))fail('写入语句不能附加会话设置')
  }
  if(ddl){
    const prefix=tokens.slice(0,5).map(t=>t.value).join(' ')
    if(!/^(?:CREATE (?:UNIQUE )?(?:TABLE|INDEX|VIEW) |ALTER TABLE |DROP (?:TABLE|INDEX|VIEW) |TRUNCATE TABLE )/.test(prefix+' '))fail('结构 SQL 仅支持表、索引和视图')
  }
  if(select){
    if(tokens.some(t=>t.kind==='word'&&forbiddenRead.has(t.value)))fail('读取语句含写入、锁定或会话能力')
    const replacements:{start:number;end:number;text:string}[]=[]
    for(let i=0;i<tokens.length;i++){
      const t=tokens[i]!,next=tokens[i+1]
      if(t.kind==='symbol'&&t.value===':'&&next?.value===':'){
        const type=tokens[i+2]
        if(!type||type.kind!=='word'||!isExtendedBuiltinType(kind,type.value)||tokens[i+3]?.value==='.')fail('读取模式不支持自定义类型转换')
      }
      if(next?.value!=='('||!['word','identifier'].includes(t.kind))continue
      if(t.kind!=='word')fail('读取模式不执行引用名称的函数')
      if(typePosition(i))continue
      if(parenKeywords.has(t.value)&&tokens[i-1]?.value!=='.')continue
      if(!functions.has(t.value))fail('读取模式仅支持当前引擎允许的内建纯查询函数')
      const qualified=tokens[i-1]?.value==='.'
      if(qualified&&(tokens[i-2]?.kind!=='word'||tokens[i-2]?.value!=='PG_CATALOG'||!['postgresql','gaussdb'].includes(kind)))fail('读取模式不执行自定义或存储函数')
      if(['postgresql','gaussdb'].includes(kind)&&!qualified&&!syntaxFunctions.has(t.value))replacements.push({start:t.start,end:t.end,text:'pg_catalog.'+t.value.toLowerCase()})
    }
    for(const r of replacements.reverse())sql=sql.slice(0,r.start)+r.text+sql.slice(r.end)
  }else{
    const replacements:{start:number;end:number;text:string}[]=[]
    for(let i=0;i<tokens.length-1;i++){
      const t=tokens[i]!
      if(tokens[i+1]?.value!=='('||!['word','identifier'].includes(t.kind))continue
      let before=i-1
      while(before>=1&&tokens[before]?.value==='.'&&['word','identifier'].includes(tokens[before-1]!.kind))before-=2
      if(tokens[before]?.kind==='word'&&['INTO','TABLE','INDEX','ON'].includes(tokens[before]!.value))continue
      if(t.kind==='word'&&typePosition(i))continue
      const qualified=tokens[i-1]?.value==='.'
      if(qualified&&(tokens[i-2]?.kind!=='word'||tokens[i-2]?.value!=='PG_CATALOG'||!['postgresql','gaussdb'].includes(kind)))fail('写入表达式不执行自定义或存储函数')
      if(t.kind==='word'&&(functions.has(t.value)||!qualified&&parenKeywords.has(t.value))){
        if(['postgresql','gaussdb'].includes(kind)&&!qualified&&functions.has(t.value)&&!syntaxFunctions.has(t.value))replacements.push({start:t.start,end:t.end,text:'pg_catalog.'+t.value.toLowerCase()})
        continue
      }
      fail('写入表达式不执行自定义、系统存储函数或外部数据源')
    }
    for(const r of replacements.reverse())sql=sql.slice(0,r.start)+r.text+sql.slice(r.end)
  }
  return {sql,mode:select?'read':'write',select,ddl}
}

export function quoteExtendedIdentifier(kind:ExtendedSqlKind,input:unknown):string{
  const value=resourceName(input)
  if(/[\x00-\x1f\x7f]/.test(value)||value.length>(kind==='oracle'?128:200))throw Error('INVALID_INPUT: 标识符无效')
  return kind==='sqlserver'?'['+value.replaceAll(']',']]')+']':'"'+value.replaceAll('"','""')+'"'
}
export function nativePlaceholder(kind:ExtendedSqlKind,index:number):string{
  if(!Number.isSafeInteger(index)||index<1||index>1000)throw Error('INVALID_INPUT: 参数数量无效')
  return kind==='postgresql'||kind==='gaussdb'?'$'+index:kind==='oracle'?':'+index:kind==='sqlserver'?'@p'+index:'?'
}
/** Accept native numbered parameters or portable ?, never ambiguous mixtures. */
export function bindExtendedSql(kind:ExtendedSqlKind,sql:string,input:unknown):{sql:string;parameters:SqlValue[]}{
  if(input===undefined)input=[]
  if(!Array.isArray(input)||input.length>1000||Buffer.byteLength(JSON.stringify(input))>2*1024*1024)fail('SQL 参数无效')
  const parameters=(input as unknown[]).map((v:unknown)=>sqlRow({value:v},'SQL').value!),tokens=extendedSqlTokens(kind,sql).filter(t=>t.kind==='parameter')
  const portable=tokens.filter(t=>t.value==='?')
  if(portable.length&&portable.length!==tokens.length)fail('不能混用编号参数和问号参数')
  if(portable.length){
    if(portable.length!==parameters.length)fail('参数数量与占位符不匹配')
    for(let i=portable.length-1;i>=0;i--){const t=portable[i]!;sql=sql.slice(0,t.start)+nativePlaceholder(kind,i+1)+sql.slice(t.end)}
  }else{
    const allowed=kind==='postgresql'||kind==='gaussdb'?/^\$([1-9]\d*)$/:kind==='oracle'?/^:([1-9]\d*)$/:kind==='sqlserver'?/^@p([1-9]\d*)$/i:/^$/
    const indices=new Set<number>()
    for(const t of tokens){const m=allowed.exec(t.value);if(!m)fail('参数标记与数据库方言不匹配');indices.add(Number(m![1]))}
    if(indices.size!==parameters.length||[...indices].some(i=>i<1||i>parameters.length))fail('参数编号必须连续并与参数数组对应')
  }
  return {sql,parameters}
}
