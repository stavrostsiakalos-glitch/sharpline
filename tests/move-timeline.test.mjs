import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const script=['alerts.js','fixture-phase.js','move-timeline.js'].map(name=>
  readFileSync(new URL('../'+name,import.meta.url),'utf8')).join('\n');
const now=Date.parse('2026-12-14T05:30:00Z');
const at=n=>new Date(now+n*1000).toISOString();
const e={id:1,home:'A',away:'B',sport:'football',league:'L',ext_key:'is:1',start_ts:at(3600),status:'pre'};
const other={...e,id:2,ext_key:'1xbet:2'};
const base={book:'CROWN',period:'FT',stage:'pre',selection:'AWAY',mtype:'HDP',line:0.5};
const move={...base,sourceId:1,eventId:1,collectedAt:at(-300),ts:at(-330),of:2.5,ot:2,lf:0.5,lt:0.5,baselineStage:'pre'};
const quote={...base,event_id:1,phase:'Pre-match',sourceStatus:'pre',seen_at:at(-3),ts:at(-4),odds:2.2};
const pause={...base,event_id:1,kind:'suspended',line:-0.5,ts:at(-10)};

class Element {
  constructor(tag){this.tag=tag;this.textContent='';this.children=[];}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(k,v){this[k]=v;}
  text(){return [this.textContent,...this.children.map(n=>n.text())].join(' ');}
}
function setup({lead=move,alerts=[lead],raw=[],quotes=[quote],incidents=[],en=true,sources=[e,other]}={}){
  const body=new Element('div'),summary=new Element('summary');
  const panel={open:false,isConnected:true,querySelector:selector=>selector==='summary'?summary:body};
  let calls=0,delayed=false,expiry;
  const ctx={
    document:{getElementById:()=>panel,body:{classList:{contains:()=>delayed}},createElement:t=>new Element(t)},
    desk:{id:1,rows:quotes},incidentsBy:{1:incidents},incidentsReadable:true,
    slEnglish:en,bookName:String,quoteFreshMs:()=>60000,num:n=>Number(n).toFixed(2),shownTime:t=>t.slice(11,19),
    moveStage:()=> 'pre',sourcesFor:()=>sources,detailAlerts:()=>alerts,deskBookOn:b=>b!=='HIDDEN',
    marketText:r=>[r.period,r.mtype,r.selection,r.line,r.subject,r.variant].join(' '),
    observationRows:()=>{calls++;return raw;},
    Date:class extends Date{static now(){return now;}},
    setTimeout:(f,ms)=>{expiry={f,ms};return 1;},clearTimeout:()=>{expiry=null;}
  };
  vm.runInNewContext(script,ctx);
  const api=ctx.moveTimeline;
  api.attach(e,lead);
  return {body,summary,panel,ctx,api,get calls(){return calls;},get expiry(){return expiry;},
    delay(){delayed=true;},open(){panel.open=true;panel.ontoggle();},get menu(){return body.children[0];},
    get list(){return body.children[1];},get text(){return this.list.text();}};
}

