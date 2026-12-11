create or replace view sharp.v_signals with (security_invoker=true) as
with current_quotes as (
  select l.*, e.home, e.away, e.league, e.sport, e.status, e.start_ts
  from sharp.latest l join sharp.events e on e.id=l.event_id
  where e.status in ('pre','live') and l.mtype in ('HDP','TOT','1X2')
    and l.ts > now()-interval '10 minutes' and l.odds between 1.6 and 2.0
    and ((e.status='pre' and e.start_ts>now() and e.start_ts<now()+interval '72 hours')
      or (e.status='live' and l.ts>=e.start_ts))
), measured as (
  select c.*, baseline.odds as odds_from
  from current_quotes c
  cross join lateral (
    select candidate.odds from (
      (select t.odds from sharp.ticks t
       where (t.event_id,t.book,t.period,t.mtype,t.selection)=(c.event_id,c.book,c.period,c.mtype,c.selection)
         and t.line is not distinct from c.line and t.ts>=c.ts-interval '3 minutes' and t.ts<c.ts
         and (c.status='pre' or t.ts>=c.start_ts)
       order by t.odds desc limit 1)
    ) candidate where c.odds<=candidate.odds*0.92 and candidate.odds between 1.5 and 2.5
    union all
    select opening.odds from (
      select t.odds from sharp.ticks t
      where c.status='pre' and (t.event_id,t.book,t.period,t.mtype,t.selection)=(c.event_id,c.book,c.period,c.mtype,c.selection)
        and t.line is not distinct from c.line and t.ts<c.ts
      order by t.ts,t.id limit 1
    ) opening where c.odds<=opening.odds*0.93 and opening.odds between 1.5 and 2.5
  ) baseline
)
select distinct on (event_id,book,period,mtype,selection) event_id,book,period,mtype,selection,line,
 odds_from,odds as odds_to,round(100*(odds-odds_from)/odds_from,2) as pct,home,away,league,sport,status,start_ts,ts as ts_now
from measured order by event_id,book,period,mtype,selection,odds_from desc;

create or replace function sharp.log_signals() returns integer
language plpgsql security definer set search_path to sharp
as $body$
declare n integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('sharp.log_signals')) then return 0; end if;
  insert into sharp.signals(event_id,book,period,mtype,selection,line,odds_from,odds_to,pct,ts)
  select s.event_id,s.book,s.period,s.mtype,s.selection,s.line,s.odds_from,s.odds_to,s.pct,s.ts_now
  from sharp.v_signals s
  where not exists (select 1 from sharp.signals g
    where (g.event_id,g.book,g.period,g.mtype,g.selection)=(s.event_id,s.book,s.period,s.mtype,s.selection)
    and g.line is not distinct from s.line and g.ts >= s.ts_now-interval '5 minutes');
  get diagnostics n = row_count;
  return n;
end;
$body$;
