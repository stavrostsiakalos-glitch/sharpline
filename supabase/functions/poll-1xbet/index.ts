import { createClient } from "jsr:@supabase/supabase-js@2";

const DB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "sharp" } });

const FEED = "https://1xbet.com/service-api/LineFeed/Get1x2_VZip?sports=1&count=100&lng=en&mode=4&partner=52&getEmpty=true&gr=824";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  "Accept": "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://1xbet.com/en/line/football",
};
function json(o: unknown){ return new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } }); }
const nm = (g:any,a:string,b:string)=> g[a] ?? g[b] ?? null;

// market extraction from the game's main E[] array
function readings(g:any){
  const out:any[] = [];
  const base = { ext_key:`1xbet:${g.I}`, sport:"futbol", league: nm(g,"LE","L"),
    home: nm(g,"O1","O1E"), away: nm(g,"O2","O2E"),
    start: g.S ? new Date(g.S*1000).toISOString() : null, status: g.SC ? "live" : "pre" };
  if (!base.home || !base.away || base.home==="Home") return out;
  const S1X2:Record<number,string> = {1:"HOME",2:"DRAW",3:"AWAY"};
  for (const m of (g.E ?? [])){
    if(!m)continue;
    if (m.G===1 && S1X2[m.T]) out.push({ ...base, book:"1XBET", period:"FT", mtype:"1X2", selection:S1X2[m.T], line:null, odds:m.C });
    else if (m.G===2 && (m.T===7||m.T===8)) out.push({ ...base, book:"1XBET", period:"FT", mtype:"HDP", selection:m.T===7?"HOME":"AWAY", line:m.P, odds:m.C });
    else if (m.G===17 && (m.T===9||m.T===10)) out.push({ ...base, book:"1XBET", period:"FT", mtype:"TOT", selection:m.T===9?"OVER":"UNDER", line:m.P, odds:m.C });
  }
  return out;
}

// Only these G/T pairs have a verified FT interpretation in this feed.
// P is a line/parameter, never a period. Keep every other code provider-native.
const ft:Record<string,[string,string]>={
  '1:1':['1X2','HOME'],'1:2':['1X2','DRAW'],'1:3':['1X2','AWAY'],
  '2:7':['HDP','HOME'],'2:8':['HDP','AWAY'],'17:9':['TOT','OVER'],'17:10':['TOT','UNDER']
};
const field=(v:unknown)=>typeof v==='string'?v.trim():typeof v==='number'&&Number.isFinite(v)?String(v):'';
const code=(v:unknown)=>/^[1-9]\d*$/.test(field(v))&&(typeof v!=='number'||Number.isSafeInteger(v))?field(v):'';
const closed=(q:any)=>[q.B,q.blocked,q.suspended,q.isBlocked,q.isSuspended].some(v=>v===true||v===1||v==='1')||
  ['blocked','suspended','closed'].includes(field(q.status).toLowerCase());
type Price={book:string;period:string;market:string;selection:string;line:number|null;subject:string;
  variant:string;odds:number;source_at:string;primary_quote:boolean};

