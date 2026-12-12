-- Preserve every existing provider backoff. Private collector telemetry only.
set local lock_timeout='1400ms';
alter table sharp.collector_state add column catalog_ok_at timestamptz;
alter table sharp.pinnfeed_poll
  add column last_request jsonb,
  add column last_failure jsonb,
  add column daily_budget jsonb,
  add column pace_until timestamptz;

-- Enforce both the provider deadline and account pacing. Keep the 970/day local cap.
CREATE OR REPLACE FUNCTION sharp.claim_pinnfeed_poll()
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'UTC')::date;
  slot bigint := floor(extract(epoch from now()) / 120)::bigint;
begin
  update sharp.pinnfeed_poll set last_slot=slot, utc_day = today,
    calls = case when utc_day = today then calls + 1 else 1 end
  where singleton and next_at <= now() and (pace_until is null or pace_until <= now()) and last_slot is distinct from slot
    and (utc_day is distinct from today or calls < 970);
  return found;
end $function$;

-- Avoid spinning up an edge worker every two minutes just to have it say "waiting".
CREATE OR REPLACE FUNCTION sharp.queue_feed(p_source text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  spacing interval;
  ticket text;
  request_id bigint;
begin
  spacing := case p_source when 'pinnfeed' then interval '110 seconds' when 'moviodds' then interval '530 seconds' end;
  if spacing is null or not exists(select 1 from vault.secrets where name='sharpline_'||p_source||'_key') then return null; end if;
  if p_source='pinnfeed' and exists(
    select 1 from sharp.pinnfeed_poll where singleton
    and (next_at>clock_timestamp() or pace_until>clock_timestamp())
  ) then return null; end if;
  ticket := encode(extensions.gen_random_bytes(32),'hex');
  update sharp.external_feed_dispatch
    set last_dispatch=clock_timestamp(), ticket_digest=extensions.digest(ticket,'sha256'),
        ticket_expires_at=clock_timestamp()+interval '90 seconds'
    where source=p_source and last_dispatch<clock_timestamp()-spacing;
  if not found then return null; end if;
  select net.http_post(
    url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/poll-'||p_source,
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),
    body:='{}'::jsonb,timeout_milliseconds:=60000
  ) into request_id;
  update sharp.external_feed_dispatch set last_req=request_id where source=p_source;
  return request_id;
end;
$function$;

-- During intentional pacing the next expected reading can be more than 12m away.
-- Never treat a waiting response as a heartbeat, or mask an upstream pause.
CREATE OR REPLACE FUNCTION sharp.feed_transitions(p_chat bigint, p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare stamp timestamptz:=statement_timestamp(); answer jsonb; pin_pause timestamptz; pin_pace timestamptz;
begin
 if p_token is null or not exists(select 1 from sharp.telegram_runtime where singleton and not muted and owner_chat=p_chat)
  or not pg_try_advisory_xact_lock(6263998) then return '[]'::jsonb;end if;
 if exists(select from sharp.feed_monitor where sampled>stamp-interval '60 seconds'
     or leased_until>stamp) then return '[]'::jsonb;end if;
 select case when next_at>stamp then next_at end,pace_until
   into pin_pause,pin_pace from sharp.pinnfeed_poll where singleton;
 with readings as (
   select 'infersports' provider,last_success seen from sharp.collector_state where source='infersports'
   union all select '1xbet',max(seen_at) from sharp.latest where book='1XBET' and odds>1
   union all select 'propline',max(done) from sharp.gr_jobs where status=200 and issue is null and n is not null
   union all select f.source, r.created from sharp.external_feed_dispatch f join net._http_response r on r.id=f.last_req
    where r.status_code=200 and case f.source when 'pinnfeed' then
      r.content::jsonb->>'status'='ok' and r.content::jsonb ? 'observed'
     when 'moviodds' then r.content::jsonb->>'state'='ok' and (r.content::jsonb->>'readings')::int>0 end
   union all select 'moviodds',max(seen_at) from sharp.latest where book='BET365_MOVI' and odds>1
     and not exists(select from sharp.external_feed_dispatch where source='moviodds' and last_req is not null)
 ), last_seen as (
  select provider,max(seen) seen from readings where seen<=stamp group by provider
 )
 update sharp.feed_monitor m set latest_ok=greatest(m.latest_ok,s.seen) from last_seen s
 where s.provider=m.provider;
 update sharp.feed_monitor set sampled=stamp,pending=null,leased_until=null,proposed=null
  where sampled is null or sampled<=stamp-interval '60 seconds';
 with evaluate as (
  select provider,(coalesce(latest_ok,first_check)<=stamp-tolerance and not
    (provider='pinnfeed' and latest_ok is not null and pin_pause is null
      and coalesce(pin_pace+interval '3 minutes'>stamp,false))) or
    (provider='pinnfeed' and coalesce(pin_pause>stamp+interval '12 min',false)) stalled
  from sharp.feed_monitor
 ), claim as (
  update sharp.feed_monitor m set proposed=e.stalled,pending=p_token,leased_until=stamp+interval '5 minutes'
  from evaluate e where e.provider=m.provider and e.stalled<>m.unavailable
   and (e.stalled or m.latest_ok>stamp-m.tolerance)
  returning m.provider,m.latest_ok,m.proposed
 )
 select coalesce(jsonb_agg(jsonb_build_object('provider',provider,'down',proposed,'last',latest_ok,
   'resume',case when provider='pinnfeed' and proposed then pin_pause end) order by provider),'[]'::jsonb)
 into answer from claim;
 return answer;
end; $function$;
