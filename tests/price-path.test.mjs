import test from 'node:test';
import assert from 'node:assert/strict';
import pricePaths from '../price-path.js';
const {key,measure}=pricePaths;
const a={sourceId:1117318,rawId:9273,stage:'pre',type:'logged',book:'CROWN',period:'FT',mtype:'1X2',selection:'HOME',line:null,of:1.96,ot:1.5,ts:'2026-12-12T08:34:38.940Z'};
const r={event:1117318,stage:'pre',book:'CROWN',market:'1X2',period:'FT',side:'HOME',line:null,first:1.96,previous:1.55,end:1.5,firstAt:'2026-12-11T13:43:42.954Z'};
const normal=(_b,_m,_s,line)=>line;
test('First observed to signal and previous quote to signal are distinct',()=>{
 const path=measure(a,r,normal);
 assert.equal(key(a),-9273);
 assert.equal(path.total.toFixed(1),'-23.5');
 assert.equal(path.step.toFixed(1),'-3.2');
 assert.ok(path.middle);
 const raw={...a,type:'price',of:1.96,rawId:438192};
 assert.equal(key(raw),438192);
 const example=measure(raw,{...r,first:2.5,previous:1.96},normal);
 assert.equal(example.total.toFixed(1),'-40.0');
 assert.equal(example.step.toFixed(1),'-23.5');
 assert.equal(measure(raw,{...r,first:1.55},normal).middle,false);
 assert.equal(measure(raw,{...r,previous:null},normal).step,null);
 assert.ok(measure(raw,{...r,first:1.44},normal).total>0);
});
test('Reject another team, stage, period, line, side, market, provider or future price',()=>{
 for(const patch of [{stage:'live'},{period:'1H'},{book:'SBOBET'},{event:1117319},{line:0},{side:'AWAY'},
 {market:'TOT'},{end:1.54},{firstAt:a.ts},{firstAt:'2026-12-12T09:00:00Z'},{firstAt:'bad'},{first:0}]){
  assert.equal(measure(a,{...r,...patch},normal),null);
 }
 for(const change of [{lineChanged:true},{incident:true},{type:'reversal'},{type:'synchronized'},{rawId:0},{stage:'unknown'},{ot:2.0}]){
  assert.equal(key({...a,...change}),null);
 }
 assert.equal(key({...a,of:'10.00',ot:'9.00'}),-9273);
});
test('Validate the exact handicap on the correct side',()=>{
 const away={...a,mtype:'HDP',selection:'AWAY',line:.25},row={...r,market:'HDP',side:'AWAY',line:-.25};
 assert.equal(measure(away,row,normal),null);
 assert.ok(measure(away,row,(_b,_m,_s,line)=>-line));
});
