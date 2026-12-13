import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read=p=>readFileSync(new URL('../supabase/migrations/'+p+'.sql',import.meta.url),'utf8');
test('PropLine period switch only changes the params, never the existing slots, budgets or headers',()=>{
  const tick=s=>s.slice(s.indexOf('CREATE OR REPLACE FUNCTION sharp.gr_tick()')).replace(/params:=[\s\S]*?headers:=/,'headers:=');
  const old=read('20261213182708_propline_independent'),current=read('20261213210003_market_periods');
  assert.match(current,/params:=sharp.gr_market_params\(provider,sharp.market_feed_enabled\('PropLine'\)/);
  assert.match(current,/and sharp.market_feed_enabled\('PropLineRequests'\)/);
  assert.equal(tick(old).trim(),tick(current).trim());
  assert.equal(current.match(/net\.http_get\(/g).length,1);
});
test('PropLine extra processing only reads completed cached replies',()=>{
  const worker=read('20261213210001_market_propline');
  assert.match(worker,/from net\._http_response/);
  assert.doesNotMatch(worker,/net\.http_|cron\.schedule|alter function sharp\.gr_apply|insert into sharp\.latest/i);
  assert.match(worker,/g\.done is not null and g\.status=200 and g\.issue is null/);
  assert.match(worker,/if page_end=fixture_count then perform sharp\.market_close_missing/);
});

import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
for(const [dir,feed] of [['1xbet','1xBet'],['moviodds','MoviOdds'],['infersports','InferSports'],['oddslink','OddsLink']]){
  test(feed+' uses only its own database switch and degrades to primary only on errors', async()=>{
    const source=readFileSync(new URL('../supabase/functions/poll-'+dir+'/index.ts',import.meta.url),'utf8');
    const helper=(source.split('async function captureEnabled(){')[1].split('Deno.serve(')[0].trim().slice(0,-1));
    const env={};
    let allowed=true, calls=0;
    function rpc(op,args){
      assert.equal(op,'market_feed_enabled');assert.equal(args.p_feed,feed);
      calls++;
      if(allowed==null)throw Error('offline');
      return allowed;
    }
    const check=vm.runInNewContext(stripTypeScriptTypes('(async()=>{'+helper+'})'),{Deno:{env:{get:k=>env[k]}},AbortSignal,rpc,
      DB:{rpc:(op,args)=>({abortSignal:async()=>({data:rpc(op,args)})})}});
    assert.equal(await check(),true);
    allowed=false;assert.equal(await check(),false);
    allowed=null;assert.equal(await check(),false);
    env.SHARPLINE_WIDE_MARKETS='1';assert.equal(await check(),true);
    env['SHARPLINE_WIDE_'+dir.toUpperCase()]='0';assert.equal(await check(),false);
    assert.equal(calls,3);
  });
}
