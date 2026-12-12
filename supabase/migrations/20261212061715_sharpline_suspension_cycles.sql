-- One row per explicit suspension, paired by the collector's cycle key.
-- Cache the preceding movement once, away from the odds ingestion path.
create table sharp.pause_log(
 id bigint primary key, event_id bigint not null, stage text not null, book text not null,
 period text not null, mtype text not null, line numeric, cycle timestamptz not null,
 started timestamptz not null, ended timestamptz, prices jsonb, movement jsonb,
 score text, full_seen timestamptz
);
create index pause_cycle on sharp.pause_log(event_id,book,stage,cycle);
create index pause_by_start on sharp.pause_log(started desc);
alter table sharp.pause_log enable row level security;
revoke all on sharp.pause_log from public,anon,authenticated;
create table sharp.pause_cursor(singleton boolean primary key default true check(singleton), at_ts timestamptz);
alter table sharp.pause_cursor enable row level security;
revoke all on sharp.pause_cursor from public,anon,authenticated;
insert into sharp.pause_cursor values(true,now()-interval '24 hours');

create function sharp.sync_pauses() returns void language plpgsql set search_path='' as $$
declare since_ts timestamptz;
begin
 if not pg_try_advisory_xact_lock(61197742) then return; end if;
 select at_ts-interval '12 minutes' into since_ts from sharp.pause_cursor;
 insert into sharp.pause_log(id,event_id,stage,book,period,mtype,line,cycle,started,movement,score)
 select i.id,i.event_id,i.stage,i.book,i.period,i.mtype,i.line,i.suspended_at,i.source_at,
  mv.info,case when i.score_home is not null and i.score_away is not null then i.score_home||'–'||i.score_away end
 from (select * from sharp.market_incidents i where i.ts>=since_ts and i.kind='suspended' and not exists(select from sharp.pause_log p where p.id=i.id) offset 0) i
 left join lateral (
  select jsonb_build_object('side',m.selection,'old',m.odds_from,'new',m.odds_to,'at',coalesce(m.source_at,m.ts)) info
  from sharp.line_moves m
  where m.event_id=i.event_id and m.ts between i.ts-interval '70 minutes' and i.ts
   and (m.book,m.period,m.mtype,m.stage)=(i.book,i.period,i.mtype,i.stage)
   and m.line_from is not distinct from i.line and m.line_to is not distinct from i.line
   and m.baseline_stage=i.stage and m.odds_to>1 and m.odds_to<m.odds_from
   and coalesce(m.source_at,m.ts)>=i.source_at-interval '60 minutes' and coalesce(m.source_at,m.ts)<i.source_at
  order by m.odds_to/nullif(m.odds_from,0),coalesce(m.source_at,m.ts) desc,m.id desc limit 1
 ) mv on true
 on conflict do nothing;
 update sharp.pause_log p set ended=r.source_at,prices=r.prices from sharp.market_incidents r
 where r.kind='reopened' and r.ts>=since_ts and p.ended is null and r.source_at>p.started
 and (p.event_id,p.stage,p.book,p.period,p.mtype,p.cycle)=(r.event_id,r.stage,r.book,r.period,r.mtype,r.suspended_at)
 and p.line is not distinct from r.line;
 -- Conservative full flag: every monitored contract seen in the last hour
 -- was reported suspended in the same recent snapshot, across >=2 markets.
 with closed as (
 select event_id,stage,book,max(observed_at) stamp from sharp.market_availability
 where observed_at>now()-interval '1 hour' group by event_id,stage,book
 having bool_and(availability='suspended') and min(observed_at)=max(observed_at)
 and min(observed_at)>=now()-interval '4 minutes' and count(distinct mtype)>=2
 )
 update sharp.pause_log p set full_seen=c.stamp from closed c
 where (p.event_id,p.stage,p.book)=(c.event_id,c.stage,c.book) and p.ended is null
 and p.cycle<=c.stamp and p.full_seen is null;
 update sharp.pause_cursor set at_ts=now();
 delete from sharp.pause_log where started<now()-interval '8 days' and (ended is not null or cycle<now()-interval '9 days');
end $$;
revoke all on function sharp.sync_pauses() from public,anon,authenticated;

create function sharp.pause_board(p_event bigint default null,p_before bigint default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with recent as materialized (
 select p.*,a.observed_at seen,e.status,e.start_ts
 from sharp.pause_log p join sharp.events e on e.id=p.event_id
 left join sharp.market_availability a on p.ended is null and a.event_id=p.event_id and a.book=p.book
 and a.stage=p.stage and a.period=p.period and a.mtype=p.mtype and a.line is not distinct from p.line
 and a.suspended_at=p.cycle and a.availability='suspended'
 where (p_event is null or p.event_id=p_event) and (p_before is null or p.id<p_before)
 and (p.started>=now()-interval '24 hours' or p.ended>=now()-interval '24 hours' or a.observed_at>=now()-interval '4 minutes')
 ), ranked as (
 select r.*, (r.seen>=now()-interval '4 minutes' and r.status=r.stage and (r.stage='live' or r.start_ts>now())) is_active,
 row_number() over(partition by event_id,stage,book order by
 (r.seen>=now()-interval '4 minutes' and r.status=r.stage and (r.stage='live' or r.start_ts>now())) desc nulls last,
 coalesce(ended,started) desc,id desc) rn,
 count(*) over(partition by event_id,stage,book) n,
 max(1-(movement->>'new')::numeric/nullif((movement->>'old')::numeric,0)) over(partition by event_id,stage,book) peak,
 bool_or(full_seen is not null) over(partition by event_id,stage,book) had_full
 from recent r
 ), picked as (
 select * from ranked where p_event is not null or rn=1 order by id desc limit case when p_event is not null then 2000 end
 )
 select jsonb_build_object('stamp',(select at_ts from sharp.pause_cursor),'rows',coalesce(jsonb_agg(
 (to_jsonb(p)-'rn'-'cycle'-'status')||jsonb_build_object('home',e.home,'away',e.away,'league',e.league,'sport',e.sport)
 order by p.id desc),'[]'::jsonb)) from picked p join sharp.events e on e.id=p.event_id
$$;
revoke all on function sharp.pause_board(bigint,bigint) from public;
grant execute on function sharp.pause_board(bigint,bigint) to anon,authenticated;
select cron.schedule('sharpline_pause_log','* * * * *','select sharp.sync_pauses()');
notify pgrst,'reload schema';