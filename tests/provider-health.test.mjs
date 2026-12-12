import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-infersports/index.ts', import.meta.url),'utf8').replace(/^import .*$/m,''));
const fixed=Date.parse('2026-12-12T19:34:00Z');
const iso=t=>new Date(t).toISOString();
const fixtures=Array.from({length:42},(_,i)=>({id:'m'+i,status:'scheduled',sport:'football',scheduled_at:iso(fixed+180000),
  home_team:{name:'A'+i},away_team:{name:'B'+i},league:{name:'Test'}}));
async function run({failures=0,mode='partial',refresh=false}={}){
 const state={fixtures,fetched_at:iso(fixed-(refresh?3600000:5000)),failures};
 const batches=[],saved=[];
 let handler;
 const db={from:()=>({update(p){Object.assign(state,p);return this},eq(){return this},lte(){return this},select(){return this},maybeSingle(){return {data:state}}}),
   rpc:async(name,args)=>{
    if(name==='feed_secret')return {data:'test'};
    if(name==='ingest_readings')saved.push(...args.p);
    return {data:{}};
   }};
 const fetch=async(url,params)=>{
  if(url.includes('/events?')){
   if(url.includes('football'))throw new DOMException('late','TimeoutError');
   return Response.json({data:[]});
  }
  const ids=JSON.parse(params.body).event_ids;
  batches.push(ids);
  if(mode==='limited')return new Response('',{status:429,headers:{'retry-after':'650'}});
  if(mode==='offline'||(mode==='partial'&&batches.length===1))throw new DOMException('late','TimeoutError');
  return Response.json({data:ids.map(event_id=>({event_id,odds:{as_of:iso(fixed),stale:false,
    odds:[{as_of:iso(fixed),period:'full_time',bookmaker:'CROWN',market_type:'1x2',status:'open',prices:{home:2,away:3,draw:3}}]}}))});
 };
 vm.runInNewContext(code,{Deno:{serve:fn=>handler=fn,env:{get:()=>null}},createClient:()=>db,fetch,Response,Error,AbortSignal,
  Date:class extends Date{constructor(value=fixed){super(value)} static now(){return fixed}}});
 const response=await handler({method:'GET'});
 return {state,batches,saved,status:response.status,body:await response.json()};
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
