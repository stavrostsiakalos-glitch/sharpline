-- Keep the phase and the observation behind each price at the time we collect it.
-- Older rows deliberately keep NULL where no source observation was recorded.
alter table sharp.latest add column stage text;
alter table sharp.line_moves
  add column stage text,
  add column baseline_stage text,
  add column baseline_at timestamptz,
  add column source_at timestamptz,
  add column score_home integer,
  add column score_away integer,
  add column score_as_of timestamptz,
  add column clock text;
alter table sharp.ticks add column stage text;
alter table sharp.signals add column stage text, add column baseline_at timestamptz, add column baseline_kind text;

create or replace function sharp.ingest_readings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $body$
declare
  r jsonb;
  fixture sharp.events%rowtype;
  prior sharp.latest%rowtype;
  new_odds numeric;
  new_line numeric;
  change_pct numeric;
  source_time timestamptz;
  observed_time timestamptz;
  has_score boolean;
  phase text;
  n_ticks integer := 0;
  n_moves integer := 0;
begin
  for r in select value from jsonb_array_elements(p) loop
    phase := case when r->>'status' in ('pre','live') then r->>'status' end;
    new_line := nullif(r->>'line','')::numeric;
    new_odds := (r->>'odds')::numeric;
    source_time := nullif(r->>'as_of','')::timestamptz;
    observed_time := coalesce(source_time,now());

    insert into sharp.books(code,name) values (r->>'book',r->>'book')
    on conflict (code) do nothing;
    insert into sharp.events(ext_key,sport,league,home,away,start_ts,status)
    values (r->>'ext_key',r->>'sport',r->>'league',r->>'home',r->>'away',
            nullif(r->>'start','')::timestamptz,coalesce(r->>'status','pre'))
    on conflict (ext_key) do update set league=excluded.league, start_ts=excluded.start_ts,
      status=excluded.status, updated_at=now()
    returning * into fixture;

    select * into prior from sharp.latest
    where (event_id,book,period,mtype,selection) =
      (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
    if not found then
      insert into sharp.latest(event_id,book,period,mtype,selection,line,odds,seen_at,source_at,stage)
      values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',
              new_line,new_odds,now(),source_time,phase);
    else
      if source_time < prior.source_at then continue; end if;
      if prior.line is not distinct from new_line and prior.odds is not distinct from new_odds then
        update sharp.latest set seen_at=now(),source_at=source_time,stage=phase
        where (event_id,book,period,mtype,selection) =
          (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
        continue;
      end if;
      change_pct := case when prior.odds>0 then round(100*(new_odds-prior.odds)/prior.odds,2) end;
      has_score := phase='live' and fixture.score_home is not null and fixture.score_away is not null
        and fixture.score_as_of between observed_time-interval '2 minutes' and observed_time;
      insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,
        odds_from,odds_to,pct,stage,baseline_stage,baseline_at,source_at,score_home,score_away,score_as_of,clock)
      values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',prior.line,new_line,
        prior.odds,new_odds,change_pct,phase,prior.stage,coalesce(prior.source_at,prior.seen_at,prior.ts),
        source_time,case when has_score then fixture.score_home end,case when has_score then fixture.score_away end,
        case when has_score then fixture.score_as_of end,case when has_score then fixture.clock end);
      update sharp.latest set line=new_line,odds=new_odds,ts=now(),seen_at=now(),source_at=source_time,stage=phase
      where (event_id,book,period,mtype,selection) =
        (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
      update sharp.events set last_move_ts=now() where id=fixture.id;
      n_moves := n_moves+1;
    end if;
    insert into sharp.ticks(event_id,book,period,mtype,selection,line,odds,stage)
    values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',new_line,new_odds,phase);
    n_ticks := n_ticks+1;
  end loop;
  return jsonb_build_object('ticks',n_ticks,'moves',n_moves);
end;
$body$;

-- A rapid move and a drop from opening have different time horizons. Retain the
-- actual baseline for either comparison, always on the same quoted line.
create or replace view sharp.v_signals with (security_invoker=true) as
with current_quotes as (
  select l.*,e.home,e.away,e.league,e.sport,e.status,e.start_ts
  from sharp.latest l join sharp.events e on e.id=l.event_id
  where e.status in ('pre','live') and l.mtype in ('HDP','TOT','1X2','COR','CRD')
    and l.ts>now()-interval '10 minutes' and l.odds>1
    and ((e.status='pre' and e.start_ts between now() and now()+interval '72 hours')
      or (e.status='live' and l.ts>=e.start_ts))
), measured as (
  select c.*,ref.odds as odds_from,ref.ts as baseline_at,ref.kind
  from current_quotes c cross join lateral (
    select fast.odds,fast.ts,'window'::text as kind from (
      select t.odds,t.ts from sharp.ticks t
      where (t.event_id,t.book,t.period,t.mtype,t.selection)=(c.event_id,c.book,c.period,c.mtype,c.selection)
        and t.line is not distinct from c.line and t.ts>=c.ts-interval '3 minutes' and t.ts<c.ts
        and (t.stage=c.status or (t.stage is null and (c.status='pre' or t.ts>=c.start_ts)))
      order by t.odds desc,t.ts desc limit 1
    ) fast where c.odds<=fast.odds*0.92
    union all
    select opening.odds,opening.ts,'opening'::text from (
      select t.odds,t.ts from sharp.ticks t
      where c.status='pre' and (t.event_id,t.book,t.period,t.mtype,t.selection)=(c.event_id,c.book,c.period,c.mtype,c.selection)
        and t.line is not distinct from c.line and t.ts<c.ts and (t.stage='pre' or t.stage is null)
      order by t.ts,t.id limit 1
    ) opening where c.odds<=opening.odds*0.93
  ) ref
)
select distinct on (event_id,book,period,mtype,selection) event_id,book,period,mtype,selection,line,
  odds_from,odds as odds_to,round(100*(odds-odds_from)/odds_from,2) as pct,home,away,league,sport,status,start_ts,
  ts as ts_now,baseline_at,kind as baseline_kind
from measured order by event_id,book,period,mtype,selection,odds_from desc,baseline_at desc,kind desc;

create or replace function sharp.log_signals() returns integer
language plpgsql security definer set search_path='' as $body$
declare n integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('sharp.log_signals')) then return 0; end if;
  insert into sharp.signals(event_id,book,period,mtype,selection,line,odds_from,odds_to,pct,ts,stage,baseline_at,baseline_kind)
  select s.event_id,s.book,s.period,s.mtype,s.selection,s.line,s.odds_from,s.odds_to,s.pct,s.ts_now,s.status,s.baseline_at,s.baseline_kind
  from sharp.v_signals s
  where not exists (select 1 from sharp.signals g
    where (g.event_id,g.book,g.period,g.mtype,g.selection)=(s.event_id,s.book,s.period,s.mtype,s.selection)
      and g.line is not distinct from s.line and g.ts>=s.ts_now-interval '5 minutes'
      and (g.stage is null or g.stage=s.status));
  get diagnostics n = row_count;
  return n;
end;
$body$;

create or replace view sharp.v_board_signals with (security_invoker=true) as
select g.id,g.event_id,g.book,g.period,g.mtype,g.selection,g.line,g.odds_from,g.odds_to,g.pct,
  g.ts as ts_now,e.home,e.away,e.league,e.sport,e.status,e.start_ts,g.stage,g.baseline_at,g.baseline_kind
from sharp.signals g join sharp.events e on e.id=g.event_id
where g.ts>now()-interval '12 hours' and e.status in ('pre','live');

-- Only the collectors and their scheduler write price observations.
revoke execute on function sharp.ingest_readings(jsonb), sharp.log_signals() from public,anon,authenticated;
grant execute on function sharp.ingest_readings(jsonb), sharp.log_signals() to service_role;
