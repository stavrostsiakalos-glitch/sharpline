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
  ko:iso(3600000), source_at:iso(-60000), h:2.45, d:3.5, a:3.1
};

test('Pinnacle FT 1X2 uses names and the market timestamp, ignoring other books and periods', () => {
  const row = withMarkets({...ft,period:'1h'}, {...ft,key:'totals'}, ft);
  row.bookmakers.unshift({...book, key:'bet365'});
  assert.deepEqual(normalize([row], now), [expected]);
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
    assert.equal(normalize([row],now)[0].source_at,iso(offset));
  }
  for (const last_update of [null,undefined,'bad',now,iso(-75*60000-1),iso(5001)]) {
    assert.deepEqual(normalize([withMarkets({...ft,last_update})],now), []);
  }
  const row = withMarkets({...ft,last_update:iso(4000)});
  assert.deepEqual(normalize([{...row,commence_time:iso(3000)}],now), []);
});

test('missing, ambiguous, point or partial lines cannot supply FT quotes', () => {
  for (const row of [
    {...fixture,bookmakers:[{...book,key:'bet365'}]}, {...fixture,bookmakers:[book,book]},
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