function marketFixture(g:any,observed:string){
  const provider_id=code(g.I), home=field(nm(g,'O1','O1E')),away=field(nm(g,'O2','O2E'));
  const start=new Date(g.S*1000),stage=g.SC?'live':'pre';
  if(!provider_id||!home||!away||home==='Home'||home===away||!Array.isArray(g.E)||
     !g.S||!Number.isFinite(start.getTime())||(stage==='pre'&&start.getTime()<=Date.parse(observed)))return;
  const prices=new Map<string,Price>(),invalid=new Set<string>(),main=new Map<string,string>();
  for(const q of g.E){
    if(!q||closed(g))continue;
    const group=code(q.G),type=code(q.T);
    if(!group||!type)continue;
    const pair=group+':'+type,known=ft[pair];
    const [market,selection]=known??['G'+group,'T'+type];
    const period=field(q.period??q.Period)||(known?'FT':'UNSPECIFIED');
    const line=q.P==null?null:/^[+-]?\d+(?:\.\d+)?$/.test(field(q.P))?Number(q.P):NaN;
    if((line!==null&&!Number.isFinite(line))||((market==='TOT'||market==='HDP')&&line===null))continue;
    const descriptor=(keys:string[])=>{
      const tags=keys.filter(k=>q[k]!=null).map(k=>[k,q[k]]);
      return tags.length?JSON.stringify(tags):'';
    };
    const subject=descriptor(['team','team_id','player','player_id','participant','participant_id','subject']);
    const variant=descriptor(['variant','market_key','unit','stat','segment','period_index','specifier','specifiers']);
    const key=JSON.stringify([pair,period,line,subject,variant]);
    // The existing latest table retains a single (last) reading per G/T.
    // Keep earlier alternate lines visible in the supplementary stream.
    if(known&&typeof q.G==='number'&&(typeof q.T==='number'||q.G===1)){
      main.set(pair,period==='FT'&&!subject&&!variant&&(market!=='1X2'||line===null)?key:'');
    }
    const prior=prices.get(key);
    if(closed(q)||typeof q.C!=='number'||!Number.isFinite(q.C)||q.C<=1||(prior&&prior.odds!==q.C)){
      invalid.add(key);continue;
    }
    prices.set(key,{book:'1XBET',period,market,selection,line,subject,variant,odds:q.C,source_at:observed,primary_quote:false});
  }
  for(const key of invalid)prices.delete(key);
  for(const key of main.values()){
    const price=prices.get(key);
    if(price)price.primary_quote=true;
  }
  return {provider_id,scope:'futbol',sport:'futbol',home,away,league:field(nm(g,'LE','L')),
    starts_at:start.toISOString(),stage,observed_at:observed,quotes:[...prices.values()]};
}

async function saveMarkets(games:any[],observed:string){
  const stats={fixtures:0,prices:0,written:0,failed:0};
  const ids=new Set<string>(),duplicates=new Set<string>();
  for(const game of games){
    const id=code(game?.I);
    if(ids.has(id))duplicates.add(id);
    ids.add(id);
  }
  const rows=[];
  for(const game of games){
    try{
      const row=!duplicates.has(code(game?.I))&&marketFixture(game,observed);
      if(!row){stats.failed++;continue;}
      rows.push(row);stats.fixtures++;stats.prices+=row.quotes.length;
    }catch{stats.failed++;}
  }
  const deadline=Date.now()+12000;
  for(let i=0;i<rows.length;i+=25){
    const part=rows.slice(i,i+25);
    if(Date.now()>=deadline){stats.failed+=rows.length-i;break;}
    try{
      const rpc=DB.rpc('record_market_batch',{p_feed:'1xBet',p_rows:part});
      const {data,error}=await rpc.abortSignal(AbortSignal.timeout(Math.max(1,Math.min(4000,deadline-Date.now()))));
      if(error||!Number.isSafeInteger(data))throw Error('market batch');
      stats.written+=data;
    }catch{stats.failed+=part.length;}
  }
  return stats;
}

// Feed-specific overrides take priority. A short, read-only service call
// permits independent rollout and rollback without redeploying a collector.
async function captureEnabled(){
  const local=(Deno.env.get('SHARPLINE_WIDE_1XBET')??Deno.env.get('SHARPLINE_WIDE_MARKETS'));
  if(local!=null)return local==='1';
  try{
    const {data,error}=await DB.rpc('market_feed_enabled',{p_feed:'1xBet'}).abortSignal(AbortSignal.timeout(1200));
    return !error&&data===true;
  }catch{return false;}
}

Deno.serve(async (_req) => {
  let games:any[] = [];
  let observed='';
  try {
    const r = await fetch(FEED, { headers: HEADERS });
    const body=await r.json();
    games=body?.Value??[];
    // No quote clock is supplied. Timestamp the received response once.
    if(r.ok&&body?.Success!==false&&Array.isArray(games))observed=new Date().toISOString();
  }
  catch (e) { return json({ ok:false, stage:"fetch", error:String(e) }); }

  const supplement=async()=>observed&&(await captureEnabled())
    ?{wide_markets:await saveMarkets(games,observed).catch(()=>({failed:games.length}))}:{};
  const all:any[] = [];
  for (const g of games) if(g&&Array.isArray(g.E))all.push(...readings(g));
  if (!all.length) return json({ ok:false, reason:"no readings", fetched:games.length, ...await supplement() });

  const { data, error } = await DB.rpc("ingest_readings", { p: all });
  if (error) return json({ ok:false, stage:"rpc", error:error.message, readings:all.length });
  return json({ ok:true, fetched:games.length, readings:all.length, ...data, ...await supplement() });
});
