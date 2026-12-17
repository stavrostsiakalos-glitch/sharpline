// OddFeeds v1. Accept successful response envelopes or their extracted data.
// https://oddfeeds.com/guides/first-request
const ofData = body => body?.status === 'ok' ? body.data : body?.status === undefined ? body : null;
const ofId = value => Number.isSafeInteger(value) && value > 0;
const ofLabel = value => typeof value === 'string' && !/[\x00-\x1f\x7f<>]/.test(value) ? value.trim() : '';

function ofUtc(value) {
  // The feed omits the UTC suffix. Date.parse alone interprets that as local time
  // and silently normalizes invalid dates such as February 30.
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?$/.test(value)) return null;
  const ms = Date.parse(value.endsWith('Z') ? value : value + 'Z');
  if (!Number.isFinite(ms)) return null;
  const iso = new Date(ms).toISOString();
  return iso.slice(0, 19) === value.slice(0, 19) ? iso : null;
}

function ofUnique(body, parse) {
  const rows = ofData(body);
  if (!Array.isArray(rows)) return [];
  const byId = new Map();
  for (const row of rows) {
    if (!ofId(row?.id)) continue;
    byId.set(row.id, byId.has(row.id) ? null : parse(row));
  }
  return [...byId.values()].filter(Boolean);
}

export function parseLeagues(body) {
  return ofUnique(body, row => {
    const { id, tournament_id: countryId, prematch_matches_cnt: count } = row;
    const name = ofLabel(row.name);
    if (!ofId(countryId) || !name || !Number.isSafeInteger(count) || count <= 0) return null;
    return { id, countryId, name, count };
  });
}

export function parseMatches(body) {
  return ofUnique(body, row => {
    const { id, league_id: leagueId, active, teams } = row;
    if (!ofId(leagueId) || active?.prematch !== 1 || active.inplay !== 0 || row.stats?.runtime != null) return null;
    const home = ofLabel(teams?.home), away = ofLabel(teams?.away), ko = ofUtc(row.start);
    if (!home || !away || !ko || home.toLowerCase() === away.toLowerCase()) return null;
    return { id, leagueId, home, away, ko };
  });
}

export function parseOdds(body, nowMs = Date.now()) {
  const rows = ofData(body)?.prematch;
  if (!Array.isArray(rows) || !Number.isFinite(nowMs)) return [];
  const markets = new Map();
  const byOddId = new Map();
  for (const row of rows) {
    // https://oddfeeds.com/guides/arbitrage-scanner-feed
    // Nonzero 1X2 lines are European handicaps. Liquidity -1 excludes exchanges.
    if (row?.period_id !== 1 || row.hc !== 0 || row.hc_as_draw !== 0 ||
        row.back_lay_id !== 0 || row.order !== 1 || row.liquidity !== -1 ||
        ![2, 3, 4].includes(row.type_id)) continue;

    const id = row.match_id, vendor = row.bookmaker?.id, event = row.event_id;
    const name = ofLabel(row.bookmaker?.name);
    const code = name.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!ofId(id) || !code) continue;
    const book = 'OF_' + code;
    const key = id + ':' + book;
    if (!markets.has(key)) {
      markets.set(key, { id, book, name, vendor, event, source_at: '', valid: true });
    }
    const market = markets.get(key);
    const side = row.type_id === 2 ? 'h' : row.type_id === 3 ? 'd' : 'a';
    const changed = ofUtc(row.datetime);
    if (row.active !== 1 || !ofId(vendor) || !ofId(event) || !ofId(row.id) ||
        market.vendor !== vendor || market.event !== event || market.name !== name ||
        side in market || !Number.isFinite(row.price) || row.price <= 1 ||
        !changed || Date.parse(changed) > nowMs + 5000) {
      market.valid = false;
      continue;
    }
    const duplicate = byOddId.get(row.id);
    if (duplicate) {
      duplicate.valid = market.valid = false;
      continue;
    }
    byOddId.set(row.id, market);
    market[side] = row.price;
    // Last price change is not the time we observed this market.
    if (changed > market.source_at) market.source_at = changed;
  }
  const out = [];
  for (const { id, book, name, h, d, a, source_at, valid } of markets.values()) {
    if (!valid || !h || !d || !a) continue;
    const implied = 1 / h + 1 / d + 1 / a;
    if (implied < 0.9 || implied > 1.35) continue;
    out.push({ id, book, name, h, d, a, source_at });
  }
  return out;
}
