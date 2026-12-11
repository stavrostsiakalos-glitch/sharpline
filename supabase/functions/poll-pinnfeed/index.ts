import { createClient } from "jsr:@supabase/supabase-js@2";
import { normalizeResponse } from "./normalize.ts";

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { db: { schema: 'sharp' } });
const endpoint = 'https://pinnfeed.io/v1/drops?minutes=3&min_pct=3&limit=200&main=true&specials=false';
const response = (status: number, info: unknown) => Response.json(info, {status, headers: {'cache-control':'no-store'}});

async function secret(name: string) {
  const { data, error } = await db.rpc('feed_secret', { p_name: name });
  if (error) throw Error('secret unavailable');
  return typeof data === 'string' && data.length ? data : null;
}

async function authorized(provided: string, expected: string) {
  const bytes = new TextEncoder();
  const [lhs, rhs] = await Promise.all([provided,expected].map(value => crypto.subtle.digest('SHA-256',bytes.encode(value))));
  const left = new Uint8Array(lhs), right = new Uint8Array(rhs);
  let diff = 0;
  for (let i=0; i<left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

async function defer(seconds: number) {
  const {error} = await db.from('pinnfeed_poll').update({next_at:new Date(Date.now()+seconds*1000).toISOString()}).eq('singleton',true);
  if (error) throw Error('backoff storage');
}

function retrySeconds(retry: string | null) {
  if (retry && /^\d+$/.test(retry)) return Math.max(120, Math.min(Number(retry),86400));
  const until = retry ? Date.parse(retry) : NaN;
  if (Number.isFinite(until)) return Math.max(120, Math.min(86400,(until-Date.now())/1000));
  return 600;
}

Deno.serve(async req => {
  if (req.method !== 'POST') return response(405,{status:'method'});
  const header = req.headers.get('X-SharpLine-Cron');
  if (!header || header.length > 512) return response(401,{status:'unauthorized'});
  try {
    const expected = await secret('cron');
    if (!expected || !await authorized(header,expected)) return response(401,{status:'unauthorized'});
    const key = Deno.env.get('PINNFEED_API_KEY') || await secret('pinnfeed');
    if (!key) return response(200,{status:'unconfigured'});
    const claim = await db.rpc('claim_pinnfeed_poll');
    if (claim.error) return response(503,{status:'storage'});
    if (claim.data !== true) return response(200,{status:'waiting'});
    const upstream = await fetch(endpoint,{headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
    if (!upstream.ok) {
      if (upstream.status === 401 || upstream.status === 403) await defer(3600);
      if (upstream.status === 429) await defer(retrySeconds(upstream.headers.get('retry-after')));
      return response(502,{status:'provider',http:upstream.status});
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
    return response(200,{status:'ok',observed:rows.length,inserted,delay_seconds:delay});
  } catch {
    return response(503,{status:'unavailable'});
  }
});
