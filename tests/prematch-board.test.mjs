import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import board from '../prematch-board.js';
import ranking from '../prematch-rank.js';
import stats from '../statistics.js';

const {index,target}=board;
const now=Date.parse('2026-12-16T17:00:00Z'),d=86400000;
const at=offset=>new Date(now+offset).toISOString();
const fixture={id:1,status:'pre',sport:'futbol',league:'Cup',home:'A',away:'B',start_ts:at(300000)};
const price={stage:'pre',sourceId:1,type:'price',period:'FT',mtype:'1X2',selection:'HOME',line:null,
 book:'M',of:2.5,ot:1.75,ts:at(-30000),lf:null,lt:null,baselineStage:'pre'};
let seq=100;
function row(league,odds,options={}){
 const id=++seq;
 return {s:'futbol',origin:'board',l:league,b:'M',o:odds,d:16,h:'H'+id,a:'A'+id,c:[id,'pre','FT','1X2','HOME',null],
  sentAt:at(-d),kickoffAt:at(-d+300000),gradedAt:at(-d+9000000),linked:true,r:{score:'2-1'},...options};
}
const batch=(count,...args)=>Array.from({length:count},()=>row(...args));

test('The dynamic price badge reflects the most profitable price band within this league, independently of its league rank',()=>{
 const rows=[...batch(32,'Cup',1.72),...batch(15,'Cup',2.55),...batch(46,'Other',2.26)];
 const lookup=index(rows,stats.settle,30);
 const atPrice=odds=>lookup('futbol','Cup',odds,now,1);
 assert.equal(atPrice(1.88).league,null);
 assert.equal(atPrice(1.88).price.n,32);
 assert.equal(atPrice(1.88).price.range,ranking.band(1.88));
 assert.equal(atPrice(2.31).price,null);
 assert.equal(atPrice(2.5).price,null);
 assert.equal(lookup('futbol','Other',2.11,now,1).price.n,46);
 assert.equal(lookup('futbol','Cup',1.70,now,3).league.place,2);
 assert.equal(lookup('futbol','Cup',1.70,now,0).price,undefined);
 assert.equal(lookup('tennis','Cup',1.70,now,1).price,undefined);
});
test('Top history uses only confirmed earlier results and expires observations exactly after 90 days',()=>{
 const rows=[
  ...batch(30,'Cup',2,{sentAt:at(-90*d),kickoffAt:at(-90*d+300000),gradedAt:at(-90*d+9000000)}),
  ...batch(30,'Cup',1.60,{gradedAt:at(0)}),
  ...batch(100,'Other',2.80,{origin:'legacy'}),...batch(100,'Other',2.80,{origin:'mine'}),
  ...batch(100,'Other',3.3,{c:[7,'live','FT','1X2','HOME',null]}),
  ...batch(100,'Other',3.3,{linked:false}),...batch(100,'Other',2,{r:null}),
  ...batch(100,'Other',2,{gradedAt:null}),...batch(100,'Other',2,{gradedAt:at(-2*d)}),
  ...batch(100,'Other',2,{r:{score:'0-1'}})
 ];
 const lookup=index(rows,stats.settle,30);
 assert.equal(lookup('futbol','Cup',2,now,1).price.n,30);
 assert.equal(lookup('futbol','Cup',1.69,now,1).price,null);
 assert.equal(lookup('futbol','Cup',2,now+1,1).price,null);
 assert.equal(lookup('futbol','Cup',1.69,now+1,1).price.n,30);
 assert.equal(lookup('futbol','Other',2,now,3).league,null);
});
test('The two time indexes match the full report over changing grades, ranks and expirations',()=>{
 const sample=Array.from({length:600},(_,i)=>{
  const sent=-d*(i%95+1);
  return row('L'+(i%7),[1.6,1.8,2.1,2.55][i%4],{sentAt:at(sent),kickoffAt:at(sent+3600000),
   gradedAt:at(sent+7200000+(i%31)*3600000),r:{score:i%3===0?'0-1':'1-0'}});
 });
 const lookup=index(sample,stats.settle,5);
 for(const stamp of [now-65*d,now-30*d,now-10*d,now-2000,now]){
  const list=sample.filter(r=>Date.parse(r.gradedAt)<stamp&&Date.parse(r.sentAt)>=stamp-90*d);
  const opts={min:5,positive:true,sport:'futbol'};
  const leagues=ranking.rank(list,stats.summary,opts).slice(0,5);
  for(const name of new Set(list.map(r=>r.l))){
   const bands=ranking.rank(list,stats.summary,{...opts,by:'band',league:name}).slice(0,3);
   for(const odds of [1.60,1.75,2.20,2.50]){
    const result=lookup('futbol',name,odds,stamp,5,3);
    const expected=leagues.findIndex(x=>x.league===name)+1;
    const matched=bands.findIndex(x=>x.band===ranking.band(odds))+1;
    assert.equal(result.league?.place||0,expected);
    assert.equal(result.price?.place||0,matched);
   }
  }
 }
});
test('Only eligible pre-match price drops can produce a badge; the bold quote determines the band',()=>{
 const get=(r={},e={},path=null)=>target(fixture,{...fixture,...e},{...price,...r},path,now);
 assert.equal(get().o,1.75);
 assert.equal(get({},{},{first:2.45,end:1.59}).o,1.59);
 assert.equal(get({},{},{first:2.45,end:2.41,recovery:90}),null);
 for(const diff of [{status:'live'},{snapshotOnly:true},{start_ts:at(0)},{id:2}])assert.equal(get({},diff),null);
 for(const diff of [{stage:'live'},{lineChanged:true},{baselineStage:'live'},{fixtureSnapshot:{home:'New'}},
  {archived:true},{type:'reversal'},{incident:true},{lf:0},{ot:3},{ts:at(1)},{kickoffAt:at(10)}])
  assert.equal(get(diff),null);
});
const scripts=['prematch-rank.js','prematch-learning.js','prematch-board.js']
 .map(p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')).join('\n');
function mount(league='Cup',english=false,store=new Map()){
 const listeners={},event={...fixture,league};
 const select={value:'',options:['','league','price','both'].map(value=>({value})),addEventListener:(type,fn)=>listeners[type]=fn};
 const root={addEventListener:(type,fn,capture)=>{assert.equal(capture,true);listeners[type]=fn}};
 const ctx={document:{getElementById:id=>id==='rows'?root:select},eventById:new Map([[1,event]]),
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},sportScope:()=>'futbol',slEnglish:english,
  Date:class extends Date{static now(){return now}},moveMode:'drops',filter:'pre',
  pricePaths:{get:()=>null},openTopStats:o=>ctx.request=o};
 ctx.window=ctx;
 vm.runInNewContext(scripts,ctx);
 const panel=ctx.prematchBoard;
 return {listeners,store,event,select,panel,ctx};
}
test('Real in-card tags drill into the matching ranking, are safe to insert, and clear when locked',()=>{
 const league='Cup $& "><script>alert()</script>',{listeners,event,panel,ctx}=mount(league);
 panel.update({rows:batch(120,league,1.89),...stats});
 const html=panel.decorate(event,price,'<div class="pattern-tags"><span>Pace</span></div>');
 assert.ok(html.includes('★ Top λίγκα'));
 assert.ok(html.includes('1,70–&lt;2,00'));
 assert.ok(html.startsWith('<div class="pattern-tags"><span>Pace</span><span class="pm-top'));
 assert.ok(!html.includes('<script>'));
 const extra=panel.extra(event,price);
 assert.match(extra,/Θετικό ιστορικό.*120 αγώνες.*ROI/);
 assert.match(extra,/pm-plot/);
 assert.ok(!extra.includes('<script>'));
 const top=[...html.matchAll(/data-top="([^"]+)"/g)][1][1].replaceAll('&quot;','"')
  .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
 const ev={target:{closest:()=>({dataset:{top}})},type:'keydown',key:'Enter',preventDefault(){},stopPropagation(){}};
 listeners.keydown(ev);
 assert.equal(ctx.request.by,'band');assert.equal(ctx.request.league,league);
 assert.equal(ctx.request.band,ranking.band(1.89));
 ctx.request=null;panel.clear();listeners.keydown(ev);
 assert.equal(panel.extra(event,price),'');assert.equal(panel.markup(event,price),'');assert.equal(ctx.request,null);
});
test('Quick filters are scoped, reversible and disabled on live or when badges are switched off',()=>{
 const {panel,ctx,select,listeners,store,event}=mount('Cup',true);
 panel.settingsChanged({limit:1});
 panel.update({rows:[...batch(35,'Cup',1.72),...batch(60,'League',2.2)],...stats});
 assert.match(panel.markup(event,price),/1\.70–&lt;2\.00/);
 assert.match(panel.extra(event,price),/Small sample/);
 select.value='both';listeners.change();
 assert.equal(store.get('sl-top-mode:futbol'),'both');
 assert.equal(panel.accepts(event,price),false);
 select.value='price';listeners.change();assert.equal(panel.accepts(event,price),true);
 select.value='both';listeners.change();
 panel.settingsChanged({limit:3,min:30});
 assert.ok(panel.accepts(event,price));
 panel.settingsChanged({limit:3,min:50});
 assert.ok(!panel.accepts(event,price));
 ctx.sportScope=()=>'tennis';panel.sync();assert.equal(select.value,'');
 ctx.sportScope=()=>'futbol';panel.sync();assert.equal(select.value,'both');
 ctx.filter='live';panel.sync();assert.ok(select.hidden&&panel.accepts(event,price));assert.equal(panel.extra(event,price),'');
 ctx.filter='pre';panel.settingsChanged({limit:0,priceLimit:0,min:30});
 assert.ok(select.hidden&&panel.accepts(event,price));assert.equal(panel.markup(event,price),'');
});
test('A standalone PropLine price can match the league and price without borrowing a settlement rule',()=>{
 const {panel,ctx,select,event,listeners}=mount('NBA',true);
 const extra={...event,id:-200,sport:'basket',wideOnly:true};
 ctx.eventById.set(extra.id,extra);
 const rows=batch(42,'NBA',2.2,{s:'basket',r:{score:'120-108'}})
  .map(x=>({...x,c:[x.c[0],'pre','B365_GAME','1X2','HOME',null]}));
 panel.update({rows,...stats});
 const wide={...price,wide:true,ot:2.08,of:2.7,sourceId:extra.id,period:'GR_GAME',
  feed:'PropLine',book:'POLYMARKET',collectedAt:price.ts,observedAt:at(-5),kickoffAt:extra.start_ts};
 select.value='both';listeners.change();
 assert.ok(panel.accepts(extra,wide));
 const tags=panel.decorate(extra,wide,'<div>PropLine</div>');
 assert.match(tags,/Top league/);
 assert.match(tags,/Top 2.00–&lt;2.50/);
 assert.ok(!panel.accepts(extra,{...wide,ot:1.75}));
 assert.equal(panel.extra(extra,wide),'');
 assert.equal(panel.markup(extra,{...wide,observedAt:at(30000)}),'');
});

