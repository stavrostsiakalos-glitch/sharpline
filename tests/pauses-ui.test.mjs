import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const loader=readFileSync(new URL('../pause-comparisons.js',import.meta.url),'utf8');
const code=readFileSync(new URL('../pauses.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const base={event_id:1,stage:'pre',period:'1H',book:'A',mtype:'HDP',line:-.25,suspended_at:'2026-12-14T12:00:00Z'};
const close={...base,ts:base.suspended_at,source_at:base.suspended_at,kind:'suspended'};
const entry={...base,ts:'2026-12-14T12:30:00Z',source_at:'2026-12-14T12:30:00Z',kind:'reopened',prices:{HOME:1.9,AWAY:2}};
const summary={...base,id:2,home:'Home',away:'Away',sport:'soccer',league:'Test',started:close.ts,ended:entry.ts,prices:entry.prices};
function harness(english=true){
 const ids={},calls=[],intervals=[];
 function node(id){
  const e={id,children:[],value:'',checked:false,attrs:{},textContent:'',
   classList:{add(){},remove(){},toggle(){}},focus(){},scrollTop:0,
   setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},addEventListener(){},before(){},after(){},
   append(n){this.children.push(n);n.parentElement=this},add(n){this.append(n)},
   replaceChildren(){this.children=[]},
   get childElementCount(){return this.children.length},
   querySelector(){return node()},querySelectorAll(){return []},remove(){},
   find(css){if(this.className===css)return this;for(const n of this.children){const found=n.find?.(css);if(found)return found}}
  };
  if(id)ids[id]=e;
  return e;
 }
 for(const id of ['pauses','pToggle','pBoard','pDetail','pSearch','dropScreen','pInfo','pCount','pNote','pTabs','pReload','filt','viewPauses','pFilters','pQuery','pStage','pBook','pFull','pOnly','pStar','pDrop','pClose','pList','pMsg','pBack','pMore'])node(id);
 for(const id of ['pOnly','pFull','pDrop','pStar'])node().append(ids[id]);
 ids.pauses.hidden=true;ids.pStage.value='pre';
 function query(source,args){
  const call={source,args,filters:{}};calls.push(call);
  return {select(){return this},gte(){return this},lte(){return this},order(){return this},
   eq(k,v){call.filters[k]=v;return this},in(){return this},or(cursor){call.cursor=cursor;return this},
   limit(n){call.limit=n;return this},
   abortSignal(){
    if(source==='pause_board')return {data:{rows:[summary]}};
    if(source==='market_incidents'){
     if(call.filters.kind==='suspended')return {data:[close]};
     return {data:Array.from({length:call.cursor?1:41},(_,i)=>({...entry,id:call.cursor?60:100-i}))};
    }
    if(source==='line_moves')return {data:[{...base,baseline_stage:'pre',selection:'HOME',line_from:-.25,line_to:-.25,
     quote_at:entry.ts,observed_at:entry.ts,baseline_at:'2026-12-14T11:59:05Z',odds_from:2.3,odds_to:1.9}]};
    throw Error(source);
   }};
 }
 const ctx={document:{getElementById:id=>ids[id],createElement:()=>node(),querySelector:()=>null,querySelectorAll:()=>[]},
  filter:'pre',sportFilter:'',sportSelectionLabel:()=>'',history:{pushState(){},replaceState(){}},slText:x=>x,
  Option:class{constructor(label,value){this.label=label;this.value=value}},
  window:{addEventListener(){},slText:x=>x,slEnglish:english,slLocale:english?'en-GB':'el-GR'},location:{hash:''},
  sportEmoji:{},bookName:b=>b,setInterval:fn=>intervals.push(fn),boardRead:fn=>fn(),sb:{from:query,rpc:query}};
 vm.runInNewContext(loader+'\n'+code,ctx);
 return {ids,calls,intervals,view:ctx.pauseView};
}
test('market pages are bounded, advance tied timestamps by id and do not poll',async()=>{
 const {ids,calls,intervals}=harness();
 ids.viewPauses.onclick();await tick();
 assert.equal(ids.pList.children.length,40);
 assert.equal(ids.pMore.hidden,false);
 assert.deepEqual(calls.map(c=>c.source),['pause_board','market_incidents','market_incidents','line_moves']);
 assert.deepEqual(calls.map(c=>c.limit),[undefined,41,500,251]);
 intervals.forEach(fn=>fn());assert.equal(calls.length,4);
 ids.pMore.onclick();await tick();
 assert.equal(ids.pList.children.length,41);
 assert.equal(ids.pMore.hidden,true);
 assert.equal(calls[4].cursor,'ts.lt.'+entry.ts+',and(ts.eq.'+entry.ts+',id.lt.61)');
});
test('the board opens inline, shows every comparison immediately and restores history',async()=>{
 const {ids,calls,view}=harness(false);
 ids.viewPauses.onclick();await tick();
 assert.equal(view.active,true);
 assert.equal(ids.pauses.hidden,false);
 assert.equal(ids.dropScreen.hidden,true);
 assert.equal(ids.pFilters.hidden,true);
 const card=ids.pList.children[0];
 assert.equal(card.find('pCompare'),undefined);
 assert.equal(calls.filter(c=>c.source==='line_moves').length,1);
 for(const row of ids.pList.children){
  assert.equal(row.find('pBefore').textContent,'2,30');
  assert.equal(row.find('pAfter').textContent,'1,90');
  assert.equal(row.find('pGreen').textContent,'-17,4%');
 }
 assert.equal(ids.pDetail.find('pBefore').textContent,'2,30');
 view.toggleFilters();assert.equal(ids.pFilters.hidden,false);
 ids.pBoard.scrollTop=280;
 card.find('pMatch').onclick();await tick();
 assert.equal(calls.filter(c=>c.source==='pause_board').at(-1).args.p_event,1);
 assert.equal(ids.pList.children.length,1);
 assert.equal(ids.pFilters.hidden,true);
 ids.pBack.onclick();await tick();
 assert.equal(ids.pBoard.scrollTop,280);
 assert.equal(ids.pFilters.hidden,false);
 assert.equal(ids.pList.children.length,40);
 const min=ids.pFilters.children.find(e=>e.id==='pMin');
 min.value='60';ids.pFilters.oninput({target:min});
 assert.equal(ids.pList.children.length,0);
 min.value='30';ids.pFilters.oninput({target:min});
 assert.equal(ids.pList.children.length,40);
 const market=ids.pFilters.children.find(e=>e.id==='pMarket');
 market.value='1H:HDP';ids.pFilters.oninput({target:market});await tick();
 assert.deepEqual(calls.filter(c=>c.filters.kind==='reopened').at(-1).filters,
   {kind:'reopened',stage:'pre',period:'1H',mtype:'HDP'});
 ids.pClose.onclick();
 assert.equal(view.active,false);
 assert.equal(ids.dropScreen.hidden,false);
 assert.equal(ids.filt.attrs['aria-controls'],'cf-dialog');
});
test('pre and live apply to the inline board and other phases return to the usual scanner',async()=>{
 const {ids,calls,view}=harness();
 ids.viewPauses.onclick();await tick();
 assert.equal(view.navigate('live'),true);await tick();
 assert.equal(calls.filter(c=>c.filters.kind==='reopened').at(-1).filters.stage,'live');
 assert.equal(view.navigate('history'),false);
 assert.equal(ids.pauses.hidden,true);
 assert.equal(ids.dropScreen.hidden,false);
});
test('the suspension board is a sibling of the main split, never a dialog',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 assert.match(html,/<section class="split" id="pauses"[^>]*hidden>/);
 assert.doesNotMatch(html,/<dialog id="pauses"/);
 assert.doesNotMatch(code,/showModal|pCompare/);
});
