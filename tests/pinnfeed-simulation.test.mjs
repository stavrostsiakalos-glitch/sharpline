import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import * as budget from '../supabase/functions/poll-pinnfeed/budget.ts';

const midnight=Date.parse('2026-12-13T00:00:00Z'), day=86_400_000, slot=120_000;
const collector=stripTypeScriptTypes(readFileSync(
  new URL('../supabase/functions/poll-pinnfeed/index.ts',import.meta.url),'utf8'
).replace(/^import .*$/gm,''));

// Exercise the actual edge handler with a fake clock and no network. The DB mock
// enforces only the deadlines and six-minute spacing with pending events.
// It deliberately does not enforce the call cap, so overspending fails the test.
async function simulate({blockedUntil=0,otherCalls=0}={}) {
  const state={traffic:[],calls:0,next_at:new Date(blockedUntil).toISOString()};
  const totals=[],outbound=[];
  let now,handler,nextMetadata=0;
  const db={
    rpc:async name=>{
      if(name==='take_feed_ticket')return {data:true};
      if(name==='claim_pinnfeed_poll'){
        if(now<Date.parse(state.next_at)||now<Date.parse(state.pace_until))return {data:false};
        state.calls++;
        return {data:true};
      }
      if(name==='claim_pinnfeed_metadata' && now>=nextMetadata){
        nextMetadata=(Math.floor(now/slot)+3)*slot;
        state.calls++;
        return {data:[{provider_event:1}]};
      }
      return {data:[]};
    },
    from:()=>({
      select:()=>({eq:()=>({single:()=>({data:structuredClone(state)})})}),
      update:patch=>({eq:()=>{Object.assign(state,structuredClone(patch));return {};}})
    })
  };
  const fetch=async url=>{
    outbound.push(now);
    const headers={'X-Plan':'free','X-RateLimit-Limit':'1000',
      'X-RateLimit-Reset':String(budget.nextDay(now)/1000),
      'X-RateLimit-Remaining':String(1000-state.calls-otherCalls)};
    return Response.json(String(url).includes('/events?')?{events:[]}:{minutes:3,drops:[]},{headers});
  };
  vm.runInNewContext(collector,{
    ...budget,createClient:()=>db,Deno:{serve:fn=>handler=fn,env:{get:()=> 'TEST_ONLY'}},
    Date:class extends Date{static now(){return now;}},Response,Headers,TextDecoder,fetch,
    AbortSignal,URL,URLSearchParams,setTimeout:fn=>fn(),normalizeResponse:body=>body.drops
  });
  const req=new Request('https://example.test',{method:'POST',headers:{'X-SharpLine-Cron':'a'.repeat(64)}});
  for(let i=0;i<2*day/slot;i++){
    now=midnight+i*slot+3000;
    const minute=i*2;
    if(minute%1440===0)state.calls=0;
    const before=outbound.length;
    const result=await handler(req);
    const {status}=await result.json();
    if(status==='waiting')assert.equal(outbound.length,before);
    else assert.equal(status,'ok');
    assert.ok(state.calls+otherCalls<=960,'40 account requests must remain');
    if(minute%1440===1438)totals.push(state.calls);
  }
  return {state,totals,outbound};
}

test('Two UTC days with pending events allow 720 drops + 240 metadata calls per day',async()=>{
  const {state,totals,outbound}=await simulate();
  assert.deepEqual(totals,[960,960]);
  assert.equal(outbound.length,1920);
  assert.deepEqual(state.traffic.map(x=>x.day),['2026-12-14','2026-12-13']);
  for(const {drops,events} of state.traffic){
    assert.deepEqual(drops,{count:720,bytes:720*Buffer.byteLength(JSON.stringify({minutes:3,drops:[]}))});
    assert.deepEqual(events,{count:240,bytes:240*Buffer.byteLength(JSON.stringify({events:[]}))});
  }
});

test('The previous pause survives until midnight, then tight account quota is spread over day two',async()=>{
  const {outbound,totals,state}=await simulate({blockedUntil:midnight+day,otherCalls:500});
  assert.equal(totals[0],0);
  assert.equal(outbound[0],midnight+day+3000);
  assert.ok(totals[1]>0 && totals[1]<=460);
  assert.equal(state.traffic.length,1);
  assert.ok(outbound.at(-1)>=midnight+day*2-10*60_000);
  assert.ok(outbound.some((t,i)=>i>0 && t-outbound[i-1]>slot),'pacing skipped at least one slot');
});

test('Separate payload forecasts curtail large metadata before dropping any regular samples',()=>{
  const session={traffic:[],calls:0,budget:null};
  for(let i=0;i<720;i++){
    const now=midnight+i*slot+3000;
    session.calls++;
    budget.recordBytes(session,'drops',100_000,now);
    const plan=budget.planBudget(null,now,session);
    assert.equal(plan.waitUntil,null);
    if(i%3===0 && plan.metadata){
      session.calls++;
      budget.recordBytes(session,'events',5_000_000,now);
      assert.equal(budget.planBudget(null,now,session).waitUntil,null);
    }
  }
  const {drops,events}=session.traffic[0];
  assert.equal(drops.count,720);
  assert.ok(events.count>0 && events.count<240);
  assert.ok(drops.bytes+events.bytes<=950_000_000);
});
