import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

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
   setAttribute(k,v){this.attrs[k]=v},addEventListener(){},before(){},after(){},
   append(n){this.children.push(n);n.parentElement=this},add(n){this.append(n)},
   replaceChildren(){this.children=[]},showModal(){this.open=true},close(){this.open=false},
   get childElementCount(){return this.children.length},
   querySelector(){return node()},querySelectorAll(){return []},remove(){},
   find(css){if(this.className===css)return this;for(const n of this.children){const found=n.find?.(css);if(found)return found}}
  };
  if(id)ids[id]=e;
  return e;
 }
 for(const id of ['pauses','viewPauses','pFilters','pQuery','pStage','pBook','pFull','pOnly','pStar','pDrop','pClose','pList','pMsg','pBack','pMore'])node(id);
 for(const id of ['pOnly','pFull','pDrop','pStar'])node().append(ids[id]);
 ids.pStage.value='pre';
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
 const ctx={document:{getElementById:id=>ids[id],createElement:()=>node()},
  Option:class{constructor(label,value){this.label=label;this.value=value}},
  window:{slText:x=>x,slEnglish:english,slLocale:english?'en-GB':'el-GR'},location:{hash:''},
  sportEmoji:{},bookName:b=>b,setInterval:fn=>intervals.push(fn),boardRead:fn=>fn(),sb:{from:query,rpc:query}};
 vm.runInNewContext(code,ctx);
 return {ids,calls,intervals};
}
test('market pages are bounded, advance tied timestamps by id and do not poll',async()=>{
 const {ids,calls,intervals}=harness();
 ids.viewPauses.onclick();await tick();
 assert.equal(ids.pList.children.length,40);
 assert.equal(ids.pMore.hidden,false);
 assert.deepEqual(calls.map(c=>c.source),['pause_board','market_incidents','market_incidents']);
 assert.deepEqual(calls.map(c=>c.limit),[undefined,41,500]);
 intervals.forEach(fn=>fn());assert.equal(calls.length,3);
 ids.pMore.onclick();await tick();
 assert.equal(ids.pList.children.length,41);
 assert.equal(ids.pMore.hidden,true);
 assert.equal(calls[3].cursor,'ts.lt.'+entry.ts+',and(ts.eq.'+entry.ts+',id.lt.61)');
});
test('compare is on demand, history preserves filters and restores loaded cards',async()=>{
 const {ids,calls}=harness(false);
 ids.viewPauses.onclick();await tick();
 const card=ids.pList.children[0];
 assert.equal(card.find('pCompare').textContent,'Σύγκριση πριν / μετά');
 assert.equal(calls.some(c=>c.source==='line_moves'),false);
 await card.find('pCompare').onclick();await tick();
 assert.equal(calls.at(-1).source,'line_moves');
 assert.match(card.find('pGreen').textContent,/2,30 → 1,90/);
 card.find('pMatch').onclick();await tick();
 assert.equal(calls.at(-1).args.p_event,1);
 assert.equal(ids.pList.children.length,1);
 assert.equal(ids.pFilters.hidden,true);
 ids.pBack.onclick();
 assert.equal(ids.pFilters.hidden,false);
 assert.equal(ids.pList.children.length,40);
 const min=ids.pFilters.children.find(e=>e.id==='pMin');
 min.value='60';ids.pFilters.oninput({target:min});
 assert.equal(ids.pList.children.length,0);
 min.value='30';ids.pFilters.oninput({target:min});
 assert.equal(ids.pList.children.length,40);
 const market=ids.pFilters.children.find(e=>e.id==='pMarket');
 market.value='1H:HDP';ids.pFilters.oninput({target:market});await tick();
 assert.deepEqual(calls.at(-2).filters,{kind:'reopened',stage:'pre',period:'1H',mtype:'HDP'});
});
