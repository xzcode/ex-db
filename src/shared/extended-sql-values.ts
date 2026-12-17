import type { ExtendedSqlKind } from './extended-sql'
import type { SqlValue } from './types'

/** Native row editors keep exact values as strings; database casts stay authoritative. */
export function nativeSqlScalarType(kind:ExtendedSqlKind,type:string):boolean {
  const t=type.trim().toUpperCase()
  if(kind==='sqlserver'&&/^(?:TIMESTAMP|ROWVERSION)\b/.test(t))return false
  if(kind!=='sqlserver'&&/^(?:BIT|VARBIT|BIT VARYING)\b/.test(t))return false
  if(/\[\]$|\b(?:ARRAY|BLOB|CLOB|NCLOB|BYTEA|RAW|BINARY|VARBINARY|IMAGE|XML|GEOMETRY|GEOGRAPHY|SQL_VARIANT|JSON|JSONB)\b/.test(t))return false
  return /^(?:SMALLINT|TINYINT|INTEGER|INT|INT2|INT4|INT8|BIGINT|SERIAL|BIGSERIAL|SMALLSERIAL|NUMBER|DECIMAL|NUMERIC|MONEY|SMALLMONEY|FLOAT|FLOAT4|FLOAT8|REAL|DOUBLE PRECISION|BINARY_FLOAT|BINARY_DOUBLE|BOOLEAN|BOOL|BIT|CHAR|CHARACTER|VARCHAR|VARCHAR2|NVARCHAR|NVARCHAR2|NCHAR|TEXT|NTEXT|NAME|BPCHAR|DATE|TIME|TIMESTAMP|TIMESTAMPTZ|TIMETZ|DATETIME|DATETIME2|DATETIMEOFFSET|SMALLDATETIME|UUID|UNIQUEIDENTIFIER)(?:\b|\()/i.test(t)
}
export function nativeSqlCellValue(kind:ExtendedSqlKind,type:string,text:string):SqlValue {
  if(!nativeSqlScalarType(kind,type))throw Error('INVALID_INPUT: 此原生字段类型请使用 SQL 编辑器')
  const t=type.trim().toUpperCase(),v=text.trim()
  if(/^(?:BOOL|BOOLEAN|BIT)\b/.test(t)){
    if(/^(?:true|t|1)$/i.test(v))return true
    if(/^(?:false|f|0)$/i.test(v))return false
    throw Error('INVALID_INPUT: 布尔值必须为 true 或 false')
  }
  if(/^(?:SMALLINT|TINYINT|INTEGER|INT|INT2|INT4|INT8|BIGINT|SERIAL|BIGSERIAL|SMALLSERIAL)\b/.test(t)){
    if(!/^[+-]?\d+$/.test(v)||v.length>80)throw Error('INVALID_INPUT: 整数字段值无效')
    const bits=/^(?:BIGINT|INT8|BIGSERIAL)\b/.test(t)?64:/^(?:SMALLINT|INT2|SMALLSERIAL)\b/.test(t)?16:/^TINYINT\b/.test(t)?8:32
    const unsigned=kind==='sqlserver'&&bits===8,n=BigInt(v),width=BigInt(bits)
    if(n<(unsigned?0n:-(1n<<(width-1n)))||n>(1n<<(unsigned?width:width-1n))-1n)throw Error('INVALID_INPUT: 整数超出字段范围')
    return v
  }
  if(/^(?:NUMBER|DECIMAL|NUMERIC|MONEY|SMALLMONEY|FLOAT|FLOAT4|FLOAT8|REAL|DOUBLE|BINARY_FLOAT|BINARY_DOUBLE)\b/.test(t)){
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v)||v.length>1000)throw Error('INVALID_INPUT: 数字字段值无效')
    return v
  }
  if(/^(?:UUID|UNIQUEIDENTIFIER)\b/.test(t)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw Error('INVALID_INPUT: UUID 格式无效')
  return text
}
