-- Exact contract state is private; only observed transitions are published.
create table sharp.market_availability (
  event_id bigint not null references sharp.events(id) on delete cascade,
  stage text not null check (stage in ('pre','live')),
  book text not null,
  period text not null,
  mtype text not null,
  line numeric,
  availability text not null check(availability in ('open','suspended')),
  source_at timestamptz not null,
  observed_at timestamptz not null,
  suspended_at timestamptz,
  constraint availability_contract unique nulls not distinct(event_id,stage,book,period,mtype,line)
);
alter table sharp.market_availability enable row level security;
revoke all on sharp.market_availability from public,anon,authenticated;
grant select,insert,update on sharp.market_availability to service_role;

create table sharp.market_incidents (
  id bigint generated always as identity primary key,
  event_id bigint not null references sharp.events(id) on delete cascade,
  stage text not null check(stage in ('pre','live')),
  book text not null,
  period text not null,
  mtype text not null,
  line numeric,
  kind text not null check(kind in ('suspended','reopened')),
  ts timestamptz not null,
  source_at timestamptz not null,
  suspended_at timestamptz not null,
  prices jsonb,
  score_home integer, score_away integer, score_as_of timestamptz, clock text
);
create index market_incidents_event_ts on sharp.market_incidents(event_id,ts desc,id desc);
create index market_incidents_recent on sharp.market_incidents(ts desc,id desc);
alter table sharp.market_incidents enable row level security;
revoke all on sharp.market_incidents from public,anon,authenticated;
grant select on sharp.market_incidents to anon,authenticated,service_role;
grant insert on sharp.market_incidents to service_role;
grant usage on sequence sharp.market_incidents_id_seq to service_role;
create policy read_observed_market_incidents on sharp.market_incidents for select to anon,authenticated using(true);

create function sharp.observe_market_availability(p_snapshots jsonb) returns integer
language plpgsql security invoker set search_path='' as $fn$
declare
  item jsonb; fixture sharp.events%rowtype;
  observed timestamptz; phase text; fresh_score boolean;
  n integer; total integer:=0;
begin
  for item in select value from jsonb_array_elements(p_snapshots) loop
    phase:=item->>'status';
    observed:=(item->>'as_of')::timestamptz;
    if phase is null or phase not in ('pre','live') or observed is null
       or observed>clock_timestamp()+interval '10 seconds' then continue; end if;

    -- The regular price collector creates fixtures with open quotes. An event
    -- with only suspended markets may be observed before any open quote.
    select * into fixture from sharp.events where ext_key=item->>'ext_key';
    if not found then
      insert into sharp.events(ext_key,sport,league,home,away,start_ts,status)
      values(item->>'ext_key',item->>'sport',item->>'league',item->>'home',item->>'away',
             (item->>'start')::timestamptz,phase)
      on conflict(ext_key) do nothing;
      select * into strict fixture from sharp.events where ext_key=item->>'ext_key';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('sharp.availability:' || fixture.id,0));
    fresh_score := phase='live' and fixture.score_home is not null and fixture.score_away is not null
      and fixture.score_as_of between observed-interval '2 minutes' and observed;

    with observations as materialized (
      select q.*,a.availability as old_state,a.suspended_at as old_suspended_at
      from jsonb_to_recordset(item->'quotes') as q(book text,period text,mtype text,line numeric,
        availability text,source_at timestamptz,prices jsonb)
      left join sharp.market_availability a
        on a.event_id=fixture.id and a.stage=phase and (a.book,a.period,a.mtype)=(q.book,q.period,q.mtype)
        and a.line is not distinct from q.line
      where q.availability in ('open','suspended') and q.book<>'' and q.period in ('FT','1H')
        and ((q.mtype='1X2' and q.line is null) or (q.mtype in ('HDP','TOT') and q.line is not null))
        and q.source_at<=observed and (a.event_id is null or
          (q.source_at>a.source_at and observed>=a.observed_at))
    ), written as (
      insert into sharp.market_availability(event_id,stage,book,period,mtype,line,availability,
        source_at,observed_at,suspended_at)
      select fixture.id,phase,o.book,o.period,o.mtype,o.line,o.availability,o.source_at,observed,
        case when o.availability='suspended' then coalesce(o.old_suspended_at,observed) end
      from observations o
      on conflict on constraint availability_contract do update set availability=excluded.availability,
        source_at=excluded.source_at,observed_at=excluded.observed_at,suspended_at=excluded.suspended_at
      returning book,period,mtype,line,availability
    ), unquoted as (
      update sharp.latest l set seen_at=null
      from written w where w.availability='suspended' and l.stage=phase and l.event_id=fixture.id
        and (l.book,l.period,l.mtype)=(w.book,w.period,w.mtype) and l.line is not distinct from w.line
        and l.seen_at is not null and coalesce(l.source_at,l.seen_at)<=observed
      returning 1
    )
    insert into sharp.market_incidents(event_id,stage,book,period,mtype,line,kind,ts,source_at,suspended_at,
      prices,score_home,score_away,score_as_of,clock)
    select fixture.id,phase,o.book,o.period,o.mtype,o.line,
      case o.availability when 'open' then 'reopened' else 'suspended' end,
      observed,o.source_at,case o.availability when 'open' then o.old_suspended_at else observed end,
      case when o.availability='open' then nullif(o.prices,'{}'::jsonb) end,
      case when fresh_score then fixture.score_home end,case when fresh_score then fixture.score_away end,
      case when fresh_score then fixture.score_as_of end,case when fresh_score then fixture.clock end
    from observations o join written w on (o.book,o.period,o.mtype)=(w.book,w.period,w.mtype)
      and o.line is not distinct from w.line
    where o.old_state is not null and o.old_state<>o.availability;
    get diagnostics n = row_count;
    total:=total+n;
  end loop;
  return total;
end;
$fn$;
revoke all on function sharp.observe_market_availability(jsonb) from public,anon,authenticated;
grant execute on function sharp.observe_market_availability(jsonb) to service_role;