test('lazy oldest-first captures, grouping only identical selections. A rise keeps its own book and baseline',()=>{
  const earlier={...move,sourceId:2,book:'1XBET',of:3,ot:2.4,collectedAt:at(-350),ts:at(-355)};
  const rise={...move,sourceId:2,book:'1XBET',of:2.4,ot:2.46,collectedAt:at(-2),ts:at(-359)};
  const invalid=[{period:'1H'},{stage:'live'},{selection:'HOME'},{line:0,lf:0,lt:0},{lf:1},{incident:true},
    {lineChanged:true},{book:'HIDDEN'},{book:'INVALID',fixtureSnapshot:{...e,home:'Elsewhere'}},
    {sourceId:999},{eventId:9},{kickoffAt:at(500)},{baselineStage:'live'},{ot:Infinity},{collectedAt:at(2)},
    {baselineStage:null},{archiveContext:true}].map(x=>({...move,of:7,...x}));
  const s=setup({raw:[move,earlier,rise,...invalid]});
  assert.equal(s.calls,0);
  assert.match(s.summary.text(),/Moves & last prices/);
  s.open();
  assert.equal(s.menu.children.length,1);
  assert.equal(s.list.children.length,3);
  assert.match(s.text,/1XBET.*3.00 → 2.40.*CROWN.*2.50 → 2.00.*1XBET.*2.40 → 2.46/);
  assert.doesNotMatch(s.text,/7.00/);
  assert.match(s.body.text(),/Sources refresh at different times/);
});
test('same second observations stay separate. A logged opening does not replace an actual step',()=>{
  const log={...move,type:'logged',of:4,baselineKind:'opening'};
  const s=setup({lead:log,raw:[move,{...move,book:'OTHER',of:3}]});
  s.open();
  assert.equal(s.list.children.length,2);
  assert.match(s.text,/2.50 → 2.00.*3.00 → 2.00/);
  assert.doesNotMatch(s.text,/4.00/);
});
test('quote freshness is independent of other books, fixtures, line, phase and ambiguous updates',()=>{
  const s=setup();
  s.open();
  assert.match(s.text,/Rebounded · 2.20/);
  assert.equal(s.expiry.ms,57000);
  for(const overrides of [{book:'OTHER'},{event_id:2},{period:'1H'},{mtype:'TOT'},{selection:'HOME'},
    {sourceStatus:'live'},{stage:'live'},{phase:'Live'},{line:-0.5},{line:null},{source_at:at(-301)},
    {seen_at:at(10)},{source_at:at(10)},{seen_at:at(-300)},{odds:1},{ts:null}]){
    s.ctx.desk.rows=[{...quote,...overrides}];
    s.api.refresh(e);
    assert.match(s.text,/Unconfirmed/,JSON.stringify(overrides));
  }
  s.ctx.desk.rows=[quote,{...quote,odds:2.45}];
  s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
  s.ctx.desk.rows=[{...quote,source_at:at(-110),ts:at(-115)}];
  s.api.refresh(e);
  assert.match(s.text,/Stale quote · 2.20/);
  assert.doesNotMatch(s.text,/Rebounded/);
  s.ctx.desk.rows=[quote];
  s.delay();s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
});
test('only exact suspension evidence can override a quote, reopening needs a new quote',()=>{
  const incidents=[{...pause,line:0.5},{...pause,period:'1H'}];
  const s=setup({incidents});
  s.open();
  assert.match(s.text,/Rebounded/);
  incidents.push(pause);
  s.api.refresh(e);
  assert.match(s.text,/Closed/);
  assert.doesNotMatch(s.text,/2.20/);
  incidents.push({...pause,kind:'reopened',ts:at(-2)});
  s.api.refresh(e);
  assert.match(s.text,/Reopened · no new price/);
  s.ctx.desk.rows=[{...quote,seen_at:at(-1),ts:at(-1),odds:1.95}];
  s.api.refresh(e);
  assert.match(s.text,/Lower · 1.95/);
  s.ctx.incidentsReadable=false;s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
});
test('wide markets isolate feed, subject and variant. Preserve manual choice through data refresh',()=>{
  const lead={...move,wide:true,feed:'Alpha',mtype:'SHOTS',subject:'Sam',variant:'shots',observedAt:at(-10)};
  const alerts=[lead,{...lead,subject:'Jo',ot:1.9},{...lead,variant:'assists',ot:1.8},{...lead,feed:'Beta',ot:1.7}];
  const s=setup({lead,alerts,en:false});
  s.open();
  assert.equal(s.menu.children.length,4);
  assert.match(s.summary.text(),/Κινήσεις/);
  assert.match(s.text,/Ίδια απόδοση · 2.00/);
  s.menu.value=s.menu.children[1].value;
  s.menu.onchange();
  assert.match(s.text,/Ίδια απόδοση · 1.90/);
  s.api.attach(e,lead);
  assert.match(s.text,/Ίδια απόδοση · 1.90/);
  assert.doesNotMatch(s.text,/2.20/);
  s.panel.open=false;s.panel.ontoggle();
  assert.equal(s.expiry,null);
});
test('no unsupported line-only or suspended market arrow. Historical captures do not claim a current price',()=>{
  assert.equal(setup({lead:{...move,lineChanged:true}}).panel.hidden,true);
  assert.equal(setup({lead:{...move,incident:true}}).panel.hidden,true);
  const s=setup({sources:[{...e,status:'ended'}]});
  s.open();assert.match(s.text,/Unconfirmed/);
});
test('a recently written unchanged price is a capture only. Older changes do not count as a rebound',()=>{
  const lead={...move,collectedAt:at(-10),observedAt:at(-11)};
  const s=setup({lead,quotes:[{...quote,odds:2,ts:at(-10),seen_at:at(-11)}]});
  s.open();
  assert.match(s.text,/Captured price · 2.00/);
  s.ctx.desk.rows=[{...quote,ts:at(-25)}];
  s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
  s.ctx.desk.rows=[{...quote,kickoff:at(3700)}];
  s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
});
test('live source freshness expires and a second fixture cannot repaint old rows',()=>{
  const live={...e,status:'live',start_ts:at(-500),updated_at:at(-1)};
  const lead={...move,stage:'live',baselineStage:'live'};
  const q={...quote,stage:'live',sourceStatus:'live',phase:'Live'};
  const s=setup({lead,sources:[live],quotes:[q]});
  s.open();
  assert.match(s.text,/Rebounded/);
  s.ctx.desk.id=2;
  s.api.refresh(other);
  assert.match(s.text,/Rebounded/);
  s.api.refresh(e);
  assert.match(s.text,/Unconfirmed/);
  s.ctx.desk.id=1;s.api.refresh(e);
  s.ctx.Date=class extends Date{static now(){return now+60001;}};
  s.expiry.f();
  assert.match(s.text,/Stale quote/);
});
