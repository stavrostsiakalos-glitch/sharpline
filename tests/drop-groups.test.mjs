import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import leagueScope from '../league-scope.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js');
const slice=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
const fixtures=[
  {id:1,ext_key:'movi:1',sport:'futbol',league:'Spain Segunda Division RFEF Group 2',home:'Tudelano',away:'UE Olot',status:'pre',start_ts:'2026-12-13T11:00:00Z'},
  {id:2,ext_key:'is:2',sport:'futbol',league:'SSDrfef',home:'Tudelano',away:'Ue Olot',status:'pre',start_ts:'2026-12-13T11:00:00Z'}
];
const start=Date.parse('2026-12-13T06:29:07Z');
const at=seconds=>new Date(start+seconds*1000).toISOString();
const drop=(book,seconds=0,patch={})=>({stage:'pre',period:'FT',mtype:'1X2',selection:'AWAY',line:null,of:2.5,ot:2,
  rawId:13,book,ts:at(seconds),type:'price',patterns:[],books:[book],...patch});
const run=vm.createContext({});
vm.runInContext(read('alerts.js')+read('drop-groups.js')+';this.collect=dropGroups.collect;',run);
const {collect}=run;

test('Count real bookmakers once, retaining the newest individual quote and original source',()=>{
  const newest=drop('BET365_MOVI',-2,{sourceId:15,rawId:11,of:2.8});
  const other=drop('CROWN',-4,{sourceId:22,rawId:17});
  const items=[drop('BET365_5D',-3),drop('PINNACLE_OL'),other,newest,drop('CROWN',-10)];
  const groups=collect(items,2);
  assert.equal(groups.length,1);
  assert.deepEqual([...groups[0].rows],[items[1],newest,other]);
  assert.equal(collect(items,3).length,1);
  assert.equal(collect([drop('PINNACLE_OL'),drop('PINNACLE_PL')],2).length,0);
  assert.equal(collect([...items,drop('PINNACLE_PL')],3).length,1);
  assert.equal(collect([drop('PINNACLE'),drop('PINNACLE_PL')],2).length,0);
});

test('The interval applies to the whole window, not adjacent moves, and finds older confirmations',()=>{
  for(const [stage,seconds] of [['pre',600],['live',180]]){
    const row=(book,t)=>drop(book,t,{stage});
    const rows=[row('A',0),row('B',-seconds),row('C',-seconds*2)];
    assert.equal(collect(rows,3).length,0);
    assert.equal(collect(rows,2)[0].lead,rows[0]);
    const old=[row('A',5000),...rows];
    assert.equal(collect(old,2)[0].lead,rows[0]);
    assert.equal(collect([rows[0],row('B',-seconds-1)],2).length,0);
  }
});

test('1+ shows the latest eligible drop per brand outside the window without extending it',()=>{
  const leader=drop('PINNACLE_PL'),boundary=drop('CROWN',-600),previous=drop('BET365_MOVI',-601);
  const older=drop('BOVADA',-940),excluded=drop('SBOBET',-750);
  const items=[drop('BET365_5D',-860),older,excluded,previous,boundary,leader,drop('PINNACLE_OL',-980)];
  const [group]=collect(items,1,row=>row!==excluded);
  assert.deepEqual([...group.rows],[leader,boundary]);
  assert.deepEqual([...group.earlier],[previous,older]);
  assert.equal(group.lead,leader);
  assert.equal(collect(items,0).length,0);
  assert.equal(collect(items,2)[0].earlier.length,0);
  assert.equal(collect([leader,previous],2).length,0);
  assert.equal(collect([leader,previous],0)[0].earlier.length,0);
  assert.equal(collect([leader,previous].map(row=>({...row,stage:'live'})))[0].earlier.length,0);
});

