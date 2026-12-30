import {test} from 'node:test'
import assert from 'node:assert/strict'
import {popupPlacement} from '../src/shared/popup-placement'
const anchor={left:200,right:250,top:100,bottom:130},popup={width:216,height:180},view={width:1000,height:800}
test('B22 popup logical start/end placement follows direction',()=>{
 assert.deepEqual(popupPlacement(anchor,popup,view),{left:200,top:135})
 assert.deepEqual(popupPlacement(anchor,popup,view,'start',true),{left:34,top:135})
 assert.deepEqual(popupPlacement(anchor,popup,view,'end',false),{left:34,top:135})
 assert.deepEqual(popupPlacement(anchor,popup,view,'end',true),{left:200,top:135})
})
test('B22 popup flips above bottom-edge anchors and clamps both axes',()=>{
 assert.deepEqual(popupPlacement({left:970,right:1000,top:750,bottom:785},popup,view),{left:776,top:565})
 const narrow=popupPlacement({left:20,right:30,top:50,bottom:70},{width:180,height:170},{width:200,height:200})
 assert(narrow.left>=8&&narrow.top>=8&&narrow.left+180<=192&&narrow.top+170<=192)
})
