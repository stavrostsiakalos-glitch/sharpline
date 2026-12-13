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
  assert.match(worker,/if page_end=n then perform sharp\.market_close_missing/);
});
