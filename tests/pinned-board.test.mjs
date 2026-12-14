import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import pins from '../pinned-board.js';
import groups from '../fixture-groups.js';

const start_ts='2026-12-14T11:30:00Z';
const match=(id,status='pre',extra={})=>({id,status,start_ts,sport:'futbol',
  home:'River',away:'Harbour',league:'England One',...extra});
const quote={sourceId:1,stage:'pre',book:'Crown',period:'FT',mtype:'1X2',selection:'Home',
  ts:'2026-12-14T11:00:00Z',of:2.30,ot:1.80};
const later={...quote,ts:'2026-12-14T11:12:00Z',of:1.80,ot:1.72};
const record={ids:[1],fixture:match(1),price:pins.snapshot(quote)};
const views=(records,events,sources=e=>[e])=>pins.reconcile(records,new Map(events.map(e=>[e.id,e])),
  sources,e=>e.status,groups.sameFixture);

test('legacy pin IDs survive reloads, including temporarily absent matches',()=>{
  const old=pins.restored(new Set([1,2]),null);
  const list=views(old,[match(2)]);
  assert.equal(list.length,2);
  assert.equal(list[0].e,null);
  assert.equal(list[1].fixture.home,'River');
  assert.equal(list[1].price,null);
  const saved=pins.restored(new Set([1,2]),[null,{ids:'invalid'},record,{ids:[1,3,4]},{ids:[2],price:quote}]);
  assert.deepEqual(saved.map(r=>r.ids),[[1],[2]]);
  assert.deepEqual(saved[0].price,record.price);
  assert.equal(saved[1].price,null);
  assert.deepEqual(pins.restored(new Set(),[record]),[]);
});

test('one pin per merged fixture, retaining all old provider IDs and the lead quote',()=>{
  const events=[match(1),match(2),match(3,'live')];
  const list=views([record,{ids:[2]}],events,()=>events);
  assert.equal(list.length,1);
  assert.equal(list[0].e.id,3);
  assert.deepEqual(new Set(list[0].ids),new Set([1,2,3]));
  assert.deepEqual(list[0].price,record.price);
  const restored=pins.restored(new Set([1,2,3]),JSON.parse(JSON.stringify(list)));
  assert.equal(views(restored,[events[2]])[0].e.id,3);
  assert.deepEqual(views(restored,[])[0].fixture,list[0].fixture);
});

test('new live ID joins only a unique matching fixture at the exact kickoff',()=>{
  const live=match(3,'live',{start_ts:'2026-12-14T13:30:00+02:00'});
  for(const events of [[live],[match(1,'history'),live]]){
    const [pin]=views([record],events);
    assert.equal(pin.e.id,3);
    assert.deepEqual(pin.ids,[1,3]);
    assert.deepEqual(pin.price,record.price);
  }
  for(const variant of [{sport:'tennis'},{home:'River U21'},{league:'Other league'},
                        {start_ts:'2026-12-14T11:31:00Z'},{home:'Harbour',away:'River'}]){
    assert.equal(views([record],[{...live,...variant}])[0].e,null);
  }
  assert.equal(views([record],[live,match(4,'live')])[0].e,null);
  assert.equal(views([record],[match(4,'history')])[0].e,null);
});

test('price snapshots keep the displayed path and reject non-comparable observations',()=>{
  const q=pins.snapshot(quote,{first:2.6,end:1.81,latestAt:later.ts});
  assert.deepEqual([q.of,q.ot,q.ts],[2.6,1.81,later.ts]);
  for(const patch of [{stage:'unknown'},{baselineStage:'live'},{lineChanged:true},{lf:-1,lt:-1.5},
                      {archiveContext:true},{incident:true},{mtype:'TOT'},{type:'synchronized'},
                      {ts:'?'},{ot:0},{sourceId:null},{ot:null},{of:Infinity}]){
    assert.equal(pins.snapshot({...quote,...patch}),null);
  }
});

