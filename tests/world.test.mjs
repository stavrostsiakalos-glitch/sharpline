import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeBoard,moviUrl} from '../supabase/functions/poll-moviodds/normalize.ts';
import scope from '../league-scope.js';
const now=Date.now(),server_time=new Date(now).toISOString();
function match(sport,group_id,line,sides){
 return {id:'47',sport,home:'River',away:'Blue',league:'Cup',in_play:false,kickoff_utc:new Date(now+10*86400000).toISOString(),
 quotes:sides.map(side=>({group_id,line,side,fixture_id:'47',ts:server_time,odds_dec:1.75}))};
}
const run=m=>normalizeBoard({server_time,match_count:1,matches:[m]},now)[0];
test('All leagues, including future fixtures with no available market',()=>{
 assert.equal(moviUrl,'https://moviodds.com/odds?sport=all');
 const m=match('boxing','',null,[]);
 assert.equal(run(m).readings.length,0);
 assert.equal(run({...m,virtual:true}),undefined);
 assert.equal(run({...m,sport:'new_sport'}).sport,'new_sport');
});
test('Reject incomplete books, mixed lines, suspended prices and duplicate selections',()=>{
 const m=match('handball','780000','Result',['River','Tie','Blue']);
 assert.deepEqual(run(m).readings.map(o=>o.selection),['HOME','DRAW','AWAY']);
 for(const patch of [{line:'Line (Incl. Tie)'},{suspended:true},{phase:'inplay'},{period:'1H'},{side:'Blue'}]){
  assert.equal(run({...m,quotes:m.quotes.map((q,i)=>i===1?{...q,...patch}:q)}).readings.length,0);
 }
});
test('Full game winners remain distinct from spread or partial period quotes',()=>{
 for(const [s,k,l] of [['volleyball','910000','Winner'],['ice_hockey','972','To Win'],['mma','162148','To Win'],['badminton','940002','To Win']]){
  const m=match(s,k,l,['River','Blue']);
  assert.equal(run(m).readings.length,2);
  assert.equal(run({...m,in_play:true}).readings.length,0);
 }
 const m=match('soccer','40',null,['River','Draw','Blue']);
 assert.equal(run({...m,quotes:m.quotes.map(q=>({...q,label:q.side}))}).readings.length,3);
});
test('Worldwide tiers use competition labels and preserve unknown leagues',()=>{
 const accepts=(league,mode='lower',sport='futbol')=>scope.matches({sport,league,home:'Serie B'},mode);
 for(const l of ['Chile Primera B','Spain Tercera Group 14','Japan J3-League','Argentina Nacional B','Germany Bundesliga II','England League 2','Türkiye 3.Lig Group 1','Greece Gamma Ethniki','Belgium First Division B','Italy Serie D','Poland I Liga'])assert.ok(accepts(l),l);
 for(const l of ['Colombia Primera A','Ecuador LigaPro Serie A','Belgium First Division A','Japan J-League','Mystery']){assert.ok(!accepts(l));assert.ok(accepts(l,'broad'));assert.ok(accepts(l,''));}
 assert.ok(accepts('M15 Lima','lower','tennis'));
 assert.ok(accepts('TT Elite Series','lower','table_tennis'));
 assert.ok(accepts('Germany Pro B','lower','basket'));
 assert.ok(accepts('Croatia U19 League','youth'));
 assert.ok(!accepts('England Premier League','broad'));
 assert.ok(scope.search({league:'Ecuador LigaPro Serie A'},'colombia | ecuador | chile'));
});
import athens from '../athens.js';
test('Athens kickoff observes DST and day changes regardless of device zone',()=>{
 const t='2026-12-12T08:00:00Z';
 assert.equal(athens.kickoff(t,Date.parse('2026-12-12T07:26:00Z')),'10:00 · σε 34′');
 assert.equal(athens.clock(t),'10:00:00');
 assert.equal(athens.hhmm('2026-07-12T08:00:00Z'),'11:00');
 assert.equal(athens.kickoff('2026-12-12T22:15:00Z',Date.parse('2026-12-12T21:41:00Z'),'in'),'13/12 00:15 · in 34′');
 assert.equal(athens.hhmm('2026-03-29T01:00:00Z'),'04:00');
});
test('Lower divisions in volleyball, handball and ice hockey use sport-specific rules',()=>{
 for(const [sport,league] of [['volleyball','Austria 2.Bundesliga Women'],['handball','France Proligue'],['ice_hockey','AHL'],['rugby_union','Champ Rugby']]){
  assert.ok(scope.matches({sport,league},'lower'));
 }
 assert.ok(!scope.matches({sport:'ice_hockey',league:'NHL'},'broad'));
 assert.ok(!scope.matches({sport:'volleyball',league:'Greece A1'},'lower'));
});
