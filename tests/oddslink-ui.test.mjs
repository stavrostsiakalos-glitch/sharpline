import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),desk=read('match-desk.js'),quality=read('quality.js');
const block=(code,from,to)=>code.slice(code.indexOf(from),code.indexOf(to,code.indexOf(from)));
const now=Date.parse('2026-12-13T10:00:00Z');
const time=minutes=>new Date(now+minutes*60000).toISOString();
const trial=['HOME','DRAW','AWAY'].map((selection,i)=>({
  event_id:6,book:'PINNACLE_OL',stage:'pre',sourceStatus:'pre',phase:'Pre-match',
  period:'FT',mtype:'1X2',selection,line:null,odds:[2.15,3.8,3.25][i],
  source_at:time(-50),seen_at:time(-45),ts:time(-45),kickoff:time(80)
}));
const other={...trial[0],book:'PINNACLE_PL'};
const fixture={id:6,sport:'futbol',status:'pre',start_ts:time(80)};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){
  let t=now;
  const element=()=>({isConnected:true,dataset:{},querySelector:()=>null,append(){},replaceChildren(){}});
  const elements={'market-desk':element(),'all-quotes':element(),'desk-contract':element(),'desk-range':element()};
  elements['market-desk'].querySelector=q=>elements[q.slice(1)];
  const ctx={document:{getElementById:id=>elements[id]},elements,worldOn:()=>true,AbortSignal,
    pairedEvents:new Map(),selectionLine:()=>null,detailAlerts:()=>[],leads:0,renderLeadQuote:()=>ctx.leads++,
    paged:async()=>[other],sb:{from:()=>({select:()=>({in:()=>({data:[fixture]})})})},
    slText:x=>x,shownTime:t=>t.slice(11,19),athens:{clock:t=>t.slice(11,19)},
    Date:class extends Date{static now(){return t;}},advance:ms=>t+=ms,
    clearTimeout(){},setTimeout(fn,delay){ctx.pending={fn,delay}},loadHistory(){}};
  vm.runInNewContext([
    read('alerts.js'),block(app,'const BOOKS =','const phases='),
    block(app,'const BOOKLABEL=','const FDEF='),'this.F={};',block(app,'const bookOn=','function fmtKick'),
    app.match(/const num=.*;/)[0],app.match(/const BOOKCOLOR=.*;/)[0],app.match(/const bookColor=.*;/)[0],
    block(app,'function compareCard','function timeago'),
    quality.slice(0,quality.indexOf('(() => {')),
    block(desk,'const escapeText','async function paged'),desk.slice(desk.indexOf('function eventIds')),
    'Object.assign(this,{desk,bookmakerCount,bookColor,bookName,quoteFreshMs});'
  ].join('\n'),ctx);
  return ctx;
}

test('Three Pinnacle sources count once and the hourly snapshot cannot trigger a signal',()=>{
  const c=setup();
  assert.equal(c.bookmakerCount(['PINNACLE','PINNACLE_PL','PINNACLE_OL']),1);
  assert.equal(c.bookColor('PINNACLE_OL'),c.bookColor('PINNACLE'));
  assert.equal(c.passSig({...trial[0],pct:-22},'futbol',3),false);
  assert.equal(c.passSig({...other,pct:-22},'futbol',3),true);
  const move={...trial[0],odds_from:2.5,odds_to:2,pct:-20};
  assert.equal(c.passSig(move,'futbol',20),true);
  assert.equal(c.passSig({...move,book:'OL_LOCAL'},'futbol',20),true);
  assert.equal(c.passSig(move,'futbol',21),false);
  for(const patch of [{stage:'live'},{period:'1H'},{odds_to:2.5},{odds_from:null},{line:0}])
    assert.equal(c.passSig({...move,...patch},'futbol',3),false);
});

test('Only a complete pre-match 1X2 snapshot with fresh provider and capture times is shown',()=>{
  const c=setup();
  assert.equal(c.activeDeskQuotes(trial).length,3);
  assert.equal(c.activeDeskQuotes(trial.slice(0,2)).length,0);
  for(const patch of [{stage:'live'},{sourceStatus:'ended'},{period:'1H'},{selection:'HOME'},
    {line:0},{event_id:9},{kickoff:time(0)},{odds:1},{mtype:'HDP'},{seen_at:time(-1)},
    ...['source_at','seen_at'].flatMap(field=>[null,'invalid',time(-75),time(1)].map(ts=>({[field]:ts})))]){
    const remaining=c.activeDeskQuotes([other,trial[0],{...trial[1],...patch},trial[2]]);
    assert.deepEqual(remaining,[other],JSON.stringify(patch));
  }
  for(const field of ['source_at','seen_at']){
    const mixed=trial.map(row=>({...row,[field]:time(-75)}));
    assert.equal(c.activeDeskQuotes(mixed).length,0);
  }
});

