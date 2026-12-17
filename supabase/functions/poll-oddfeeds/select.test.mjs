import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countries, selectLeagues, selectMatches } from './select.mjs';

const now = Date.parse('2026-12-17T22:00:00Z');
const league = (id, countryId, name, count = 1) => ({ id, countryId, name, count });
const match = (id, leagueId, hours = 12) => ({
  id, leagueId, home: 'Home ' + id, away: 'Away ' + id, ko: new Date(now + hours * 3600000).toISOString()
});
const priority = [
  league(5, 68, 'Mumbai Elite Division'),
  league(4, 69, 'Liga 2'),
  league(3, 158, 'V.League 2'),
  league(2, 64, 'Honduras - Reserve League 2026/27'),
  league(1, 104, 'Myanmar League 2 (2026-2027)')
];

test('verified 38 tournament IDs only, no empty, virtual or duplicate leagues', () => {
  assert.equal(Object.keys(countries).length, 38);
  assert.equal(countries[104], 'Myanmar');
  assert.equal(countries[64], 'Honduras');
  assert.equal(countries[266], 'UAE');
  assert.deepEqual(selectLeagues([
    ...priority, league(6, 32, 'E-Soccer'), league(7, 23, 'Club Virtual'), league(8, 9999, 'Regional'),
    league(9, 64, 'Reserve', 0), league(10, 78, 'J2'), league(10, 78, 'J3')
  ]).map(l => l.id), [1, 2, 5, 3, 4]);
});

test('correct fixture lookup, canonical display names, no season noise or duplicated country', () => {
  const games = [match(13705405, 2, 3), match(13705710, 1, 11)];
  const rows = selectMatches(games, priority, now);
  assert.deepEqual(rows, games.map(({ id, home, away, ko }, i) => ({
    id, home, away, ko, league: i ? 'Myanmar League 2' : 'Honduras Reserve League', country: i ? 'Myanmar' : 'Honduras'
  })));
  const aliases = [league(1, 104, 'National League II 2026'), league(2, 64, 'Liga de Reservas [2026/27]')];
  assert.deepEqual(selectMatches(games, aliases, now), rows);
});

test('positive 48h window, valid linked IDs, unique fixtures, no simulated teams', () => {
  const games = [match(1, 1, -1), match(2, 1, 0), match(3, 1, 0.1), match(4, 1, 48),
    match(5, 1, 48.01), match(6, 404), { ...match(7, 1), ko: 'invalid' },
    { ...match(8, 1), home: 'Club A (SRL)' }, { ...match(9, 2), away: 'eFootball Team' },
    match(10, 1), match(10, 2)];
  assert.deepEqual(selectMatches(games, priority, now).map(m => m.id), [3, 4]);
  assert.deepEqual(selectMatches(games, priority, NaN), []);
});

test('bounded, repeatable picks cover multiple countries despite a large national schedule', () => {
  const extra = Array.from({ length: 200 }, (_, i) => league(i + 10, 31, 'Regional ' + i, 50));
  const top = league(500, 99, 'Liga MX', 100);
  const leagues = [top, ...extra, ...priority];
  const chosen = selectLeagues(leagues);
  assert.equal(chosen.length, 100);
  assert.deepEqual(chosen, selectLeagues(leagues.toReversed()));
  assert.deepEqual(chosen.slice(0, 5).map(l => l.id), [1,2,5,3,4]);
  const games = leagues.map(l => match(l.id + 100, l.id));
  const selected = selectMatches(games, leagues, now);
  assert.equal(selected.length, 25);
  assert.deepEqual(selected, selectMatches(games.toReversed(), leagues.toReversed(), now));
  assert.deepEqual(selected.slice(0, 5).map(m => m.id), [101,102,105,103,104]);
  assert.equal(new Set(selected.map(m => m.country)).size, 6);
  assert.ok(!selected.some(m => m.country === 'Mexico'));
  assert.equal(selectMatches([match(42, top.id)], [top], now).length, 1);
});

test('fills spare places with repeat leagues but prioritizes variety and earlier kickoffs', () => {
  const games = [match(1, 1, 15), match(2, 1, 2), match(3, 2, 10), match(4, 4, 12)];
  assert.deepEqual(selectMatches(games, priority, now).map(m => m.id), [2,3,4,1]);
});
