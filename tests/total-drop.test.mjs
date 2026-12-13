import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import leagueScope from '../league-scope.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const now=Date.parse('2026-12-13T10:16:00Z'),time=minutes=>new Date(now+minutes*60000).toISOString();
const fixture=(id,home,away,extra={})=>({id,home,away,league:'Test',sport:'futbol',status:'pre',start_ts:time(15),...extra});
const move=(id,event_id,book,from,to,change={})=>({id,event_id,book,odds_from:from,odds_to:to,ts:time(-3),
  stage:'pre',baseline_stage:'pre',period:'FT',mtype:'1X2',selection:'AWAY',line_from:null,line_to:null,...change});
const path=(m,first,extra={})=>({event:m.event_id,book:m.book,market:m.mtype,side:m.selection,period:m.period,line:m.line_to,
  first,firstAt:time(-120),stage:m.stage,end:m.odds_to,previous:m.odds_from, ...extra});
const quote=(m,odds)=>({...m,line:m.line_to,odds,ts:time(-1),seen_at:time(-1)});
const input=()=>{
  const ev=[fixture(1,'Nazarii Kovalchuk','Yurii Shmyndra',{sport:'table_tennis'}),fixture(2,'SFC Minerva','CD Algar'),
    fixture(3,'Eibar B','Sestao River')];
  const moves=[move(11,1,'BET365_MOVI',3.40,2.75),move(12,2,'NOVA88',2,1.63,
    {mtype:'HDP',selection:'HOME',line_from:-.75,line_to:-.75}),move(13,3,'BET365_MOVI',2.60,2.45)];
  const sig={...moves[2],id:99,ts_now:time(-3),odds_from:3,pct:-18.33,baseline_kind:'opening'};
  return {ev,moves,signals:[sig],paths:{11:path(moves[0],2.38),12:path(moves[1],1.88),
    13:path(moves[2],3),'-99':path(moves[2],3)},quotes:[]};
};
function harness(data=input(),store=new Map(),withCounts=false){
  const tasks=[],calls=[],els={},el=id=>els[id]??={dataset:{},append(btn){this.button=btn}};
  const ctx=vm.createContext({data,leagueScope,Date:class extends Date{static now(){return now;}},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},location:{hash:''},
    document:{getElementById:el,querySelector:()=>({}),createElement:()=>({}),addEventListener(){}},
    window:{addEventListener(){}},slText:s=>s,slEnglish:true,slLocale:'en-GB',slAgo:' ago',archiveStamp:String,
    setInterval(){},setTimeout:f=>tasks.push(f),archiveScope:()=>({primary:{desired:1}}),
    shelfAlerts:()=>[],recordsFor:(kind,id,hot)=>hot[id]||[],renderDetail(){},
    renderRows(){ctx.results=Array.from(ctx.visible(),e=>e.id);},
    boardRead:fn=>fn(),boardPages:async()=>data.quotes,
    sb:{rpc:(...args)=>({abortSignal:()=>ctx.sb.lookup(...args)}),lookup:async(name,{p_ids})=>{
      calls.push(Array.from(p_ids));
      if(data.failure)return {error:new Error('timeout')};
      return {data:Object.fromEntries(p_ids.map(id=>[id,data.paths[id]]))};
    }},paged:async()=>data.quotes});
  if(withCounts){
   ctx.Option=class{constructor(text,value){Object.assign(this,{text,value})}};
   el('drop-market-filter').querySelectorAll=()=>[];
   for(const name of ['dm-market','dm-raw','dm-toggle','dm-period','dm-selection','sport-filter']){
    Object.assign(el(name),{options:[],value:'',classList:{toggle(){}},setAttribute(){},
     replaceChildren(...opts){this.options=opts},add(option){this.options.push(option)}});
   }
   ctx.document.createElement=undefined;
   ctx.document.querySelector=()=>({scrollTop:0});
  }
  const run=s=>vm.runInContext(s,ctx);
  const scripts=['athens.js','alerts.js','fixture-phase.js','fixture-groups.js','drop-groups.js','drop-cards.js','global-drops.js','price-path.js'].map(read);
  if(withCounts)scripts.push(read('market-catalogue.js'),read('drop-market-filter.js'));
  scripts.push(read('match-desk.js').split('function groupsForDesk')[0],slice('const BOOKS =','function beep'),
    slice('const BOOKCOLOR=','function movementName'),slice('function detailAlerts','function renderLeadQuote'),
    'function syncBoardControls(){alertCache.clear()}',read('sudden-filter.js'),
    slice("document.getElementById('drop-basis').onchange=", "const quickDrop="),
    `events=data.ev;indexMatches();worldwide=false;F.minDrop=18;
     for(const m of data.moves)(movesBy[m.event_id]??=[]).push(m);
     for(const m of data.signals)(signalsBy[m.event_id]??=[]).push(m);
     renderRows();`);
  run(scripts.join('\n'));
  return {ctx,run,calls,el,store,show:()=>ctx.results,basis:value=>el('drop-basis').onchange({target:{value}}),
   async drain(){let n=0;while(tasks.length){assert.ok(++n<30);await tasks.shift()();}}};
}
test('18% total starts strict, keeps Eibar, and switching to signal restores Kovalchuk and Minerva',async()=>{
  const t=harness();
  assert.equal(t.run('F.dropBasis'),'total');
  assert.deepEqual(t.show(),[]);
  await t.drain();assert.deepEqual(t.show(),[3]);
  assert.equal(t.run('pricePaths.get(boardAlerts(events[2])[0]).total.toFixed(1)'),'-18.3');
  t.basis('signal');assert.deepEqual(t.show(),[1,2,3]);
  assert.equal(t.run('candidateFloor()'),18);
  const saved=harness(input(),t.store);
  assert.equal(saved.run('F.dropBasis'),'signal');assert.deepEqual(saved.show(),[1,2,3]);
  t.basis('total');assert.deepEqual(t.show(),[3]);
  assert.equal(t.run('F.minDrop'),18);
  assert.equal(t.run('candidateFloor()'),0);
  assert.equal(t.calls.length,1);
});
test('Cumulative drops include smaller steps, apply the exact boundary and exclude missing or mismatched first prices',async()=>{
  const d=input();d.signals=[];d.paths[13].first=2.45/.82;
  const t=harness(d);await t.drain();assert.deepEqual(t.show(),[3]);
  t.basis('signal');assert.deepEqual(t.show(),[1,2]);
  for(const first of [2.45/.82001,2.45,0,undefined]){
    d.paths[13].first=first;const u=harness(d);await u.drain();assert.deepEqual(u.show(),[]);
  }
  d.paths[13]={...path(d.moves[2],3),side:'HOME'};const v=harness(d);await v.drain();assert.deepEqual(v.show(),[]);
});
test('A later quote can cross the threshold in either direction. A stale quote keeps the verified at-signal path',async()=>{
  const d=input();d.signals=[];d.quotes=[quote(d.moves[2],2.6),quote(d.moves[1],1.5)];
  const t=harness(d);await t.drain();assert.deepEqual(t.show(),[2]);
  d.quotes[0].seen_at=time(-15);
  const u=harness(d);await u.drain();assert.deepEqual(u.show(),[2,3]);
  d.quotes[1]={...d.quotes[1],odds:1.75,ts:time(-.5)};
  u.run("movesBy[2].push({...data.moves[1],id:65,ts:data.quotes[1].ts,odds_to:1.75});renderRows()");
  await u.drain();assert.deepEqual(u.show(),[3]);
});
test('Filter individual evidence before selecting the lead and counting confirmations. Keep the underlying match history',async()=>{
  const d=input();d.ev=[d.ev[2]];d.signals=[];
  const a=move(101,3,'NOVA88',3,2,{ts:time(-1)}),b=move(102,3,'CROWN',2.6,2.45);
  d.moves=[a,b];d.paths={101:path(a,2.1),102:path(b,3)};
  const t=harness(d);await t.drain();assert.deepEqual(t.show(),[3]);
  assert.equal(t.run('detailAlerts(events[0],{summary:true})[0].book'),'CROWN');
  assert.equal(t.run('detailAlerts(events[0])[0].evidence.length'),2);
  assert.equal(t.run('boardAlerts(events[0])[0].patterns.includes("multi-book")'),false);
  t.run('setDropBooks(2);renderRows()');assert.deepEqual(t.show(),[]);
  d.paths[101]=path(a,2.7);const u=harness(d);u.run('setDropBooks(2);renderRows()');await u.drain();assert.deepEqual(u.show(),[3]);
});
test('Sudden only, retries and settings changes cannot let unverified prices through',async()=>{
  const d=input();d.failure=true;
  const t=harness(d);await t.drain();assert.deepEqual(t.show(),[]);assert.equal(t.calls.length,2);
  d.failure=false;t.el('pace-status').button.onclick();await t.drain();assert.deepEqual(t.show(),[3]);
  t.el('sudden-only').checked=true;t.el('sudden-only').onchange();assert.deepEqual(t.show(),[]);
  const u=harness();u.basis('signal');await u.drain();assert.equal(u.calls.length,0);assert.deepEqual(u.show(),[1,2,3]);
});

