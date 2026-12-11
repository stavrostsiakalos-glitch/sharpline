import { createClient } from "jsr:@supabase/supabase-js@2";
const DB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "sharp" } });
const KEY = Deno.env.get("INFERSPORTS_API_KEY")!;
const BASE = "https://api.infersports.dev/v1";
const H = { "Authorization": `Bearer ${KEY}`, "Accept": "application/json" };
function json(o: unknown){ return new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } }); }
async function api(path:string, body?:unknown) {
  const res=await fetch(BASE+path, {method:body?'POST':'GET',headers:{...H,'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,signal:AbortSignal.timeout(12000)});
  if(!res.ok) throw new Error('provider '+res.status+'; retry-after '+(res.headers.get('Retry-After')||'unknown'));
  return {body:await res.json(), rate:res.headers.get('X-RateLimit-Limit')};
}

const SPORT: Record<string,string> = { football:"futbol", basketball:"basket", tennis:"tennis", soccer:"futbol" };

function readingsFor(ev:any, odds:any[]){
  const base = { ext_key:`is:${ev.id}`, sport: SPORT[ev.sport] ?? ev.sport, league: ev.league?.name ?? null,
    home: ev.home_team?.name, away: ev.away_team?.name, start: ev.scheduled_at ?? null, status: ev.status==="live"?"live":"pre" };
  if (!base.home || !base.away) return [];
  // group full-time, open entries by book+market
  const groups: Record<string, any[]> = {};
  for (const o of odds){ if (o.period!=="full_time" || o.status==="suspended") continue; const bk=String(o.bookmaker||"").toUpperCase(); if(!bk) continue; (groups[`${bk}|${o.market_type}`] = groups[`${bk}|${o.market_type}`]||[]).push({...o, _bk:bk}); }
  const out:any[] = [];
  const spread = (o:any,a:string,b:string)=> Math.abs((+o.prices?.[a]||99)-(+o.prices?.[b]||99));
  for (const key in groups){
    const list = groups[key]; const bk = list[0]._bk; const mt = list[0].market_type;
    const push=(m:string,sel:string,ln:any,od:any)=>{ const v=+od; if(v>1) out.push({ ...base, book:bk, period:"FT", mtype:m, selection:sel, line:ln??null, odds:v }); };
    if (mt==="1x2"){ const o=list[0]; push("1X2","HOME",null,o.prices?.home); push("1X2","DRAW",null,o.prices?.draw); push("1X2","AWAY",null,o.prices?.away); }
    else if (mt==="asian_handicap"){ const o=list.filter(x=>+x.prices?.home>1&&+x.prices?.away>1).sort((a,b)=>spread(a,"home","away")-spread(b,"home","away"))[0]; if(o){ push("HDP","HOME",o.line,o.prices.home); push("HDP","AWAY",o.line,o.prices.away); } }
    else if (mt==="total"||mt==="totals"||mt==="over_under"){ const o=list.filter(x=>+x.prices?.over>1&&+x.prices?.under>1).sort((a,b)=>spread(a,"over","under")-spread(b,"over","under"))[0]; if(o){ push("TOT","OVER",o.line,o.prices.over); push("TOT","UNDER",o.line,o.prices.under); } }
  }
  return out;
}


function selectFixtures(candidates:any[], limit:number, cycle:number) {
  // Allocate places across sport and stage before filling spare capacity.
  const pools=new Map<string,any[]>();
  for (const e of candidates) {
    const key=e.status+'|'+e.sport;
    if (!pools.has(key)) pools.set(key,[]);
    pools.get(key)!.push(e);
  }
  const picked:any[]=[];
  const queues=[...pools.values()].map(pool=>{
    pool.sort((a,b)=>Date.parse(a.scheduled_at)-Date.parse(b.scheduled_at) || String(a.id).localeCompare(b.id));
    const fixed=Math.min(Math.floor(limit/(pools.size*2)),pool.length);
    const rest=pool.slice(fixed), offset=rest.length ? (cycle*Math.max(1,fixed))%rest.length : 0;
    return [...pool.slice(0,fixed),...rest.slice(offset),...rest.slice(0,offset)];
  });
  while (picked.length<limit && queues.some(q=>q.length)) {
    for(const q of queues) if(q.length && picked.length<limit) picked.push(q.shift());
  }
  return picked;
}

Deno.serve(async () => {
  try {
    const lists=await Promise.all([api('/events?status=live&limit=200'),api('/events?status=scheduled&limit=200')]);
    const now=Date.now(), byId=new Map<string,any>();
    for(const {body} of lists) for(const e of body.data||[]) {
      const t=Date.parse(e.scheduled_at);
      if(!['football','soccer','basketball'].includes(e.sport)||!e.home_team||!e.away_team) continue;
      if(e.status==='live' && t>now-6*3600000 || e.status==='scheduled' && t>now && t<now+72*3600000) byId.set(e.id,e);
    }
    const selected=selectFixtures([...byId.values()],60,Math.floor(now/120000));
    const counts:Record<string,number>={}, asOf:number[]=[];
    let updated=0, ticks=0, moves=0, stale=0, partial=0;
    for(let i=0;i<selected.length;i+=20){
      const ids=selected.slice(i,i+20).map(e=>e.id);
      const batch=await api('/odds/batch',{event_ids:ids,format:'decimal',period:'full_time'});
      if(!Array.isArray(batch.body.data)) throw new Error('unexpected odds batch');
      const readings:any[]=[];
      for(const entry of batch.body.data) {
        const ev=byId.get(entry.event_id), snap=entry.odds;
        if(!ev||entry.error||!snap){partial++; continue;}
        if(snap.stale){stale++;continue;}
        const rs=readingsFor(ev,Array.isArray(snap.odds)?snap.odds:[]);
        if(!rs.length) continue;
        const t=Date.parse(snap.as_of); if(Number.isFinite(t)) asOf.push(t);
        const band=ev.status+'_'+ev.sport; counts[band]=(counts[band]||0)+1;
        readings.push(...rs); updated++;
      }
      if(readings.length){
        const {data,error}=await DB.rpc('ingest_readings',{p:readings});
        if(error) throw new Error('ingestion failed');
        ticks+=data?.ticks||0; moves+=data?.moves||0;
      }
    }
    return json({ok:true,picked:selected.length,events_with_odds:updated,coverage:counts,ticks,moves,stale,partial,
      provider_rate_limit:lists[0].rate,latest_as_of:asOf.length?new Date(Math.max(...asOf)).toISOString():null});
  } catch(err) {
    return new Response(JSON.stringify({ok:false,error:String(err)}),{status:502,headers:{'content-type':'application/json'}});
  }
});

