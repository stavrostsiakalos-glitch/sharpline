-- Aggregate response sizes only. Preserve next_at, counters and existing privileges.
set local lock_timeout='1400ms';
alter table sharp.pinnfeed_poll add column traffic jsonb not null default '[]'::jsonb;

-- Shared across both endpoints. 720 two-minute slots plus at most 240 lookups.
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
    and (utc_day is distinct from today or calls < 960);
  return found;
end $function$;

-- Metadata is part of the current claimed sample. Voluntary pacing affects
-- subsequent slots, while a provider deadline blocks both endpoints immediately.
CREATE OR REPLACE FUNCTION sharp.claim_pinnfeed_metadata()
 RETURNS TABLE(provider_event bigint)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'UTC')::date; wanted bigint[];
begin
  perform 1 from sharp.pinnfeed_poll p
    where p.singleton and p.metadata_after<=now() and p.next_at<=now()
      and p.utc_day=today and p.calls<960
      and p.last_slot=floor(extract(epoch from now()) / 120)::bigint
    for update;
  if not found then return; end if;
  select array_agg(q.id) into wanted from(
    select d.provider_event id from sharp.pinnfeed_drops d left join sharp.pinnfeed_events e on e.provider_event=d.provider_event
    where d.moved_at between now()-interval '2 hours' and now() and (e.provider_event is null or trim(e.units)='')
    group by d.provider_event order by max(d.moved_at) desc,d.provider_event limit 180
  ) q;
  if wanted is null then return; end if;
  update sharp.pinnfeed_poll p set metadata_after=to_timestamp((p.last_slot+3)*120),
    calls=p.calls+1 where p.singleton;
  return query select unnest(wanted);
end $function$;

-- Keep the existing transition/ack protocol. No message is sent on deployment.
CREATE OR REPLACE FUNCTION sharp.feed_transitions(p_chat bigint, p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare stamp timestamptz:=statement_timestamp(); answer jsonb; pin_pause timestamptz; pin_pace timestamptz;
  pin_deadline timestamptz; pin_request jsonb;
begin
 if p_token is null or not exists(select 1 from sharp.telegram_runtime where singleton and not muted and owner_chat=p_chat)
  or not pg_try_advisory_xact_lock(6263998) then return '[]'::jsonb;end if;
 if exists(select from sharp.feed_monitor where sampled>stamp-interval '60 seconds'
     or leased_until>stamp) then return '[]'::jsonb;end if;
 select case when next_at>stamp then next_at end,pace_until,next_at,
    case when next_at>stamp or (last_request->>'at')::timestamptz>stamp-interval '30 minutes'
      then last_request end
   into pin_pause,pin_pace,pin_deadline,pin_request from sharp.pinnfeed_poll where singleton;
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
   -- The final successful batch before a pause is not a recovery.
   and (e.stalled or m.provider<>'pinnfeed' or m.latest_ok>=pin_deadline)
  returning m.provider,m.latest_ok,m.proposed
 )
 select coalesce(jsonb_agg(jsonb_build_object('provider',provider,'down',proposed,'last',latest_ok,
   'resume',case when provider='pinnfeed' and proposed then pin_pause end,
   'reason',case when provider='pinnfeed' and proposed then coalesce(pin_request->>'reason',pin_request->>'code') end,
   'route',case when provider='pinnfeed' and proposed then pin_request->>'route' end) order by provider),'[]'::jsonb)
 into answer from claim;
 return answer;
end; $function$;