test('A drop with only one source is visible at 18% and a new book never supplies the baseline',async()=>{
  for(const [book,ext_key] of [['BET365_MOVI','movi:1'],['CROWN','is:2'],['PL_LOCAL','pl:league:3'],['BET365_5D','five:4'],['OL_LOCAL','ol:5']]){
    const m=move(41,1,book,2,1.60);
    const data={ev:[fixture(1,'Solo','Visitor',{ext_key})],moves:[m],signals:[],paths:{41:path(m,2)},quotes:[]};
    const t=harness(data);await t.drain();
    assert.equal(t.run('minimumDropBooks()'),1);
    assert.deepEqual(t.show(),[1],book);
    t.run('setDropBooks(2);renderRows()');assert.deepEqual(t.show(),[]);
    t.run('setDropBooks(0);renderRows()');assert.deepEqual(t.show(),[1],book);
    const mismatched=harness({...data,paths:{41:path(m,2,{book:'PL_OTHER'})}});
    await mismatched.drain();assert.deepEqual(mismatched.show(),[],book+' must not borrow a different opening');
    const first=harness({...data,moves:[],paths:{},quotes:[quote(m,2),quote({...m,book:'PL_OTHER'},1.60)]});
    await first.drain();assert.deepEqual(first.show(),[],book+' must not compare parallel first prices');
  }
});

