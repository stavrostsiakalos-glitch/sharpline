import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import fixturePhase from '../fixture-phase.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js');
const now=Date.parse('2026-12-13T10:00:00Z');
const at=seconds=>new Date(now+seconds*1000).toISOString();
const event={id:1,start_ts:at(3600),status:'pre'};
const row=(book,odds,extra={})=>({book,odds,event_id:1,stage:'pre',sourceStatus:'pre',phase:'Pre-match',
  period:'FT',mtype:'1X2',selection:'HOME',line:null,rawLine:null,kickoff:event.start_ts,
  source_at:at(-10),seen_at:at(-9),ts:at(-10),...extra});
const first=row('CROWN','2.18'),second=row('1XBET',2.24);

function setup(){
  const c={fixturePhase,slText:s=>s,athens:{clock:t=>t.slice(11,19)},bookOn:()=>true,
    incidentsBy:{},movesBy:{},incidentsReadable:true,sourcesFor:e=>[e],eventById:new Map([[event.id,event]]),
    Date:class extends Date{static now(){return c.time;}},time:now,
    setTimeout(fn,delay){return c.timer={fn,delay}},clearTimeout(){c.timer=null}};
  vm.runInNewContext([read('alerts.js'),app.slice(app.indexOf('const BOOKS ='),app.indexOf('const MKT =')),
    app.match(/const quoteFreshMs=.*;/)[0],read('match-desk.js'),'Object.assign(this,{desk,contract})'].join('\n'),c);
  return c;
}
const c=setup();
function picks(rows,{events=[event],incidents={},moves={},enabled=()=>true,time=now}={}){
  return [...c.bestDeskQuotes(rows,c.contract(rows[0]),{sources:events,incidents,moves,enabled,now:time}).best];
}

test('only the selected period, side, normalized line and source group compete, including ties',()=>{
  const handicap={mtype:'HDP',selection:'AWAY',line:1.5,rawLine:-1.5};
  const a={...first,...handicap}, b={...second,...handicap,event_id:2,rawLine:1.5,odds:'2.18'};
  const others=[{line:-1.5},{period:'1H'},{selection:'HOME'},{event_id:3},{mtype:'TOT'}]
    .map(change=>row('SBOBET',3,{...handicap,...change}));
  assert.deepEqual(picks([a,b,...others]),[]);
  assert.deepEqual(picks([a,b,...others],{events:[event,{...event,id:2}]}),[a,b]);
});

test('aliases use one latest price per book and cannot form a comparison on their own',()=>{
  const older=row('BET365_5D',3), newer=row('BET365_MOVI',1.8,{source_at:at(-5),seen_at:at(-5)});
  assert.deepEqual(picks([older,newer]),[]);
  assert.deepEqual(picks([older,first,newer]),[first]);
  assert.deepEqual(picks([first,older,{...newer,source_at:older.source_at,seen_at:older.seen_at}]),[]);
  assert.deepEqual(picks([row('PINNACLE',2),row('PINNACLE_PL',3)]),[]);
  assert.deepEqual(picks([first,row('PL_CROWN',3)]),[]);
  assert.deepEqual(picks([first,row('OL_UNKNOWN',3)]),[]);
  const local=row('PL_LOCAL',2.4);
  assert.deepEqual(picks([first,local]),[local]);
});

test('trial, disabled, stale, future, malformed and phase-ambiguous prices are never compared',()=>{
  for(const change of [{book:'PINNACLE_OL'},{source_at:at(-91)},{seen_at:at(-91)},{source_at:at(6)},
    {seen_at:at(6)},{seen_at:null},{seen_at:'bad'},{stage:null},{sourceStatus:'closed'},{line:NaN},
    {odds:1},{odds:'bad'},{odds:Infinity},{odds:1000}]){
    assert.deepEqual(picks([first,{...second,...change}]),[],JSON.stringify(change));
  }
  assert.deepEqual(picks([first,second],{enabled:book=>book==='CROWN'}),[]);
  assert.deepEqual(picks([first,second],{events:[event,{...event,id:2,status:'live',updated_at:at(0)}]}),[]);
  assert.deepEqual(picks([first,second],{events:[{...event,status:'ended'}]}),[]);
  assert.deepEqual(picks([first,{...second,source_at:null}]),[{...second,source_at:null}]);
});

