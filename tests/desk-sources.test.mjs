import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const script=readFileSync(new URL('../match-desk.js',import.meta.url),'utf8');
const now=Date.parse('2026-12-13T10:00:00Z');
const time=minutes=>new Date(now+minutes*60000).toISOString();
const event=(id,key,minutes)=>({id,ext_key:key+':'+id,sport:'futbol',status:'pre',start_ts:time(minutes)});
const asian=event(6,'is',25),xbet=event(7,'1xbet',15),movi=event(8,'movi',20);
const prices=[asian,xbet,movi].map(({id},index)=>({
  event_id:id,book:['SBOBET','1XBET','BET365_MOVI'][index],stage:'pre',period:'FT',mtype:'1X2',
  selection:'HOME',line:null,odds:2.45,seen_at:time(-3),source_at:time(-4),ts:time(-3)
}));
const trial=(id=8)=>['HOME','DRAW','AWAY'].map((selection,i)=>({
  ...prices[2],event_id:id,book:'PINNACLE_OL',selection,odds:[2.4,3.8,3.1][i],expires_at:time(18)
}));
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function setup(group=[asian,xbet,movi]){
  const calls=[],panel={dataset:{},isConnected:true},history={isConnected:true};
  const comparison={isConnected:true,querySelector:()=>null,replaceChildren(){this.innerHTML=''}};
  const elements={'market-desk':panel,'all-quotes':comparison,'desk-history':history};
  const ctx={
    calls,group,comparison,panel,history,metadata:group,
    document:{getElementById:id=>elements[id]},Date:class extends Date{static now(){return now;}},
    slText:x=>x,footballSports:new Set(['futbol']),pairedEvents:new Map([[6,7],[7,6]]),
    eventById:new Map(group.map(e=>[e.id,e])),sourcesFor:()=>ctx.group,
    selectionLine:()=>null,detailAlerts:()=>[],renderLeadQuote(){},quoteFreshMs:()=>75*60000,
    compareCard:rows=>rows.map(r=>r.book).join(','),clearTimeout(){},
    setTimeout(fn,delay){ctx.timer=delay;},
    BOOKS:{PINNACLE_OL:{comparisonOnly:true}},archivedSignal:()=>false,marketTimeline:{relatedEvents:()=>[]},
    optionalOddsLink:async(name,args)=>{calls.push([name,...args.p_events]);return trial();},
    sb:{from(table){
      let ids=[];
      return {
        select(){return this},order(){return this},gte(){return this},lte(){return this},
        in(column,values){
          if(table==='events'){
            calls.push([table,...values]);
            return ctx.error?{error:'offline'}:{data:ctx.metadata.filter(s=>values.includes(s.id))};
          }
          if(column==='event_id')ids=[...values];
          return this;
        },
        eq(column,value){if(column==='event_id')ids=[value];return this},
        async range(){calls.push([table,...ids]);return {data:table==='latest'?prices.filter(r=>ids.includes(r.event_id)):[]}}
      };
    }}
  };
  vm.runInNewContext(script+'\nObject.assign(this,{desk,contract});',ctx);
  ctx.renderDeskControls=()=>{};
  return ctx;
}

test('all three IDs reach the quotes, history, incidents and score lookup, only Movi reaches OddsLink',async()=>{
  const c=setup();
  assert.deepEqual([...c.eventIds(xbet.id)],[6,7,8]);
  await c.openDesk(asian);
  assert.deepEqual(c.calls,[['oddslink_compare',8],['latest',6,7,8],['events',6,7,8]]);
  assert.equal(c.desk.rows.length,6);
  assert.deepEqual(Array.from(c.desk.rows.slice(0,3),r=>r.kickoff),[time(25),time(15),time(20)]);
  assert.ok(c.desk.rows.slice(3).every(r=>r.kickoff===time(15)));
  assert.equal(c.timer,15*60000);
  c.desk.key=c.contract(c.desk.rows[0]);
  await c.loadHistory();
  assert.deepEqual(c.calls.slice(3),[['market_incidents',6,7,8],['ticks',6],['ticks',7],['ticks',8]]);
  await c.openDesk(asian);
  assert.equal(c.calls.length,7);
});

test('group order and duplicate membership cannot hide a Movi fixture or mix in other trial IDs',async()=>{
  const c=setup([movi,asian,movi]);
  await c.openDesk(movi);
  assert.deepEqual(c.calls,[['oddslink_compare',8],['latest',8,6],['events',8,6]]);
  assert.equal(c.timer,18*60000);
  c.optionalOddsLink=async()=>trial(asian.id);
  await c.openDesk(movi,true);
  assert.doesNotMatch(c.comparison.innerHTML,/PINNACLE_OL/);
  assert.match(c.comparison.innerHTML,/BET365_MOVI/);
});

test('a late comparison cannot reattach when a member leaves the open match',async()=>{
  const c=setup();
  let resolveTrial;
  c.optionalOddsLink=()=>new Promise(resolve=>{resolveTrial=resolve});
  await c.openDesk(asian);
  c.group=[asian,xbet];
  await c.openDesk(asian);
  resolveTrial(trial());
  await settle();
  assert.equal(c.comparison.innerHTML,'SBOBET,1XBET');
  assert.deepEqual(c.calls.at(-1),['events',6,7]);
  c.group=[asian,movi];
  c.error=true;
  await c.openDesk(asian);
  assert.equal(c.comparison.innerHTML,'');
  assert.equal(c.panel.dataset.ready,undefined);
});

test('any member going live suppresses pre-match snapshots, including a change during the read',async()=>{
  const c=setup();
  await c.openDesk(asian);
  assert.match(c.comparison.innerHTML,/PINNACLE_OL/);
  c.metadata=[asian,{...xbet,status:'live'},movi];
  await c.openDesk(asian,true);
  assert.doesNotMatch(c.comparison.innerHTML,/PINNACLE_OL/);
  c.group=c.metadata;
  await c.openDesk(asian);
  assert.equal(c.calls.filter(([name])=>name==='oddslink_compare').length,2);
  assert.equal(c.comparison.innerHTML,'SBOBET,1XBET,BET365_MOVI');
});

test('pair-only consumers still work before the grouped index is ready',()=>{
  const c=setup();
  c.eventById.clear();
  assert.deepEqual([...c.eventIds(6)],[6,7]);
  delete c.sourcesFor;
  assert.deepEqual([...c.eventIds(7)],[7,6]);
  assert.deepEqual([...c.eventIds(8)],[8]);
});