test('Live menu counters use verified totals, re-evaluate 15% vs 10%, and intersect search and minimum books',async()=>{
 const ev=[fixture(1,'Team A','Team B'),fixture(2,'Team C','Team D')];
 const moves=[move(1,1,'CROWN',2,1.66,{period:'1H'}),move(2,2,'NOVA88',2,1.76,{period:'1H'}),
   move(3,1,'NOVA88',2,1.64,{period:'1H'}),move(4,2,'CROWN',2,1.55,{mtype:'TOT',selection:'OVER',line_from:1.5,line_to:1.5})];
 const paths=Object.fromEntries(moves.map(m=>[m.id,path(m,2)]));
 const t=harness({moves,ev,paths,signals:[],quotes:[]},new Map(),true);
 const count=key=>t.el('dm-market').options.find(o=>o.value===key).text.match(/\(([^()]*)\)$/)?.[1];
 t.run('sportFilter="futbol"; F.minDrop=15;dropMarketFilter.sync();renderRows()');
 assert.equal(count('HALF_WINNER'),'…');
 await t.drain();
 assert.equal(count('HALF_WINNER'),'1');assert.equal(count('TOT'),'1');assert.equal(count(''),'2');
 t.run('F.minDrop=10;alertCache.clear();renderRows()');
 assert.equal(count('HALF_WINNER'),'2');assert.equal(count('TOT'),'1');assert.equal(count(''),'2');
 t.run('F.dropMarket={quick:"1X2"};dropMarketFilter.sync();renderRows()');
 assert.equal(count('HALF_WINNER'),'2');assert.equal(count('TOT'),'1');
 t.run('searchText="Team A";renderRows()');
 assert.equal(count('HALF_WINNER'),'1');assert.equal(count('TOT'),'0');
 t.run('searchText="";setDropBooks(2);renderRows()');
 assert.equal(count('HALF_WINNER'),'1');assert.equal(count('TOT'),'0');
 assert.equal(t.calls.length,1);
});
