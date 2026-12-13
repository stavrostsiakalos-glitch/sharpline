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
  let market=key,selection=name,primary_quote=false;
  if(key==='h2h'||key==='spreads'){
    selection=key==='h2h'&&name==='Draw'?'DRAW':name===fixture.home?'HOME':name===fixture.away?'AWAY':'';
    if(!selection||description!=null||(key==='h2h'?(point!=null):(point==null)))return;
    const field=selection==='HOME'?'h':selection==='AWAY'?'a':'d';
    market=key==='h2h'?'1X2':'HDP';
    primary_quote=key==='h2h'&&period==='FT'&&primary?.source_at===source_at&&primary[field]===price;
  }else if(key==='totals'||key==='team_totals'){
    if((name!=='Over'&&name!=='Under')||point==null)return;
    selection=name==='Over'?'OVER':'UNDER';
    if(key==='totals'){
      if(description!=null)return;
      market='TOT';
    }else if(description!==fixture.home&&description!==fixture.away)return;
  }else{
    // Native families are not aliases of FT or handicap. Preserve their outcome
    // descriptions (e.g. player names) and isolate even a key called "TOT".
    return {book,period,market,selection,line:point??null,subject:description??undefined,variant:'native',
      odds:price,source_at,primary_quote};
  }
  return {book,period,market,selection,line:point??null,subject:description??undefined,
    odds:price,source_at,primary_quote};
}

// Stream a whole event at a time. Never split ladders by page or pair prices
// by array position. No legacy triplet is required to record a total or side.
export function* marketSnapshots(payload:unknown,now:number,legacy:Fixture[]) {
  const baseline=new Map(legacy.map(f=>[f.id,f.prices]));
  for(const event of listings(payload,now)) {
    const {id,home,away,league,ko,books}=event;
    const starts=Date.parse(ko), prices=new Map((baseline.get(id)??[]).map(q=>[q.book,q]));
    const quotes:Price[]=[];
    for(const [book,listing] of books) {
      if(!listing||unavailable(listing)||!Array.isArray(listing.markets))continue;
      const outcomes=new Map<string,Price|null>();
      const primary=prices.get(book);
      for(const entry of listing.markets) {
        if(!object(entry)||unavailable(entry)||!label(entry.key)||!Array.isArray(entry.outcomes))continue;
        const period=entry.period===undefined||entry.period==='full'?'FT':
          entry.period==='1h'?'1H':entry.period==='2h'?'2H':entry.period;
        if(!label(period)||entry.period==='FT')continue;
        const source=timestamp(entry.last_update);
        if(!Number.isFinite(source)||source<now-75*60000||source>now+5000||source>=starts)continue;
        // A complete, implausible soccer moneyline must not re-enter through
        // the general path after rejection by the legacy decimal-odds check.
        if(entry.key==='h2h'&&!(period==='FT'&&primary)&&entry.outcomes.length===3&&
           !quote(book,{markets:[{...entry,period:'full'}]},home,away,starts,now))continue;
        const stamp=new Date(source).toISOString();
        for(const o of entry.outcomes) {
          const q=outcomePrice(o,entry.key,period,event,book,stamp,primary);
          if(!q)continue;
          // Only canonical keys use the short form. Native names can
          // contain any punctuation, so encode their entire identity.
          const identity=!q.variant&&(period==='FT'||period==='1H'||period==='2H')?
            period+'|'+q.market+'|'+q.selection+'|'+q.line+'|'+(q.subject??''):
            JSON.stringify([period,q.market,q.selection,q.line,q.subject,q.variant]);
          const previous=outcomes.get(identity);
          if(previous===undefined)outcomes.set(identity,q);
          else if(previous?.odds!==q.odds||previous.source_at!==q.source_at)outcomes.set(identity,null);
        }
      }
      for(const q of outcomes.values())if(q)quotes.push(q);
    }
    yield {provider_id:id,scope:'soccer',sport:'futbol',home,away,league,starts_at:ko,
      stage:'pre',observed_at:new Date(now).toISOString(),quotes};
  }
}

