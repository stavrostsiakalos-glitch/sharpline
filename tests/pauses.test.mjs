import test from 'node:test';
import assert from 'node:assert/strict';
import cycles from '../pauses.js';
const a={event_id:1,stage:'pre',start_ts:'2026-12-12T06:00Z',started:'2026-12-12T05:23:50Z',ended:'2026-12-12T05:25:24Z'};
test('A missing period is never labelled as full match on a closed market',()=>{
 for(const period of ['UNSPECIFIED',null,undefined,''])assert.equal(cycles.market({period,mtype:'TOT',line:2.5}),'Σύνολο 2.5');
 assert.equal(cycles.market({period:'FT',mtype:'1X2'}),'Αγώνας · 1X2');
 assert.equal(cycles.market({period:'1H',mtype:'1X2'}),'1ο ημ. · 1X2');
});
test('observed duration from source timestamps, including across midnight',()=>{
 assert.equal(cycles.status(a,0),'Κλειστή για 1′ 34″ → Άνοιξε ξανά');
 assert.equal(cycles.elapsed('2026-12-11T23:50Z',Date.parse('2026-12-12T00:07Z')),'17′');
});
test('stale or post-kickoff prematch snapshot never keeps counting',()=>{
 const x={...a,ended:null,seen:a.started,is_active:true};
 assert.equal(cycles.state(x,Date.parse(a.ended)),'active');
 assert.equal(cycles.state(x,Date.parse(a.started)+241000),'unknown');
 assert.equal(cycles.state({...x,seen:a.start_ts},Date.parse(a.start_ts)),'unknown');
});
test('one match can have many independently suspended markets',()=>{
 assert.equal(cycles.group([a]).length,1);
 assert.equal(cycles.group([a,{...a,book:'SBOBET'}])[0].length,2);
 assert.equal(cycles.group([a,{...a,event_id:2}]).length,2);
});

const contract={event_id:72,book:'EXAMPLE',stage:'pre',period:'1H',mtype:'HDP',line:-.25,archive_fixture_id:100};
const close={...contract,id:432,ts:'2026-12-13T23:50:05Z',suspended_at:'2026-12-13T23:50:05Z',
 source_at:'2026-12-13T23:50:00Z',kind:'suspended'};
const open={...contract,id:632,ts:'2026-12-14T00:20:11Z',suspended_at:close.ts,
 source_at:'2026-12-14T00:20:00Z',kind:'reopened',prices:{HOME:1.65,AWAY:2.02}};
const fixture={home:'A',away:'B',league:'Test'};
const row=cycles.reopening(open,[close],fixture);
const move={...contract,baseline_stage:'pre',line_from:-.25,line_to:-.25,selection:'HOME',
 odds_from:1.95,odds_to:1.65,observed_at:open.ts,quote_at:open.source_at,baseline_at:'2026-12-13T23:49:03Z'};
test('market return uses exact closing and reopening times across midnight, not observation lag',()=>{
 assert.equal(row.observedOnly,false);
 assert.equal(cycles.duration(row,0),30*60000);
 assert.equal(cycles.state(row,0),'reopened');
 assert.equal(row.home,'A');
 assert.deepEqual(row.prices,open.prices);
 assert.equal(cycles.reopening(close,[close],fixture),null);
 assert.equal(cycles.reopening({...open,ts:close.ts},[close],fixture),null);
});
test('unpaired explicit reopen uses observation times only, never a mismatched contract',()=>{
 for(const mismatch of [{line:.25},{line:null},{stage:'live'},{event_id:73},{book:'SECOND'},
  {period:'FT'},{mtype:'TOT'},{archive_fixture_id:101},{kind:'reopened'},{suspended_at:'2026-12-13T23:48:00Z'}]){
  const r=cycles.reopening(open,[{...close,...mismatch}],fixture);
  assert.equal(r.observedOnly,true);
  assert.equal(r.started,close.ts);
  assert.equal(r.ended,open.ts);
  assert.deepEqual(cycles.evidence(r,[move]),{quotes:[],shifts:[]});
 }
});
test('unknown duration never grows, stale status never qualifies for length filters',()=>{
 const active={...a,ended:null,seen:a.started,is_active:true};
 assert.equal(cycles.duration(active,Date.parse(a.ended)),94000);
 assert.ok(Number.isNaN(cycles.duration(active,Date.parse(a.started)+241000)));
});
test('before and reopening prices need a verified exact same selection, line, episode and phase',()=>{
 assert.deepEqual(cycles.evidence(row,[move]),{quotes:[move],shifts:[]});
 for(const mismatch of [{line_from:.25},{line_to:null},{event_id:71},{period:'FT'},{stage:'live'},
  {baseline_stage:'live'},{book:'SECOND'},{selection:'AWAY'},{mtype:'TOT'},{archive_fixture_id:101},
  {odds_to:1.62},{odds_from:1},{quote_at:open.ts},{baseline_at:open.ts},{observed_at:close.ts},
  {baseline_at:'2026-12-13T22:00:00Z'}]){
  assert.deepEqual(cycles.evidence(row,[{...move,...mismatch}]),{quotes:[],shifts:[]});
 }
 assert.deepEqual(cycles.evidence({...row,movement:{old:2.1,new:1.8}},[]),{quotes:[],shifts:[]});
 assert.deepEqual(cycles.evidence(row,[move,{...move,odds_from:2}]),{quotes:[],shifts:[]});
});
test('AH and totals line switches are independent from same-line price comparisons',()=>{
 for(const [mtype,selection] of [['HDP','HOME'],['TOT','OVER']]){
  const r={...row,mtype,line:2};
  const shift={...move,mtype,selection,line_from:2,line_to:2.5,observed_at:'2026-12-14T00:01:07Z'};
  assert.deepEqual(cycles.evidence(r,[shift]),{quotes:[],shifts:[shift]});
  assert.deepEqual(cycles.evidence(r,[{...shift,observed_at:'2026-12-14T00:21:40Z'}]),{quotes:[],shifts:[]});
  assert.deepEqual(cycles.evidence(r,[{...shift,observed_at:move.baseline_at}]),{quotes:[],shifts:[]});
 }
});
test('1X2 uses null lines and compares only sides with an explicit reopening quote',()=>{
 const r={...row,mtype:'1X2',line:null,prices:{DRAW:3.0}};
 const draw={...move,mtype:'1X2',line_to:null,line_from:null,selection:'DRAW',odds_to:3};
 assert.deepEqual(cycles.evidence(r,[draw,{...draw,selection:'HOME'}]),{quotes:[draw],shifts:[]});
});
