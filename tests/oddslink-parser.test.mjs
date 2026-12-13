import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize} from '../supabase/functions/poll-oddslink/normalize.ts';

const now = Date.parse('2026-12-13T08:13:00Z');
const iso = offset => new Date(now + offset).toISOString();
const fixture = {
  id: 'soccer:away-home:2026-12-13', sport_key: 'soccer', is_live: false, status: 'scheduled',
  league: {key: 'australia_a_league', title: 'A-League'},
  home_team: 'Home FC', away_team: 'Away FC', commence_time: iso(3600000),
  bookmakers: [{key:'pinnacle', last_update:iso(-5000), markets:[{
    key:'h2h', last_update:iso(-60000), outcomes:[
      {name:'Away FC', price:3.1}, {name:'Home FC', price:2.45}, {name:'Draw', price:3.5}
    ]
  }]}]
};
const book = fixture.bookmakers[0], ft = book.markets[0];
const withMarkets = (...markets) => ({...fixture, bookmakers:[{...book, markets}]});
const prices = (h,d,a) => withMarkets({...ft, outcomes:ft.outcomes.map((o,i) => ({...o,price:[a,h,d][i]}))});
const expected = {
  id:fixture.id, home:'Home FC', away:'Away FC', league:'australia_a_league',
  ko:iso(3600000), prices:[{book:"PINNACLE_OL",source_at:iso(-60000), h:2.45, d:3.5, a:3.1}]
};

test('All FT 1X2 sources use names and the market timestamp, ignoring other periods', () => {
  const row = withMarkets({...ft,period:'1h'}, {...ft,key:'totals'}, ft);
  row.bookmakers.unshift({...book, key:'bet365'});
  assert.deepEqual(normalize([row], now), [{...expected,prices:[{...expected.prices[0],book:"OL_BET365"},...expected.prices]}]);
  assert.deepEqual(normalize([withMarkets({...ft,period:'full',outcomes:[...ft.outcomes].reverse()})], now), [expected]);
});

test('rejects invalid envelopes, wrong sport, started or non-scheduled fixtures and missing identities', () => {
  for (const payload of [null, {}, {fixtures:[fixture]}, true, 'bad', [null, {}, 2]]) {
    assert.deepEqual(normalize(payload, now), []);
  }
  assert.deepEqual(normalize([fixture], NaN), []);
  for (const patch of [
    {sport_key:'tennis'}, {status:'postponed'}, {status:null}, {is_live:true}, {is_live:0},
    {commence_time:iso(0)}, {commence_time:iso(-1)}, {commence_time:'2027-02-31T12:00:00Z'},
    {commence_time:'2027-01-03T08:13:00'}, {league:{}}, {league:null}, {id:''},
    {home_team:' '}, {away_team:'Draw'}, {away_team:fixture.home_team}, {bookmakers:null}
  ]) assert.deepEqual(normalize([{...fixture,...patch}],now), [], JSON.stringify(patch));
});

test('freshness boundaries apply to the market even when the book itself just updated', () => {
  for (const offset of [-75*60000,0,5000]) {
    const row = withMarkets({...ft,last_update:iso(offset)});
    assert.equal(normalize([row],now)[0].prices[0].source_at,iso(offset));
  }
  for (const last_update of [null,undefined,'bad',now,iso(-75*60000-1),iso(5001)]) {
    assert.deepEqual(normalize([withMarkets({...ft,last_update})],now), []);
  }
  const row = withMarkets({...ft,last_update:iso(4000)});
  assert.deepEqual(normalize([{...row,commence_time:iso(3000)}],now), []);
});

test('missing, ambiguous, point or partial lines cannot supply FT quotes', () => {
  for (const row of [
    {...fixture,bookmakers:[{...book,key:''}]}, {...fixture,bookmakers:[book,book]},
    withMarkets(null,{}), withMarkets(ft,ft), withMarkets({...ft,period:'1h'}),
    withMarkets({...ft,key:'h2h_3_way'}), withMarkets({...ft,outcomes:ft.outcomes.slice(0,2)}),
    withMarkets({...ft,outcomes:[...ft.outcomes,ft.outcomes[0]]}),
    ...[null,ft.outcomes[1],{name:'Home',price:3.1},{...ft.outcomes[0],point:0}]
      .map(side=>withMarkets({...ft,outcomes:[side,...ft.outcomes.slice(1)]}))
  ]) assert.deepEqual(normalize([row],now), []);
});

test('only numeric decimal odds with a plausible three-way book survive', () => {
  for (const row of [
    prices(120,250,280),prices(-115,230,210),prices(2.45,3.5,210),prices(1.02,1.02,1.02),
    ...[1,0,1000,Infinity,NaN,null,'2.45'].map(h=>prices(h,3.5,3.1))
  ]) assert.deepEqual(normalize([row],now), []);
  assert.equal(normalize([prices(2,4,4)],now).length,1);
  assert.equal(normalize([prices(1.02,24,150)],now).length,1);
});

