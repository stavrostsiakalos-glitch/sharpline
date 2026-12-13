import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const code=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-1xbet/index.ts',import.meta.url),'utf8').replace(/^import .*$/m,''));
const fixed=Date.parse('2026-12-13T19:00:00Z');
const game=(E,I=123)=>({I,O1:'River',O2:'Blue',LE:'Cup',S:fixed/1000+3600,E});
const winner={G:1,T:1,C:3.1},over={G:17,T:9,P:1.5,C:1.89},unknown={G:410,T:72,C:4.2};
async function run(games,{enabled=true,failed=false,http=200}={}){
  const requests=[],primary=[],batches=[],calls=[];
  let handler;
  const db={rpc(name,args){
    calls.push(name);
    if(name==='ingest_readings'){
      primary.push(...args.p);return {data:{ticks:args.p.length}};
    }
    if(name!=='record_market_batch')throw Error('unexpected RPC');
    batches.push(args);
    return {abortSignal:async()=>failed?{error:'test'}:{data:args.p_rows.reduce((sum,row)=>sum+row.quotes.length,0)}};
  }};
  const fetch=async url=>{
    requests.push(url);
    return Response.json({Value:games},{status:http});
  };
  vm.runInNewContext(code,{Deno:{serve:fn=>handler=fn,env:{get:k=>k==='SHARPLINE_WIDE_MARKETS'?(enabled?'1':'0'):undefined}},
    createClient:()=>db,fetch,AbortSignal,Response,Date:class extends Date{constructor(value=fixed){super(value)} static now(){return fixed}}});
  const response=await handler({});
  return {requests,calls,primary,batches,body:await response.json(),rows:batches.flatMap(b=>b.p_rows)};
}

test('1xBet records native G/T/P selections independently, with no guessed period or additional request',async()=>{
  const games=[game([winner,over,{...over,P:2.5},{G:2,T:8,P:-0.75,C:2.4},
    unknown,{...unknown,P:0},{...unknown,P:2.5},{...unknown,period:'set_2'}])];
  const off=await run(games,{enabled:false}),on=await run(games);
  assert.deepEqual(on.requests,off.requests);assert.equal(on.requests.length,1);
  assert.equal(new URL(on.requests[0]).searchParams.get('sports'),'1');
  assert.equal(new URL(on.requests[0]).searchParams.get('count'),'100');
  assert.deepEqual(JSON.parse(JSON.stringify(on.primary)),JSON.parse(JSON.stringify(off.primary)));
  assert.equal(off.body.wide_markets,undefined);assert.equal(off.batches.length,0);
  assert.deepEqual(on.calls,['ingest_readings','record_market_batch']);
  assert.equal(on.batches[0].p_feed,'1xBet');
  const row=on.rows[0];
  assert.equal(row.provider_id,'123');assert.equal(row.stage,'pre');
  assert.equal(row.observed_at,new Date(fixed).toISOString());
  assert.equal(row.quotes.length,8);
  assert.ok(row.quotes.every(q=>q.book==='1XBET'&&q.source_at===row.observed_at));
  assert.equal(row.quotes[1].period,'FT');assert.equal(row.quotes[1].primary_quote,false);
  assert.equal(row.quotes[2].primary_quote,true);
  assert.equal(row.quotes[3].selection,'AWAY');assert.equal(row.quotes[3].line,-0.75);
  const native=row.quotes.slice(4);
  assert.ok(native.every(q=>q.market==='G410'&&q.selection==='T72'&&!q.primary_quote));
  assert.deepEqual(Array.from(native,q=>q.line),[null,0,2.5,null]);
  assert.deepEqual(Array.from(native,q=>q.period),['UNSPECIFIED','UNSPECIFIED','UNSPECIFIED','set_2']);
});
test('1xBet rejects conflicting, blocked or malformed contracts without losing unrelated quotes',async()=>{
  const input=[over,{...over,C:2.42},{...over,P:2.5},{...over,P:2.5,B:true},{...over,P:'bad'},
    {...over,P:3.5,blocked:true},{...over,P:4.5,suspended:true},{...over,P:5.5,C:1},
    {G:100,C:2},{T:5,C:2},{...unknown,C:'2.2'},unknown,
    {...unknown,player_id:3},{...unknown,player_id:3},{...unknown,player_id:4}];
  const r=await run([game(input),{...game([winner],124),B:true},game([],125)]);
  assert.equal(r.rows.length,3);assert.equal(r.rows[0].quotes.length,2);
  assert.notEqual(r.rows[0].quotes[0].subject,r.rows[0].quotes[1].subject);
  assert.equal(r.rows[1].quotes.length,0);assert.equal(r.rows[2].quotes.length,0);
});
test('1xBet handles unknown-only events without a legacy host and isolates ambiguous or failing batches',async()=>{
  const games=Array.from({length:26},(_,i)=>game([unknown],i+1));
  const result=await run([...games,game([unknown],99),game([unknown],99)]);
  assert.equal(result.body.reason,'no readings');
  assert.equal(result.body.wide_markets.written,26);
  assert.equal(result.body.wide_markets.failed,2);
  assert.deepEqual(result.batches.map(x=>x.p_rows.length),[25,1]);
  const broken=await run([{...game([winner]),SC:{},S:fixed/1000-60}],{failed:true});
  assert.equal(broken.rows[0].stage,'live');assert.equal(broken.body.ok,true);
  assert.equal(broken.body.ticks,1);assert.equal(broken.body.wide_markets.failed,1);
  const invalid=await run([game([unknown])],{http:502});
  assert.equal(invalid.batches.length,0);
});