test('A malformed or outdated book cannot suppress other complete OddsLink books',()=>{
  const c=setup();
  const quotes=(book,patch={})=>trial.map(r=>({...r,book,...patch}));
  const good=quotes('OL_REGIONAL_1'),partial=quotes('OL_PARTIAL'),duplicate=quotes('OL_DUPLICATE');
  const rows=[other,...trial,...good,...partial.slice(1),{...partial[0],book:'OL_DIFFERENT'},
    ...duplicate,duplicate[0],...quotes('OL_STALE',{source_at:time(-75)})];
  assert.deepEqual(c.activeDeskQuotes(rows),[other,...trial,...good]);
  assert.equal(c.passSig({...good[0],pct:-22},'futbol',3),false);
  assert.equal(c.quoteFreshMs('PL_REGIONAL_1'),600000);
  assert.equal(c.quoteFreshMs('OL_REGIONAL_1'),75*60000);
  assert.equal(c.bookmakerCount(['PL_REGIONAL_1','OL_REGIONAL_1']),1);
});

test('100 hourly books retain their own prices and expiries and can be filtered without another request',async()=>{
  const c=setup(),quotes=c.elements['all-quotes'],market=c.elements['market-desk'];
  const books=Array.from({length:100},(_,i)=>'OL_REGION_'+i);
  const hourly=books.flatMap((book,i)=>trial.map(r=>({...r,book,source_at:time(i===99?-74:-50),seen_at:time(-45)})));
  let requests=0;
  c.paged=async()=>[{...other,book:'PL_REGION_0',source_at:time(-1),seen_at:time(-1)}];
  c.sb.rpc=async()=>{requests++;return {data:hourly};};
  c.worldOn=()=>false;
  c.F.books=null;
  await c.openDesk(fixture);
  await settle();
  assert.equal(c.desk.rows.length,301);
  assert.match(market.innerHTML,/100 στοιχηματικές · 101 πηγές/);
  assert.match(market.innerHTML,/Πηγή 08:46:00/);
  assert.match(market.innerHTML,/Πηγή 09:10:00/);
  assert.match(quotes.innerHTML,/REGION 99 · OddsLink/);
  assert.match(quotes.innerHTML,/REGION 0 · PropLine/);
  assert.equal(c.pending.delay,60000);
  c.advance(c.pending.delay);
  c.pending.fn();
  assert.equal(c.desk.rows.length,298);
  assert.doesNotMatch(quotes.innerHTML+market.innerHTML,/REGION 99/);
  assert.match(market.innerHTML,/99 στοιχηματικές · 100 πηγές/);
  assert.equal(c.pending.delay,24*60000);
  c.F.books=['OL_REGION_0'];
  await c.openDesk(fixture);
  assert.equal(c.desk.rows.length,298);
  assert.doesNotMatch(quotes.innerHTML+market.innerHTML,/PropLine|REGION 1/);
  assert.match(market.innerHTML,/1 στοιχηματική/);
  assert.match(quotes.innerHTML,/REGION 0 · OddsLink/);
  c.worldOn=()=>true;
  await c.openDesk(fixture);
  assert.match(market.innerHTML,/99 στοιχηματικές · 100 πηγές/);
  c.pickerScope().books=['OL_REGION_1'];
  await c.openDesk(fixture);
  assert.match(market.innerHTML,/1 στοιχηματική/);
  assert.match(quotes.innerHTML,/REGION 1 · OddsLink/);
  assert.doesNotMatch(quotes.innerHTML,/REGION 0 · OddsLink/);
  assert.equal(requests,1);
});

test('Comparison shows distinct source and capture times and expires without a network refresh',()=>{
  const c=setup(),quotes=c.elements['all-quotes'],market=c.elements['market-desk'];
  c.desk.rows=[other,...trial];
  c.renderDeskPrices({sport:'futbol'});
  assert.match(quotes.innerHTML,/Pinnacle · OddsLink/);
  assert.match(quotes.innerHTML,/Πηγή 09:10:00/);
  assert.match(quotes.innerHTML,/Ώρα καταγραφής 09:15:00/);
  assert.match(market.innerHTML,/1 στοιχηματική · 2 πηγές/);
  assert.match(market.innerHTML,/μεταξύ ωριαίων ελέγχων/);
  assert.equal(c.pending.delay,25*60000);
  c.advance(c.pending.delay);
  c.pending.fn();
  assert.doesNotMatch(quotes.innerHTML+market.innerHTML,/OddsLink/);
  assert.match(quotes.innerHTML,/Pinnacle · PropLine/);
});

