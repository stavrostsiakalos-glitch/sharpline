import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const source=readFileSync(new URL('../supabase/functions/poll-pinnfeed/budget.ts',import.meta.url),'utf8');
const code=stripTypeScriptTypes(source).replace(/^export\s+/gm,'');
const {readBudget,planBudget}=vm.runInNewContext(code+'\n;({readBudget,planBudget})',{Headers});
const now=Date.parse('2026-12-13T00:00:00Z');
const reset=Date.parse('2026-12-14T00:00:00Z');
const budget=remaining=>({limit:1000,remaining,reset});
function headers(changes={}){
  const h=new Headers({'X-Plan':'free','X-RateLimit-Limit':'1000','X-RateLimit-Remaining':'999',
    'X-RateLimit-Reset':String(reset/1000)});
  for(const [name,value] of Object.entries(changes)){
    if(value===null)h.delete(name);
    else h.set(name,value);
  }
  return h;
}

test('PinnFeed daily reset uses Unix seconds and accepts a missing plan header',()=>{
  assert.deepEqual({...readBudget(headers(),now)},budget(999));
  assert.deepEqual({...readBudget(headers({'x-plan':null,'x-ratelimit-remaining':'0'}),now)},budget(0));
});

test('PinnFeed ignores short paid windows and invalid daily quota headers',()=>{
  for(const changes of [
    {'x-plan':'realtime','x-ratelimit-limit':'1','x-ratelimit-remaining':'0','x-ratelimit-reset':String(now/1000+5)},
    {'x-plan':'builder'},
    {'x-plan':null,'x-ratelimit-limit':'1','x-ratelimit-remaining':'0'},
    {'x-ratelimit-remaining':null},
    {'x-ratelimit-remaining':'-1'},
    {'x-ratelimit-remaining':'1001'},
    {'x-ratelimit-reset':String(now/1000)},
    {'x-ratelimit-reset':String(reset/1000+61)},
    {'x-ratelimit-reset':String(reset/1000-61)},
    {'x-ratelimit-reset':String(reset)}
  ])assert.equal(readBudget(headers(changes),now),null,JSON.stringify(changes));
});

test('Normal and unknown budgets retain regular polling and optional metadata',()=>{
  for(const daily of [budget(999),null]){
    assert.deepEqual({...planBudget(daily,now)},{metadata:true,waitUntil:null});
  }
});

test('A request for each remaining two-minute slot takes priority over metadata',()=>{
  assert.deepEqual({...planBudget(budget(719),now)},{metadata:false,waitUntil:null});
});

test('A tight budget is paced across the day and exhaustion waits for UTC reset',()=>{
  const tight=planBudget(budget(90),now);
  assert.equal(tight.metadata,false);
  assert.ok(tight.waitUntil>now+120000 && tight.waitUntil<reset);
  assert.deepEqual({...planBudget(budget(0),now)},{metadata:false,waitUntil:reset});
});

const collector=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-pinnfeed/index.ts',import.meta.url),'utf8').replace(/^import .*$/gm,''));
async function dispatch({status=200,body={},head=headers(),route='drops',paused=false,storage=false}={}){
  const state={},calls=[],writes=[];
  let handler;
  const db={
    rpc:async name=>({data:name==='claim_pinnfeed_metadata'?[{provider_event:1}]:name==='claim_pinnfeed_poll'?!paused:true}),
    from:name=>({
      update:patch=>({eq:()=>{if(storage)return {error:'schema'};Object.assign(state,patch);return {};}}),
      upsert:rows=>{writes.push(name);return {count:rows.length};}
    })
  };
  const fetch=async url=>{
    calls.push(String(url).split('?')[0]);
    if(route==='events' && calls.length===1)return Response.json({}, {headers:headers()});
    return Response.json(body,{status,headers:head});
  };
  vm.runInNewContext(collector,{
    createClient:()=>db, Deno:{serve:fn=>handler=fn,env:{get:()=> 'TEST_ONLY'}},
    Date:class extends Date{static now(){return now;}}, Response,Headers,fetch,AbortSignal,URL,URLSearchParams,
    setTimeout:fn=>fn(),readBudget,planBudget,normalizeResponse:()=>[{provider_event:1}]
  });
  const result=await handler(new Request('https://example.test',{method:'POST',headers:{'X-SharpLine-Cron':'a'.repeat(64)}}));
  return {state,calls,writes,body:await result.json()};
}
test('An existing pause is respected without any provider calls',async()=>{
  const r=await dispatch({paused:true});
  assert.equal(r.calls.length,0);assert.equal(r.body.status,'waiting');
});
test('Daily quota defers to the actual reset, storage omits raw error content',async()=>{
  const r=await dispatch({status:429,body:{code:'daily_quota',message:'private'},head:headers({'x-ratelimit-remaining':'0'})});
  assert.equal(r.state.next_at,new Date(reset).toISOString());assert.equal(r.state.last_failure.code,'daily_quota');
  assert.equal(r.state.daily_budget.remaining,0);assert.equal(JSON.stringify(r.state).includes('private'),false);
  assert.equal(r.calls.length,1);assert.equal(r.writes.length,0);
});
test('Metadata rate errors respect Retry-After and do not roll back drops',async()=>{
  const r=await dispatch({route:'events',status:429,body:{code:'rate_limited'},head:new Headers({'retry-after':'650'})});
  assert.equal(r.calls.length,2);assert.equal(r.state.next_at,new Date(now+650000).toISOString());
  assert.equal(r.state.last_failure.route,'events');assert.equal(r.body.status,'ok');assert.equal(r.body.inserted,1);
});
test('Tight budgets slow the next poll and skip this metadata lookup',async()=>{
  const r=await dispatch({head:headers({'x-ratelimit-remaining':'90'})});
  assert.equal(r.calls.length,1);assert.ok(Date.parse(r.state.pace_until)>now+120000);
  assert.equal(r.state.next_at,undefined);assert.equal(r.body.inserted,1);
});
test('A diagnostic write failure still stores the drop without spending an extra lookup',async()=>{
  const r=await dispatch({storage:true});
  assert.equal(r.calls.length,1);assert.equal(r.body.inserted,1);
});
