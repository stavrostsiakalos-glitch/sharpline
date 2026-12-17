import test from 'node:test';
import assert from 'node:assert/strict';

test('poll is private, bounded, and never forwards upstream errors or keys',async t=>{
  let run,action='allow',persisted,cached=false;
  const calls=[];
  const real=globalThis.Deno;
  globalThis.Deno={serve:f=>{run=f},env:{get:k=>k==='SUPABASE_URL'?'https://db.example':k==='ODDFEEDS_API_KEY'?'test-provider':'db-only'}};
  t.after(()=>{if(real)globalThis.Deno=real;else delete globalThis.Deno});
  await import('./index.ts');
  const stamp=offset=>new Date(Date.now()+offset).toISOString().slice(0,19);
  const poll=(ticket='a'.repeat(64))=>run(new Request('https://worker.example',{method:'POST',headers:{'X-SharpLine-Cron':ticket}}));
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const args=JSON.parse(options.body);
    assert.equal(options.redirect,'error');
    if(url.startsWith('https://db.example/')){
      assert.equal(options.headers.authorization,'Bearer db-only');
      if(url.endsWith('oddfeeds_claim'))return Response.json(action==='deny'?null:
         {req:12,need_leagues:!cached,need_matches:!cached,leagues:persisted?.leagues,matches:persisted?.matches});
      assert.ok(url.endsWith('oddfeeds_finish'));
      assert.ok(!JSON.stringify(args).includes('test-provider'));
      persisted=args.p_payload;
      return Response.json(persisted.result==='ok'?1:0);
    }
    assert.equal(url,'https://oddfeeds.com/api/v1/feeds');
    assert.equal(options.headers.Authorization,'Bearer test-provider');
    calls.push(args.scope);
    assert.equal(args.inplay,false);
    if(action==='limited')return new Response('test-provider',{status:429,headers:{'Retry-After':'3800'}});
    if(args.scope==='leagues'){
      assert.ok(args.tournament_ids.length<=100);
      return Response.json({status:'ok',data:[{id:9,tournament_id:104,name:'League 2',prematch_matches_cnt:1}]});
    }
    if(args.scope==='matches'){
      assert.deepEqual(args.league_ids,[9]);
      return Response.json({status:'ok',data:[{id:42,league_id:9,start:stamp(7200000),teams:{home:'One',away:'Two'},active:{prematch:1,inplay:0}}]});
    }
    assert.deepEqual(args.match_ids,[42]);
    return Response.json({status:'ok',data:{prematch:[2,3,4].map((type_id,i)=>({id:80+i,type_id,match_id:42,bookmaker:{id:5,name:'BTI'},period_id:1,event_id:99,active:1,hc:0,hc_as_draw:0,back_lay_id:0,liquidity:-1,order:1,price:[2.5,3,3][i],datetime:stamp(-10000)}))}});
  });
  assert.equal((await poll('bad')).status,403);
  action='deny';
  assert.equal((await poll()).status,403);
  assert.deepEqual(calls,[]);
  action='allow';
  assert.equal((await poll()).status,204);
  assert.deepEqual(calls,['leagues','matches','odds']);
  assert.equal(persisted.events[0].league,'Myanmar League 2');
  assert.equal(persisted.events[0].prices[0].book,'OF_BTI');
  cached=true;
  const cache=persisted;
  assert.equal((await poll()).status,204);
  assert.deepEqual(calls,['leagues','matches','odds','odds']);
  persisted=cache; action='limited';
  assert.equal((await poll()).status,502);
  assert.equal(persisted.result,'odds_http_429');
  assert.equal(persisted.retry,3800);
  assert.equal(calls.length,5);
});
