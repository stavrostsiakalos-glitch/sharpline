import { createClient } from "jsr:@supabase/supabase-js@2";
import { normalizeResponse } from "./normalize.ts";
import { readBudget, planBudget, recordBytes, failureInfo, type Route, type Session } from "./budget.ts";

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'sharp' } });
const endpoint = 'https://pinnfeed.io/v1/drops?minutes=3&min_pct=3&limit=200&main=true&specials=false';
const response = (status: number, info: unknown) => Response.json(info, {status, headers: {'cache-control':'no-store'}});

async function secret(name: string) {
  const { data, error } = await db.rpc('feed_secret', { p_name: name });
  if (error) throw Error('secret unavailable');
  return typeof data === 'string' && data.length ? data : null;
}

// Read each body exactly once, including failed replies and malformed JSON.
// The cron ticket and two-minute slot claim serialize writes to this singleton.
async function observe(result:Response,route:Route,session:Session) {
  const now=Date.now();
  const raw=await result.arrayBuffer().catch(()=>null);
  const size=raw?.byteLength??Number(result.headers.get('content-length'));
  const bytes=Number.isSafeInteger(size)&&size>=0?size:0;
  recordBytes(session,route,bytes,now);
  let body=null;
  try { if(raw)body=JSON.parse(new TextDecoder().decode(raw)); } catch { /* still account for the response */ }
  const budget=readBudget(result.headers,now);
  // Headers reflect this call. When the metadata reply omits them, decrement
  // the fresh drop allowance instead of switching back to an unlimited plan.
  session.budget=budget??(session.budget?{...session.budget,remaining:Math.max(0,session.budget.remaining-1)}:null);
  const plan=planBudget(session.budget,now,session);
  const fault=result.ok?null:failureInfo(result.status,result.headers,body,now);
  const exhausted=session.budget?.remaining===0;
  const blockedUntil=Math.max(fault?.until??0,exhausted?session.budget!.reset:0,plan.stop?plan.waitUntil!:0);
  const code=fault?.code??null;
  const reason=code??(exhausted?'daily_quota':plan.stop??null);
  const stamp=new Date(now).toISOString();
  const request={at:stamp,route,status:result.status,code,reason,bytes,
    ...(fault?.usage?{provider_bytes:fault.usage}:{})};
  // Retain the effective deadline after normal polling resumes. Only fixed
  // labels and timestamps are persisted, even for an unrecognized 429.
  const retry=result.status===429 && fault ? {
    retry_at:new Date(blockedUntil).toISOString(),
    retry_source:blockedUntil===fault.until?fault.source:exhausted?'daily_budget':plan.stop
  } : {};
  const pace=result.ok && !blockedUntil && plan.waitUntil?new Date(plan.waitUntil).toISOString():null;
  const {error}=await db.from('pinnfeed_poll').update({
    last_request:request,traffic:session.traffic,
    ...(code?{last_failure:{...request,...retry}}:{}),
    ...(budget?{daily_budget:{...budget,at:stamp}}:{}),
    pace_until:pace,...(blockedUntil?{next_at:new Date(blockedUntil).toISOString()}:{})
  }).eq('singleton',true);
  if(error){
    // Keep an explicit deadline even if new diagnostic columns are unavailable.
    if(blockedUntil){
      const saved=await db.from('pinnfeed_poll').update({next_at:new Date(blockedUntil).toISOString()}).eq('singleton',true);
      if(saved.error && !result.ok)throw Error('backoff storage');
    }
    return {metadata:false,code,body};
  }
  return {metadata:plan.metadata&&!blockedUntil,code,body};
}

