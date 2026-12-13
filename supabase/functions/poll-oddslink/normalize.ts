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
type Listing = Omit<Fixture,'prices'> & {books:Map<string,Fields|null>};
function listings(payload: unknown, now: number, received?:Set<string>): Listing[] {
  if (!Array.isArray(payload) || !Number.isFinite(now)) return [];
  const ids = new Set<string>(), repeated = new Set<string>();
  const byFixture = new Map<string, Listing | null>();
  for (const fixture of payload) {
    if (!object(fixture)) continue;
    const {id, home_team:home, away_team:away, league, bookmakers}=fixture;
    const books=new Map<string, Fields|null>();
    if(Array.isArray(bookmakers))for(const b of bookmakers){
      if(!object(b))continue;
      const code=bookCode(b.key);
      if(!code)continue;
      received?.add(code);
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
    byFixture.set(key,{id,home,away,league:league.key,ko:new Date(ko).toISOString(),books});
  }
  return [...byFixture.values()].filter((row): row is Listing => row!==null && !repeated.has(row.id));
}

export function normalize(payload: unknown, now: number, received=new Set<string>()): Fixture[] {
  const fixtures:Fixture[]=[];
  for(const {books,...fixture} of listings(payload,now,received)) {
    const prices:Quote[]=[];
    const starts=Date.parse(fixture.ko);
    for(const [code,listing] of books){
      if(!listing)continue;
      const row=quote(code,listing,fixture.home,fixture.away,starts,now);
      if(row)prices.push(row);
    }
    if(prices.length)fixtures.push({...fixture,prices});
  }
  return fixtures;
}

// https://oddslink.app/docs/api-reference/operations/listodds/
// The soccer request counts once, including all requested periods and lines.
// Each additional sport would consume another request (free: 1,000/month).
// This list validates *requests* only. The parser accepts new native markets.
export function wideResource(resource:string, markets?:string, periods?:string) {
  const keys=(markets||'h2h').split(',').map(s=>s.trim());
  const parts=(periods||'full').split(',').map(s=>s.trim());
  if(!keys.every(k=>['h2h','spreads','totals','team_totals','btts','dnb','double_chance'].includes(k)) ||
     !(periods==='all'||parts.every(p=>['full','1h','2h'].includes(p))))return resource;
  const families=[...new Set(['h2h',...keys])].join(',');
  const segments=periods==='all'?'all':[...new Set(['full',...parts])].join(',');
  return resource.replace('markets=h2h','markets='+families)+(segments==='full'?'':'&periods='+segments);
}

type Price = {
  book:string; period:string; market:string; selection:string; line:number|null;
  subject?:string; variant?:string; odds:number; source_at:string; primary_quote:boolean;
};

function unavailable(value:Fields) {
  return value.suspended===true||(value.availability!=null&&value.availability!=='open');
}

function outcomePrice(outcome:unknown, key:string, period:string, fixture:Listing,
                      book:string, source_at:string, primary?:Quote):Price|undefined {
  if(!object(outcome)||unavailable(outcome))return;
  const {name,price,point,description}=outcome;
  if(!label(name)||typeof price!=='number'||!Number.isFinite(price)||price<=1||
     (point!=null&&(typeof point!=='number'||!Number.isFinite(point)))||
     (description!=null&&!label(description)))return;
  const team=(s:string)=>s===fixture.home?'HOME':s===fixture.away?'AWAY':undefined;
  const base={book,period,source_at,line:point??null,odds:price,primary_quote:false};
  if(key==='h2h'||key==='spreads'){
    const selection=key==='h2h'&&name==='Draw'?'DRAW':team(name);
    if(!selection||description!=null||(key==='h2h'?(point!=null):(point==null)))return;
    const field=selection==='HOME'?'h':selection==='AWAY'?'a':'d';
    return {...base,market:key==='h2h'?'1X2':'HDP',selection,
      primary_quote:key==='h2h'&&period==='FT'&&primary?.source_at===source_at&&primary[field]===price};
  }
  if(key==='totals'||key==='team_totals'){
    if((name!=='Over'&&name!=='Under')||point==null)return;
    const selection=name.toUpperCase();
    if(key==='totals'){
      if(description!=null)return;
      return {...base,market:'TOT',selection};
    }
    if(!description||!team(description))return;
    return {...base,market:'team_totals',subject:description,selection};
  }
  // Native families are not aliases of FT or handicap. Preserve their outcome
  // descriptions (e.g. player names) and isolate even a key called "TOT".
  return {...base,market:key,selection:name,subject:description??undefined,variant:'native'};
}

// Stream a whole event at a time. Never split ladders by page or pair prices
// by array position. No legacy triplet is required to record a total or side.
export function* marketSnapshots(payload:unknown,now:number,legacy:Fixture[]) {
  const baseline=new Map(legacy.map(f=>[f.id,f.prices]));
  for(const event of listings(payload,now)) {
    const {id,home,away,league,ko,books}=event;
    const starts=Date.parse(ko), prices=new Map((baseline.get(id)??[]).map(q=>[q.book,q]));
    const outcomes=new Map<string,Price|null>();
    for(const [book,listing] of books) {
      if(!listing||unavailable(listing)||!Array.isArray(listing.markets))continue;
      for(const entry of listing.markets) {
        if(!object(entry)||unavailable(entry)||!label(entry.key)||!Array.isArray(entry.outcomes))continue;
        const period=entry.period===undefined||entry.period==='full'?'FT':
          entry.period==='1h'?'1H':entry.period==='2h'?'2H':entry.period;
        if(!label(period)||entry.period==='FT')continue;
        const source=timestamp(entry.last_update);
        if(!Number.isFinite(source)||source<now-75*60000||source>now+5000||source>=starts)continue;
        // A complete, implausible soccer moneyline must not re-enter through
        // the general path after rejection by the legacy decimal-odds check.
        if(entry.key==='h2h'&&entry.outcomes.length===3&&
           !quote(book,{markets:[{...entry,period:'full'}]},home,away,starts,now))continue;
        const stamp=new Date(source).toISOString();
        for(const o of entry.outcomes) {
          const q=outcomePrice(o,entry.key,period,event,book,stamp,prices.get(book));
          if(!q)continue;
          const identity=JSON.stringify([book,period,q.market,q.selection,q.line,q.subject,q.variant]);
          const previous=outcomes.get(identity);
          if(previous===undefined)outcomes.set(identity,q);
          else if(previous?.odds!==q.odds||previous.source_at!==q.source_at)outcomes.set(identity,null);
        }
      }
    }
    yield {provider_id:id,scope:'soccer',sport:'futbol',home,away,league,starts_at:ko,
      stage:'pre',observed_at:new Date(now).toISOString(),quotes:[...outcomes.values()].filter((q):q is Price=>!!q)};
  }
}
