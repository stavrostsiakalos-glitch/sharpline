import assert from 'node:assert/strict';
import test from 'node:test';
import { format, reservationItem, sportBatches, validAlert } from '../supabase/functions/sharpline-telegram/alerts.ts';

function alertFor(before, after, target = after) {
  const moved = new Date(Date.now() - 90_000).toISOString();
  const checked = new Date(Date.now() - 10_000).toISOString();
  return {
    key: 'fixture-market', signal_id: 'fixture-movement', event_id: 1,
    sport: 'futbol', home: 'Home', away: 'Away', league: 'League', stage: 'pre',
    start_ts: new Date(Date.now() + 3_600_000).toISOString(),
    period: 'FT', mtype: '1X2', selection: 'HOME', line: null, tier: 'single', books: 1,
    moved_at: moved, confirmation: 'held_quote', confirmation_at: checked,
    target_book: 'CROWN', target_odds: target, target_seen_at: checked,
    large_drop_below_160: true, large_drop_at: moved, odds_min: 1.6, odds_max: 3,
    evidence: [{
      book: 'CROWN', moved_at: moved, odds_from: before, odds_to: after,
      drop_pct: Number((100 * (before - after) / before).toFixed(2)),
    }],
  };
}

test('only an exact individual drop of at least 20% can open the below-1.60 exception', () => {
  const exact = alertFor(1.975, 1.58);
  const roundedUp = alertFor(1.97499, 1.58);
  assert.equal(roundedUp.evidence[0].drop_pct, 20);
  assert.equal(validAlert(roundedUp), false);
  assert.equal(validAlert(exact), true);
  assert.match(format(exact), /Μεγάλη πτώση/);
  assert.equal(reservationItem(exact).large_drop_at, exact.evidence[0].moved_at);
  const twoSmallDrops = alertFor(1.70, 1.53);
  twoSmallDrops.evidence.push({ ...twoSmallDrops.evidence[0], book: 'MACAU' });
  assert.equal(validAlert(twoSmallDrops), false);
});

test('keep ordinary prices, sport ceilings and the strict 1.60 boundary', () => {
  const alternate = alertFor(2.10, 1.55, 1.70);
  alternate.target_book = 'MACAU';
  assert.equal(validAlert(alternate), true);
  assert.equal(validAlert({ ...alternate, target_odds: 3.01 }), false);
  assert.equal(validAlert({ ...alternate, target_odds: 1.65, odds_min: 1.80 }), false);
  assert.equal(validAlert(alertFor(2, 1.60)), true);
  assert.doesNotMatch(format(alertFor(2, 1.60)), /Μεγάλη πτώση/);
  assert.equal(validAlert({ ...alternate, target_odds: 1.55, large_drop_below_160: false }), false);
});

test('separate sports and keep silent table tennis out of audible digests', () => {
  const tt = (from, to) => ({...alertFor(from, to), sport: 'table_tennis'});
  const quiet = tt(2.49999, 2);
  const exact = tt(2.5, 2);
  const large = tt(1.73, 1.30);
  const multi = tt(2, 1.78);
  multi.evidence.push({...tt(2.4, 1.9).evidence[0], book: 'M8BET'});
  const soccer = alertFor(2, 1.8);
  const basketball = {...soccer, sport: 'basketball'};
  const tennis = {...soccer, sport: 'tennis'};
  const topics = {futbol: 1, basket: 2, tennis: 3, table_tennis: 4};
  const batches = sportBatches([quiet, soccer, exact, large, basketball, multi, tennis], topics);
  assert.deepEqual(batches, [
    {thread: 1, silent: false, items: [soccer]},
    {thread: 4, silent: false, items: [exact, large, multi]},
    {thread: 2, silent: false, items: [basketball]},
    {thread: 3, silent: false, items: [tennis]},
    {thread: 4, silent: true, items: [quiet]},
  ]);
});