test('Earlier prices have to match the exact side, period, line, subject and market',()=>{
  const patch={mtype:'TOT',selection:'OVER',line:1.5,period:'1H'};
  const lead=drop('A',0,patch);
  for(const diff of [{stage:'live'},{period:'FT'},{selection:'UNDER'},{line:2.5},{line:null},{mtype:'COR'},
    {subject:'Team B'},{variant:'other'},{incident:true},{archiveContext:true},{type:'reversal'},{lineChanged:true}]){
    const older=drop('B',-880,{...patch,...diff});
    assert.equal(collect([lead,older])[0].earlier.length,0,JSON.stringify(diff));
  }
  const native={wide:true,feed:'Provider A',mtype:'player_scorer',selection:'YES',subject:'Player A'};
  assert.equal(collect([drop('A',0,native),drop('B',-900,{...native,feed:'Provider B'})])[0].earlier.length,0);
});

test('Atomic markets do not mix sides, stages, halves, lines, suspensions, recoveries or archive context',()=>{
  const first=drop('CROWN');
  for(const patch of [{stage:'live'},{stage:'unknown'},{period:'1H'},{selection:'HOME'},{mtype:'HDP',line:0},
    {incident:true},{lineChanged:true},{type:'reversal'},{type:'synchronized'},{archiveContext:true},{ts:'bad'}]){
    assert.equal(collect([first,drop('BOVADA',-25,patch)],2).length,0,JSON.stringify(patch));
  }
  const hdp=(book,line)=>drop(book,0,{mtype:'HDP',line});
  assert.equal(collect([hdp('A',0),hdp('B',-0.25)],2).length,0);
  assert.equal(collect([hdp('A',0),hdp('B',-0)],2).length,1);
  assert.equal(collect([hdp('A',null),hdp('B',null)],2).length,0);
});

test('Confirmed raw evidence and a logged quote can corroborate one another without counting replayed prices twice',()=>{
  const a=drop('CROWN',0,{eventId:1,sourceId:1,rawId:5,lf:null,lt:null});
  const b=drop('SBOBET',-10,{eventId:1,sourceId:1,rawId:6,lf:null,lt:null});
  const grouped=run.groupPriceMoves([a,b]);
  assert.equal(grouped[0].type,'confirmed');
  const logged=drop('BET365_MOVI',-286,{type:'logged',sourceId:2,rawId:7,evidence:[]});
  const rows=collect([...grouped,logged,a],3)[0].rows;
  assert.deepEqual(Array.from(rows,r=>[r.book,r.type,r.rawId]),[['CROWN','price',5],['SBOBET','price',6],['BET365_MOVI','logged',7]]);
  assert.ok(rows[0].patterns.includes('multi-book'));
  assert.equal(collect(grouped,2,r=>r.rawId!==6).length,0);
});

test('A drop on one event ID and a rise from a second feed cannot form a reversal',()=>{
  const r=drop('CROWN',0,{eventId:1,sourceId:1,lf:null,lt:null});
  const up={...r,of:2,ot:2.4,ts:at(60)};
  assert.ok(run.groupPriceMoves([r,up]).some(a=>a.type==='reversal'));
  assert.ok(!run.groupPriceMoves([r,{...up,sourceId:2}]).some(a=>a.type==='reversal'));
});

