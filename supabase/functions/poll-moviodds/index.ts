import {moviUrl, normalizeBoard, marketFixture} from "./normalize.ts";

const api = Deno.env.get("SUPABASE_URL")! + "/rest/v1/rpc/";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(name:string, args:Record<string,unknown> = {},signal?:AbortSignal) {
  const res=await fetch(api+name,{method:"POST",signal,headers:{apikey:service,Authorization:"Bearer "+service,
    "Content-Type":"application/json","Content-Profile":"sharp","Accept-Profile":"sharp"},body:JSON.stringify(args)});
  if(!res.ok) throw Error("Database operation failed: "+name);
  const raw=await res.text();
  return raw ? JSON.parse(raw) : null;
}
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});

async function saveMarkets(matches:Record<string,unknown>[],fixtures:ReturnType<typeof normalizeBoard>){
  // Catalogue evidence from the existing authenticated poll. Never make a
  // second request, change a price key or export individual fixtures/quotes.
  const groups=new Map<string,Set<string>>();
  // Inspect availability on the normal poll. Return only aggregate counters,
  // never provider payloads, participants or individual score values.
  const scores=new Map<string,{live:number,reported:number,pair:number,sets:number,accepted:number}>();
  const stats={fixtures:0,prices:0,written:0,failed:0};
  const known=new Map(fixtures.map(f=>[f.id,f]));
  const deadline=Date.now()+15000;
  let batch:ReturnType<typeof marketFixture>[]=[], size=0;
  async function flush(){
    if(!batch.length)return;
    try{
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Error('timed out');
      const count=await rpc('record_market_batch',{p_feed:'MoviOdds',p_rows:batch},
        AbortSignal.timeout(Math.min(remaining,4000)));
      if(!Number.isSafeInteger(count))throw Error('market batch');
      stats.written+=count;
    }catch{stats.failed+=batch.length;}
    batch=[];size=0;
  }
  // Keep each fixture atomic even if it is larger than the normal page.
  for(const match of matches){
    const f=known.get(String(match?.id).trim());
    if(!f || match.virtual===true || f.home!==String(match.home).trim() || f.away!==String(match.away).trim() ||
       !Array.isArray(match.quotes) || typeof match.in_play!=='boolean'||(match.in_play?'live':'pre')!==f.status)continue;
    try{
      const row=marketFixture(match,f);
      if(f.status==='live'){
        const count=scores.get(f.sport)??{live:0,reported:0,pair:0,sets:0,accepted:0};
        count.live++;
        if(match.score!=null&&match.score!=='')count.reported++;
        if(typeof match.score==='string'&&/^\s*\d{1,3}\s*[-:]\s*\d{1,3}\s*$/.test(match.score))count.pair++;
        if(Array.isArray(match.sets)||Array.isArray(match.periods)||match.set_score!=null)count.sets++;
        if(f.score_as_of!=null)count.accepted++;
        scores.set(f.sport,count);
      }
      for(const q of match.quotes){
        if(!q||typeof q.group_name!=='string'||!/^\d{1,12}$/.test(String(q.group_id)))continue;
        const name=q.group_name.trim().replace(/\s*\(\d{1,2}\s*[-:]\s*\d{1,2}\)\s*$/,'');
        if(!name||name.length>100||/[\r\n]/.test(name))continue;
        const k=[f.sport,f.status,q.group_id].join('/');
        const names=groups.get(k)??new Set<string>();
        // Multiple names signal an ambiguous ID. Keep the indication bounded.
        if(names.size<3)names.add(name);
        groups.set(k,names);
      }
      if(batch.length>=150||size+row.quotes.length>1800)await flush();
      batch.push(row);
      size+=row.quotes.length;
      stats.fixtures++;stats.prices+=row.quotes.length;
    }catch{stats.failed++;}
  }
  await flush();
  return {...stats,scores:Object.fromEntries(scores),groups:[...groups].map(([key,names])=>[key,...names])};
}

