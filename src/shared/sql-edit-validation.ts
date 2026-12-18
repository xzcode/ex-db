/** Validate native MySQL/MariaDB declaration limits without rounding exact numeric text.
 * Server constraints, collations, SQL modes and character sets remain authoritative. */
const invalid=()=>Error('INVALID_INPUT: 值超出字段类型的允许范围')
export function validateSqlEditValue(type:string,text:string):string{
 const value=text.trim()
 const int=/^\s*(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT)\b/i.exec(type)
 if(int){
  if(!/^[+-]?\d+$/.test(value)||value.length>80)throw invalid()
  const bits:Record<string,number>={TINYINT:8,SMALLINT:16,MEDIUMINT:24,INT:32,INTEGER:32,BIGINT:64}
  const width=BigInt(bits[int[1]!.toUpperCase()]!),unsigned=/\b(?:UNSIGNED|ZEROFILL)\b/i.test(type),n=BigInt(value)
  const max=(1n<<(unsigned?width:width-1n))-1n,min=unsigned?0n:-(1n<<(width-1n))
  if(n<min||n>max)throw invalid()
  return value
 }
 const decimal=/^\s*(?:DECIMAL|NUMERIC|FIXED)\s*\(\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/i.exec(type)
 if(decimal){
  const match=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value)
  if(!match||value.length>256)throw invalid()
  const precision=Number(decimal[1]),scale=Number(decimal[2]||0)
  if(!Number.isInteger(precision)||precision<1||precision>65||scale<0||scale>precision)throw invalid()
  const integer=match[2]!.replace(/^0+/,'').length,fraction=(match[3]||'').replace(/0+$/,'').length
  if(integer>precision-scale||fraction>scale||/\b(?:UNSIGNED|ZEROFILL)\b/i.test(type)&&match[1]==='-'&&/[1-9]/.test(value))throw invalid()
  return value
 }
 const char=/^\s*(?:CHAR|VARCHAR)\s*\(\s*(\d+)\s*\)/i.exec(type)
 if(char&&[...text].length>Number(char[1]))throw invalid()
 return text
}
