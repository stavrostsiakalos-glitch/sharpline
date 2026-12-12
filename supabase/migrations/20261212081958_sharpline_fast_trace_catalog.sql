-- Avoid thousands of repeated index probes on the interactive dashboard.
-- Reuse the same 24-hour catalogue. The selected stream is still read directly.
create table sharp.trace_catalog(singleton boolean primary key default true check(singleton), payload jsonb not null, built timestamptz not null);
alter table sharp.trace_catalog enable row level security;
revoke all on sharp.trace_catalog from public,anon,authenticated;
create function sharp.refresh_trace_catalog() returns void language sql set search_path='' as $$
 insert into sharp.trace_catalog(payload,built) values((
 with recent as (
   select event_id,max(ts) last_pause from sharp.market_incidents
   where ts>now()-interval '24 hours' group by 1
 )
 select coalesce(jsonb_agg(jsonb_build_array(e.id,e.sport,e.league,e.home,e.away,e.start_ts,r.last_pause)
  order by r.last_pause desc nulls last,e.last_move_ts desc nulls last,e.id),'[]'::jsonb)
 from sharp.events e left join recent r on r.event_id=e.id
 where r.event_id is not null or exists(select from sharp.ticks t where t.event_id=e.id
  and t.ts>=now()-interval '24 hours' and t.stage in ('pre','live') and t.odds>1)
),now())
 on conflict(singleton) do update set payload=excluded.payload,built=excluded.built
$$;
revoke all on function sharp.refresh_trace_catalog() from public,anon,authenticated;
select sharp.refresh_trace_catalog();
create or replace function sharp.trace_index() returns jsonb language sql stable security definer set search_path='' as $$
 select payload from sharp.trace_catalog where singleton
$$;
select cron.schedule('sharp_trace_catalog','3-59/5 * * * *','select sharp.refresh_trace_catalog()');
notify pgrst,'reload schema';
