import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,readdirSync} from 'node:fs';

const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const script = read('preview-readonly.js');
const origin = 'https://board.invalid';
const rest = origin + '/rest/v1/';

function setup(ui = {}) {
  const calls = [];
  const ctx = vm.createContext({ Request, URL, ...ui, fetch: async request => {
    calls.push(request);
    return new Response('[]');
  }});
  vm.runInContext(script,ctx);
  // Match the script order in the browser. The URL is a top-level const in app.js.
  vm.runInContext('const SUPABASE_URL = "https://board.invalid";',ctx);
  const {options} = ctx.previewReadonly;
  return {ctx,options,calls,send:options.global.fetch};
}

test('preview forwards board reads with their schema, pagination, auth and cancellation',async()=>{
  const {options,calls,send}=setup();
  assert.equal(options.db.schema,'sharp');
  for(const key of ['persistSession','autoRefreshToken','detectSessionInUrl'])assert.equal(options.auth[key],false);
  const controller = new AbortController();
  const url=rest+'events?select=id%2Chome&order=id.asc&offset=300&limit=300';
  await send(new URL(url),{headers:{'Accept-Profile':'sharp',Authorization:'Bearer test',Range:'300-599'},
    signal:controller.signal});
  assert.equal(calls[0].url,url);
  assert.equal(calls[0].headers.get('Authorization'),'Bearer test');
  assert.equal(calls[0].headers.get('Range'),'300-599');
  assert.equal(calls[0].headers.get('Accept-Profile'),'sharp');
  assert.equal(calls[0].redirect,'error');
  assert.equal(calls[0].credentials,'omit');
  controller.abort();
  assert.equal(calls[0].signal.aborted,true);
  const body=JSON.stringify({p_filters:{sport:'futbol',market:'1X2',period:'1H'},p_before:75});
  await send(new Request(rest+'rpc/market_prices?order=id.desc',{method:'POST',
    headers:{'Content-Profile':'sharp','Content-Type':'application/json'},body}));
  assert.equal(calls[1].method,'POST');
  assert.equal(calls[1].headers.get('Content-Profile'),'sharp');
  assert.equal(await calls[1].text(),body);
});

test('every public board and analytics data source has a matching explicit read route',async()=>{
  const {send,calls}=setup();
  const files=readdirSync(new URL('../',import.meta.url)).filter(file=>file.endsWith('.js'));
  const client=files.map(read).join('\n');
  const tables=new Set([...client.matchAll(/\.from\(\s*['"]([a-z0-9_]+)['"]/g)].map(m=>m[1]));
  const rpcs=new Set([...client.matchAll(/(?:\.rpc|optionalOddsLink)\(\s*['"]([a-z0-9_]+)['"]/g)].map(m=>m[1]));
  rpcs.delete('stats_read');
  rpcs.delete('league_profile');
  // analytics.js queries ticks and market_incidents via its own read(table) helper.
  for(const name of ['ticks','market_incidents','board_fixture_history','latest'])assert.ok(tables.has(name),name);
  for(const name of ['trace_menu','market_prices','oddslink_compare','world_fixtures','board_signal_archive'])
    assert.ok(rpcs.has(name),name);
  const sql=readdirSync(new URL('../supabase/migrations/',import.meta.url)).filter(f=>f.endsWith('.sql'))
    .sort().map(f=>read('supabase/migrations/'+f)).join('\n');
  for(const name of tables){
    for(const method of ['GET','HEAD'])await send(rest+name,{method});
  }
  for(const name of rpcs){
    const definition = new RegExp('create\\s+(?:or\\s+replace\\s+)?function sharp\\.'+name+'\\s*\\([^;]*?\\bas\\s*\\$','ig');
    const signature=[...sql.matchAll(definition)].at(-1)?.[0];
    assert.match(signature,/\bstable\b/i,name+' must be a STABLE query');
    for(const method of ['GET','HEAD','POST'])await send(rest+'rpc/'+name,{method});
  }
  assert.equal(calls.length,tables.size*2+rpcs.size*3);
});

test('no mutation, private RPC, collector, auth, unrelated origin or schema reaches the transport',async()=>{
  const {send,calls}=setup();
  for(const [url,methods] of [
    [rest+'events',['POST','PATCH','DELETE','PUT']],
    [rest+'rpc/market_prices',['PATCH','DELETE','PUT']],
    ...['rpc/league_profile','rpc/stats_read','rpc/record_market_batch','rpc/unknown',
        'rpc/price_paths/extra','rpc/market_prices%2Fextra','stats_keys','collector_state']
      .map(path=>[rest+path,['POST','GET','HEAD']]),
    [origin+'/functions/v1/poll-infersports',['POST','GET']],
    [origin+'/auth/v1/token',['POST','GET']],
    ['https://unrelated.invalid/rest/v1/events',['GET']]
  ]) for(const method of methods)await assert.rejects(send(url,{method}),/public reads only/);
  await assert.rejects(send(new Request(rest+'events',{method:'DELETE'})),/public reads only/);
  await assert.rejects(send(new Request(rest+'latest'),{method:'PATCH'}),/public reads only/);
  for(const headers of [{'Accept-Profile':'other'},{'Content-Profile':'public'},{'X-HTTP-Method-Override':'DELETE'}])
    await assert.rejects(send(rest+'rpc/price_paths',{method:'POST',headers}),/public reads only/);
  assert.equal(calls.length,0);
});

test('preview leaves on-device league controls available and replaces the owner login in both languages',()=>{
  for(const slEnglish of [true,false]){
    let closed=false;
    const elements={slStats:{close:()=>{closed=true;}}};
    const document={getElementById:id=>elements[id]??={disabled:false,hidden:false}};
    const {ctx,calls}=setup({document,slEnglish});
    ctx.refreshLeagueStats();
    assert.match(elements.message.textContent,slEnglish?/preview/:/προεπισκόπηση/);
    for(const id of ['password','lmAdmin','lmPass','lmUpload'])assert.ok(elements[id].disabled,id);
    for(const id of ['lmAdmin','lmCloud','unlock'])assert.ok(elements[id].hidden,id);
    assert.equal(document.getElementById('lmApply').disabled,false);
    elements.exit.onclick();
    assert.equal(closed,true);
    assert.equal(calls.length,0);
  }
});

test('the preview shell installs the read policy before client creation and keeps public analytics',()=>{
  const shell=read('index.html');
  const scripts=[...shell.matchAll(/<script\b[^>]*\bsrc=["']\.\/([\w-]+\.js)/gi)].map(m=>m[1]);
  const policy=scripts.indexOf('preview-readonly.js');
  assert.ok(policy>=0 && policy<scripts.indexOf('app.js'));
  assert.ok(scripts.includes('analytics.js'));
  assert.ok(!scripts.includes('statistics.js'));
  assert.match(read('app.js'),/createClient\(\s*SUPABASE_URL\s*,\s*SUPABASE_ANON\s*,\s*globalThis\.previewReadonly\.options\s*\)/);
});