test('A delayed trial augments the same desk without blocking ordinary prices or duplicating the book',async()=>{
  const c=setup(),requests=[];
  let release;
  c.pairedEvents.set(6,7);
  c.paged=async()=>[other,...trial];
  c.sb.rpc=(name,args)=>{requests.push([name,...args.p_events]);return new Promise(resolve=>{release=resolve})};
  await c.openDesk(fixture);
  assert.deepEqual(requests,[['oddslink_compare',6,7]]);
  assert.equal(c.desk.rows.length,1);
  assert.equal(c.leads,1);
  assert.match(c.elements['all-quotes'].innerHTML,/PropLine/);
  release({data:trial});
  await settle();
  assert.equal(c.desk.rows.length,4);
  assert.equal(c.leads,2);
  await c.openDesk(fixture);
  assert.equal(requests.length,1);
});

test('A complete immediate private response works even when no ordinary quotes exist',async()=>{
  const c=setup();
  c.paged=async()=>[];
  c.sb.rpc=async()=>({data:trial});
  await c.openDesk(fixture);
  await settle();
  assert.equal(c.desk.rows.length,3);
  assert.match(c.elements['all-quotes'].innerHTML,/Pinnacle · OddsLink/);
});

test('A card kept open offline drops the trial at the earliest valid kickoff',async()=>{
  for(const [provider,source,selected,minutes] of [[6,10,9,6],[9,7,10,7],[10,9,8,8],[null,10,9,9]]){
    const c=setup();
    c.pairedEvents.set(7,6);
    c.sb.from=()=>({select:()=>({in:()=>({data:[{...fixture,start_ts:time(source)}]})})});
    c.sb.rpc=async()=>({data:trial.map(r=>({...r,expires_at:provider===null?'invalid':time(provider)}))});
    await c.openDesk({...fixture,id:7,start_ts:time(selected)});
    await settle();
    assert.equal(c.pending.delay,minutes*60000);
    assert.equal(c.desk.rows[0].kickoff,time(source));
    c.advance(c.pending.delay);
    c.pending.fn();
    assert.doesNotMatch(c.elements['all-quotes'].innerHTML,/OddsLink/);
    assert.match(c.elements['all-quotes'].innerHTML,/PropLine/);
  }
});

test('No trial requests for live, expired or non-football fixtures and no cross-match updates',async()=>{
  const c=setup();
  let release,count=0;
  c.sb.rpc=()=>{count++;return new Promise(resolve=>{release=resolve})};
  await c.openDesk(fixture);
  for(const patch of [{status:'live'},{sport:'tennis'},{start_ts:time(0)},{id:'10'}]){
    await c.openDesk({...fixture,id:10,...patch},true);
  }
  release({data:trial});
  await settle();
  assert.equal(count,1);
  assert.equal(c.desk.rows.length,1);
  assert.doesNotMatch(c.elements['all-quotes'].innerHTML,/OddsLink/);
});

test('A missing, cancelled or malformed trial RPC leaves ordinary quotes intact',async()=>{
  const c=setup();
  for(const rpc of [undefined,()=>{throw Error('offline')},async()=>({error:'missing'}),
      ()=>({abortSignal:signal=>{assert.ok(signal instanceof AbortSignal);return Promise.reject(Error('timeout'))}}),
      async()=>({data:{}}),async()=>({data:trial.map(r=>({...r,event_id:99}))}),async()=>({data:[...trial,...trial]})]){
    c.sb.rpc=rpc;
    await c.openDesk(fixture,true);
    await settle();
    assert.equal(c.desk.rows.length,1);
    assert.match(c.elements['all-quotes'].innerHTML,/PropLine/);
  }
});