function scanner(input,store=new Map(),basis='signal'){
  const logged=input.signals,now=Date.parse(input.ts);
  const scope=vm.createContext({
    Date:class extends Date{static now(){return now}},slText:s=>s,slEnglish:false,slLocale:'el-GR',slAgo:'',
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},location:{hash:''},leagueScope,
    document:{getElementById:()=>({}),addEventListener(){}},window:{addEventListener(){}},setInterval(){},
    archiveScope:()=>({primary:{desired:1}}),shelfAlerts:()=>[],recordsFor:(kind,id,hot)=>hot[id]||[],
    archiveStamp:String,input,logged,basis
  });
  const boot=['athens.js','alerts.js','fixture-phase.js','fixture-groups.js','drop-groups.js','drop-cards.js','global-drops.js','price-path.js'].map(read);
  boot.push(read('match-desk.js').split('function groupsForDesk')[0],slice('const BOOKS =','function beep'),
    slice('const BOOKCOLOR=','function movementName'),slice('function scoreAtMove','function alertLine'),
    slice('function detailAlerts','function renderLeadQuote'),
    'events=input.ev;for(const row of logged)(signalsBy[row.event_id]??=[]).push(row);indexMatches();F.minDrop=15;F.dropBasis=basis;');
  vm.runInContext(boot.join('\n'),scope);
  return src=>vm.runInContext(src,scope);
}
function recorded(){
  const signals=[
    [1,'FT','1X2',2.875,2.25],[2,'1H','1X2',3.25,2.74],[2,'1H','HDP',1.93,1.59],
    [2,'FT','1X2',2.55,2.06],[2,'FT','HDP',2.02,1.6]
  ].map(([event_id,period,mtype,odds_from,odds_to],i)=>({id:i+1,event_id,book:event_id===1?'BET365_MOVI':'CROWN',
    period,mtype,odds_from,odds_to,stage:'pre',selection:'AWAY',line:mtype==='HDP'?0:null,
    ts_now:at(event_id===1?0:-286),pct:100*(odds_to/odds_from-1)}));
  return {ts:at(800),ev:fixtures,signals};
}
test('Tudelano has one card, two full-time away drops and three additional markets. Filter preserves log and pins',()=>{
  const store=new Map(),api=scanner(recorded(),store);
  assert.equal(api('visible().length'),1);
  assert.equal(api('const e=visible()[0];displayFixture(e).league'),fixtures[0].league);
  assert.equal(api('sourcesFor(eventById.get(1)).length'),2);
  assert.equal(api('pinnedIds.add(1);pinnedMatch(e)'),true);
  const card=api('dropPreview(e,boardAlerts(e))');
  assert.equal(card.books,2);
  assert.match(card.summary,/bet365 AU/);assert.match(card.summary,/Crown/);
  assert.match(card.summary,/2\.88 → <b>2\.25/);assert.match(card.summary,/2\.55 → <b>2\.06/);
  assert.match(card.summary,/data-path-id="-1"/);assert.match(card.summary,/data-path-id="-4"/);
  assert.match(card.extra,/\+3 ακόμη αγορές/);
  assert.equal(api("searchText='SSDrfef';F.lowerLeagues=true;setDropBooks(2);visible().length"),1);
  assert.equal(api('detailAlerts(e).length'),5);
  assert.equal(api('boardAlerts(e).length'),1);
  assert.equal(api("searchText='Segunda';visible().length"),1);
  assert.equal(api('setDropBooks(3);includeQuiet=true;visible().length'),0);
  api('saveBoardPrefs()');
  assert.equal(scanner(recorded(),store)('minimumDropBooks()'),3);
  assert.equal(api("filter='live';minimumDropBooks()"),1);
  assert.equal(api("filter='pre';worldwide=false;imminent=false;minimumDropBooks()"),1);
  assert.equal(api("setDropBooks(2);F.books=['CROWN'];alertCache.clear();visible().length"),0);
});

test('Al Safa shows two separate Athens drop times on one card without a 10-minute confirmation',()=>{
  const ev=[
    {...fixtures[0],home:'Al Safa',away:'Arar FC',league:'Saudi Arabia Division 2'},
    {...fixtures[1],home:'Al Safa',away:'Arar',league:'Saudi Arabia. Division 2',ext_key:'1xbet:2'}
  ].map(row=>({...row,start_ts:'2026-12-14T11:50:00Z'}));
  const signals=[
    {id:1,event_id:1,book:'BET365_MOVI',odds_from:2.75,odds_to:2.15,ts_now:'2026-12-14T08:17:04.248Z'},
    {id:2,event_id:2,book:'1XBET',odds_from:2.843,odds_to:2.31,ts_now:'2026-12-14T08:31:01.950Z'}
  ].map(s=>({...s,period:'FT',stage:'pre',mtype:'1X2',selection:'AWAY',line:null,pct:100*(s.odds_to/s.odds_from-1)}));
  const api=scanner({ts:'2026-12-14T09:10:00Z',ev,signals});
  assert.equal(api('setDropBooks(1);visible().length'),1);
  const card=api('const e=visible()[0];dropPreview(e,boardAlerts(e))');
  assert.equal(card.markets,1);assert.equal(card.leadBooks,2);assert.equal(card.books,2);
  assert.match(card.summary,/1xBet.*Πτώση 10:31.*2\.84 → <b>2\.31.*bet365 AU.*Πτώση 10:17.*2\.75 → <b>2\.15/);
  assert.doesNotMatch(card.summary,/bd-count/);
  assert.equal(api('setDropBooks(2);visible().length'),0);
  assert.equal(api('setDropBooks(0);marketDrops(e,boardAlerts(e))[0].earlier.length'),0);
  assert.equal(api('setDropBooks(1);F.minDrop=20;alertCache.clear();boardAlerts(e)[0].book'),'BET365_MOVI');
  assert.equal(api('boardAlerts(e).length'),1);
});

