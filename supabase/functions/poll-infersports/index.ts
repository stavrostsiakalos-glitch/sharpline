import { createClient } from "jsr:@supabase/supabase-js@2";
const DB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "sharp" } });
const KEY = Deno.env.get("INFERSPORTS_API_KEY")!;
const BASE = "https://api.infersports.dev/v1";
const H = { "Authorization": `Bearer ${KEY}`, "Accept": "application/json" };
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST,GET,OPTIONS'};
function json(o: unknown){ return new Response(JSON.stringify(o), { headers: { ...cors,"content-type": "application/json" } }); }
async function api(path:string, body?:unknown) {
  const res=await fetch(BASE+path, {method:body?'POST':'GET',headers:{...H,'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,signal:AbortSignal.timeout(12000)});
  if(res.status===429) {
    const delay=Number(res.headers.get('Retry-After')) || 90;
    await DB.from('collector_state').update({retry_at:new Date(Date.now()+delay*1000).toISOString()}).eq('source','infersports');
  }
  if(!res.ok) throw new Error('provider '+res.status);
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

async function scoreFor(id:number) {
  const grant=await DB.rpc('reserve_score_read',{p_id:id});
  if(grant.error) throw new Error('score reservation failed');
  if(grant.data){
    const state=(await api('/events/'+encodeURIComponent(grant.data)+'/state')).body;
    const valid=state.event_id===grant.data && state.status==='live' && Number.isInteger(state.score?.home)
      && Number.isInteger(state.score?.away) && state.score.home>=0 && state.score.away>=0 && Number.isFinite(Date.parse(state.as_of));
    if(valid){
      const update=await DB.from('events').update({score_home:state.score.home,score_away:state.score.away,
        clock:state.clock || null,score_as_of:state.as_of}).eq('id',id).or('score_as_of.is.null,score_as_of.lt.'+new Date(state.as_of).toISOString());
      if(update.error) throw new Error('score write failed');
    }
  }
  const saved=await DB.from('events').select('score_home,score_away,clock,score_as_of').eq('id',id).maybeSingle();
  if(saved.error) throw new Error('score read failed');
  return saved.data;
}

Deno.serve(async (req:Request) => {
  try {
    if(req.method==='OPTIONS') return new Response(null,{headers:cors});
    if(req.method==='POST'){
      const input=await req.json().catch(()=>({}));
      if(input.action!=='score' || !Number.isSafeInteger(input.id) || input.id<1) return json({ok:false});
      return json({ok:true,score:await scoreFor(input.id)});
    }
    const now=Date.now(), cycle=Math.floor(now/90000);
    const slot=new Date((cycle+1)*90000).toISOString();
    const claim=await DB.from('collector_state').update({next_poll_at:slot}).eq('source','infersports')
      .lte('next_poll_at',new Date(now).toISOString()).select('fixtures,fetched_at,retry_at').maybeSingle();
    if(claim.error) throw new Error('collector state unavailable');
    if(!claim.data || Date.parse(claim.data.retry_at)>now) return json({ok:true,skipped:true});
    let catalog=claim.data.fixtures || [];
    let rate:string|null=null;
    if(!claim.data.fetched_at || Math.floor(Date.parse(claim.data.fetched_at)/360000) < Math.floor(now/360000)) {
      const touch=await DB.from('collector_state').update({fetched_at:new Date(now).toISOString()}).eq('source','infersports');
      if(touch.error) throw new Error('catalog state unavailable');
      const refreshPre=!catalog.length || !claim.data.fetched_at ||
        Math.floor(Date.parse(claim.data.fetched_at)/1800000)<Math.floor(now/1800000);
      const phases=refreshPre?['live','scheduled']:['live'];
      const kept=catalog.filter((e:any)=>!phases.includes(e.status));
      const lists=await Promise.all(['football','basketball'].flatMap(sport=>phases
        .map(status=>api('/events?sport='+sport+'&status='+status+'&limit=200'))));
      rate=lists[0].rate;
      catalog=lists.flatMap(list=>list.body.data||[]).map(e=>({id:e.id,sport:e.sport,status:e.status,scheduled_at:e.scheduled_at,
        home_team:{name:e.home_team?.name},away_team:{name:e.away_team?.name},league:{name:e.league?.name}}));
      catalog=[...kept,...catalog];
      const saved=await DB.from('collector_state').update({fixtures:catalog}).eq('source','infersports');
      if(saved.error) throw new Error('catalog write failed');
    }
    const byId=new Map<string,any>();
    for(const e of catalog) {
      const t=Date.parse(e.scheduled_at);
      if(!e.home_team?.name || !e.away_team?.name) continue;
      if(e.status==='live' && t>now-6*3600000 || e.status==='scheduled' && t>now && t<now+72*3600000) byId.set(e.id,e);
    }
    const selected=selectFixtures([...byId.values()],80,cycle);
    const counts:Record<string,number>={}, asOf:number[]=[];
    let updated=0, ticks=0, moves=0, stale=0, partial=0;
    for(let i=0;i<selected.length;i+=20){
      const ids=selected.slice(i,i+20).map(e=>e.id);
      const batch=await api('/odds/batch',{event_ids:ids,format:'decimal',period:'full_time'});
      rate=batch.rate;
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
        readings.push(...rs.map(r=>({...r,as_of:Number.isFinite(t)?new Date(t).toISOString():null}))); updated++;
      }
      if(readings.length){
        const {data,error}=await DB.rpc('ingest_readings',{p:readings});
        if(error) throw new Error('ingestion failed');
        ticks+=data?.ticks||0; moves+=data?.moves||0;
      }
    }
    if(cycle%10===0){
      const oldest=await DB.from('events').select('id').like('ext_key','is:%').eq('status','live')
        .gte('start_ts',new Date(now-3*3600000).toISOString()).gte('updated_at',new Date(now-6*60000).toISOString())
        .order('score_requested_at',{ascending:true,nullsFirst:true}).limit(1).maybeSingle();
      if(oldest.data) await scoreFor(oldest.data.id).catch(()=>null);
    }
    return json({ok:true,picked:selected.length,events_with_odds:updated,coverage:counts,ticks,moves,stale,partial,
      provider_rate_limit:rate,latest_as_of:asOf.length?new Date(Math.max(...asOf)).toISOString():null});
  } catch(err) {
    return new Response(JSON.stringify({ok:false,error:String(err)}),{status:502,headers:{...cors,'content-type':'application/json'}});
  }
});

