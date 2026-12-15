import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const js=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const when=s=>new Date(1000*s).toISOString();
const drop=id=>({id,sourceId:id,rawId:id,stage:'pre',type:'price',book:'EXAMPLE',period:'FT',mtype:'1X2',selection:'HOME',line:null,of:2,ot:1.8,ts:when(60)});
const sudden={kind:'sudden',steps:1,seconds:60},gradual={kind:'gradual',steps:2,seconds:480};
const record=(id,pace)=>({event:id,stage:'pre',book:'EXAMPLE',market:'1X2',period:'FT',side:'HOME',line:null,
 first:2,previous:2,end:1.8,firstAt:when(0),pace});
function harness(list,store=new Map()){
 const toggle={checked:false},status={dataset:{},append(e){this.button=e}},tasks=[],calls=[];
 const env={document:{addEventListener(){},createElement(){return {}},getElementById:id=>id==='sudden-only'?toggle:id==='pace-status'?status:null},
  setInterval(){},setTimeout(f){tasks.push(f);return 1},slText:t=>t,sportFilter:'futbol',moveMode:'drops',F:{dropBasis:'signal'},cur:null,transientMatch:null,
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},syncBoardControls(){},renderDetail(){},
  eventById:new Map(),movesBy:{},incidentsBy:{},selectionLine:(_b,_m,_s,l)=>l,quoteFreshMs:()=>60000,
  visible:()=>list.filter(x=>!env.nextHour||x.near),boardAlerts:x=>x.alerts,
  renderRows:()=>{env.shown=Array.from(env.visible(),e=>e.id)},
  boardRead:fn=>fn(),boardPages:async()=>env.quotes||[],
    sb:{rpc:(...args)=>({abortSignal:()=>env.sb.lookup(...args)}),lookup:async(name,{p_ids})=>{
   assert.equal(name,'price_paths');calls.push([...p_ids]);
   if(env.failure)return {error:Error('test')};
   return {data:Object.fromEntries(p_ids.map(i=>[i,record(i,list.find(x=>x.id===i)?.pace)]))};
  }},paged:async()=>env.quotes||[]};
 env.sportScope=()=>env.sportFilter;
 vm.runInNewContext(js('price-path.js')+'\n'+js('sudden-filter.js'),env);
 env.renderRows();
 const drain=async()=>{let n=0;while(tasks.length){assert.ok(++n<24);await tasks.shift()()}};
 return {env,toggle,status,calls,drain,enable(v=true){toggle.checked=v;toggle.onchange()}};
}
const game=(id,pace=sudden,near=true)=>({id,pace,near,alerts:[drop(id)]});
test('Sudden only checks cards beyond the first page, intersects the hour filter and keeps history intact',async()=>{
 const items=Array.from({length:105},(_,i)=>game(i+1,i<103?gradual:sudden,i!==103));
 const t=harness(items);
 assert.equal(t.env.shown.length,105);assert.equal(t.toggle.checked,false);assert.equal(t.calls.length,0);
 t.enable();assert.equal(t.status.hidden,true);assert.equal(t.status.dataset.pending,'true');await t.drain();
 assert.deepEqual(t.env.shown,[104,105]);assert.deepEqual(t.calls.map(c=>c.length),[32,32,32,9]);
 assert.equal(t.status.hidden,true);
 t.env.nextHour=true;t.env.renderRows();await t.drain();assert.deepEqual(t.env.shown,[105]);
 t.enable(false);assert.equal(t.env.shown.length,104);assert.equal(t.calls.length,4);
});
test('A later gradual drop, unclear data, line-only and quiet games never leak through',async()=>{
 const items=[game(1),game(2,null),game(3,gradual),{...game(4),alerts:[]},{...game(5),alerts:[{...drop(5),lineChanged:true}]},game(6)];
 const t=harness(items);
 t.env.eventById.set(1,{id:1,status:'pre',start_ts:new Date(Date.now()+3600000).toISOString()});
 t.env.eventById.set(6,{id:6,status:'pre',start_ts:new Date(Date.now()+3600000).toISOString()});
 t.env.quotes=[1,6].map(id=>({event_id:id,book:'EXAMPLE',period:'FT',mtype:'1X2',selection:'HOME',line:null,stage:'pre',
   odds:id===1?1.5:1.98,ts:when(540),seen_at:new Date().toISOString()}));
 const get=t.env.sb.lookup;
 t.env.sb.lookup=async(...args)=>{const r=await get(...args);r.data[1].followUp={at:when(540),end:1.5,down:true,pace:gradual};return r};
 t.enable();await t.drain();assert.deepEqual(t.env.shown,[]);
 assert.equal(t.status.hidden,false);assert.deepEqual(t.calls[0],[1,2,3,6]);
 t.enable(false);assert.equal(t.env.shown.length,6);
});
test('Sport preference survives reload, switching sport cancels unused work, and prior filters stay unchanged',async()=>{
 const store=new Map([['sl-board','saved']]),items=[game(1)];
 const t=harness(items,store);t.enable();t.env.sportFilter='table_tennis';
 t.env.syncBoardControls();t.env.renderRows();await t.drain();
 assert.equal(t.toggle.checked,false);assert.equal(t.calls.length,0);
 t.env.sportFilter='futbol';t.env.syncBoardControls();assert.equal(t.toggle.checked,true);
 const next=harness(items,store);assert.equal(next.toggle.checked,true);
 await next.drain();assert.deepEqual(next.env.shown,[1]);assert.equal(store.get('sl-board'),'saved');
});
test('A failed check has a real retry action and never treats unchecked cards as sudden',async()=>{
 const t=harness([game(1)]);t.env.failure=true;t.enable();await t.drain();
 assert.deepEqual(t.env.shown,[]);assert.ok(t.status.button);
 t.env.failure=false;t.status.button.onclick();await t.drain();assert.deepEqual(t.env.shown,[1]);
});

test('A transient timeout is retried once in smaller batches, without re-reading successful games',async()=>{
 const t=harness(Array.from({length:35},(_,i)=>game(i+1)));
 const read=t.env.sb.lookup;
 t.env.sb.lookup=async(...args)=>{
  t.env.failure=t.calls.length===0;
  return read(...args);
 };
 t.enable();await t.drain();
 assert.deepEqual(t.calls.map(c=>c.length),[32,12,12,8,3]);
 assert.equal(t.env.shown.length,35);assert.equal(t.status.hidden,true);
});
test('Repeated timeouts stop automatically and disabling the filter cancels scheduled retries',async()=>{
 const t=harness([game(1)]);t.env.failure=true;t.enable();await t.drain();
 assert.equal(t.calls.length,2);
 const u=harness([game(2)]);u.env.failure=true;
 const read=u.env.sb.lookup;
 u.env.sb.lookup=async(...args)=>{const r=await read(...args);u.enable(false);return r};
 u.enable();await u.drain();assert.equal(u.calls.length,1);assert.deepEqual(u.env.shown,[2]);
});