test('compare like for like, never crossing bookmaker, phase, line, side or provider',()=>{
  const initial=pins.snapshot({...quote,mtype:'HDP',line:0,subject:'A',variant:'v',wide:true,feed:'MoviOdds'});
  const row=pins.snapshot({...initial,...later,mtype:'HDP',line:0});
  for(const patch of [{line:-0.25},{sourceId:2},{stage:'live'},{book:'Pinnacle'},{mtype:'TOT'},
                      {subject:'B'},{variant:'alt'},{selection:'Away'},{period:'1H'},{feed:'Other'},{wide:false}]){
    assert.equal(pins.latest([{...row,...patch}],'pre',initial),null);
  }
  assert.equal(pins.latest([initial],'pre',initial),null);
  assert.equal(pins.latest([initial,row],'pre',initial),row);
  const live=pins.snapshot({...later,stage:'live',sourceId:3,ts:'2026-12-14T11:34:00Z',of:1.92,ot:1.84});
  assert.equal(pins.latest([initial,row,live],'live',initial),live);
  assert.equal(pins.latest([initial,row],'live',initial),null);
});

test('pin dialog stays independent of current results, displays separate pre/live prices, and unpins all IDs',()=>{
  const source=readFileSync(new URL('../pinned-board.js',import.meta.url),'utf8');
  const store=new Map(),buttons={},list={scrollTop:0,addEventListener:(key,fn)=>{buttons[key]=fn}};
  let open,win;
  const document={
    getElementById:id=>id==='tabs'?{append:button=>{open=button}}:null,
    body:{append:d=>{win=d}},
    createElement:()=>({setAttribute(){},lastElementChild:{},querySelector:key=>key==='.pin-list'?list:{},
      showModal(){this.open=true},close(){this.open=false}})
  };
  let alerts=[quote],moves=[];
  const scope={document,localStorage:{getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)},
    window:{addEventListener(){}},pinnedIds:new Set(),slEnglish:true,escapeText:s=>String(s||''),
    eventById:new Map([[1,match(1)]]),hotEvents:new Map(),fixtureGroups:groups,
    displayFixture:e=>e,sourcesFor:e=>[e],fixturePhase:{phase:e=>e.status},
    pricePaths:{get:()=>null},boardAlerts:()=>alerts,observationRows:()=>moves,
    renderRows:()=>scope.pinnedBoard.sync(),renderDetail(){},archiveStamp:ts=>ts,bookName:b=>b,
    marketText:r=>r.mtype,num:v=>v.toFixed(2),phaseLabel:e=>e.status,scoreLabel:()=>''};
  runInNewContext(source,scope);
  scope.pinnedBoard.toggle(match(1));
  assert.equal(open.lastElementChild.textContent,1);
  assert.deepEqual(JSON.parse(store.get('sl-pins')),[1]);
  alerts=[];
  scope.eventById=new Map();
  scope.pinnedBoard.sync();
  open.onclick({stopPropagation(){}});
  assert.equal(win.open,true);
  assert.match(list.innerHTML,/Not in the current data/);
  assert.match(list.innerHTML,/2.30 → <b>1.80/);
  scope.eventById=new Map([[3,match(3,'live')]]);
  moves=[{...later,stage:'live',sourceId:3,ts:'2026-12-14T11:33:00Z',of:2.90,ot:2.40}];
  scope.pinnedBoard.sync();
  assert.deepEqual(JSON.parse(store.get('sl-pins')),[1,3]);
  assert.match(list.innerHTML,/When pinned · Pre-match/);
  assert.match(list.innerHTML,/Latest recorded move · Live/);
  assert.match(list.innerHTML,/2.90 → <b>2.40/);
  buttons.click({target:{closest:()=>({dataset:{remove:'1'}})}});
  assert.deepEqual(JSON.parse(store.get('sl-pins')),[]);
  assert.match(list.innerHTML,/Use the pin/);
});
