import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const source=readFileSync(new URL('../supabase/functions/poll-pinnfeed/budget.ts',import.meta.url),'utf8');
const code=stripTypeScriptTypes(source).replace(/^export\s+/gm,'');
const {readBudget,planBudget,recordBytes,failureInfo}=vm.runInNewContext(code+'\n;({readBudget,planBudget,recordBytes,failureInfo})',{Headers});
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

test('A request for each remaining two-minute slot plus the 40-call reserve takes priority over metadata',()=>{
  assert.deepEqual({...planBudget(budget(759),now)},{metadata:false,waitUntil:null});
});

test('A tight budget is paced across the day and exhaustion waits for UTC reset',()=>{
  const tight=planBudget(budget(90),now);
  assert.equal(tight.metadata,false);
  assert.ok(tight.waitUntil>now+120000 && tight.waitUntil<reset);
  assert.deepEqual({...planBudget(budget(0),now)},{metadata:false,waitUntil:reset});
});

const collector=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-pinnfeed/index.ts',import.meta.url),'utf8').replace(/^import .*$/gm,''));
async function dispatch({status=200,body={},head=headers(),route='drops',paused=false,storage=false,traffic=[],claimed=1,meta=true,unreadable=false}={}){
  const state={},calls=[],writes=[],queries=[];
  let handler;
  const db={
    rpc:async name=>({data:name==='claim_pinnfeed_metadata'?(meta?[{provider_event:1}]:[]):name==='claim_pinnfeed_poll'?!paused:true}),
    from:name=>({
      select:()=>({eq:()=>({single:()=>unreadable?{error:'down'}:{data:{traffic,calls:claimed}}})}),
      update:patch=>({eq:()=>{if(storage)return {error:'schema'};Object.assign(state,patch);return {};}}),
      upsert:rows=>{writes.push(name);return {count:rows.length};}
    })
  };
  const fetch=async url=>{
    calls.push(String(url).split('?')[0]);queries.push(new URL(url));
    if(route==='events' && calls.length===1)return Response.json({}, {headers:headers()});
    return Response.json(body,{status,headers:head});
  };
  vm.runInNewContext(collector,{
    createClient:()=>db, Deno:{serve:fn=>handler=fn,env:{get:()=> 'TEST_ONLY'}},
    Date:class extends Date{static now(){return now;}}, Response,Headers,fetch,AbortSignal,URL,URLSearchParams,
    setTimeout:fn=>fn(),TextDecoder,readBudget,planBudget,recordBytes,failureInfo,normalizeResponse:()=>[{provider_event:1}]
  });
  const result=await handler(new Request('https://example.test',{method:'POST',headers:{'X-SharpLine-Cron':'a'.repeat(64)}}));
  return {state,calls,writes,queries,body:await result.json()};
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

test('Nested PinnFeed bandwidth errors report numeric provider bytes and respect reset',async()=>{
  for(const name of ['bandwidth_quota','daily_data_cap']){
    const r=await dispatch({status:429,body:{error:{code:name,limit:1000000000,used:1000012345,
      reset_at:new Date(reset).toISOString(),message:'private',upgrade_url:'sensitive'}},head:new Headers()});
    assert.equal(r.calls.length,1);
    assert.equal(r.state.next_at,new Date(reset).toISOString());
    assert.equal(r.state.last_failure.code,name);
    assert.deepEqual({...r.state.last_request.provider_bytes},{used:1000012345,limit:1000000000});
    assert.doesNotMatch(JSON.stringify(r.state),/private|sensitive/);
    assert.equal(r.body.reason,name);
  }
});

test('IP limits use the UTC reset even when calls remain and keep only safe diagnostics',async()=>{
  for(const body of [{error:{code:'ip_limit',message:'private'}},{code:'ip_limit'},{error:'ip_limit'}]){
    const r=await dispatch({status:429,body,head:headers({'x-ratelimit-remaining':'795','Retry-After':'60'})});
    assert.equal(r.state.last_request.code,'ip_limit');
    assert.equal(r.state.last_failure.reason,'ip_limit');
    assert.equal(r.state.last_failure.retry_source,'utc_midnight');
    assert.equal(r.state.last_failure.retry_at,new Date(reset).toISOString());
    assert.equal(r.state.next_at,r.state.last_failure.retry_at);
    assert.equal(r.state.daily_budget.remaining,795);
    assert.equal(r.calls.length,1);
    assert.doesNotMatch(JSON.stringify(r.state),/private|TEST_ONLY/);
  }
  const delayed=await dispatch({status:429,body:{error:{code:'ip_limit',reset_at:new Date(reset).toISOString()}},
    head:new Headers({'Retry-After':'86401'})});
  assert.equal(delayed.state.next_at,new Date(reset+1000).toISOString());
  assert.equal(delayed.state.last_failure.retry_source,'retry_after');
});

test('A reset at midnight with an explicit retry can match either an IP limit or an unclassified 429',()=>{
  const at=Date.parse('2026-12-14T05:30:09.035Z');
  for(const code of ['ip_limit','http_429']){
    const raw=code==='ip_limit'?{error:{code,reset_at:'2026-12-15T00:00:00Z'}}:{};
    const info=failureInfo(429,new Headers({'Retry-After':'66591'}),raw,at);
    assert.equal(info.code,code);
    assert.equal(info.source,'retry_after');
    assert.equal(new Date(info.until).toISOString(),'2026-12-15T00:00:00.035Z');
  }
});

test('Burst throttles honor explicit waits, otherwise allow the 15 minute window to clear',async()=>{
  for(const [retry,seconds,source] of [['75',75,'retry_after'],[null,900,'fallback'],['invalid',900,'fallback']]){
    const r=await dispatch({status:429,head:headers({'Retry-After':retry}),body:{error:{code:'burst_brake'}}});
    assert.equal(r.state.last_request.code,'burst_brake');
    assert.equal(r.state.last_failure.retry_source,source);
    assert.equal(r.state.next_at,new Date(now+seconds*1000).toISOString());
    assert.equal(r.calls.length,1);
  }
  const r=await dispatch({route:'events',status:429,head:new Headers(),body:{code:'burst_brake',retry_after_seconds:230}});
  assert.equal(r.body.inserted,1);
  assert.equal(r.body.metadata.reason,'burst_brake');
  assert.equal(r.state.last_failure.route,'events');
  assert.equal(r.state.last_failure.retry_source,'retry_body');
  assert.equal(r.state.next_at,new Date(now+230000).toISOString());
});

test('Unknown 429s retain a safe deadline without inferring an IP or quota error',async()=>{
  const r=await dispatch({status:429,head:new Headers(),body:{error:'private',reset_at:reset/1000}});
  assert.equal(r.state.last_failure.code,'http_429');
  assert.equal(r.state.last_failure.retry_source,'reset_at');
  assert.equal(r.state.next_at,new Date(reset).toISOString());
  assert.doesNotMatch(JSON.stringify(r.state),/private/);
  const zero=await dispatch({status:429,head:headers({'x-ratelimit-remaining':'0','Retry-After':'5'}),body:{code:'burst_brake'}});
  assert.equal(zero.state.last_failure.retry_source,'daily_budget');
  assert.equal(zero.state.last_failure.retry_at,new Date(reset).toISOString());
  assert.equal(zero.state.next_at,zero.state.last_failure.retry_at);
});

test('Temporary throttling uses the longest explicit retry',async()=>{
  for(const code of ['daily_quota','full_board_quota']){
    const r=await dispatch({status:429,body:{error:{code,reset_at:reset/1000}},head:new Headers()});
    assert.equal(r.state.next_at,new Date(reset).toISOString());
    assert.equal(r.state.last_failure.code,code);
  }
  const short=await dispatch({status:429,head:headers({'Retry-After':'1'}),body:{error:{code:'rate_limited',retryAfterMs:5000}}});
  assert.equal(short.state.next_at,new Date(now+5000).toISOString());
  const long=await dispatch({status:429,body:{error:{code:'rate_limited',retryAfterMs:220000}},
    head:headers({'Retry-After':new Date(now+350000).toUTCString()})});
  assert.equal(long.state.next_at,new Date(now+350000).toISOString());
  assert.equal(long.state.last_request.code,'rate_limited');
  const unknown=await dispatch({status:429,body:{error:{code:'private',retryAfterMs:Number.MAX_SAFE_INTEGER}},
    head:headers({'Retry-After':'broken'})});
  assert.equal(unknown.state.next_at,new Date(now+600000).toISOString());
  assert.equal(unknown.state.last_failure.code,'http_429');
  assert.doesNotMatch(JSON.stringify(unknown),/private/);
});

test('Metadata-only failure retains accepted drops, and requests exactly the missing fixture IDs',async()=>{
  const r=await dispatch({route:'events',status:429,head:new Headers(),body:{error:{code:'bandwidth_quota',used:1100,limit:1000}}});
  assert.equal(r.body.inserted,1);
  assert.equal(r.body.metadata.reason,'bandwidth_quota');
  assert.equal(r.queries[1].searchParams.get('event'),'1');
  assert.equal(r.queries[1].searchParams.get('limit'),'1');
  assert.equal(r.state.last_request.route,'events');
  assert.equal(r.state.next_at,new Date(reset).toISOString());
  assert.equal(r.state.traffic[0].drops.count,1);
  assert.equal(r.state.traffic[0].events.count,1);
  assert.equal(r.state.traffic[0].drops.bytes,2);
  assert.ok(r.state.traffic[0].events.bytes>2);
});

test('A shared-key reserve, local ceiling or exhausted byte budget defers optional metadata and keeps the final drop',async()=>{
  for(const [options,reason] of [
    [{head:headers({'x-ratelimit-remaining':'40'})},'local_call_limit'],
    [{claimed:960,head:new Headers()},'local_call_limit'],
    [{traffic:[{day:'2026-12-13',drops:{count:100,bytes:949999999},events:{count:1,bytes:300}}]},'local_data_limit']
  ]){
    const r=await dispatch(options);
    assert.equal(r.state.next_at,new Date(reset).toISOString());
    assert.equal(r.state.last_request.reason,reason);
    assert.equal(r.body.inserted,1);
    assert.equal(r.calls.length,1);
  }
  assert.equal((await dispatch({unreadable:true})).calls.length,0);
  assert.equal((await dispatch({meta:false})).calls.length,1);
});

test('Count UTF-8 bytes, not JS characters or API keys. Estimate drop capacity before requesting extra details',async()=>{
  const body={sample:'δοκιμή'};
  const r=await dispatch({body,meta:false});
  assert.equal(r.state.traffic[0].drops.bytes,Buffer.byteLength(JSON.stringify(body)));
  assert.doesNotMatch(JSON.stringify(r.state),/δοκιμή|TEST_ONLY/);
  const slow=await dispatch({traffic:[{day:'2026-12-13',drops:{count:124,bytes:450000000},events:{count:4,bytes:42000000}}]});
  assert.ok(Date.parse(slow.state.pace_until)>now+120000);
  assert.equal(slow.calls.length,1);
  assert.equal(slow.state.next_at,undefined);
});

test('The next UTC day clears local limits without losing the previous day or faking provider deadlines',async()=>{
  const r=await dispatch({traffic:[{day:'2026-12-12',drops:{count:500,bytes:950000000},events:{count:30,bytes:4000000}}]});
  assert.equal(r.calls.length,2);
  assert.equal(r.state.traffic.length,2);
  assert.equal(r.state.traffic[0].day,'2026-12-13');
  assert.equal(r.state.traffic[1].drops.bytes,950000000);
  assert.equal(r.state.next_at,undefined);
  assert.equal(r.state.pace_until,null);
});
