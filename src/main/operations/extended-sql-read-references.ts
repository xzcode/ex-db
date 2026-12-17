import type {ExtendedSqlKind} from '../../shared/extended-sql'
import {extendedSqlTokens,isExtendedBuiltinFunction,isExtendedBuiltinType,type SqlToken} from './extended-sql-policy'
import type {NativeMetadata} from './extended-sql-dialect'

const denied=():never=>{throw Error('SQL_POLICY: Oracle 系列只读 SQL 仅支持可核验字段的单表 SELECT；未知裸标识符、存储函数、WITH、JOIN、子查询及同义词请改写为明确的表和字段')}
const identifier=(t:SqlToken|undefined)=>!!t&&(t.kind==='word'||t.kind==='identifier')
const constants=new Set('SYSDATE SYSTIMESTAMP CURRENT_DATE CURRENT_TIMESTAMP LOCALTIMESTAMP'.split(' '))
const types=new Set('TEXT VARCHAR VARCHAR2 NVARCHAR NVARCHAR2 CHAR NCHAR CHARACTER VARYING BOOLEAN BOOL SMALLINT INTEGER INT INT2 INT4 INT8 BIGINT TINYINT NUMBER NUMERIC DECIMAL REAL FLOAT DOUBLE PRECISION BINARY_FLOAT BINARY_DOUBLE DATE TIME TIMESTAMP WITH WITHOUT LOCAL ZONE DATETIME DATETIME2 DATETIMEOFFSET SMALLDATETIME UUID UNIQUEIDENTIFIER JSON JSONB'.split(' '))
const clauses=new Set('WHERE GROUP HAVING ORDER OFFSET FETCH'.split(' '))
const isWord=(t:SqlToken|undefined,value:string)=>t?.kind==='word'&&t.value===value
const split=(tokens:SqlToken[],depth=0)=>{const out:SqlToken[][]=[];let start=0;for(let i=0;i<=tokens.length;i++)if(i===tokens.length||tokens[i]!.value===','&&tokens[i]!.depth===depth){if(i===start)denied();out.push(tokens.slice(start,i));start=i+1}return out}

/** Oracle permits bare zero-argument UDFs, including autonomous writes. Raw
 * reads use a small expression grammar plus real column metadata.
 * Application-generated catalog/browse SQL remains a separate trusted path. */
