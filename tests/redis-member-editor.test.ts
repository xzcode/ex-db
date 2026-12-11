import test from 'node:test'
import assert from 'node:assert/strict'
import {redisMemberDefinition} from '../src/shared/redis-design'
import {redisNativeMemberEdit,redisMemberRow,redisStreamFields,editableRedisMember} from '../src/shared/redis-member-editor'
import type {OperationResult,RedisValueType} from '../src/shared/types'

const page=(kind:RedisValueType,rows:Record<string,string>[],rowTruncated:number[]=[]):OperationResult=>({columns:[],rows:[],redisType:kind,length:rows.length,redisBinary:{encoding:'base64',rows,rowTruncated}})
test('B6 native member rows use exact byte originals for hash/list/set/zset edits',()=>{
 const cases=[
  ['hash',{field:'Zg==',value:'AP8='}],
  ['list',{index:'1',value:'AP8='}],
  ['set',{member:'AP8='}],
  ['zset',{member:'AP8=',score:'2.5'}]
 ] as const
 for(const [kind,original]of cases){
  const data=page(kind,[original])
  const row=redisMemberRow(data,0,'hex')
  assert.equal(row.value,'00ff')
  if(kind==='list')assert.equal(row.field,'')
  const edit=redisNativeMemberEdit('fixture',data,kind,'update',{...row,value:'ff00'},'hex',0)
  assert.deepEqual(edit.original,original)
  assert.equal(edit.originalEncoding,'base64')
  assert(redisMemberDefinition(edit).args.includes('/wA='))
  if(kind==='list')assert.equal(edit.expectedLength,1)
 }
})
test('B6 truncated, stale and missing list originals cannot create a member update',()=>{
 const data=page('list',[{index:'0',value:'AA=='}],[0])
 assert.equal(editableRedisMember(data,0),false)
 assert.throws(()=>redisMemberRow(data,0,'hex'),/REDIS_MEMBER_EDITOR/)
 const row={field:'',value:'ff',score:'0'}
 assert.throws(()=>redisNativeMemberEdit('k',data,'list','delete',row,'hex',0),/REDIS_MEMBER_EDITOR/)
 assert.throws(()=>redisNativeMemberEdit('k',data,'list','add',row,'hex',0,'before'),/REDIS_MEMBER_EDITOR/)
 const add=redisNativeMemberEdit('k',data,'list','add',row,'hex',0,'append')
 assert.equal(add.original,undefined)
 assert.throws(()=>redisNativeMemberEdit('k',{...page('list',[{index:'0',value:'AA=='}]),length:undefined},'list','update',row,'hex',0),/REDIS_MEMBER_EDITOR/)
 assert.throws(()=>redisNativeMemberEdit('k',page('set',[{member:'AA=='}]),'hash','update',row,'hex',0),/REDIS_MEMBER_EDITOR/)
})
test('B6 Stream field inspection preserves ordering, duplicate fields and bytes',()=>{
 const data=page('stream',[{id:'1-0',fields:'["Zg==","AA==","Zg==","/w=="]'}])
 assert.deepEqual(redisStreamFields(data,0,'hex'),[{field:'66',value:'00'},{field:'66',value:'ff'}])
 assert.throws(()=>redisStreamFields(data,0,'utf8'),/REDIS_BYTES/)
 const row={field:'',value:'',score:'0'}
 assert.throws(()=>redisNativeMemberEdit('k',data,'stream','update',row,'hex',0),/OBJECT_DESIGN/)
 const deletion=redisNativeMemberEdit('k',data,'stream','delete',row,'hex',0)
 assert.deepEqual(redisMemberDefinition(deletion).args,['1-0','Zg==','AA==','Zg==','/w=='])
})
