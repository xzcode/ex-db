import test from 'node:test'
import assert from 'node:assert/strict'
import {appendAndFilterRule,compileMysqlFilter,compileMongoFilter,newBrowseFilter,type FilterRule,type BrowseFilter} from '../src/shared/browse-filter'
import {normalizeGridLayout,visibleGridColumns,moveGridColumn} from '../src/shared/grid-layout'
import {changeColumnSort} from '../src/shared/column-actions'
const rule=(field:string,value:string):FilterRule=>({field,value,type:'String',operator:'eq'})
test('range filters preserve typed endpoints and exact BIGINT / BSON values',()=>{
 const input:BrowseFilter={...newBrowseFilter(),groups:[{join:'and',rules:[{field:'id',type:'Decimal128',operator:'between',value:'["9007199254740993","9007199254740994"]'}]}]}
 const sql=compileMysqlFilter('app','t',input)
 assert.match(sql.sql,/BETWEEN CAST\(\? AS DECIMAL\(65,30\)\) AND CAST\(\? AS DECIMAL\(65,30\)\)/)
 assert.deepEqual(sql.parameters,['9007199254740993','9007199254740994'])
 const mongo:BrowseFilter={...input,groups:[{join:'and',rules:[{...input.groups[0]!.rules[0]!,type:'Long'}]}]}
 assert.deepEqual(JSON.parse(compileMongoFilter(mongo).filter),{id:{$gte:{$numberLong:'9007199254740993'},$lte:{$numberLong:'9007199254740994'}}})
 mongo.groups[0]!.rules[0]!.operator='notBetween'
 assert.deepEqual(JSON.parse(compileMongoFilter(mongo).filter),{$or:[{id:{$lt:{$numberLong:'9007199254740993'}}},{id:{$gt:{$numberLong:'9007199254740994'}}}]})
 input.groups[0]!.rules[0]!.value='["1"]'
 assert.throws(()=>compileMysqlFilter('app','t',input),/INVALID_FILTER/)
})
test('adding a cell filter conjoins the entire existing OR expression and preserves disabled groups and sort',()=>{
 const previous:BrowseFilter={...newBrowseFilter(),join:'or',groups:[{join:'and',rules:[rule('a','1')]},{join:'and',enabled:false,rules:[rule('unused','x')]},{join:'and',rules:[rule('b','2')],joinNext:'and'},{join:'and',rules:[rule('c','3')]}],sort:[{field:'a',direction:-1}]}
 const next=appendAndFilterRule(previous,rule('d','4'))
 assert.equal(previous.groups.length,4)
 assert.equal(next.groups.length,6)
 assert.deepEqual(next.sort,previous.sort)
 assert.deepEqual(compileMysqlFilter('app','t',next).parameters,['1','4','2','3','4'])
 assert.deepEqual(JSON.parse(compileMongoFilter(next).filter),{$or:[{$and:[{a:{$eq:'1'}},{d:{$eq:'4'}}]},{$and:[{b:{$eq:'2'}},{c:{$eq:'3'}},{d:{$eq:'4'}}]}]})
})
test('grid presentation is persisted, clamped and can reorder without silently changing pinning',()=>{
 const layout=normalizeGridLayout({order:['id','b','a'],pinned:['id'],rowHeight:1000,showTypes:true,showComments:false},['id','a','b'])
 assert.equal(layout.rowHeight,96)
 assert.equal(layout.showTypes,true)
 assert.equal(layout.showComments,false)
 assert.deepEqual(visibleGridColumns(moveGridColumn(layout,'a','b')),['id','a','b'])
 assert.deepEqual(moveGridColumn(layout,'a','id'),layout)
 assert.deepEqual(changeColumnSort([{field:'a',direction:1},{field:'b',direction:-1}],'a','remove'),[{field:'b',direction:-1}])
})