test('Bookmaker updates identify the hourly source and flag an expired observation',async()=>{
  const c=setup(),drawer=c.elements.feedInfo={open:true};
  const panel=c.elements.bookStamps={replaceChildren(){this.rows=[]},append(row){this.rows.push(row)}};
  c.document.createElement=()=>({append(...cells){this.cells=cells}});
  c.document.addEventListener=c.setInterval=()=>{};
  let release;
  const stamp={kind:'quote',book:'PINNACLE_OL',stamp:time(-74)};
  c.sb={rpc:name=>name==='book_updates'?{data:[{...stamp,book:'CROWN'},stamp]}:
    name==='oddslink_stamp'?new Promise(resolve=>{release=resolve}):null};
  c.window=c;
  vm.runInContext(quality.slice(quality.indexOf('(() => {')),c);
  await drawer.ontoggle();
  assert.equal(panel.rows.length,2);
  assert.equal(panel.rows[0].cells[0].textContent,'Crown');
  const regional={...stamp,book:'OL_REGIONAL',stamp:time(-12)};
  release({data:[stamp,stamp,{...regional,stamp:time(-76)},regional,{...regional,stamp:time(-55)},
    {...stamp,book:'OL_BAD',stamp:'invalid'},{...stamp,book:'OL_WRONG_KIND',kind:'drop'}]});
  await settle();
  assert.equal(panel.rows.length,3);
  assert.equal(panel.rows[1].cells[0].textContent,'Pinnacle · OddsLink · ανά ώρα');
  assert.equal(panel.rows[1].cells[1].textContent,'08:46:00');
  assert.equal(panel.rows[2].cells[0].textContent,'REGIONAL · OddsLink · ανά ώρα');
  assert.equal(panel.rows[2].cells[1].textContent,'09:48:00');
  c.advance(60000);
  await drawer.ontoggle();
  assert.equal(panel.rows[1].className,'feedOld');
  assert.match(panel.rows[1].cells[1].textContent,/Παλιά ένδειξη/);
  assert.equal(panel.rows[2].className,'');
});

test('Verified snapshots win over latest. A confirmed empty result cannot revive a stale attachment',async()=>{
  const c=setup(),event={...fixture,ext_key:'ol:123'};
  const latest=trial.map(row=>({...row,odds:row.odds+0.20}));
  c.sourcesFor=()=>[event];
  c.paged=async()=>[other,...latest];
  c.sb.rpc=async()=>({data:trial});
  await c.openDesk(event,true);
  await settle();
  assert.equal(c.desk.rows.length,4);
  assert.equal(c.desk.rows.find(r=>r.book==='PINNACLE_OL'&&r.selection==='HOME').odds,2.15);
  c.sb.rpc=async()=>({data:[]});
  await c.openDesk(event,true);
  await settle();
  assert.equal(c.desk.rows.length,1);
  c.sb.rpc=async()=>({error:'offline'});
  await c.openDesk(event,true);
  await settle();
  assert.equal(c.desk.rows.length,4);
  assert.equal(c.desk.rows.find(r=>r.book==='PINNACLE_OL'&&r.selection==='HOME').odds,latest[0].odds);
  c.paged=async()=>[other,...latest.slice(0,2)];
  await c.openDesk(event,true);
  await settle();
  assert.equal(c.desk.rows.length,1);
});

test('All standalone prefixes verify in pairs and the newest whole triplet wins',async()=>{
  const c=setup(),calls=[];
  const sources=['ol','pl','movi','five'].map((feed,i)=>({...fixture,id:i+6,ext_key:feed+':'+i}));
  c.sourcesFor=()=>sources;
  c.sb.from=()=>({select:()=>({in:()=>({data:sources})})});
  c.sb.rpc=async(name,{p_events})=>{
    calls.push([...p_events]);
    return {data:p_events.flatMap(id=>trial.map(r=>({...r,event_id:id,source_at:time(-50+id),odds:id})))};
  };
  await c.openDesk(sources[0]);
  await settle();
  assert.deepEqual(calls,[[6,7],[8,9]]);
  assert.equal(c.desk.rows.length,4);
  assert.ok(c.desk.rows.slice(1).every(row=>row.odds===9&&row.event_id===9));
});

test('A 1,200-row hourly response is paged without a missing book',async()=>{
  const c=setup(),calls=[];
  const rows=Array.from({length:400},(_,i)=>trial.map(r=>({...r,book:'OL_REGIONAL_'+i}))).flat();
  c.sb.rpc=()=>({
    order(){return this},range(lo,hi){this.lo=lo;this.hi=hi;calls.push(lo);return this},
    abortSignal(){return {data:rows.slice(this.lo,this.hi+1)}}
  });
  const result=await c.optionalOddsLink('oddslink_compare',{p_events:[6]});
  assert.equal(result.length,1200);
  assert.deepEqual(calls,[0,300,600,900,1200]);
  assert.equal(c.activeDeskQuotes(result).length,1200);
});
