create or replace function sharp.feed_transitions(p_chat bigint,p_token uuid) returns jsonb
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
 update sharp.feed_monitor set sampled=stamp,pending=null,leased_until=null,proposed=null
  where sampled is null or sampled<=stamp-interval '60 seconds';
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
