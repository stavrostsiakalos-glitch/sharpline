import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-infersports/index.ts', import.meta.url),'utf8').replace(/^import .*$/m,''));
// Six minutes before this time is in the same half-hour scheduling window.
const fixed=Date.parse('2026-12-12T19:40:00Z');
const iso=t=>new Date(t).toISOString();
const fixtures=Array.from({length:42},(_,i)=>({id:'m'+i,status:'scheduled',sport:'football',scheduled_at:iso(fixed+180000),
  home_team:{name:'A'+i},away_team:{name:'B'+i},league:{name:'Test'}}));
async function run({failures=0,mode='partial',refresh=false,catalog='partial',cached={},asOf=fixed}={}){
 const state={fixtures,fetched_at:iso(fixed-(refresh?3600000:5000)),failures,...cached};
 const batches=[],saved=[],lists=[];
 let handler;
 const db={from:()=>({update(p){Object.assign(state,p);return this},eq(){return this},lte(){return this},select(){return this},maybeSingle(){return {data:state}}}),
   rpc:async(name,args)=>{
    if(name==='feed_secret')return {data:'test'};
    if(name==='ingest_readings')saved.push(...args.p);
    return {data:{}};
   }};
 const fetch=async(url,params)=>{
  if(url.includes('/events?')){
   const params=new URL(url).searchParams;
   const sport=params.get('sport'),status=params.get('status');
   lists.push({sport,status});
   if(catalog==='offline'||(catalog==='partial'&&sport==='football'))throw new DOMException('late','TimeoutError');
   return Response.json({data:fixtures.filter(e=>e.sport===sport&&e.status===status)});
  }
  const ids=JSON.parse(params.body).event_ids;
  batches.push(ids);
  if(mode==='limited')return new Response('',{status:429,headers:{'retry-after':'650'}});
  if(mode==='offline'||(mode==='partial'&&batches.length===1))throw new DOMException('late','TimeoutError');
  return Response.json({data:ids.map(event_id=>({event_id,odds:{as_of:iso(asOf),stale:false,
    odds:[{as_of:iso(asOf),period:'full_time',bookmaker:'CROWN',market_type:'1x2',status:'open',prices:{home:2,away:3,draw:3}}]}}))});
 };
 vm.runInNewContext(code,{Deno:{serve:fn=>handler=fn,env:{get:()=>null}},createClient:()=>db,fetch,Response,Error,AbortSignal,
  Date:class extends Date{constructor(value=fixed){super(value)} static now(){return fixed}}});
 const response=await handler({method:'GET'});
 return {state,batches,saved,lists,status:response.status,body:await response.json()};
}
test('A failed odds batch cannot erase or block other matches',async()=>{
 const x=await run({refresh:true});
 assert.equal(x.status,200);assert.equal(x.body.events_with_odds,22);
 assert.equal(x.state.fixtures.length,42);assert.equal(x.saved.length,66);
 assert.equal(x.state.last_success,iso(fixed));assert.equal(x.state.failures,0);
});
test('An outage uses a single probe per normal odds cycle and no fictitious updates',async()=>{
 const x=await run({mode:'offline',failures:4});
 assert.equal(x.status,502);assert.equal(x.batches.length,1);assert.equal(x.state.failures,5);
 assert.equal(x.state.last_success,undefined);assert.equal(x.saved.length,0);
});
test('Rate limit postpones another request and recovery resets the failure counter',async()=>{
 const x=await run({mode:'limited'});
 assert.equal(x.batches.length,1);assert.equal(x.state.retry_at,iso(fixed+650000));
 const y=await run({mode:'recovered',failures:9});
 assert.equal(y.body.events_with_odds,42);assert.equal(y.state.failures,0);assert.equal(y.state.last_fault,null);
});
test('A complete catalog failure paces retries without moving the last valid catalog time',async()=>{
 const previous=iso(fixed-7200000);
 const x=await run({refresh:true,catalog:'offline',mode:'offline',failures:4,cached:{catalog_ok_at:previous}});
 assert.ok(x.lists.length>0);
 assert.equal(x.state.fetched_at,iso(fixed));
 assert.equal(x.state.catalog_ok_at,previous);
 assert.deepEqual(x.state.fixtures,fixtures);
 assert.equal(x.state.last_success,undefined);
});
test('A valid catalog advances its own time even when odds remain unavailable',async()=>{
 const previous=iso(fixed-7200000);
 const x=await run({refresh:true,catalog:'online',mode:'offline',cached:{catalog_ok_at:previous,last_success:previous}});
 assert.ok(x.lists.length>0&&x.batches.length>0);
 assert.equal(x.state.catalog_ok_at,iso(fixed));
 assert.equal(x.state.last_success,previous);
 assert.equal(x.saved.length,0);
});
test('The first catalog refresh after an outage can recover pre-match without waiting for the half hour',async()=>{
 const expired=[{...fixtures[0],scheduled_at:iso(fixed-3600000)}];
 const x=await run({catalog:'online',mode:'recovered',failures:3,cached:{
  fixtures:expired,fetched_at:iso(fixed-360000),catalog_ok_at:iso(fixed-7200000)
 }});
 const scheduled=x.lists.filter(l=>l.status==='scheduled').map(l=>l.sport);
 assert.deepEqual(new Set(scheduled),new Set(['basketball','football']));
 assert.equal(x.state.catalog_ok_at,iso(fixed));
 assert.ok(x.saved.length>0);
 assert.equal(x.state.last_success,iso(fixed));
});
test('No requested data between catalog attempts is a skipped cycle, not a recovery',async()=>{
 const last=iso(fixed-7200000);
 const x=await run({failures:4,cached:{fixtures:[],last_success:last,catalog_ok_at:last}});
 assert.equal(x.lists.length,0);
 assert.equal(x.batches.length,0);
 assert.equal(x.body.skipped,true);
 assert.equal(x.state.failures,4);
 assert.equal(x.state.last_success,last);
});
for(const offset of [-601000,61000]){
 test('A snapshot '+offset/1000+'s from now cannot clear an outage even with stale=false',async()=>{
  const last=iso(fixed-7200000);
  const x=await run({mode:'recovered',failures:3,asOf:fixed+offset,cached:{last_success:last}});
  assert.ok(x.batches.length>0);
  assert.equal(x.saved.length,0);
  assert.equal(x.state.last_success,last);
  assert.ok(x.state.failures>0);
 });
}