test('Only one counts brands on the newest contract window without hiding the history',()=>{
  const store=new Map(),api=scanner(recorded(),store);
  assert.equal(api('setDropBooks(0); const e=visible()[0];boardAlerts(e).length'),3);
  assert.equal(api("boardAlerts(e).some(a=>a.mtype==='1X2'&&a.period==='FT')"),false);
  assert.equal(api('detailAlerts(e).length'),5);
  api('saveBoardPrefs()');
  assert.equal(scanner(recorded(),store)('minimumDropBooks()'),0);
  const data=recorded();
  data.signals=data.signals.filter(a=>a.period==='FT'&&a.mtype==='1X2');
  assert.equal(scanner(data)('includeQuiet=true;setDropBooks(0);visible().length'),0);
  data.signals[1].book='PL_BET365';
  assert.equal(scanner(data)('setDropBooks(0);visible().length'),1);
});

test('Equal-time markets keep the lead used for sorting, sudden drops and match detail',()=>{
  const first=drop('BOVADA',0,{selection:'HOME'});
  const groups=collect([first,drop('CROWN'),drop('BET365_MOVI')]);
  assert.equal(groups[0].lead,first);
  assert.equal(groups[1].rows.length,2);
});

test('A 3+ window can start on the second price of a confirmed alert, with the original history intact',()=>{
  const api=scanner(recorded());
  api(`const e=visible()[0];setDropBooks(3);
    const raw=(book,seconds,id)=>({book,ts:new Date(Date.parse('2026-12-13T06:29:07Z')+seconds*1000).toISOString(),
     rawId:id,of:2.5,ot:2,lf:null,lt:null,line:null,sourceId:2,eventId:2,stage:'pre',period:'FT',mtype:'1X2',selection:'AWAY'});
    alertCache.set(e.id,groupPriceMoves([raw('CROWN',0,10),raw('SBOBET',-120,11),raw('CROWN',-250,12),raw('BET365_MOVI',-700,13)]));`);
  assert.equal(api('detailAlerts(e)[0].rawId'),10);
  assert.equal(api('boardAlerts(e)[0].rawId'),11);
  assert.equal(api('detailAlerts(e,{summary:true})[0].rawId'),11);
  assert.deepEqual([...api('detailAlerts(e,{summary:true})[0].books')],['SBOBET','CROWN','BET365_MOVI']);
});

test('Provider fields keep team, player and native no-line groups separate',()=>{
 const prop={wide:true,feed:'PropLine',mtype:'player_scorer',selection:'YES',subject:'Player A'};
 const lead=drop('CROWN',0,prop);
 assert.equal(collect([lead,drop('SBOBET',-5,prop)],2).length,1);
 for(const diff of [{subject:'Player B'},{variant:'special'},{feed:'Other'}]){
   assert.equal(collect([lead,drop('SBOBET',-5,{...prop,...diff})],2).length,0);
 }
});
test('A supplemental total keeps the true previous observation, with no synthetic path ID',()=>{
 const path=vm.runInNewContext(read('price-path.js')+';pricePaths',{setInterval(){},document:{addEventListener(){}}});
 const a=drop('CROWN',0,{wide:true,opening:3,of:2.5,ot:2.4,rawId:undefined,observedAt:at(1)});
 assert.equal(path.key(a),null);
 assert.ok(path.meetsTotal(a,20,1));
 assert.equal(path.meetsTotal(a,20.01,1),false);
 assert.equal(path.get(a).previous,2.5);
 assert.equal(path.get(a).pace,null);
 assert.equal(path.get({...a,stepOnly:true}),null);
});
