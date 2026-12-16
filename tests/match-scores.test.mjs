import test from 'node:test';
import assert from 'node:assert/strict';
import {liveRows,group,finals,recent} from '../match-scores.js';
import {finalPoints} from '../statistics.js';
const now=Date.now(),iso=(delta=0)=>new Date(now+delta).toISOString();
const base={origin:'board',s:'futbol',h:'One',a:'Two',l:'Cup',c:[10,'pre','1H','1X2','HOME',null],
 kickoffAt:iso(-3600000),sentAt:iso(-3700000),linked:true};
const e={id:10,sport:base.s,league:base.l,home:base.h,away:base.a,ext_key:'is:100',start_ts:base.kickoffAt,status:'live'};
const game=(entries,picks=[],more=new Map())=>liveRows(entries,e=>[e],group(picks),e=>e.status==='live',new Map(),now,more);
const score={score_home:0,score_away:0,score_as_of:iso(-5000)};
test('Accept 0–0 and show the latest score. Do not use future or conflicting simultaneous data',()=>{
 assert.deepEqual(recent([score],now).points,[0,0]);
 assert.equal(recent([{...score,score_as_of:iso(-181000)}],now).old,true);
 assert.equal(recent([score,{...score,score_home:1}],now).points,undefined);
 assert.equal(recent([{...score,score_as_of:iso(1000)}],now).points,undefined);
 assert.equal(recent([{...score,score_home:null}],now).points,undefined);
 assert.equal(recent([{...score,score_home:-1}],now).points,undefined);
});
test('Only standalone live peers with verified league, participants and kickoff merge',()=>{
 const first={...e,home:'Gamba.O',away:'Kashiwa Reysol',league:'Jap1'};
 const second={...e,...score,id:20,home:'Gamba Osaka',away:'Kashiwa Reysol',league:'Japan J-League',ext_key:'movi:234'};
 const merged=game([first,second]);
 assert.equal(merged.length,1);assert.deepEqual(merged[0].points,[0,0]);
 for(const patch of [{ext_key:'is:39'},{league:'Other'},{start_ts:iso(-3599000)},{away:'Kashiwa Reysol U20'}])
  assert.equal(game([first,{...second,...patch}]).length,2);
 assert.equal(game([first,second,{...second,id:30}]).length,3);
 assert.equal(game([{...first,status:'ended'}]).length,0);
});
test('Use live source text only on current kickoff and sport. Never manufacture a final from sets',()=>{
 const t={...e,sport:'tennis'},r={event_id:e.id,sport:'tennis',kickoff:e.start_ts,score_text:'6-4,2-3',score_at:iso(-200000)};
 const read=x=>game([t],[],new Map([[10,x]]))[0];
 assert.equal(read(r).raw,'6-4,2-3');assert.equal(read(r).old,true);assert.equal(read(r).points,undefined);
 for(const patch of [{sport:'basket'},{kickoff:iso()},{score_at:iso(-901000)},{score_at:iso(100)},{score_text:null}])
  assert.equal(read({...r,...patch}).raw,undefined);
 assert.equal(finalPoints({s:'tennis',r:{score:r.score_text}}),null);
});
test('Full-time result is independent of the first-half market, conflicts and legacy data are excluded',()=>{
 const x={...base,r:{score:'2-1',periods:[{name:'1st Half',score:'0-0'}]}};
 x.points=finalPoints(x);assert.deepEqual(x.points,[2,1]);
 assert.equal(finalPoints({...x,r:{score:'1-0',status:'suspended'}}),null);
 assert.deepEqual(finals(group([x,x]))[0].points,[2,1]);
 assert.equal(finals(group([x,{...x,r:{score:'3-4'}}])).length,0);
 assert.equal(finals(group([base,{...x,origin:'legacy'},{...x,linked:false}])).length,0);
 assert.equal(game([e],[base,x,{...x,origin:'legacy'}])[0].picks.length,1);
});
