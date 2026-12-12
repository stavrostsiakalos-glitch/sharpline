set local lock_timeout='1400ms';
-- Only a private bot delivery can consume these five transitions.
create table sharp.feed_monitor (
 provider text primary key, tolerance interval not null, first_check timestamptz not null default now(),
 sampled timestamptz, latest_ok timestamptz, unavailable boolean not null default false,
 pending uuid, proposed boolean, leased_until timestamptz
);
alter table sharp.feed_monitor enable row level security;
revoke all on sharp.feed_monitor from public,anon,authenticated;
insert into sharp.feed_monitor(provider,tolerance) values
 ('infersports','9 minutes'),('moviodds','23 minutes'),('pinnfeed','12 minutes'),
 ('propline','12 minutes'),('1xbet','9 minutes');
alter table sharp.external_feed_dispatch add column last_req bigint;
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
$function$
;
revoke all on function sharp.queue_feed(text) from public,anon,authenticated;
-- A successful HTTP exchange with zero drops is still success. Neither a
-- request being queued nor a skipped or rejected poll is a recovery.
create function sharp.feed_transitions(p_chat bigint,p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare stamp timestamptz:=statement_timestamp(); answer jsonb; pin_pause timestamptz;
begin
 if p_token is null or not exists(select 1 from sharp.telegram_runtime where singleton and not muted and owner_chat=p_chat)
  or not pg_try_advisory_xact_lock(6263998) then return '[]'::jsonb;end if;
 if exists(select from sharp.feed_monitor where sampled>stamp-interval '60 seconds'
     or leased_until>stamp) then return '[]'::jsonb;end if;
 select next_at into pin_pause from sharp.pinnfeed_poll where singleton and next_at>stamp;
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
 update sharp.feed_monitor set sampled=stamp,pending=null,leased_until=null,proposed=null;
 with evaluate as (
  select provider,coalesce(latest_ok,first_check)<=stamp-tolerance or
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
end; $fn$;
create function sharp.feed_ack(p_token uuid,p_accepted boolean) returns void
language sql security definer set search_path='' as $fn$
 update sharp.feed_monitor set unavailable=case when p_accepted then proposed else unavailable end,
   pending=null,proposed=null,leased_until=case when not p_accepted then now()+interval '3 minutes' end
 where pending=p_token
$fn$;
revoke all on function sharp.feed_transitions(bigint,uuid),sharp.feed_ack(uuid,boolean) from public,anon,authenticated;
grant execute on function sharp.feed_transitions(bigint,uuid),sharp.feed_ack(uuid,boolean) to service_role;
notify pgrst,'reload schema';
