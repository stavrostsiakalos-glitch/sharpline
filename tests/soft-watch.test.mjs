import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const desk=read('match-desk.js');
const code=desk.slice(desk.indexOf('async function paged'),desk.indexOf('async function loadHistory'))+
  ['alerts.js','fixture-phase.js','soft-watch.js'].map(read).join('\n')+'\nthis.watch=softWatch;';
const now=Date.parse('2026-12-13T10:00:00Z');
const stamp=offset=>new Date(now+offset).toISOString();
const fixture={id:1,ext_key:'is:123',sport:'football',league:'League',home:'A',away:'B',start_ts:stamp(60000),status:'pre'};
const second={...fixture,id:2,ext_key:'1xbet:456'};
const lead={sourceId:1,book:'CROWN',period:'FT',stage:'pre',selection:'AWAY',mtype:'HDP',line:0.5};
const move=(id,book,offset,extra={})=>({id,book,ts:stamp(offset),event_id:1,archive_fixture_id:11,stage:'pre',
  baseline_stage:'pre',selection:'AWAY',period:'FT',mtype:'HDP',line_from:'-0.5',line_to:-0.5,
  odds_from:'2.20',odds_to:'2.00',...extra});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

class Element {
  constructor(tag){this.tag=tag;this.children=[];this.textContent='';}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  text(){return [this.textContent,...this.children.map(n=>n.text())].join(' ');}
  find(tag){return this.tag===tag?this:this.children.map(n=>n.find(tag)).find(Boolean);}
}
function setup(rows){
  const summary=new Element('summary'),body=new Element('div');
  const panel={open:false,querySelector:s=>s==='summary'?summary:body};
  const calls=[],hidden=new Set(),movesBy={};
  const history=[fixture,second].map(s=>({...s,event_id:s.id,id:10+s.id}));
  const responses={line_moves:{data:rows},board_fixture_history:{data:history}};
  const books={CROWN:{sharp:true},PINNACLE:{sharp:true},COMPARE:{comparisonOnly:true}};
  const env={document:{getElementById:()=>panel,createElement:t=>new Element(t)},slEnglish:true,
    F:{minDrop:18},BOOKS:books,bookInfo:b=>books[b],bookOn:b=>!hidden.has(b),bookName:String,
    validBookCode:b=>!!b,isOddsLinkBook:b=>b.startsWith('OL_')||b==='PINNACLE_OL',
    marketText:r=>r.selection,num:n=>n.toFixed(2),shownTime:t=>new Date(t).toISOString(),movesBy,
    sourcesFor:()=>[fixture,second],Date:class extends Date{static now(){return now;}},
    AbortController,setTimeout,clearTimeout,sb:{from(table){
      const params=[],call={table,params};
      calls.push(call);
      const chain=function(...args){params.push(args);return this;};
      return {select:chain,in:chain,is:chain,eq:chain,order:chain,abortSignal(signal){call.signal=signal;return this;},
        async range(first,last){params.push(['range',first,last]);const r=await responses[table];return r.error?r:{data:r.data.slice(first,last+1)}}};
    }}};
  vm.runInNewContext(code,env);
  const attach=(row=lead)=>env.watch.attach(fixture,row);
  const toggle=async()=>{panel.open=!panel.open;panel.ontoggle();await settle();};
  attach();
  return {env,attach,panel,body,summary,toggle,calls,movesBy,hidden,history,responses};
}

test('A single drop starts the timeline. Subsequent board moves need no more history requests',async()=>{
  const {panel,body,calls,toggle,attach,movesBy}=setup([move(1,'PL_LOCAL',-30000)]);
  assert.equal(panel.hidden,false);
  assert.equal(calls.length,0);
  await toggle();
  assert.equal(calls.length,2);
  assert.deepEqual([...calls[0].params.find(x=>x[0]==='event_id')[1]],[1,2]);
  for(const field of ['line_from','line_to'])assert.deepEqual([...calls[0].params.find(x=>x[0]===field)[1]],[0.5,-0.5]);
  assert.ok(calls.every(call=>call.params.some(([kind,first,last])=>kind==='range'&&first===0&&last===499)));
  assert.match(body.text(),/PL_LOCAL.*No second/);
  movesBy[2]=[move(2,'PINNACLE_PL',-1000,{event_id:2,archive_fixture_id:12,line_from:0.5,line_to:0.5,source_at:stamp(-60000)})];
  attach();
  assert.match(body.text(),/First recorded.*PL_LOCAL.*PINNACLE_PL Sharp/);
  assert.doesNotMatch(body.text(),/No second/);
  assert.equal(calls.length,2);
  await toggle();
  attach();
  assert.equal(calls.length,2);
});

