set local lock_timeout='3s';
-- Store dispatch identity and outcome only. All jobs, including legacy,
-- one-off or failed probes, consume the UTC monthly allowance.
alter table sharp.stats_jobs add column result_sport text, add column result_day date,
  add column result_ok boolean;
create index stats_pending_sport_time on sharp.stats_picks(sport,kickoff)
  where result is null and provider is not null;

-- Pure planner so schedules can be replayed without a provider request.
create function sharp.stats_plan(p_at timestamptz)
returns table(api_sport text, api_day date)
language plpgsql stable set search_path='' as $$
declare
  t timestamp:=p_at at time zone 'UTC';
  hr integer:=extract(hour from t);
  bucket timestamptz:=date_trunc('hour',t) at time zone 'UTC';
  first_day date:=date_trunc('month',t)::date;
  next_month date:=(first_day+interval '1 month')::date;
  days_left integer:=next_month-t::date;
  core integer[]:=array[1,2,3,4,10,19,22];
  -- First spare slot replaces the former fourth daily table-tennis poll.
  rank_in_day integer:=array_position(array[16,7,23,12,0,20,6,14,9,18,5,21,8,11,13,15,17],hr);
  used integer; free integer;
begin
  if p_at is null or exists(select from sharp.stats_jobs j where j.slot=bucket) then return; end if;
  select count(*) into used from sharp.stats_jobs j
   where j.slot>=first_day::timestamp at time zone 'UTC'
     and j.slot<next_month::timestamp at time zone 'UTC';
  if used>=248 then return; end if;

  if not hr=any(core) then
    -- Reserve every remaining core hour before spending spare allowance.
    -- Spread unused budget across remaining calendar days, at most one per hour.
    free:=248-used-7*(days_left-1)-(select count(*) from unnest(core) h where h>hr);
    if free<1 or (rank_in_day-1)*days_left>=free then return; end if;
    return query
    with pending as materialized (
      select p.sport,p.provider,p.kickoff,p.kickoff at time zone 'UTC' as ko
      from sharp.stats_picks p
      cross join lateral (select case when pg_input_is_valid(p.k,'jsonb') then p.k::jsonb end c) f
      where p.result is null and p.provider is not null and btrim(p.provider)<>''
        and p.kickoff between p_at-interval '60 days' and p_at-interval '4 hours'
        and p.sport in ('volleyball','badminton','handball','bandy','ice_hockey','baseball',
          'american_football','australian_rules','rugby_union','rugby_league','darts','mma',
          'esports','floorball','snooker')
        and f.c->>1='pre' and f.c->>3='1X2' and f.c->5='null'::jsonb
        and (f.c->>2='B365_GAME' or (p.sport='volleyball' and f.c->>2='FT'))
        and (f.c->>4 in ('HOME','AWAY') or (p.sport in ('handball','bandy') and f.c->>4='DRAW'))
    ), sports as (
      select p.sport,max(j.slot) touched,
        -- Only low-volume sport-specific requests can omit the date.
        -- On a failed bulk poll, return to small daily payloads.
        p.sport in ('handball','american_football','australian_rules','rugby_union','rugby_league',
          'bandy','floorball','darts','mma','snooker','esports','baseball','badminton')
        and p.spread and not coalesce(bool_or(j.result_day is null and j.result_ok is false),false) bulk
      from (select sport,count(distinct ko::date)>1 spread from pending group by sport) p
      left join sharp.stats_jobs j on j.result_sport=p.sport and j.slot>p_at-interval '60 days'
      group by p.sport,p.spread
    ), due as (
      -- MoviOdds dates identify UTC finishes. A late start can settle tomorrow.
      select p.sport,s.touched,d.day_key,max(p.kickoff) latest,count(distinct p.provider) fixtures
      from pending p join sports s using(sport)
      cross join lateral (
        select case when s.bulk then null::date else p.ko::date end day_key
        union all select p.ko::date+1 where not s.bulk and p.ko::time>=time '20:00'
          and p.ko::date<t::date
      ) d
      where s.touched is null or s.touched<=p_at-interval '12 hours'
      group by p.sport,s.touched,d.day_key
    )
    select d.sport,d.day_key
    from due d cross join lateral (
      select max(j.slot) last_try,max(j.slot) filter(where j.result_ok) last_ok
      from sharp.stats_jobs j
      where j.result_sport=d.sport and j.slot>p_at-interval '60 days'
        and (j.result_day is null or j.result_day=d.day_key)
    ) x
    where (x.last_try is null or x.last_try<=p_at-interval '24 hours')
      and (x.last_ok is null or x.last_ok<d.latest+interval '36 hours')
    order by d.touched nulls first, (x.last_try is null) desc, d.fixtures desc,
      d.day_key desc, d.sport
    limit 1;
    if found or hr<>16 then return; end if;
  end if;

  api_sport:=case hr when 2 then 'soccer' when 3 then 'basketball' when 4 then 'tennis'
                      when 19 then 'soccer' else 'table_tennis' end;
  api_day:=t::date-case when hr<=4 then 1 else 0 end;
  if exists(select from sharp.stats_picks p where p.result is null and p.provider is not null
      and p.sport=case api_sport when 'soccer' then 'futbol' when 'basketball' then 'basket' else api_sport end
      and p.kickoff between (api_day::timestamp at time zone 'UTC')-interval '24 hours' and p_at)
  then return next; end if;
end $$;

create or replace function sharp.stats_tick() returns void language plpgsql set search_path='' as $$
declare
  bucket timestamptz:=date_trunc('hour',now() at time zone 'UTC') at time zone 'UTC';
  j record; req bigint; payload jsonb; ok boolean; sport_key text; dt date;
begin
  if not pg_try_advisory_xact_lock(361920147) then return; end if;
  perform sharp.stats_capture();
  for j in select a.slot,a.result_sport,a.result_day,b.status_code,b.content
    from sharp.stats_jobs a join net._http_response b on b.id=a.request
      and b.created>=a.slot-interval '2 seconds' and b.created<a.slot+interval '2 hours'
    where not a.processed order by a.slot
  loop
    ok:=false;
    if j.status_code=200 and pg_input_is_valid(j.content,'jsonb') then
      payload:=j.content::jsonb;
      if jsonb_typeof(payload->'results')='array'
        and (j.result_sport is null or payload->>'sport'=j.result_sport)
        and (j.result_day is null or payload->>'date'=to_char(j.result_day,'YYYY-MM-DD'))
      then
        perform sharp.stats_apply(payload);
        ok:=true;
      end if;
    end if;
    update sharp.stats_jobs set processed=true,result_ok=ok where slot=j.slot;
  end loop;
  select p.api_sport,p.api_day into sport_key,dt from sharp.stats_plan(now()) p;
  if sport_key is null then return; end if;
  select net.http_get(url:='https://moviodds.com/results',
    params:=jsonb_strip_nulls(jsonb_build_object('sport',sport_key,'date',dt)),
    headers:=jsonb_build_object('X-API-Key',sharp.feed_secret('moviodds'),'Accept','application/json'),
    timeout_milliseconds:=25000) into req;
  insert into sharp.stats_jobs(slot,request,result_sport,result_day) values(bucket,req,sport_key,dt);
end $$;
revoke all on function sharp.stats_plan(timestamptz),sharp.stats_tick() from public,anon,authenticated;
