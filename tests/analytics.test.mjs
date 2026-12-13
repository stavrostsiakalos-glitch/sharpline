import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import analytics from '../analytics.js';
import stats from '../statistics.js';

const c={stage:'pre',event_id:8,book:'CROWN',period:'1H',mtype:'HDP',selection:'AWAY',line:.25};
const ts=i=>new Date(Date.UTC(2026,11,12,10,i)).toISOString();
const tick=(i,vals={})=>({...c,ts:ts(i),odds:2-i*.01,id:i,...vals});
const event=(i,kind,vals={})=>({...c,ts:ts(i),kind,id:i,...vals});
test('Stable prices use read time, schedule only is separate and gaps survive removal',()=>{
 const now=Date.parse(ts(30)),stable={...c,received:ts(29),observed:ts(-60)};
 assert.equal(analytics.flowState(stable,now),'ok');
 assert.equal(analytics.flowState({...stable,book:''},now),'schedule');
 assert.equal(analytics.flowState({...stable,missing:ts(30)},now),'gap');
 assert.equal(analytics.flowState({...stable,received:ts(10)},now),'late');
 assert.equal(analytics.flowState({...stable,book:'BET365_MOVI',received:ts(10)},now),'ok');
 assert.equal(analytics.flowState({...stable,book:'STOIXIMAN',received:ts(-29)},now),'ok');
 assert.equal(analytics.flowState({...stable,book:'PL_REGIONAL',received:ts(-29)},now),'ok');
 assert.equal(analytics.flowState({...stable,book:'OL_REGIONAL',received:ts(-44)},now),'ok');
 assert.equal(analytics.flowState({...stable,book:'OL_REGIONAL',received:ts(-45)},now),'late');
 assert.equal(analytics.flowState({...stable,stage:'live',received:ts(23)},now),'late');
});
test('A 17 minute suspension cuts the chart, uses actual reopen prices and keeps one identical tick',()=>{
 const r=analytics.traceData([tick(0),tick(3),tick(18,{odds:1.75}),tick(19)],
   [event(1,'suspended'),event(18,'reopened',{suspended_at:ts(1),prices:{HOME:2.1,AWAY:1.75}})],c);
 assert.deepEqual(r.segments.map(x=>x.map(y=>y.price)),[[2],[1.75,1.81]]);
 assert.deepEqual(r.log.map(x=>x.kind),['price','suspended','reopened','price']);
 assert.equal(r.zones[0][1]-r.zones[0][0],17*60000);
});
test('Do not cross lines, stages, books, matches, periods or sides',()=>{
 const others=[{period:'FT'},{book:'SBOBET'},{stage:'live'},{event_id:9},{mtype:'TOT'}];
 const r=analytics.traceData([tick(1),...others.map(v=>tick(2,v)),tick(3,{line:0}),tick(4),tick(5,{selection:'HOME'})],
  [...others.map(v=>event(2,'suspended',v)),event(2,'suspended',{line:null})],c);
 assert.deepEqual(r.segments.map(s=>s.length),[1,1]);
 assert.equal(r.log.length,2);
 const empty=analytics.traceData([],[event(1,'suspended',{line:0})],{...c,line:null});
 assert.equal(empty.log.length,0);
});
test('A standalone incident stays visible without fabricating a price, close or duration',()=>{
 const r=analytics.traceData([],[event(1,'suspended')],{...c,selection:null});
 assert.equal(r.log.length,1);assert.equal(r.log[0].price,null);
 assert.deepEqual(r.zones,[]);assert.deepEqual(r.segments,[]);
});
test('League sample counts settled alerts, separates sports and excludes unresolved from success rate',()=>{
 const a={league:'Premier',sport:'football',grade:{w:1,l:0,net:.9}};
 const rows=[a,a,{...a,grade:{}},{...a,sport:'basketball'}];
 const all=stats.groupResults(rows,'league');
 assert.equal(all.length,2);assert.equal(all[0].s.pending,1);
 assert.equal(all[0].s.coverage,'66,7%');assert.equal(all[0].s.rate,'100,0%');
 assert.equal(stats.groupResults(rows,'league',2).length,1);
 assert.equal(stats.groupResults(rows,'league',3).length,0);
});
test('All analytics panels live in the single dialog and leave the board clean',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const [main,rest]=html.split('<dialog id="slStats"');
 for(const id of ['aCoverage','aHistory','aLeagues']){
  assert.ok(!main.includes(id));assert.ok(rest.split('</dialog>')[0].includes('id="'+id+'"'));
 }
 assert.equal((main.match(/id="viewStats"/g)||[]).length,1);
});

test('The automatic selection favours complete timelines, preserving incident-only markets',()=>{
 const mixed={selection:'AWAY',paused:ts(3)},blank={selection:null,paused:ts(4)},price={selection:'HOME'};
 assert.deepEqual(analytics.orderChoices([blank,price,mixed]),[mixed,price,blank]);
});
