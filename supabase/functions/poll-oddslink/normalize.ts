type Fields = Record<string, unknown>;
type Quote = {book:string; source_at:string; h:number; d:number; a:number};
type Fixture = {
  id:string; home:string; away:string; league:string; ko:string; prices:Quote[];
};

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    value.trim() === value && !value.includes('\0');
}

// Keep sources separate even for the same brand on other feeds. Do not lose
// punctuation distinctions or silently map an unknown key onto an existing one.
function bookCode(key:unknown) {
  if(typeof key!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(key))return;
  const canonical=key.toUpperCase();
  return canonical==='PINNACLE'?'PINNACLE_OL':'OL_'+canonical;
}

// dateFormat=iso returns UTC. Don't let Date.parse coerce numbers or roll
// invalid dates (e.g. 31 February) into apparently valid future kickoffs.
function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19) ? ms : NaN;
}

function quote(book:string, listing:Fields, home:string, away:string, ko:number, now:number):Quote|undefined {
  if(!Array.isArray(listing.markets))return;
  const markets = listing.markets.filter((m): m is Fields => object(m) && m.key === 'h2h' &&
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
  return {book,source_at:new Date(source).toISOString(),h,d,a};
}

// One fixture per source ID keeps the match cardinality independent of the
// number of bookmakers. Only the duplicate or malformed book is discarded.
export function normalize(payload: unknown, now: number, received=new Set<string>()): Fixture[] {
  if (!Array.isArray(payload) || !Number.isFinite(now)) return [];
  const ids = new Set<string>(), repeated = new Set<string>();
  const byFixture = new Map<string, Fixture | null>();
  for (const fixture of payload) {
    if (!object(fixture)) continue;
    const {id, home_team:home, away_team:away, league, bookmakers}=fixture;
    const books=new Map<string, Fields|null>();
    if(Array.isArray(bookmakers))for(const b of bookmakers){
      if(!object(b))continue;
      const code=bookCode(b.key);
      if(!code)continue;
      received.add(code);
      books.set(code,books.has(code)?null:b);
    }
    if (!label(id)) continue;
    if (ids.has(id)) repeated.add(id);
    ids.add(id);
    if (fixture.sport_key !== 'soccer' || fixture.status !== 'scheduled' || fixture.is_live !== false ||
        !label(home) || !label(away) || !object(league) || !label(league.key) ||
        new Set([home.toLowerCase(), away.toLowerCase(), 'draw']).size !== 3) continue;
    const ko=timestamp(fixture.commence_time);
    if (!(ko > now)) continue;
    // Two source IDs for the same fixture (even reversed) are ambiguous.
    const key=JSON.stringify([league.key, ko, ...[home,away].sort()]);
    if(byFixture.has(key)){byFixture.set(key,null);continue}
    const prices:Quote[]=[];
    for(const [code,listing] of books){
      if(!listing)continue;
      const row=quote(code,listing,home,away,ko,now);
      if(row)prices.push(row);
    }
    byFixture.set(key,{id,home,away,league:league.key,ko:new Date(ko).toISOString(),prices});
  }
  return [...byFixture.values()].filter((row): row is Fixture => row!==null && !!row.prices.length && !repeated.has(row.id));
}