test('Same-second ties, family deduplication, hidden books and exact step threshold',async()=>{
  const {toggle,attach,body,hidden}=setup([
    move(1,'BET365_MOVI',-30000,{line_from:0.5,line_to:0.5}),move(2,'PL_A',-29800),
    move(3,'BET365_5D',-5000,{odds_to:1.75}),move(4,'PL_B',-4000,{odds_from:2,odds_to:1.64}),
    move(5,'PINNACLE',-40000),move(6,'PINNACLE_PL',-3000),
    move(7,'OL_A',-55000),move(8,'PINNACLE_OL',-55000),move(9,'COMPARE',-55000)]);
  await toggle();
  assert.match(body.text(),/First recorded.*PINNACLE Sharp.*Same second.*BET365_MOVI.*PL_A.*PL_B/);
  assert.doesNotMatch(body.text(),/PINNACLE_PL|BET365_5D|OL_A|PINNACLE_OL|COMPARE/);
  hidden.add('PINNACLE');hidden.add('PINNACLE_PL');
  attach();
  assert.match(body.text(),/First recorded Same second/);
  assert.doesNotMatch(body.text(),/PINNACLE/);
  const input=body.find('input');
  input.checked=true;input.onchange();
  assert.match(body.text(),/First recorded.*BET365_5D.*PL_B/);
  assert.doesNotMatch(body.text(),/BET365_MOVI|PL_A|Same second/);
});

test('Ignore unrelated sources, revisions, prices, stages, periods, sides and line changes',async()=>{
  const invalid=[{event_id:99},{event_id:2},{archive_fixture_id:13},{archive_fixture_id:14},{archive_fixture_id:null},
    {period:'1H'},{period:'B365_GAME'},{mtype:'TOT'},{selection:'HOME'},{stage:'live'},{baseline_stage:null},
    {line_from:null},{line_to:0.5},{line_from:0.5,line_to:0.5},{odds_to:1},{odds_from:Infinity},
    {odds_to:2.4},{ts:stamp(1000)},{ts:'invalid'}];
  const {body,toggle,history}=setup([move(101,'GOOD',-15000),...invalid.map((fields,i)=>move(i,'BAD'+i,-50000,fields))]);
  history.push({...history[0],id:13,home:'Other'},{...history[0],id:14,start_ts:stamp(90000)});
  await toggle();
  assert.match(body.text(),/GOOD/);
  assert.doesNotMatch(body.text(),/BAD/);
});

test('Cancelled and failed requests never replace the next market or auto-retry',async()=>{
  const {panel,body,calls,responses,attach,toggle}=setup([]);
  let finish;
  responses.line_moves=new Promise(resolve=>{finish=resolve;});
  await toggle();
  attach({...lead,selection:'HOME'});
  assert.equal(panel.open,false);
  assert.ok(calls.every(c=>c.signal.aborted));
  responses.line_moves={error:'Unavailable'};
  await toggle();
  finish({data:[move(1,'OLD',-5000)]});
  await settle();
  assert.match(body.text(),/unavailable/);
  assert.doesNotMatch(body.text(),/OLD/);
  attach({...lead,selection:'HOME'});
  assert.equal(calls.length,4);
  for(const fields of [{sourceId:3},{stage:'live'},{type:'reversal'},{lineChanged:true},{incident:true},
    {line:null},{fixtureSnapshot:{...fixture,away:'Other'}},{kickoffAt:stamp(70000)}]){
    attach({...lead,...fields});
    assert.equal(panel.hidden,true);
  }
});

test('Line-free winner markets keep empty and partial histories explicit in Greek',async()=>{
  const {attach,body,toggle,env,history}=setup(Array.from({length:301},(_,i)=>move(i,'BAD',-20000)));
  env.slEnglish=false;
  history.pop();
  attach({...lead,mtype:'1X2',line:null});
  await toggle();
  assert.match(body.text(),/Δεν καταγράφηκε.*μέρος του ιστορικού/);
  env.movesBy[1]=[move(999,'PL_WIN',-2000,{mtype:'1X2',line_from:null,line_to:null})];
  attach({...lead,mtype:'1X2',line:null});
  assert.match(body.text(),/Πρώτη καταγραφή.*PL_WIN/);
});

test('A true hourly first drop can come after 500 rows and is not duplicated via another feed',async()=>{
  const change={mtype:'1X2',line_from:null,line_to:null};
  const rows=Array.from({length:501},(_,i)=>move(i,'OL_A',-25000,{...change,odds_to:2.3}));
  rows.push(move(513,'OL_A',-20000,change),move(514,'PL_A',-15000,change),move(515,'PINNACLE_OL',-9000,change));
  const {attach,body,toggle,calls}=setup(rows);
  attach({...lead,mtype:'1X2',line:null});
  await toggle();
  assert.match(body.text(),/First recorded.*OL_A.*PINNACLE_OL Sharp/);
  assert.doesNotMatch(body.text(),/PL_A/);
  assert.equal(calls.filter(c=>c.table==='line_moves').length,2);
});