// Frame the outer JSON array at UTF-8 byte boundaries. Punctuation bytes never
// occur inside multibyte characters. JSON.parse still validates each element.
// A malformed or truncated response must not be mistaken for a shorter board.
async function* fixtureBytes(stream:ReadableStream<Uint8Array>,timing:{wait:number}) {
  const reader=stream.getReader();
  let started=false,ended=false,afterComma=false,quoted=false,escaped=false,depth=0;
  let pieces:Uint8Array[]=[], size=0;
  const append=(bytes:Uint8Array)=>{
    size+=bytes.length;
    if(size>8*1024*1024)throw Error('oversize fixture');
    if(bytes.length)pieces.push(bytes);
  };
  let done=false;
  try {
    while(true) {
      const before=Date.now();
      const result=await reader.read();
      timing.wait+=Date.now()-before;
      if(result.done){done=true;break;}
      const bytes=result.value;
      let start=0;
      for(let i=0;i<bytes.length;i++){
        const c=bytes[i];
        if(!started||ended||(!size&&start===i)){
          if(c===32||c===9||c===10||c===13){start=i+1;continue;}
          if(ended)throw Error('trailing content');
          if(!started){
            if(c!==91)throw Error('expected array');
            started=true;start=i+1;continue;
          }
        }
        if(quoted){
          if(escaped)escaped=false;
          else if(c===92)escaped=true;
          else if(c===34)quoted=false;
        }else if(c===34)quoted=true;
        else if(c===123||c===91)depth++;
        else if(c===125||(depth&&c===93)){
          if(--depth<0)throw Error('invalid nesting');
        }else if(!depth&&(c===44||c===93)){
          append(bytes.subarray(start,i));
          if(size){
            const item=new Uint8Array(size);
            let offset=0;
            for(const chunk of pieces){item.set(chunk,offset);offset+=chunk.length;}
            pieces=[];size=0;
            yield item;
          }else if(afterComma||c===44)throw Error('missing fixture');
          ended=c===93;afterComma=c===44;start=i+1;
        }
      }
      append(bytes.subarray(start));
    }
    if(!ended)throw Error('incomplete response');
  }finally{
    if(!done)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

// Retain only the identity and full-game moneyline needed by the original
// validator. In particular no ladder, links or unrelated provider fields are
// kept in the object graph while validating the rest of the response.
function primaryFields(event:unknown){
  if(!object(event))return null;
  const {id,home_team,away_team,sport_key,status,is_live,commence_time,league,bookmakers}=event;
  const books=[];
  if(Array.isArray(bookmakers))for(const b of bookmakers){
    if(!object(b))continue;
    const markets=[];
    if(Array.isArray(b.markets))for(const m of b.markets){
      if(!object(m)||m.key!=='h2h'||(m.period!==undefined&&m.period!=='full'))continue;
      const outcomes=Array.isArray(m.outcomes)&&m.outcomes.length===3?
        m.outcomes.map(o=>object(o)?{name:o.name,price:o.price,point:o.point}:null):null;
      markets.push({key:'h2h',last_update:m.last_update,outcomes});
    }
    books.push({key:b.key,markets});
  }
  return {id,home_team,away_team,sport_key,status,is_live,commence_time,
    league:object(league)?{key:league.key}:null,bookmakers:books};
}

// Raw replies never leave memory. Keep compact bytes only until the original
// write succeeds. If the replay cannot fit, still finish the full 1X2 board
// and fail the supplemental run visibly rather than publishing a partial page.
export async function readWideBoard(stream:ReadableStream<Uint8Array>,received:Set<string>,clock:()=>number,
                                    replayLimit=64*1024*1024) {
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const compact=[], replay=new Map<string,Uint8Array>();
  const start=Date.now(),timing={wait:0};
  let size=0,overflow=false;
  for await(const bytes of fixtureBytes(stream,timing)){
    if(compact.length>=10000)throw Error('fixture count');
    const event=primaryFields(JSON.parse(decoder.decode(bytes)));
    compact.push(event);
    if(!overflow&&event&&label(event.id)){
      size+=bytes.length;
      if(size>replayLimit){overflow=true;replay.clear();}
      else replay.set(event.id,bytes);
    }
  }
  const observed=clock(), rows=normalize(compact,observed,received);
  const ids=overflow?[]:listings(compact,observed).map(e=>e.id);
  const baseline=new Map(rows.map(row=>[row.id,row]));
  function* snapshots(){
    for(const id of ids){
      const bytes=replay.get(id)!;
      replay.delete(id);
      const legacy=baseline.get(id);
      yield* marketSnapshots([JSON.parse(decoder.decode(bytes))],observed,legacy?[legacy]:[]);
    }
  }
  return {count:compact.length,observed,rows,overflow,snapshots:snapshots(),
    workMs:Math.max(0,Date.now()-start-timing.wait)};
}