test('duplicate IDs or ambiguous pairings are excluded, preserving unrelated fixtures', () => {
  const other = {...fixture,id:'second',commence_time:iso(7200000)};
  const reversed = {...fixture,id:'rev',home_team:fixture.away_team,away_team:fixture.home_team};
  for (const duplicate of [fixture, {...fixture,id:'another'}, reversed, {...fixture,commence_time:iso(1800000)}]) {
    assert.deepEqual(normalize([fixture,other,duplicate],now), [{...expected,id:'second',ko:iso(7200000)}]);
  }
  assert.equal(normalize([fixture,other],now).length,2);
});

test('Normalize unknown vendors without whitelists, including an event without Pinnacle',()=>{
  const keys=['bet365','4casters','future_book','future-book','3new','pinnacle_ol'];
  const received=new Set();
  const [row]=normalize([{...fixture,bookmakers:keys.map(key=>({...book,key}))}],now,received);
  assert.deepEqual(row.prices.map(p=>p.book),['OL_BET365','OL_4CASTERS','OL_FUTURE_BOOK','OL_FUTURE-BOOK','OL_3NEW','OL_PINNACLE_OL']);
  assert.deepEqual([...received],row.prices.map(p=>p.book));
  assert.equal(row.prices.some(p=>p.book==='PINNACLE_OL'),false);
});

test('Bad, duplicate and stale sources are isolated. Count received keys before validating prices',()=>{
  const received=new Set();
  const [row]=normalize([{...fixture,bookmakers:[
    ...[null,1,'bad key','<strong>','__proto__','x'.repeat(65),'\n','bad\n','not|valid'].map(key=>({...book,key})),
    null,book,{...book,key:'bookX'},{...book,key:'BOOKX'},{...book,key:'bad',markets:[ft,ft]},
    {...book,key:'old',markets:[{...ft,last_update:iso(-76*60000)}]},
    {...book,key:'no_draw',markets:[{...ft,outcomes:ft.outcomes.slice(0,2)}]},
    {...book,key:'local',markets:[{...ft,last_update:iso(-1000)}]}
  ]}],now,received);
  assert.deepEqual(row.prices,[...expected.prices,{...expected.prices[0],book:'OL_LOCAL',source_at:iso(-1000)}]);
  assert.deepEqual([...received],['PINNACLE_OL','OL_BOOKX','OL_BAD','OL_OLD','OL_NO_DRAW','OL_LOCAL']);
});

test('Different books do not turn two ambiguous source fixtures into a verified match',()=>{
  const alt={...fixture,id:'alt',bookmakers:[{...book,key:'bet365'}]};
  assert.deepEqual(normalize([fixture,alt],now),[]);
});

test('One hourly call for 300 fixtures and 53 books posts compact fixture groups without a bookmaker filter',async()=>{
  const {readFileSync}=await import('node:fs');
  const {stripTypeScriptTypes}=await import('node:module');
  const vm=await import('node:vm');
  const src=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-oddslink/index.ts',import.meta.url),
    'utf8').replace(/^import .*$/gm,''));
  let handler,finish;
  const calls=[];
  const bookmakers=Array.from({length:53},(_,i)=>({...book,key:i?'company_'+i:'pinnacle'}));
  const body=Array.from({length:300},(_,i)=>({...fixture,id:'fixture_'+i,commence_time:iso(3600000+i*60000),bookmakers}));
  const fetch=async(url,args)=>{
    const u=new URL(url);
    if(u.hostname==='oddslink.app'){
      calls.push(u);
      return Response.json(body,{headers:{'x-requests-remaining':'947'}});
    }
    if(u.pathname.endsWith('/oddslink_claim'))return Response.json(42);
    if(u.pathname.endsWith('/oddslink_finish')){
      finish=JSON.parse(args.body);
      return Response.json(300);
    }
    throw Error('unexpected path');
  };
  vm.runInNewContext(src,{normalize,fetch,Response,AbortSignal,Date:class extends Date{static now(){return now;}},
    Deno:{serve:f=>handler=f,env:{get:k=>k==='SUPABASE_URL'?'https://example.test':'test-key'}}});
  const result=await handler(new Request('https://example.test',{method:'POST',headers:{'X-SharpLine-Cron':'a'.repeat(64)}}));
  assert.equal(result.status,204);
  assert.equal(calls.length,1);
  assert.equal(calls[0].searchParams.has('bookmakers'),false);
  assert.equal(calls[0].searchParams.get('markets'),'h2h');
  assert.equal(finish.p_count,300);
  assert.equal(finish.p_remaining,947);
  assert.equal(finish.p_rows.books.length,53);
  assert.equal(finish.p_rows.fixtures.length,300);
  assert.ok(finish.p_rows.fixtures.every(f=>f.prices.length===53));
  assert.ok(JSON.stringify(finish).length<2_000_000);
});
