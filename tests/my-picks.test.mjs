import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import picks from '../my-picks.js';
import stats from '../statistics.js';

const now=Date.parse('2026-12-16T22:04:35Z'),at=seconds=>new Date(now+seconds*1000).toISOString();
const source={id:123,status:'pre',sport:'futbol',league:'Cup',home:'A',away:'B',start_ts:at(925)};
const card={...source,id:5};
const drop={sourceId:123,rawId:9,stage:'pre',period:'FT',mtype:'HDP',selection:'AWAY',line:.25,
  type:'price',lf:.25,lt:.25,book:'CROWN',of:2,ot:1.75,ts:at(-60),baselineStage:'pre',baselineAt:at(-240)};
const quote={first:2.5,end:1.8,latestAt:now-5000,pace:{kind:'gradual'}};
const snapshot=(row={},path={},fixture={},e={})=>picks.snapshot({...card,...e},{...source,...fixture},
  {...drop,...row},{...quote,...path},now,180000);
const picked=snapshot();
const scope={today:'2026-12-17',days:2};
const report={...picked,origin:'board',sentAt:at(-900),o:2.5,r:{score:'0-0'},linked:true,
  close:1.65,closeAt:at(900),gradedAt:at(8000)};
const joined=(row={},p=picked)=>picks.join([p],[{...report,...row}],scope)[0];

test('Save the current quote on the raw source fixture and normalized away line at click time',()=>{
 assert.deepEqual(picked.c,[123,'pre','FT','HDP','AWAY',.25]);
 assert.equal(picked.b,'CROWN');
 assert.equal(picked.sentAt,at(0));
 assert.equal(picked.quoteAt,at(-5));
 assert.equal(picked.o,1.8);
 assert.ok(Math.abs(picked.d-28)<1e-10);
 assert.equal(picked.pace.kind,'gradual');
 assert.equal(snapshot({type:'logged',baselineKind:'opening'}).o,1.8);
 assert.equal(snapshot({},{paceAtSignal:true}).pace,null);
 assert.notEqual(picks.key(picked),picks.key(snapshot({book:'BET365_MOVI'})));
 assert.notEqual(picks.key(picked),picks.key(snapshot({period:'1H'})));
 assert.equal(picks.key(picked),picks.key(snapshot({rawId:10},{end:1.67})));
 assert.deepEqual(picks.clean({...picked,password:'pw',r:{score:'1-0'},close:3}),picked);
});
test('Reject expired, mismatched and ungradable rows',()=>{
 for(const r of [{stage:'live'},{archiveContext:true},{archived:true},{lineChanged:true},
  {type:'line'},{type:'reversal'},{incident:true},{wide:true},{baselineStage:'live'},{sourceId:99},
  {rawId:null},{period:'2H'},{selection:'OVER'},{line:null},{lf:0},{lt:.5},{ts:at(1)},
  {ts:'bad'},{collectedAt:'bad'},{observedAt:at(1)},{kickoffAt:at(1000)},{ot:0},
  {of:Infinity},{fixtureSnapshot:{home:'Changed'}}])
  assert.equal(snapshot(r),null,JSON.stringify(r));
 for(const p of [{latestAt:now+1},{latestAt:NaN},{latestAt:now-181000},{latestAt:now-61000},
  {latestAt:undefined},{end:NaN},{end:1},{end:2.5},{first:Infinity},{recovery:81}])
  assert.equal(snapshot({},p),null,JSON.stringify(p));
 for(const e of [{status:'live'},{snapshotOnly:true},{sport:'tennis'},{start_ts:at(-30)},{start_ts:at(0)}]){
  assert.equal(snapshot({},{},e),null);
  assert.equal(snapshot({},{},{},e),null);
 }
 assert.equal(picks.snapshot(card,source,drop,null,now,180000),null);
});
test('Personal settlement uses saved odds. The exact contract can share a score, only the same book can share CLV',()=>{
 const mine=joined();
 assert.equal(mine.origin,'mine');
 assert.equal(mine.at,'2026-12-17 00:04');
 assert.equal(mine.t,'2026-12-17 00:20');
 assert.equal(mine.lead,15);
 assert.equal(mine.close,1.65);
 assert.equal(stats.settle(mine).net,.4);
 assert.equal(stats.settle(report).net,.75);
 const other=joined({b:'PINNACLE'});
 assert.deepEqual(other.r,mine.r);
 assert.equal(other.close,null);
 for(const closeAt of [null,at(-1),at(0),at(925),at(1000)])assert.equal(joined({closeAt}).close,null);
 const alt={...picked,b:'BET365_MOVI'};
 const a=picks.join([picked,alt],[report],scope);
 assert.equal(a.length,2);
 assert.equal(a.filter(x=>x.close).length,1);
});
test('Wrong fixture, line, period, old archive or ambiguous score remains ungraded',()=>{
 for(const r of [{s:'tennis'},{h:'B',a:'A'},{l:'Other'},{origin:'legacy'},{kickoffAt:at(1200)},
  ...[999,'live','1H','TOT','HOME',-.25].map((v,i)=>({c:picked.c.with(i,v)}))]){
  const x=joined(r);
  assert.equal(x.linked,false);
  assert.equal(x.r,null);
  assert.equal(x.close,null);
  assert.equal(stats.settle(x).ungraded,true);
 }
 assert.equal(picks.join([picked],[report,{...report,r:{score:'2-1'}}],scope)[0].r,null);
 assert.equal(picks.join([picked],[],scope)[0].linked,false);
 assert.equal(joined({linked:false}).r,null);
 assert.equal(picks.join([picked],[report],{...scope,today:'2026-12-19'}).length,0);
 assert.equal(picks.join([picked],[report],{...scope,today:'2026-12-18'}).length,1);
});
const read=file=>readFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),'utf8');
const scripts=[read('match-desk.js').split('const contract =')[0],read('alerts.js'),read('drop-groups.js'),
  read('my-picks.js'),read('drop-cards.js')].join('\n');
