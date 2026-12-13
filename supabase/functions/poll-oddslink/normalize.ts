type Fields = Record<string, unknown>;
type Quote = {
  id: string; home: string; away: string; league: string;
  ko: string; source_at: string; h: number; d: number; a: number;
};

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    value.trim() === value && !value.includes('\0');
}

// dateFormat=iso returns UTC. Don't let Date.parse coerce numbers or roll
// invalid dates (e.g. 31 February) into apparently valid future kickoffs.
function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19) ? ms : NaN;
}

function quote(fixture: Fields, now: number): Quote | undefined {
  const {id, home_team: home, away_team: away, league, bookmakers} = fixture;
  if (fixture.sport_key !== 'soccer' || fixture.status !== 'scheduled' || fixture.is_live !== false ||
      !label(id) || !label(home) || !label(away) || !object(league) || !label(league.key) ||
      new Set([home.toLowerCase(), away.toLowerCase(), 'draw']).size !== 3 ||
      !Array.isArray(bookmakers)) return;
  const ko = timestamp(fixture.commence_time);
  if (!(ko > now)) return;

  const books = bookmakers.filter(b => object(b) && b.key === 'pinnacle');
  if (books.length !== 1 || !Array.isArray(books[0].markets)) return;
  const markets = books[0].markets.filter((m: unknown) => object(m) && m.key === 'h2h' &&
    (m.period === undefined || m.period === 'full'));
  if (markets.length !== 1) return;
  const market = markets[0];
  // The book's latest confirmation may belong to a different market.
  const source = timestamp(market.last_update);
  if (!Number.isFinite(source) || source < now - 75 * 60000 || source > now + 5000 || source >= ko ||
      !Array.isArray(market.outcomes) || market.outcomes.length !== 3) return;

  // OddsLink sends away first. Resolve by name, never by position.
  const prices = new Map<string, number>();
  for (const outcome of market.outcomes) {
    if (!object(outcome) || !label(outcome.name) || outcome.point != null ||
        typeof outcome.price !== 'number' || !(outcome.price > 1 && outcome.price < 1000)) return;
    prices.set(outcome.name, outcome.price);
  }
  const h = prices.get(home), d = prices.get('Draw'), a = prices.get(away);
  if (!h || !d || !a) return;
  // Positive American prices also fit the decimal range. Reject implausible
  // three-way books without excluding legitimate longshots or integer odds.
  const implied = 1 / h + 1 / d + 1 / a;
  if (implied < 0.9 || implied > 1.35) return;
  return {id, home, away, league: league.key, ko: new Date(ko).toISOString(),
    source_at: new Date(source).toISOString(), h, d, a};
}

export function normalize(payload: unknown, now: number): Quote[] {
  if (!Array.isArray(payload) || !Number.isFinite(now)) return [];
  const ids = new Set<string>(), repeated = new Set<string>();
  const byFixture = new Map<string, Quote | null>();
  for (const fixture of payload) {
    if (!object(fixture) || !label(fixture.id)) continue;
    if (ids.has(fixture.id)) repeated.add(fixture.id);
    ids.add(fixture.id);
    const row = quote(fixture, now);
    if (!row) continue;
    // Two source IDs for the same fixture (even reversed) are ambiguous.
    const key = JSON.stringify([row.league, row.ko, ...[row.home, row.away].sort()]);
    byFixture.set(key, byFixture.has(key) ? null : row);
  }
  return [...byFixture.values()].filter((row): row is Quote => row !== null && !repeated.has(row.id));
}
