import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const item=(id,pct,extra={})=>({id,alerts:[{of:3,ot:3+3*pct/100,pct,...extra}]});
const ids=list=>Array.from(list,e=>e.id);
function setup(list,storage=new Map()){
 const inputs={};
 const el=id=>inputs[id]??={dataset:{},append(){}};
 const env={document:{getElementById:el,querySelector:()=>null,createElement:()=>({})},
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},moveMode:'drops',sportFilter:'futbol',
  filter:'pre',transientMatch:null,searchText:'',F:{minDrop:15},nextHourActive:()=>true,pinnedMatch:e=>!!e.pin,
  visible:()=>list.filter(e=>!e.hidden),boardAlerts:e=>e.alerts,syncBoardControls(){},renderDetail(){},
  slText:t=>t,renderRows:()=>env.listPage(env.visible()),
  pricePaths:{get:a=>a.path,suddenCards:xs=>({matches:xs.filter(x=>x.fast),waiting:0,failed:0})}};
 env.sportScope=()=>env.sportFilter;
 vm.runInNewContext(read('global-drops.js')+'\n'+read('sudden-filter.js'),env);
 const order=el('drop-order');
 return {env,order,toggle:el('sudden-only'),sort(){order.value='largest';order.onchange();return env.renderRows()}};
}
test('Rank the filtered set before the global page boundary and preserve all results',()=>{
 const list=Array.from({length:105},(_,i)=>item(i,i===104?-49:-15));
 list[100].hidden=true;
 const {env,sort,order}=setup(list);
 assert.equal(order.value,'recent');
 const first=sort();
 assert.equal(first[0].id,104);assert.equal(first.length,90);
 vm.runInNewContext('dropLimit=180',env);
 assert.deepEqual(ids(env.renderRows()),[104,...list.slice(0,104).filter(x=>!x.hidden).map(x=>x.id)]);
 order.value='recent';order.onchange();
 assert.deepEqual(ids(env.renderRows()),ids(list.filter(x=>!x.hidden)));
 assert.equal(env.F.minDrop,15);
});
test('Use the displayed lead including its opening, recovery, pins, ties and unpriced rows',()=>{
 const list=[item(1,-16),item(2,-35,{path:{total:-3}}),item(3,-15,{path:{total:-40}}),item(4,-16),{id:5,alerts:[]},item(6,-60,{lineChanged:true}),item(7,-17)];
 list[6].pin=true;list[0].alerts.push(item(9,-50).alerts[0]);
 const {env,sort}=setup(list);
 vm.runInNewContext('worldwide=false',env);
 const res=sort();
 assert.deepEqual(ids(res),[7,3,1,4,2,5,6]);assert.deepEqual(ids(list),[1,2,3,4,5,6,7]);
 env.moveMode='patterns';env.syncBoardControls();assert.deepEqual(ids(env.renderRows()),ids(list));
});
test('Keep the order per sport across reloads while Sudden and Next hour remain independent',()=>{
 const list=[item(1,-19),item(2,-25),item(3,-35),item(4,-48)];
 list[3].hidden=true;list[0].fast=list[1].fast=true;
 const store=new Map(),t=setup(list,store);assert.deepEqual(ids(t.sort()),[3,2,1]);
 t.toggle.checked=true;t.toggle.onchange();assert.deepEqual(ids(t.env.renderRows()),[2,1]);
 t.env.sportFilter='basket';t.env.syncBoardControls();assert.equal(t.order.value,'recent');
 const r=setup(list,store);assert.equal(r.order.value,'largest');assert.deepEqual(ids(r.env.renderRows()),[2,1]);
 r.env.pricePaths.suddenCards=()=>({matches:[],waiting:2,failed:1});
 r.toggle.checked=false;r.toggle.onchange();assert.deepEqual(ids(r.env.renderRows()),[3,2,1]);
});