function board({items=[drop],store=new Map(),english=false}={}){
 let click,status='',value=quote,invalid=false;
 const root={addEventListener:(type,fn)=>{if(type==='click')click=fn}};
 const ctx={e:card,items,slEnglish:english,slText:String,snapshotFailures:0,filter:'pre',moveMode:'drops',
  F:{dropBasis:'signal'},Date:class extends Date{static now(){return now}},
  document:{getElementById:key=>key==='rows'?root:null,body:{append(){}},
   createElement:()=>({setAttribute(){},set textContent(v){status=v}})},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},setTimeout(){},clearTimeout(){},
  eventById:new Map([[card.id,card],[source.id,source]]),boardAlerts:()=>items,renderRows(){},
  pricePaths:{get:()=>value,trackPrice:()=>!invalid,badge:()=>'',paceTag:()=>'',compact:(_,html)=>html,signed:String},
  worldOn:()=>false,bookmakerCount:a=>a.length,marketText:()=>'<img>',bookName:String,quoteFreshMs:()=>180000,
  bookColor:()=>'blue',alertLine:()=>'<lead>',scoreAtMove:()=>'',shownTime:String,hhmm:String,
  isOddsLinkBook:()=>false,athens:{today:()=>true},num:String,addEventListener(){}};
 ctx.window=ctx;
 vm.createContext(ctx);
 vm.runInContext(scripts,ctx);
 return {render:()=>vm.runInContext('dropPreview(e,items)',ctx),rows:()=>ctx.myPicks.rows([report],scope),store,
  error:()=>status,change:q=>value=q,expire:()=>invalid=true,
  click:(pressed=false)=>click({target:{closest:()=>({dataset:{pickId:picks.key(picked),pickPrice:'1.8'},
   closest:()=>({querySelector:()=>({dataset:{id:'5'}})}),getAttribute:()=>String(pressed)})}})};
}
test('Buttons remain outside the clickable match, cover expanded rows and keep the original price across refresh',()=>{
 const a=board();
 assert.doesNotMatch(a.render().summary,/my-pick/);
 assert.match(a.render().extra,/Η επιλογή μου · CROWN 1,8/);
 assert.doesNotMatch(a.render().extra,/<img>/);
 a.click();
 assert.equal(a.rows().length,1);
 assert.equal(a.store.size,1);
 assert.match(a.render().extra,/aria-pressed="true"/);
 const b=board({store:a.store,english:true});
 b.change({...quote,end:1.55});
 assert.match(b.render().extra,/My pick · CROWN 1.8/);
 assert.equal(b.rows()[0].o,1.8);
 a.click(true);
 assert.equal(a.rows().length,0);
 const multi=board({items:[drop,{...drop,book:'B'},{...drop,book:'C',of:3},{...drop,period:'1H'}]}).render();
 assert.equal((multi.extra.match(/class="my-pick"/g)||[]).length,4);
 assert.doesNotMatch(multi.summary,/class="my-pick"/);
 assert.equal(multi.primary.book,'C');
});
test('No write on stale quote, failed storage, malformed cache or a stale tab click',()=>{
 for(const update of [a=>a.change({...quote,end:1.52}),a=>a.expire(),a=>a.store.set('sl-my-picks-v1','{'),
  a=>a.store.set=()=>{throw Error('quota')}]){
  const a=board();update(a);a.click();
  assert.ok(a.error());
  assert.equal(a.rows().length,0);
 }
 const a=board(),b=board({store:a.store});
 a.click();b.click();
 assert.ok(b.error());
 assert.equal(a.rows().length,1);
});