// Regular goals/games, corners and bookings can be separate event IDs with
// identical teams and kickoff. Only the event catalog identifies those units.
async function updateEventMetadata(key:string,session:Session) {
  const {data: pending, error} = await db.rpc('claim_pinnfeed_metadata');
  if (error || !Array.isArray(pending)) return {status:'storage'};
  if (!pending.length) return {status:'current'};
  const ids = new Set<number>(pending.map(row => Number(row.provider_event)).filter(id => Number.isSafeInteger(id) && id > 0));
  if (!ids.size) return {status:'current'};
  const url = new URL('https://pinnfeed.io/v1/events');
  url.search = new URLSearchParams({event:[...ids].join(','),include_started:'true',limit:String(ids.size)}).toString();
  // Free allows one request per second for the whole account.
  await new Promise(resolve => setTimeout(resolve,1150));
  const result = await fetch(url,{headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
  session.calls++;
  const info=await observe(result,'events',session);
  if (!result.ok) {
    return {status:'provider',http:result.status,reason:info.code};
  }
  const events=info.body?.events;
  if (!Array.isArray(events)) return {status:'invalid_catalog'};
  const rows = events.filter(e => e && ids.has(e.id) && typeof e.units === 'string' && e.units.trim() &&
    typeof e.home === 'string' && e.home.trim() && typeof e.away === 'string' && e.away.trim() &&
    typeof e.sport === 'string' && Number.isFinite(Date.parse(e.startTime)) && 'special' in e)
    .map(e => ({provider_event:e.id,sport:e.sport,home:e.home.trim(),away:e.away.trim(),starts_at:e.startTime,
      units:e.units.trim(),special:e.special !== null,parent_event:Number.isSafeInteger(e.parentId)?e.parentId:null,
      league:typeof e.league === 'string'?e.league:(e.league?.name || '')}));
  if (rows.length) {
    const saved = await db.from('pinnfeed_events').upsert(rows,{onConflict:'provider_event',ignoreDuplicates:true});
    if (saved.error) return {status:'storage'};
  }
  return {status:'ok',resolved:rows.length};
}

Deno.serve(async req => {
  if (req.method !== 'POST') return response(405,{status:'method'});
  const header = req.headers.get('X-SharpLine-Cron');
  if (!header || header.length !== 64 || !/^[0-9a-f]{64}$/.test(header)) return response(401,{status:'unauthorized'});
  try {
    const ticket = await db.rpc('take_feed_ticket',{p_source:'pinnfeed',p_ticket:header});
    if (ticket.error) return response(503,{status:'storage'});
    if (ticket.data !== true) return response(401,{status:'unauthorized'});
    const key = Deno.env.get('PINNFEED_API_KEY') || await secret('pinnfeed');
    if (!key) return response(200,{status:'unconfigured'});
    const claim = await db.rpc('claim_pinnfeed_poll');
    if (claim.error) return response(503,{status:'storage'});
    if (claim.data !== true) return response(200,{status:'waiting'});
    const {data:state,error}=await db.from('pinnfeed_poll').select('traffic,calls').eq('singleton',true).single();
    if(error || !state || !Array.isArray(state.traffic) || !Number.isInteger(state.calls))return response(503,{status:'storage'});
    const session:Session={traffic:state.traffic,calls:state.calls,budget:null};
    const upstream = await fetch(endpoint,{headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
    const info=await observe(upstream,'drops',session);
    if (!upstream.ok) {
      return response(502,{status:'provider',http:upstream.status,reason:info.code});
    }
    const headerDelay = upstream.headers.get('x-data-delay-seconds');
    // Free REST is documented as thirty seconds delayed even if a proxy strips its header.
    const delay = headerDelay === null ? 30 : /^\d+$/.test(headerDelay) ? Number(headerDelay) : NaN;
    const rows = normalizeResponse(info.body,Date.now(),delay);
    let inserted = 0;
    if (rows.length) {
      const result = await db.from('pinnfeed_drops').upsert(rows,{onConflict:'provider_event,market_id,selection,moved_at',ignoreDuplicates:true,count:'exact'});
      if (result.error) return response(503,{status:'storage'});
      inserted = result.count ?? 0;
    }
    let metadata;
    try { metadata = info.metadata?await updateEventMetadata(key,session):{status:'reserved_for_drops'}; }
    catch { metadata = {status:'unavailable'}; }
    return response(200,{status:'ok',observed:rows.length,inserted,delay_seconds:delay,metadata});
  } catch {
    return response(503,{status:'unavailable'});
  }
});