test('suspension applies to the provider line and only a fresh post-reopen observation qualifies',()=>{
  const a={...first,mtype:'HDP',selection:'AWAY',line:1.5,rawLine:-1.5,odds:2.5};
  const b={...a,book:'1XBET',rawLine:1.5,odds:2.2};
  const suspended={...a,kind:'suspended',id:10,line:-1.5,ts:at(-20)};
  const compare=(...items)=>picks([a,b],{incidents:{1:items}});
  assert.deepEqual(compare(suspended),[]);
  assert.deepEqual(compare({...suspended,kind:'closed'}),[]);
  assert.deepEqual(compare({...suspended,line:1.5}),[a]);
  assert.deepEqual(compare(suspended,{...suspended,kind:'reopened',id:11,ts:at(-5)}),[]);
  assert.deepEqual(compare({...suspended,kind:'reopened',id:11,ts:at(-12)},suspended),[a]);
  // The desk can lag one board update behind a line change.
  const move={...a,line_from:-1.5,line_to:-1,ts:at(-4)};
  assert.deepEqual(picks([a,b],{moves:{1:[move]}}),[]);
  assert.deepEqual(picks([a,b],{moves:{1:[{...move,selection:'HOME'}]}}),[a]);
});

test('live prices require active fixture status and expire with its last heartbeat',()=>{
  const live=r=>({...r,stage:'live',sourceStatus:'live',phase:'Live'});
  const rows=[live(first),live(second)],events=[{...event,status:'live',start_ts:at(-1800),updated_at:at(-890)}];
  assert.deepEqual(picks(rows),[]);
  assert.deepEqual(picks(rows,{events}),[rows[1]]);
  assert.deepEqual(picks(rows,{events,time:now+10000}),[]);
});

test('the open table updates on filter and incident changes and expires locally at freshness or kickoff',()=>{
  const ctx=setup(), badges=[{isConnected:true},{isConnected:true}];
  const desk=ctx.desk;
  desk.key=ctx.contract(first);
  desk.id=event.id;
  ctx.watchDeskQuotes({querySelectorAll:()=>badges},[first,second]);
  assert.deepEqual(badges.map(b=>b.hidden),[true,false]);
  assert.match(badges[1].title,/09:59:50/);
  assert.equal(ctx.timer.delay,80000);
  ctx.bookOn=book=>book!=='CROWN';
  desk.updateBest();
  assert.equal(badges[1].hidden,true);
  ctx.bookOn=()=>true;
  ctx.incidentsReadable=false;
  desk.updateBest();
  assert.equal(badges[1].hidden,true);
  ctx.incidentsReadable=true;
  ctx.eventById.set(event.id,{...event,start_ts:at(25)});
  desk.updateBest();
  assert.equal(ctx.timer.delay,25000);
  ctx.time+=ctx.timer.delay;
  ctx.timer.fn();
  assert.equal(badges[1].hidden,true);
  assert.equal(ctx.timer,null);
});

test('a flagged player price cannot be promoted as the best quote',()=>{
  const local=setup(),suspect=row('PINNACLE_PL',10.17);
  local.sideIntegrity={suspectQuote:r=>r===suspect};
  const quotes=[suspect,first,second];
  const result=local.bestDeskQuotes(quotes,local.contract(first),{sources:[event],incidents:{},moves:{},enabled:()=>true,now});
  assert.deepEqual([...result.best],[second]);
  assert.equal(quotes.length,3);
});
