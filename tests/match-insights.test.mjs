import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const now=Date.parse('2026-12-13T07:30:00Z');
const samples=[
  {event_id:997987,book:'BET365_MOVI',mtype:'1X2',selection:'AWAY',period:'FT',stage:'pre',baseline_stage:'pre',
    line_from:null,line_to:null,odds_to:'2.25',ts:'2026-12-13T06:29:07.340088Z',quote_at:'2026-12-13T06:20:55.9Z',observed_at:'2026-12-13T06:28:50.046Z'},
  {event_id:3645355,book:'CROWN',mtype:'1X2',selection:'AWAY',period:'FT',stage:'pre',baseline_stage:'pre',
    line_from:null,line_to:null,odds_to:'2.06',ts:'2026-12-13T06:24:21.282049Z',quote_at:'2026-12-13T06:20:48Z',observed_at:'2026-12-13T06:22:25Z'}
];
const alerts=samples.map(m=>({sourceId:m.event_id,book:m.book,type:'logged',stage:m.stage,period:m.period,mtype:m.mtype,
    line:null,selection:m.selection,ts:m.ts.replace('Z','+00:00'),of:2.55,ot:Number(m.odds_to)}));
const price={...alerts[0],type:'price',lf:null,lt:null,baselineStage:'pre',
  quoteAt:samples[0].quote_at,collectedAt:samples[0].ts,observedAt:samples[0].observed_at};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){
  class Node {
    constructor(){this.isConnected=true;this.children=[];}
    append(...items){this.children.push(...items);}
    replaceChildren(...items){this.children=items;}
    setAttribute(){}
  }
  const nodes={'signal-info':new Node(),'signal-timing':new Node(),'source-status':new Node()};
  const calls=[];
  const c={setTimeout,clearTimeout,AbortController,document:{getElementById:id=>nodes[id],createElement:()=>new Node()},window:{},nodes,calls,
    BOOKS:{STOIXIMAN:{via:'PropLine'},PINNACLE_PL:{via:'PropLine World'}},eventById:new Map(),movesBy:{},
    Date:class extends Date{static now(){return now;}},slText:String,bookName:String,num:String,shownTime:String,marketText:r=>r.selection,
    recordsFor:(kind,id,hot)=>hot[id]||[],moveMode:'drops',transientMatch:null,
    marketDrops:()=>c.groups,boardAlerts:()=>alerts,groups:[{lead:alerts[0],rows:alerts}],
    response:{data:samples},sb:{from(name){
      const params=[];
      calls.push({name,params});
      const chain=function(...args){params.push(args);return this;};
      return {select:chain,eq:chain,in:chain,limit:chain,abortSignal(signal){calls.at(-1).signal=signal;return c.response;}};
    }}};
  vm.runInNewContext(read('alerts.js')+'\n'+read('match-insights.js')+'\nthis.insights=matchInsights;',c);
  return c;
}
test('Two prices on the same market use their own provider and record times, including subsecond timestamps',async()=>{
  const {insights,calls,movesBy}=setup();
  movesBy[alerts[0].sourceId]=[samples[0]];
  const results=await insights.resolve(alerts);
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'line_moves');
  assert.deepEqual([...calls[0].params.find(p=>p[0]==='event_id')[1]],[3645355]);
  assert.equal(insights.duration(results[0].delay),'8′ 11″');
  assert.equal(insights.duration(results[1].delay),'3′ 33″');
  assert.equal(results[0].delay,insights.timing(price).delay);
  movesBy[alerts[1].sourceId]=[samples[1]];
  await insights.resolve(alerts);
  assert.equal(calls.length,1);
});
test('Reject near matches, conflicts, wrong markets, phases, provider aliases and handicap lines',()=>{
  const {findMove}=setup().insights;
  const row=alerts[0],m=samples[0];
  for(const change of [{event_id:10},{book:'BET365_5D'},{mtype:'HDP'},{period:'1H'},{selection:'HOME'},{stage:'live'},
    {line_from:0},{line_to:0},{odds_to:2.249},{ts:'2026-12-13T06:29:07.340087Z'}])
    assert.equal(findMove(row,[{...m,...change}]),null);
  assert.equal(findMove(row,[m,{...m}]),null);
  const hdp={...samples[1],mtype:'HDP',line_from:1.5,line_to:1.5};
  assert.equal(findMove({...alerts[1],mtype:'HDP',line:-1.5},[hdp]),hdp);
});
test('A snapshot, a future time or a copied poll stamp never substitutes for a provider time',()=>{
  const {timing}=setup().insights;
  for(const change of [{quoteAt:null,sourceAt:price.quoteAt},{observedAt:null},{collectedAt:'bad'},{baselineStage:'live'},
    {lf:1},{quoteAt:price.collectedAt},{observedAt:'2026-12-13T06:29:10Z'},{collectedAt:'2026-12-13T08:30:00Z'},
    {book:'BET365_5D'},{book:'STOIXIMAN',observedAt:price.quoteAt},{book:'PINNACLE_PL',observedAt:price.quoteAt},
    {book:'PL_UNLISTED',observedAt:price.quoteAt}]){
    const t=timing({...price,...change});
    assert.equal(t.source,null);assert.equal(t.delay,null);
  }
  assert.equal(timing(alerts[0]).delay,null);
  assert.equal(timing(alerts[0]).recorded,Date.parse(alerts[0].ts));
});
test('Timing for 100 books uses bounded lookups and matches every source individually',async()=>{
  const c=setup(),controller=new AbortController();
  const rows=Array.from({length:100},(_,i)=>({...alerts[0],book:'PL_REGIONAL_'+i}));
  Object.defineProperty(c,'response',{get(){
    const books=c.calls.at(-1).params.find(p=>p[0]==='book')[1];
    return {data:books.map(book=>({...samples[0],book}))};
  }});
  const results=await c.insights.resolve(rows,controller.signal);
  assert.equal(results.length,100);
  assert.ok(results.every(t=>t.delay===c.insights.timing(price).delay));
  assert.equal(c.calls.length,4);
  assert.ok(c.calls.every(call=>call.signal===controller.signal));
});
test('No timing reads on board renders, only one lookup when expanded, and no late overwrite on fixture change',async()=>{
  const c=setup(),info=c.nodes['signal-info'],panel=c.nodes['signal-timing'];
  const attach=()=>c.insights.attach({id:1},alerts[0]);
  let done;
  c.response=new Promise(resolve=>done=resolve);
  attach();attach();assert.equal(c.calls.length,0);
  info.open=true;info.ontoggle();attach();attach();assert.equal(c.calls.length,1);
  assert.equal(c.calls[0].params.filter(p=>p[0]==='ts')[0][1].length,2);
  const old=panel.children[1];
  info.open=false;info.ontoggle();assert.equal(c.calls[0].signal.aborted,true);
  c.response={data:samples};
  info.open=true;info.ontoggle();await settle();
  assert.equal(c.calls.length,2);
  assert.equal(panel.children[1].children[0].children.length,2);
  done({data:[]});await settle();assert.equal(old.children.length,0);
});
test('Feed status is outside the match list, available with keyboard, and inaccessible as a duplicate ID',()=>{
  const html=read('index.html');
  assert.match(html,/<dialog id="feedInfo" aria-labelledby="feed-title">/);
  assert.match(html,/<button[^>]*id="src"[^>]*aria-haspopup="dialog"/);
  assert.doesNotMatch(html.slice(html.indexOf('<div class="board">'),html.indexOf('<div class="detail">')),/feedInfo|bookStamps|feed-cadence|signal-info/);
  for(const id of ['feedInfo','src','bookStamps','snapshot-time','lineHealth','pair-health','incident-health','board-warning','board-fallback'])
    assert.equal(html.split('id="'+id+'"').length,2,id);
});
