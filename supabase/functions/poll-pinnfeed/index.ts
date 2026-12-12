import { createClient } from "jsr:@supabase/supabase-js@2";
import { normalizeResponse } from "./normalize.ts";
import { readBudget, planBudget } from "./budget.ts";

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'sharp' } });
const endpoint = 'https://pinnfeed.io/v1/drops?minutes=3&min_pct=3&limit=200&main=true&specials=false';
const response = (status: number, info: unknown) => Response.json(info, {status, headers: {'cache-control':'no-store'}});

async function secret(name: string) {
  const { data, error } = await db.rpc('feed_secret', { p_name: name });
  if (error) throw Error('secret unavailable');
  return typeof data === 'string' && data.length ? data : null;
}

function retrySeconds(retry: string | null) {
  if (retry && /^\d+$/.test(retry)) return Math.max(120, Math.min(Number(retry),86400));
  const until = retry ? Date.parse(retry) : NaN;
  if (Number.isFinite(until)) return Math.max(120, Math.min(86400,(until-Date.now())/1000));
  return 600;
}

// Never persist headers, credentials, or arbitrary error text. Honour explicit
// provider backoff separately from voluntary pacing of the remaining Free quota.
async function observe(result:Response,route:'drops'|'events') {
  const now=Date.now();
  const budget=readBudget(result.headers,now);
  const plan=planBudget(budget,now);
  let blockedUntil=budget?.remaining===0?budget.reset:0;
  let code:string|null=null;
  if(result.status===429){
    const body=await result.json().catch(()=>null);
    code=['daily_quota','rate_limited','full_board_quota'].includes(body?.code)?body.code:'http_429';
    const after=result.headers.get('retry-after');
    const daily=code==='daily_quota'||code==='full_board_quota';
    if(daily){
      const reset=Number(body?.reset_at)*1000 || Date.parse(body?.reset_at);
      const midnight=(Math.floor(now/86400000)+1)*86400000;
      blockedUntil=Math.max(blockedUntil,budget?.reset ??
        (Number.isFinite(reset)&&reset>now&&Math.abs(reset-midnight)<=60000?reset:midnight));
    }
    if(after||!blockedUntil)blockedUntil=Math.max(blockedUntil,now+retrySeconds(after)*1000);
  }else if(!result.ok){
    await result.body?.cancel();
    code='http_'+result.status;
    if(result.status===401 || result.status===403)blockedUntil=Math.max(blockedUntil,now+3600000);
  }
  const stamp=new Date(now).toISOString();
  const pace=result.ok && !blockedUntil && plan.waitUntil?new Date(plan.waitUntil).toISOString():null;
  const {error}=await db.from('pinnfeed_poll').update({
    last_request:{at:stamp,route,status:result.status,code},
    ...(code?{last_failure:{at:stamp,route,status:result.status,code}}:{}),
    ...(budget?{daily_budget:{...budget,at:stamp}}:{}),
    pace_until:pace,...(blockedUntil?{next_at:new Date(blockedUntil).toISOString()}:{})
  }).eq('singleton',true);
  if(error){
    // A diagnostic write must not discard a valid batch. Retain the old
    // one-column backoff path if the schema cache is temporarily behind.
    if(blockedUntil){
      const saved=await db.from('pinnfeed_poll').update({next_at:new Date(blockedUntil).toISOString()}).eq('singleton',true);
      if(saved.error && !result.ok)throw Error('backoff storage');
    }
    return {metadata:false,code};
  }
  return {metadata:plan.metadata&&!blockedUntil,code};
}

// Regular goals/games, corners and bookings can be separate event IDs with
// identical teams and kickoff. Only the event catalog identifies those units.
async function updateEventMetadata(key: string) {
  const {data: pending, error} = await db.rpc('claim_pinnfeed_metadata');
  if (error || !Array.isArray(pending)) return {status:'storage'};
  if (!pending.length) return {status:'current'};
  const ids = new Set<number>(pending.map(row => Number(row.provider_event)).filter(id => Number.isSafeInteger(id) && id > 0));
  if (!ids.size) return {status:'current'};
  const url = new URL('https://pinnfeed.io/v1/events');
  url.search = new URLSearchParams({event:[...ids].join(','),include_started:'true',limit:'1000'}).toString();
  // Free allows one request per second for the whole account.
  await new Promise(resolve => setTimeout(resolve,1150));
  const result = await fetch(url,{headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
  const info=await observe(result,'events');
  if (!result.ok) {
    return {status:'provider',http:result.status,reason:info.code};
  }
  const {events} = await result.json();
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
    const upstream = await fetch(endpoint,{headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
    const info=await observe(upstream,'drops');
    if (!upstream.ok) {
      return response(502,{status:'provider',http:upstream.status,reason:info.code});
    }
    const headerDelay = upstream.headers.get('x-data-delay-seconds');
    // Free REST is documented as thirty seconds delayed even if a proxy strips its header.
    const delay = headerDelay === null ? 30 : /^\d+$/.test(headerDelay) ? Number(headerDelay) : NaN;
    const rows = normalizeResponse(await upstream.json(),Date.now(),delay);
    let inserted = 0;
    if (rows.length) {
      const result = await db.from('pinnfeed_drops').upsert(rows,{onConflict:'provider_event,market_id,selection,moved_at',ignoreDuplicates:true,count:'exact'});
      if (result.error) return response(503,{status:'storage'});
      inserted = result.count ?? 0;
    }
    let metadata;
    try { metadata = info.metadata?await updateEventMetadata(key):{status:'reserved_for_drops'}; }
    catch { metadata = {status:'unavailable'}; }
    return response(200,{status:'ok',observed:rows.length,inserted,delay_seconds:delay,metadata});
  } catch {
    return response(503,{status:'unavailable'});
  }
});
