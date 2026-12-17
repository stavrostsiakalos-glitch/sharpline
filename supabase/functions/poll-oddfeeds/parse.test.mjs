import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLeagues, parseMatches, parseOdds } from './parse.mjs';

const now = Date.parse('2026-12-17T22:00:00Z');
const ok = data => ({ status: 'ok', data });
const league = { id: 10618, tournament_id: 136, name: 'Super Liga', prematch_matches_cnt: 6 };
const game = { id: 13705710, league_id: 42, teams: { home: 'VUE Nay Pyi Taw', away: 'University FC' },
  active: { prematch: 1, inplay: 0 }, start: '2026-12-18T09:00:00' };

function prices(name = 'Bet365', vendor = 1, match_id = game.id, odds = [13, 9, 1.10]) {
  const event_id = 72500000 + vendor + 100 * (game.id - match_id);
  return [2,3,4].map((type_id, i) => ({
    id: event_id * 10 + i, match_id, event_id, active: 1, bookmaker: { id: vendor, name },
    datetime: ['2026-12-14T01:03:00', '2026-12-15T12:06:30', '2026-12-15T08:00:00'][i],
    type_id, period_id: 1, hc: 0, hc_as_draw: 0, order: 1, liquidity: -1, back_lay_id: 0,
    price: odds[i]
  }));
}
const unpack = prematch => parseOdds(ok({ prematch }), now);

test('prematch leagues only, with positive ids and counts and no ambiguous records', () => {
  assert.deepEqual(parseLeagues(ok([
    null, league, { ...league, id: 1, prematch_matches_cnt: 0, inplay_matches_cnt: 9 },
    { ...league, id: 2, name: ' ' }, { ...league, id: 3, tournament_id: -1 },
    { ...league, id: 4 }, { ...league, id: 4, name: 'Conflicting league' },
    { ...league, id: 5, prematch_matches_cnt: 2.5 }
  ])), [{ id: 10618, countryId: 136, name: 'Super Liga', count: 6 }]);
});

test('active match with UTC kickoff, verified teams and unambiguous ids', () => {
  assert.deepEqual(parseMatches([game]), [{ id: game.id, leagueId: 42,
    home: 'VUE Nay Pyi Taw', away: 'University FC', ko: '2026-12-18T09:00:00.000Z' }]);
  assert.deepEqual(parseMatches(ok([game, game])), []);
  for (const bad of [{ start: '2026-02-29T14:30:00' }, { start: '2026-01-01' },
    { active: { prematch: 1, inplay: 1 } }, { active: { prematch: 0, inplay: 0 } },
    { stats: { runtime: { minute: 5 } } }, { teams: {} }, { teams: { home: 'A', away: 'a' } },
    { id: '32' }, { league_id: null }]) {
    assert.deepEqual(parseMatches(ok([{ ...game, ...bad }])), []);
  }
});

test('matches public API error shape and never reads an error body as fresh prices', () => {
  for (const body of [null, {}, false, { status: 'error', data: [league, game] },
    { status: 'error', data: { prematch: prices() } }, { prematch: 'invalid' }]) {
    for (const parse of [parseLeagues, parseMatches, parseOdds]) assert.deepEqual(parse(body), []);
  }
});

test('FT mapping is independent of row order, retains the latest change even days later', () => {
  const rows = prices();
  assert.deepEqual(unpack([rows[2], rows[0], rows[1]]), [
    { id: game.id, book: 'OF_BET365', name: 'Bet365', h: 13, d: 9, a: 1.10,
      source_at: '2026-12-15T12:06:30.000Z' }
  ]);
});

test('separates multiple bookmakers and events within a batch', () => {
  const prematch = [...prices(), ...prices('1xBet', 2), ...prices('BTI', 3, game.id, [11,7.9,1.08]),
    ...prices('Trbet', 4, game.id, [17,8.9,1.08]), ...prices('Bet365', 1, 13705405, [1.83,3.6,3.3])];
  assert.deepEqual(parseOdds({ prematch }, now).map(row => [row.id, row.book, row.h]), [
    [game.id, 'OF_BET365', 13], [game.id, 'OF_1XBET', 13], [game.id, 'OF_BTI', 11],
    [game.id, 'OF_TRBET', 17], [13705405, 'OF_BET365', 1.83]
  ]);
});

test('in-play, halves, exchanges, other markets and European handicaps never count', () => {
  assert.deepEqual(parseOdds(ok({ prematch: [], inplay: prices() }), now), []);
  for (const other of [{ period_id: 0 }, { period_id: 6 }, { hc: -1 }, { hc: 1 }, { hc_as_draw: 1 },
    { hc: null }, { order: 2 }, { liquidity: 0 }, { liquidity: 70 }, { back_lay_id: 1 }, { type_id: 11 }]) {
    const rows = prices().map(row => ({ ...row, ...other }));
    assert.deepEqual(unpack(rows), []);
    assert.deepEqual(unpack([...prices(), ...rows]), unpack(prices()));
  }
});

test('requires a coherent, unambiguous active quote with all three outcomes', () => {
  const [h,d,a] = prices();
  for (const bad of [{ active: 0 }, { event_id: 19 }, { event_id: undefined }, { id: h.id },
    { bookmaker: { id: 33, name: 'Bet365' } }, { bookmaker: { id: 1, name: 'Bet 365' } },
    { datetime: '2026-12-17T22:08:00' }, { datetime: '2026-02-30T00:00:00' },
    { price: '9' }, { price: Infinity }, { price: 1 }, { price: 1.02 }]) {
    assert.deepEqual(unpack([h, { ...d, ...bad }, a]), []);
  }
  assert.deepEqual(unpack([h,d]), []);
  assert.deepEqual(unpack([h,d,a,d]), []);
  assert.deepEqual(unpack([h,d,a,{ ...d, id: 89, price: 9.5 }]), []);
  assert.deepEqual(unpack([...prices(), ...prices('Bet 365', 2)]), []);
  assert.deepEqual(unpack(prices('BTI', 3, game.id, [30, 20, 10])), []);
  assert.deepEqual(unpack([h,d,a,d,...prices('Trbet', 4)]), unpack(prices('Trbet', 4)));
});
