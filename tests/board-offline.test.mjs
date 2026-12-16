import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const desk=readFileSync(new URL('../match-desk.js',import.meta.url),'utf8');
const board=desk.slice(desk.indexOf('async function paged('),desk.indexOf('async function loadHistory('))+'\n'+
  app.slice(app.indexOf('function paintRows('),app.indexOf('function compareCard('))+'\n'+
  app.slice(app.indexOf('function boardScope('),app.indexOf('async function resolveMatchLink'))+'\n'+
  app.slice(app.indexOf('async function readBoardChanges'),app.indexOf('setInterval(checkUpdates,'));
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function setup(){
  let now=Date.parse('2026-12-12T21:48:44Z');
  const elements={},reads=[],fail=new Set(),timers=new Map(),signals={};
  function element(id){
    const classes=new Set();
    return elements[id]??={classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k)},
      hidden:true,replaceChildren(){}};
  }
  const data={events:[{id:7,status:'pre',sport:'basket'}],v_board_signals:[{id:20,event_id:7}],market_incidents:[],
    line_moves:[{id:32,event_id:7,ts:new Date(now).toISOString()}],v_match:[{is_id:7,xbet_id:8}]};
  const chain=function(){return this;};
  const ctx={
    Date:class extends Date{static now(){return now;}},AbortController,
    setTimeout(fn,ms){timers.set(fn,now+ms);return fn;},
    clearTimeout:fn=>timers.delete(fn),
    advance(ms){now+=ms;for(const [fn,time] of timers)if(time<=now){timers.delete(fn);fn();}},
    document:{getElementById:element,documentElement:element('html')},element,reads,fail,data,signals,timers,
    sb:{from:table=>({table,select:chain,in:chain,eq:chain,gte:chain,lte:chain,gt:chain,order:chain,
      abortSignal(signal){signals[table]=signal;return this;},
      maybeSingle(){return {data:data[table][0]};},
      async range(start,end){
        reads.push(table);
        if(fail.has(table))throw new Error(table+' timeout');
        const rows=await data[table];
        if(table==='v_board_signals'&&ctx.signalPage)return ctx.signalPage(rows,start,end);
        return {data:rows.slice(start,end+1)};
      },
      then(resolve,reject){return Promise.resolve(ctx.missing).then(resolve,reject);}
    })},
    missing:{data:[]},canonicalIds:new Map(),cur:null,nextStatExpiry:Infinity,
    boardFallback:{show(el,scope,retry){el.hidden=false;el.retry=retry;el.scope=scope;},clear(el){el.hidden=true;}},
    syncRowNodes(){},filter:'pre',searchText:'',moveMode:'drops',worldOn:()=>true,minimumDropBooks:()=>1,
    confirmedOnly:false,includeQuiet:false,includeLineOnly:false,nextHourActive:()=>false,favoritesOnly:false,pinnedIds:new Set(),
    F:{hoursMax:72},EVENT_FIELDS:'*',RAW_WINDOW:600000,hashMatch:()=>null,linkedMatch:null,
    loading:false,checking:false,lastSnapshot:0,archiveSnapshotReady:false,cursor:null,incidentCursor:null,
    incidentsReadable:true,events:[],hotPairs:[],hotEvents:new Map(),movesBy:{},signalsBy:{},incidentsBy:{},
    refreshEventIndex:()=>ctx.events=[...ctx.hotEvents.values()],alertCache:new Map(),retainExpired(){},
    slText:x=>x,clockTime:String,sportFilter:'',selectedSports:[],sportScope:()=>'',savedSportNames:()=>[],boardPrefs:{},sportOptionLabel:String,
    Option:class{},renders:0,renderRows(){ctx.renders++;if(!ctx.archiveSnapshotReady)ctx.paintRows();},updateBoard:()=>ctx.renderRows(),renderDetail(){},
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

test('Busy twelve-hour boards read at most three pages at once and publish in order at either server cap',async()=>{
  for(const cap of [500,1000]){
    const c=setup(),rows=Array.from({length:21772},(_,i)=>({id:i+1,event_id:7,ts_now:'2026-12-12T21:40:00Z'}));
    c.data.v_board_signals=rows;
    let active=0,peak=0,requests=0;
    c.signalPage=async(all,start,end)=>{
      requests++;
      peak=Math.max(peak,++active);
      await settle();
      if(start===cap)await settle();
      active--;
      return {data:all.slice(start,Math.min(start+cap,end+1)),count:start?null:all.length};
    };
    await c.load();await settle();
    assert.equal(c.archiveSnapshotReady,true);
    assert.equal(peak,3);
    assert.equal(requests,Math.ceil(rows.length/cap));
    assert.deepEqual(Array.from(c.signalsBy[7],r=>r.id),rows.map(r=>r.id));
    assert.equal(c.timers.size,0);
  }
});

test('A later signal page error keeps the previous complete board and aborts its siblings',async()=>{
  const c=setup();await c.load();await settle();
  const stamp=c.lastSnapshot;
  c.advance(30000);
  c.signalPage=async(_,start)=>start===1000?{error:new Error('failed page')}:
    {data:Array.from({length:1000},(_,i)=>({id:i+start+100,event_id:7})),count:4000};
  await c.checkUpdates();
  assert.equal(c.signals.v_board_signals.aborted,true);
  assert.equal(c.lastSnapshot,stamp);
  assert.deepEqual(Array.from(c.signalsBy[7],r=>r.id),[20]);
  assert.equal(c.element('board-warning').hidden,false);
  assert.equal(c.timers.size,0);
});

test('A moving snapshot can finish after twelve seconds but cannot extend past thirty',async()=>{
  for(const finish of [true,false]){
    const c=setup(),waiting=[];
    c.signalPage=(_,start)=>new Promise(resolve=>{
      const done=()=>resolve({data:[{id:start+1,event_id:7}],count:4});
      if(start)waiting.push(done);else done();
    });
    const task=c.load();await settle();
    c.advance(10000);waiting[0]();await settle();
    c.advance(10000);waiting[1]();await settle();
    assert.equal(c.loading,true);
    if(finish)waiting[2]();else c.advance(10000);
    await task;await settle();
    assert.equal(c.archiveSnapshotReady,finish);
    assert.equal(c.signals.v_board_signals.aborted,!finish);
    assert.equal(c.timers.size,0);
  }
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

test('A stalled first request shows a filter-specific fallback and is aborted even when ignored',async()=>{
  const c=setup();
  let resolve;
  c.data.v_board_signals=new Promise(done=>{resolve=done;});
  const task=c.load();await settle();
  const original=c.signals.v_board_signals;
  c.advance(12000);await task;
  const fallback=c.element('board-fallback');
  assert.equal(original.aborted,true);
  assert.equal(c.loading,false);
  assert.equal(c.archiveSnapshotReady,false);
  assert.equal(c.element('board-warning').hidden,true);
  assert.equal(c.element('html').classList.contains('board-delayed'),true);
  assert.equal(fallback.hidden,false);
  const scope=fallback.scope;
  c.searchText='personal search';c.renderRows();
  assert.notEqual(fallback.scope,scope);
  assert.ok(!fallback.scope.includes(c.searchText));
  c.data.v_board_signals=[{id:27,event_id:7}];
  await fallback.retry();
  assert.equal(c.archiveSnapshotReady,true);
  assert.equal(c.element('html').classList.contains('board-delayed'),false);
  assert.equal(fallback.hidden,true);
  resolve([{id:88,event_id:7}]);await settle();
  assert.equal(c.signalsBy[7][0].id,27);
  assert.equal(c.timers.size,0);
});

test('A failed poll shows the latest successful read, retains the board and allows one manual retry',async()=>{
  const c=setup();await c.load();await settle();
  c.advance(2000);c.data.line_moves=[];await c.checkUpdates();
  const stamp=c.Date.now();
  c.advance(2000);c.fail.add('line_moves');await c.checkUpdates();
  assert.equal(c.element('board-warning').hidden,false);
  assert.equal(c.element('board-fallback').hidden,true);
  assert.equal(c.element('html').classList.contains('board-delayed'),true);
  assert.ok(c.element('board-warning-label').textContent.includes(String(stamp)));
  assert.equal(c.movesBy[7][0].id,32);
  assert.equal(c.cursor,32);
  c.fail.clear();c.data.line_moves=[{id:44,event_id:7,ts:new Date(c.Date.now()).toISOString()}];
  const retry=c.element('board-retry');
  const pending=retry.onclick();
  assert.equal(retry.disabled,true);
  retry.onclick();
  await pending;
  assert.equal(retry.disabled,false);
  assert.equal(c.element('board-warning').hidden,true);
  assert.equal(c.element('html').classList.contains('board-delayed'),false);
  assert.equal(c.reads.filter(t=>t==='v_board_signals').length,2);
  assert.equal(c.cursor,44);
});

test('A stalled second-stage lookup cannot advance the cursor and recovers via full refresh',async()=>{
  const c=setup();await c.load();await settle();
  c.data.line_moves=[{id:36,event_id:9,ts:new Date(c.Date.now()).toISOString()}];
  let resolve;
  c.missing=new Promise(done=>{resolve=done;});
  c.advance(2000);const poll=c.checkUpdates();await settle();
  const original=c.signals.events;
  c.advance(8000);await poll;
  assert.equal(original.aborted,true);
  assert.equal(c.checking,false);
  assert.equal(c.cursor,32);
  assert.equal(c.element('board-warning').hidden,false);
  c.data.line_moves=[];c.advance(4000);await c.checkUpdates();
  assert.equal(c.reads.filter(t=>t==='v_board_signals').length,2);
  assert.equal(c.cursor,null);
  assert.equal(c.element('board-warning').hidden,true);
  resolve({data:[{id:9,sport:'basket'}]});await settle();
  assert.equal(c.hotEvents.has(9),false);
  assert.equal(c.movesBy[9],undefined);
});

test('Optional incidents and pairs can hang without losing the primary board or retry capacity',async()=>{
  const c=setup();
  c.data.market_incidents=c.data.v_match=new Promise(()=>{});
  const pending=c.load();await settle();
  c.advance(4000);await pending;
  assert.equal(c.signals.market_incidents.aborted,true);
  assert.equal(c.archiveSnapshotReady,true);
  assert.equal(c.element('incident-health').hidden,false);
  assert.equal(c.element('board-warning').hidden,true);
  c.advance(12000);await settle();
  assert.equal(c.signals.v_match.aborted,true);
  assert.equal(c.element('pair-health').hidden,false);
  c.data.market_incidents=[];c.data.v_match=[{is_id:7,xbet_id:8}];
  c.advance(30000);await c.checkUpdates();await settle();
  assert.equal(c.element('incident-health').hidden,true);
  assert.equal(c.element('pair-health').hidden,true);
  assert.equal(c.hotPairs[0].xbet_id,8);
});

test('A missing client script keeps retry available and reloads only on explicit request',async()=>{
  const c=setup();
  let reloads=0;
  c.sb=undefined;
  c.location={reload:()=>reloads++};
  await c.load();
  assert.equal(c.archiveSnapshotReady,false);
  const fallback=c.element('board-fallback');
  assert.equal(fallback.hidden,false);
  assert.equal(reloads,0);
  fallback.retry();
  assert.equal(reloads,1);
});

test('A group opened from the full schedule can retrieve siblings beyond the board window',async()=>{
  const c=setup();
  vm.runInContext('scheduleIds.set(7,[7,23,24])',c);
  c.missing={data:[{id:23,ext_key:'ol:44'},{id:24,ext_key:'pl:55'}]};
  const signal=new AbortController().signal;
  const snapshot=await c.readWholeBoard(signal,c.Date.now(),new Date(c.Date.now()-600000).toISOString(),7);
  assert.deepEqual([...snapshot.nextEvents.keys()],[7,23,24]);
  const plain=await c.readWholeBoard(signal,c.Date.now(),new Date(c.Date.now()-600000).toISOString(),null);
  assert.deepEqual([...plain.nextEvents.keys()],[7]);
});

test('The hourly batch and concurrent moves all survive 500-row board pages',async()=>{
  const ctx=setup(),ts=new Date(ctx.Date.now()).toISOString();
  ctx.data.events=Array.from({length:3000},(_,i)=>({id:i+1,sport:'futbol',status:'pre'}));
  ctx.data.line_moves=Array.from({length:7001},(_,i)=>({
    id:i+1,event_id:1+(i%500),book:i<3667?'OL_TEST_'+(i%47):'PL_LOCAL',ts,
    period:'FT',stage:'pre',selection:'HOME',mtype:'1X2',odds_from:2,odds_to:1.6
  }));
  await ctx.load();
  const moves=Object.values(ctx.movesBy).flat();
  assert.equal(ctx.archiveSnapshotReady,true);
  assert.equal(ctx.events.length,3000);
  assert.equal(ctx.cursor,7001);
  assert.equal(new Set(moves.map(m=>m.id)).size,7001);
  assert.equal(moves.filter(m=>m.book.startsWith('OL_')).length,3667);
  assert.equal(ctx.reads.filter(table=>table==='line_moves').length,15);
});