export async function verifyOracleReadReferences(kind:ExtendedSqlKind,sql:string,defaultSchema:string|undefined,resolve:(schema:string,entity:string)=>Promise<NativeMetadata>):Promise<void>{
  if(!['oracle','dm','yashandb'].includes(kind))return
  const tokens=extendedSqlTokens(kind,sql)
  if(!isWord(tokens[0],'SELECT'))denied()
  if(tokens.some((t,i)=>t.kind==='word'&&(i>0&&t.value==='SELECT'||['WITH','JOIN','UNION','INTERSECT','EXCEPT','MINUS','CONNECT','START','MODEL','MATCH_RECOGNIZE','PIVOT','UNPIVOT','APPLY','LATERAL','OVER'].includes(t.value)&&t.depth===0)))denied()
  const from=tokens.findIndex(t=>isWord(t,'FROM')&&t.depth===0)
  const firstClause=tokens.findIndex(t=>t.kind==='word'&&t.depth===0&&clauses.has(t.value))
  const projectionEnd=from>=0?from:firstClause>=0?firstClause:tokens.length
  let tail=projectionEnd,metadata:NativeMetadata|undefined,tableName:string|undefined,tableAlias:string|undefined,schemaName:string|undefined
  if(from>=0){
    let i=from+1
    if(!identifier(tokens[i]))denied()
    const first=tokens[i++]!.value;let explicitSchema=false
    if(tokens[i]?.value==='.'){
      explicitSchema=true;i++;if(!identifier(tokens[i]))denied()
      schemaName=first;tableName=tokens[i++]!.value
    }else{tableName=first;schemaName=defaultSchema}
    if(isWord(tokens[i],'AS')){i++;if(!identifier(tokens[i]))denied();tableAlias=tokens[i++]!.value}
    else if(identifier(tokens[i])&&!clauses.has(tokens[i]!.value))tableAlias=tokens[i++]!.value
    if(i<tokens.length&&(tokens[i]?.depth!==0||tokens[i]?.kind!=='word'||!clauses.has(tokens[i]!.value)))denied()
    if(!(tableName==='DUAL'&&(!explicitSchema||schemaName==='SYS'))){
      if(!schemaName)denied()
      metadata=await resolve(schemaName!,tableName!)
      if(metadata.schema!==schemaName||metadata.entity!==tableName)denied()
    }
    tail=i
  }
  const columns=new Set(metadata?.columns.map(c=>c.name)||[]),aliases=new Set<string>()
  const field=(parts:string[],star:boolean)=>{
    const column=parts.at(-1)!,q=parts.slice(0,-1)
    const matches=tableAlias?q.length===1&&q[0]===tableAlias:q.length===1&&q[0]===tableName||q.length===2&&q[0]===schemaName&&q[1]===tableName
    if(q.length&&!matches)denied()
    if(column==='*'){if(!star)denied();return}
    if(!columns.has(column)&&!(metadata&&!q.length&&['ROWNUM','ROWID'].includes(column)))denied()
  }
  /** Consume every operand. Keywords are accepted only in grammar positions. */
  const expression=(part:SqlToken[],allowStar=false)=>{
    if(!part.length)denied()
    let at=0
    const value=()=>part[at]?.value
    const expect=(v:string)=>{if(value()!==v)denied();at++}
    const expr=(stops:Set<string>)=>{
      operand()
      while(at<part.length&&!stops.has(value()!)){
        let op=value()!
        if(['+','-','*','/','%','=','<','>','!','|'].includes(op)){
          at++
          if((op==='<'||op==='>'||op==='!')&&value()==='='||op==='<'&&value()==='>'||op==='|'&&value()==='|')at++
          else if(op==='!'||op==='|')denied()
          operand();continue
        }
        if(isWord(part[at],'IS')){at++;if(isWord(part[at],'NOT'))at++;if(!isWord(part[at],'NULL'))denied();at++;continue}
        if(isWord(part[at],'NOT')){at++;op=value()!;if(!['LIKE','IN','BETWEEN'].includes(op))denied()}
        if(part[at]?.kind!=='word'||!['AND','OR','LIKE','ESCAPE','BETWEEN','IN'].includes(op))denied()
        at++
        if(op==='IN'){
          expect('(');expr(new Set([',',')']));while(value()===','){at++;expr(new Set([',',')']))}expect(')')
        }else operand()
      }
    }
    const operand=()=>{
      const t=part[at]
      if(!t)denied()
      if(t!.value==='+'||t!.value==='-'||isWord(t,'NOT')){at++;operand();return}
      if(['string','number','parameter'].includes(t!.kind)||isWord(t,'NULL')){at++;return}
      if(t!.value==='('){at++;expr(new Set([')']));expect(')');return}
      if(t!.value==='*'){if(!allowStar)denied();at++;return}
      if(!identifier(t))denied()
      if(part[at+1]?.value==='('){
        if(t!.kind!=='word'||!isExtendedBuiltinFunction(kind,t!.value))denied()
        const fn=t!.value;at+=2
        if(fn==='CAST'){
          expr(new Set(['AS']));if(!isWord(part[at],'AS'))denied();at++
          if(part[at]?.kind!=='word'||!isExtendedBuiltinType(kind,value()!))denied()
          let nesting=0,count=0
          while(at<part.length){const type=part[at]!;if(type.value===')'&&nesting===0)break;if(type.value==='(')nesting++;else if(type.value===')')nesting--;else if(type.kind==='word'){if(!types.has(type.value))denied();count++}else if(type.kind!=='number'&&!['-',','].includes(type.value))denied();at++}
          if(!count||nesting)denied();expect(')');return
        }
        if(fn==='EXTRACT'){
          if(!['YEAR','MONTH','DAY','HOUR','MINUTE','SECOND','TIMEZONE_HOUR','TIMEZONE_MINUTE'].includes(value()||''))denied();at++;if(!isWord(part[at],'FROM'))denied();at++;expr(new Set([')']));expect(')');return
        }
        if(value()===')'){at++;return}
        if(isWord(part[at],'DISTINCT')||isWord(part[at],'ALL'))at++
        if(fn==='COUNT'&&value()==='*'){at++;expect(')');return}
        expr(new Set([',',')']));while(value()===','){at++;expr(new Set([',',')']))}expect(')');return
      }
      const parts=[t!.value];at++
      while(value()==='.'){
        at++;if(part[at]?.value==='*'){parts.push('*');at++;break}
        if(!identifier(part[at]))denied();parts.push(part[at++]!.value)
      }
      if(parts.length===1&&t!.kind==='word'&&constants.has(t!.value))return
      field(parts,allowStar)
    }
    expr(new Set());if(at!==part.length)denied()
  }
  let projectionStart=1
  if(isWord(tokens[projectionStart],'DISTINCT')||isWord(tokens[projectionStart],'ALL'))projectionStart++
  for(const part of split(tokens.slice(projectionStart,projectionEnd))){
    const as=part.findIndex(t=>isWord(t,'AS')&&t.depth===0)
    if(as>=0){if(as!==part.length-2||!identifier(part.at(-1)))denied();expression(part.slice(0,as),true);aliases.add(part.at(-1)!.value);continue}
    try{expression(part,true)}catch(error){
      if(part.length<2||!identifier(part.at(-1)))throw error
      // An implicit alias follows a complete, independently verified expression.
      expression(part.slice(0,-1),true);aliases.add(part.at(-1)!.value)
    }
  }
  while(tail<tokens.length){
    const clause=tokens[tail++]
    if(clause?.kind!=='word'||!clauses.has(clause.value))denied()
    if(clause!.value==='OFFSET'||clause!.value==='FETCH'){
      if(clause!.value==='FETCH'){if(!['FIRST','NEXT'].includes(tokens[tail]?.value||''))denied();tail++}
      if(!['number','parameter'].includes(tokens[tail]?.kind||''))denied();tail++
      if(!['ROW','ROWS'].includes(tokens[tail]?.value||''))denied();tail++
      if(clause!.value==='FETCH'){if(!isWord(tokens[tail],'ONLY'))denied();tail++}
      continue
    }
    if(clause!.value==='ORDER'||clause!.value==='GROUP'){if(!isWord(tokens[tail],'BY'))denied();tail++}
    const start=tail;while(tail<tokens.length&&!(tokens[tail]!.kind==='word'&&tokens[tail]!.depth===0&&clauses.has(tokens[tail]!.value)))tail++
    const parts=clause!.value==='ORDER'||clause!.value==='GROUP'?split(tokens.slice(start,tail)):[tokens.slice(start,tail)]
    for(let part of parts){
      if(clause!.value==='ORDER'){
        if(isWord(part.at(-2),'NULLS')&&['FIRST','LAST'].includes(part.at(-1)?.value||''))part=part.slice(0,-2)
        if(part.at(-1)?.kind==='word'&&['ASC','DESC'].includes(part.at(-1)!.value))part=part.slice(0,-1)
        // Older Oracle servers only resolve aliases as standalone ORDER BY items.
        if(part.length===1&&identifier(part[0])&&aliases.has(part[0]!.value))continue
      }
      expression(part)
    }
  }
}