// Feed-specific overrides take priority. A short, read-only service call
// permits independent rollout and rollback without redeploying a collector.
async function captureEnabled(){
  const local=(Deno.env.get('SHARPLINE_WIDE_MOVIODDS')??Deno.env.get('SHARPLINE_WIDE_MARKETS'));
  if(local!=null)return local==='1';
  try{
    return (await rpc('market_feed_enabled',{p_feed:'MoviOdds'},AbortSignal.timeout(1200)))===true;
  }catch{return false;}
}

Deno.serve(async(req:Request)=>{
  if(req.method!=="POST")return json({error:"method"},405);
  const token=req.headers.get("X-SharpLine-Cron");
  if(!token || token.length!==64 || !/^[0-9a-f]{64}$/.test(token))return json({error:"unauthorized"},401);
  try{
    const authorized=await rpc("take_feed_ticket",{p_source:"moviodds",p_ticket:token});
    if(authorized!==true)return json({error:"unauthorized"},401);
    const key=Deno.env.get("MOVIODDS_API_KEY") || await rpc("feed_secret",{p_name:"moviodds"});
    if(!key)return json({state:"unconfigured"});
    const slot=await rpc("reserve_movi_poll");
    if(slot==null)return json({state:"already_reserved_or_paused"});
    const res=await fetch(moviUrl,{headers:{"X-API-Key":key,"Accept":"application/json","Accept-Encoding":"gzip"},
      redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!res.ok){
      const delay=res.headers.get("Retry-After");
      const seconds=delay && /^\d+$/.test(delay) ? Number(delay) : delay ? (Date.parse(delay)-Date.now())/1000 : NaN;
      if([401,403,429].includes(res.status))await rpc("defer_movi_poll",{p_slot:slot,
        p_seconds:Number.isFinite(seconds)?Math.min(2678400,Math.max(600,Math.ceil(seconds))):res.status===429?3600:86400});
      await res.body?.cancel();
      return json({state:"provider_error",http:res.status},502);
    }
    // A full free-tier board is about 12 MB decoded. Fail before any writes if
    // the provider sends an oversized response.
    const reader=res.body?.getReader();
    if(!reader) return json({error:"empty board"},502);
    const decoder=new TextDecoder(), parts:string[]=[];
    let bytes=0;
    for(;;){
      const item=await reader.read();
      if(item.done)break;
      bytes+=item.value.length;
      if(bytes>28*1024*1024){await reader.cancel();return json({state:"board_too_large"},502);}
      parts.push(decoder.decode(item.value,{stream:true}));
    }
    parts.push(decoder.decode());
    const board=JSON.parse(parts.join(""));
    parts.length=0;
    const fixtures=normalizeBoard(board);
    const wide=(await captureEnabled());
    const matches=wide?board.matches:[];
    board.matches=null;
    const supplement=()=>saveMarkets(matches,fixtures).catch(()=>({failed:fixtures.length}));
    // Never clear existing snapshots when the provider drops an entire core feed.
    if(!["futbol","tennis","basket","table_tennis"].some(s=>fixtures.some(f=>f.sport===s && f.readings.length)))
      return json({state:"incomplete_board",...(wide?{wide_markets:await supplement()}:{})},502);
    let accepted=0;
    for(let i=0;i<fixtures.length;i+=55){
      accepted+=Number(await rpc("ingest_movi_fixtures",{p_slot:slot,p_fixtures:fixtures.slice(i,i+55)}));
    }
    if(!fixtures.length)return json({state:"empty_supported_board",fixtures:0,readings:0});
    await rpc("finish_movi_poll",{p_slot:slot});
    const stats=wide?await supplement():null;
    return json({state:"ok",fixtures:fixtures.length,readings:accepted,slot,...(wide?{wide_markets:stats}:{})});
  }catch{
    // Keep request headers, provider responses and private Vault values out of logs.
    return json({state:"collector_error"},502);
  }
});