test('Five leagues per sport and a separate price limit survive rank changes and disabled states',()=>{
 const rows=['A','B','C','D','E','F'].flatMap((league,i)=>batch(70-i*5,league,1.8));
 const foreign=batch(200,'Different sport',1.8,{s:'basket',r:{score:'92-78'}})
  .map(x=>({...x,c:[x.c[0],'pre','B365_GAME','1X2','HOME',null]}));
 const lookup=index([...rows,...foreign],stats.settle,30);
 assert.equal(lookup('futbol','D',1.8,now,5,1).league.place,4);
 assert.equal(lookup('futbol','E',1.8,now,5,1).league.place,5);
 assert.equal(lookup('futbol','F',1.8,now,5,1).league,null);
 assert.equal(lookup('basket','Different sport',1.8,now,5,1).league.place,1);
 assert.equal(lookup('futbol','D',1.8,now,3,1).league,null);
 const {panel,ctx,select,listeners,event}=mount('E',true);
 assert.equal(panel.getSettings().limit,5);assert.equal(panel.getSettings().priceLimit,1);
 panel.update({rows,...stats});
 const html=panel.markup(event,price);
 assert.match(html,/★ Top league #5/);
 assert.match(html,/◆ Top 1\.70–&lt;2\.00<\/span>/);
 const top=html.match(/data-top="([^"]+)"/)[1].replaceAll('&quot;','"');
 const ev={target:{closest:()=>({dataset:{top}})},type:'click',preventDefault(){},stopPropagation(){}};
 listeners.click(ev);
 assert.equal(ctx.request.by,'league');assert.equal(ctx.request.league,'E');assert.equal(ctx.request.sport,'futbol');
 select.value='league';listeners.change();
 assert.ok(panel.accepts(event,price));
 panel.settingsChanged({limit:3});
 assert.ok(!panel.accepts(event,price));
 assert.match(panel.markup(event,price),/◆ Top 1\.70–&lt;2\.00<\/span>/);
 assert.doesNotMatch(panel.markup(event,price),/Top league/);
 panel.settingsChanged({limit:0});
 assert.equal(select.value,'');assert.ok(!select.hidden);
 assert.deepEqual(select.options.filter(x=>x.disabled).map(x=>x.value),['league','both']);
 assert.ok(panel.accepts(event,price));
 ctx.request=null;listeners.click(ev);assert.equal(ctx.request,null);
 select.value='price';listeners.change();assert.ok(panel.accepts(event,price));
 panel.settingsChanged({limit:5,priceLimit:0});
 assert.equal(select.value,'');assert.ok(!select.hidden);
 assert.deepEqual(select.options.filter(x=>x.hidden).map(x=>x.value),['price','both']);
 assert.match(panel.markup(event,price),/Top league #5/);
 assert.doesNotMatch(panel.markup(event,price),/◆ Top/);
 panel.settingsChanged({priceLimit:1});
 assert.equal(select.value,'price');
});
test('Existing choices migrate once, retaining the original odds count and opt-out',()=>{
 for(const old of [0,1,3]){
  const store=new Map([['sl-top-badges-v1',JSON.stringify({min:50,limit:old})]]);
  const {panel}=mount('Cup',false,store);
  const expected={min:50,limit:old===0?0:5,priceLimit:old};
  assert.deepEqual({...panel.getSettings()},expected);
  assert.deepEqual(JSON.parse(store.get('sl-top-badges-v2')),expected);
  panel.settingsChanged({limit:1});
  assert.deepEqual({...mount('Cup',false,store).panel.getSettings()},{...expected,limit:1});
 }
});
test('Selecting top five leagues does not promote second-place odds in a league',()=>{
 const {panel,event,select,listeners}=mount('Cup',true);
 panel.update({rows:[...batch(40,'Cup',1.75),...batch(40,'Cup',2.2)],...stats});
 select.value='both';listeners.change();
 assert.ok(!panel.accepts(event,price));
 assert.match(panel.markup(event,price),/Top league #1/);
 assert.doesNotMatch(panel.markup(event,price),/◆ Top/);
 panel.settingsChanged({priceLimit:3});
 assert.ok(panel.accepts(event,price));
 assert.match(panel.markup(event,price),/◆ Top 1\.70–&lt;2\.00 #2/);
 panel.settingsChanged({limit:1});
 assert.ok(panel.accepts(event,price));
 assert.match(panel.markup(event,price),/◆ Top 1\.70–&lt;2\.00 #2/);
});

test('Badge availability distinguishes locked, loading, delayed and empty history without relaxing eligibility',()=>{
 const {panel,ctx,select,event}=mount();
 select.dataset={};
 const state=()=>{panel.sync();return select.dataset.topState};
 assert.equal(state(),'locked');
 panel.status('loading');assert.equal(state(),'loading');
 panel.status('retry');assert.equal(state(),'retry');
 panel.update({rows:batch(29,'Cup',1.72),...stats});
 assert.equal(state(),'ready');
 assert.equal(panel.markup(event,price),'');
 ctx.snapshotFailures=1;assert.equal(state(),'delayed');
 assert.ok(select.hidden&&panel.accepts(event,price));
 ctx.snapshotFailures=0;assert.equal(state(),'ready');
 ctx.filter='live';assert.equal(state(),'inactive');
 ctx.filter='pre';panel.settingsChanged({limit:0,priceLimit:0});
 assert.equal(state(),'disabled');
 panel.clear();assert.equal(state(),'locked');
});
