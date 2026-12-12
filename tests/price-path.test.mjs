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

const {level,follow,signed}=pricePaths;
const now=Date.parse(a.ts)+300000;
const fixture={id:r.event,status:'pre',start_ts:new Date(now+600000).toISOString()};
const context={now,ttl:180000};
const q={event_id:r.event,book:r.book,period:r.period,stage:r.stage,mtype:r.market,selection:r.side,line:null,odds:2,
 ts:new Date(now-30000).toISOString(),seen_at:new Date(now-5000).toISOString()};
const path=measure(a,{...r,first:2.1},normal);
function view(patch={},options={},event=fixture){return follow(path,r,a,{...q,...patch},event,{...context,...options})}
test('A new price after a signal updates the same-book total and removes a reversed red badge',()=>{
 const p=view();
 assert.equal(p.recovery,83);
 assert.equal(p.previous,1.5);
 assert.equal(p.signal,1.5);
 assert.equal(signed(p.total),'-4.8%');
 assert.equal(level(p.total),0);
 assert.equal(level(path.total),20);
 assert.equal(path.end,1.5);
 assert.equal(view({odds:1.98}).recovery,80);
 assert.equal(view({odds:1.979}).recovery,0);
 assert.equal(view({odds:2.3}).recovery,100);
 assert.equal(view({odds:1.7}).recovery,0);
 assert.equal(level(view({odds:1.7}).total),15);
 assert.equal(level(view({odds:1.68}).total),20);
});
test('Use the unrounded total, never the latest isolated step or a different bookmaker',()=>{
 assert.equal(level(-14.999),0);
 assert.equal(level(-15),15);
 assert.equal(level(-19.999),15);
 assert.equal(level(-20),20);
 assert.equal(level(20),0);
 assert.equal(level(NaN),0);
 assert.equal(signed(-19.999),'-19.99%');
 assert.equal(level(measure({...a,of:1.54},{...r,first:2,previous:1.54},normal).total),20);
 assert.equal(level(measure({...a,of:2.3},{...r,first:1.6,previous:2.3},normal).total),0);
});
test('Never infer a recovery from a stale or suspended quote, a replaced fixture, or a different market',()=>{
 for(const patch of [{stage:'live'},{book:'other'},{line:0},{selection:'AWAY'},{period:'1H'},{mtype:'TOT'},
  {event_id:0},{odds:1},{seen_at:'bad'},{source_at:new Date(now-180001).toISOString()},
  {ts:new Date(Date.parse(a.ts)-5000).toISOString()},{ts:a.ts},{ts:new Date(now+300000).toISOString()}]){
  assert.equal(view(patch),path);
 }
 for(const event of [{id:12},{status:'live'},{start_ts:new Date(now).toISOString()}]){
  assert.equal(view({},{},{...fixture,...event}),path);
 }
 assert.equal(view({},{states:[{...q,kind:'suspended'}]}),path);
 assert.equal(view({},{states:[{...q,kind:'suspended',line:0}]}).recovery,83);
 assert.equal(follow(path,r,{...a,fixtureSnapshot:{home:'Other'}},q,fixture,context),path);
});
test('A lower observation after the original signal sets the low, while other lines and periods stay separate',()=>{
 const move={...q,ts:new Date(now-75000).toISOString(),baseline_stage:'pre',line_from:null,line_to:null,odds_to:1.1};
 assert.equal(view({odds:1.9},{changes:[move]}).recovery,80);
 for(const patch of [{line_from:.5},{period:'1H'},{book:'OTHER'},{baseline_stage:'live'},{ts:a.ts}]){
  assert.equal(view({odds:1.9},{changes:[{...move,...patch}]}).recovery,0);
 }
});

import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('The actual row renderer replaces the old badge, keeps other tags and freezes the log',()=>{
 const js=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
 const app=js('app.js');
 const row=app.slice(app.indexOf('function alertLine('),app.indexOf('function monitorNotice('));
 const env={document:{addEventListener(){},getElementById(){return null}},setInterval(){},setTimeout(){},
  slText:s=>s,escapeText:s=>s,num:n=>Number(n).toFixed(2),bookName:x=>x,bookColor:()=>'',shownTime:()=>'',
  scoreAtMove:()=>'',marketText:()=>'1X2',miniTrend:()=>'',movementName:()=>'odds',archiveStamp:()=>'time',
  archivedSignal:()=>false,slAgo:' ago',slEnglish:true,timeago:()=>'10',clockTime:()=>'time',
  eventById:new Map(),leadMove(){},bookmakerIdentity:x=>x};
 vm.runInNewContext(js('price-path.js')+
  '\n'+row+'\n'+js('price-cards.js')+'\npricePaths.get=(_a,_now,frozen)=>frozen?original:current;',env);
 const alert={...a,pct:-23.5,patterns:['large-drop','multi-book'],books:['CROWN','M8BET'],evidence:[],largestDrop:{book:'M8BET'}};
 env.current=view();env.original=path;
 const live=env.alertLine(alert,true,fixture);
 assert.match(live,/Διόρθωση 83%/);
 assert.doesNotMatch(live,/Πτώση ≥/);
 assert.match(live,/2 στοιχηματικές/);
 const saved=env.alertLine(alert,false,fixture);
 assert.match(saved,/drop-20/);
 assert.doesNotMatch(saved,/Διόρθωση|drop-15/);
 env.current=view({odds:1.75});
 assert.match(env.alertLine({...alert,patterns:[]},true,fixture),/drop-15/);
 env.current=view({odds:1.66});
 assert.match(env.alertLine({...alert,patterns:[]},true,fixture),/drop-20/);
});
