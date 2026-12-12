import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const board=app.slice(app.indexOf('let pairBusy='),app.indexOf('async function resolveMatchLink'))+'\n'+
  app.slice(app.indexOf('async function checkUpdates'),app.indexOf('setInterval(checkUpdates,'));
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function setup(){
  let now=Date.parse('2026-12-12T21:48:44Z');
  const elements={},reads=[],fail=new Set();
  const element=id=>elements[id]??={classList:{add(){},remove(){}},hidden:true,replaceChildren(){}};
  const data={events:[{id:7,status:'pre',sport:'basket'}],v_board_signals:[{id:20,event_id:7}],
    line_moves:[{id:32,event_id:7,ts:new Date(now).toISOString()}],v_match:[{is_id:7,xbet_id:8}]};
  const chain=function(){return this;};
  const ctx={
    Date:class extends Date{static now(){return now;}},advance:ms=>now+=ms,
    document:{getElementById:element},element,reads,fail,data,
    sb:{from:table=>({table,select:chain,in:chain,eq:chain,gte:chain,lte:chain,gt:chain,order:chain})},
    paged:async build=>{
      const {table}=build();reads.push(table);
      if(fail.has(table))throw new Error(table+' timeout');
      return data[table];
    },
    rawQuery:()=>ctx.sb.from('line_moves'),readIncidents:async()=>[],missingEvents:async()=>[],
    F:{hoursMax:72},EVENT_FIELDS:'*',RAW_WINDOW:600000,hashMatch:()=>null,linkedMatch:null,
    loading:false,checking:false,lastSnapshot:0,archiveSnapshotReady:false,cursor:null,incidentCursor:null,
    incidentsReadable:true,events:[],hotPairs:[],hotEvents:new Map(),movesBy:{},signalsBy:{},incidentsBy:{},
    refreshEventIndex:()=>ctx.events=[...ctx.hotEvents.values()],alertCache:new Map(),retainExpired(){},
    slText:x=>x,clockTime:String,sportFilter:'',savedSportNames:()=>[],boardPrefs:{},sportOptionLabel:String,
    Option:class{},renders:0,renderRows:()=>ctx.renders++,updateBoard:()=>ctx.renderRows(),renderDetail(){},
  };
  vm.runInNewContext(board,ctx);
  return ctx;
}

test('A failed initial snapshot cannot be replaced with just the ten-minute feed',async()=>{
  const c=setup();
  c.fail.add('v_board_signals');
  await c.load();
  assert.equal(c.archiveSnapshotReady,false);
  assert.equal(c.lastSnapshot,0);
  assert.equal(c.cursor,null);
  assert.ok(c.renders>0);
  assert.equal(c.element('rows').textContent,undefined);
  const count=c.reads.length;
  c.advance(2000);await c.checkUpdates();
  assert.equal(c.reads.length,count);
  assert.equal(c.events.length,0);
  c.fail.clear();c.advance(2000);await c.checkUpdates();
  assert.equal(c.archiveSnapshotReady,true);
  assert.equal(c.lastSnapshot,c.Date.now());
  assert.equal(c.cursor,32);
  assert.equal(c.signalsBy[7].length,1);
  assert.equal(c.movesBy[7].length,1);
  assert.equal(c.element('rows').textContent,undefined);
});

test('A failed later snapshot retains the last complete board, timestamp and cursor',async()=>{
  const c=setup();await c.load();await settle();
  const stamp=c.lastSnapshot;
  assert.ok(stamp>0);
  c.advance(30000);c.fail.add('events');c.data.v_board_signals=[];c.data.line_moves=[];
  await c.checkUpdates();
  assert.equal(c.reads.filter(t=>t==='v_board_signals').length,2);
  assert.equal(c.archiveSnapshotReady,true);
  assert.equal(c.lastSnapshot,stamp);
  assert.equal(c.cursor,32);
  assert.equal(c.signalsBy[7][0].id,20);
  assert.equal(c.movesBy[7][0].id,32);
  assert.equal(c.events[0].id,7);
});

test('Optional match lookup never blocks the board and retains its previous pairs on error',async()=>{
  const c=setup();
  let resolve;
  c.data.v_match=new Promise(done=>{resolve=done;});
  const pending=c.load();await settle();
  assert.equal(c.loading,false);
  assert.equal(c.archiveSnapshotReady,true);
  assert.equal(c.signalsBy[7].length,1);
  resolve([{is_id:7,xbet_id:8}]);await pending;await settle();
  assert.equal(c.hotPairs[0].xbet_id,8);
  c.advance(3600000);c.fail.add('v_match');await c.refreshPairs();
  assert.equal(c.element('pair-health').hidden,false);
  assert.equal(c.hotPairs[0].xbet_id,8);
  c.advance(3600000);c.fail.clear();c.data.v_match=[{is_id:7,xbet_id:9}];await c.refreshPairs();
  assert.equal(c.element('pair-health').hidden,true);
  assert.equal(c.hotPairs[0].xbet_id,9);
});
