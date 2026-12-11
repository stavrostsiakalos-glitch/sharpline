-- A fixture's captured Pinnacle movements remain readable after kickoff and full time.
create function sharp.match_pinnfeed_history(p_event_id bigint, p_before_at timestamptz default null,
  p_before_market text default '', p_before_selection text default '')
returns table (stage text, period text, mtype text, selection text, line numeric, drop_pct numeric,
  moved_at timestamptz, delay_seconds integer, market_id text)
language sql stable security definer set search_path = '' as $$
  with fixture as (
    select e.start_ts, case lower(e.sport) when 'futbol' then 'soccer' when 'football' then 'soccer'
      when 'basket' then 'basketball' when 'tenis' then 'tennis' else lower(e.sport) end as sport,
      lower(public.unaccent(regexp_replace(trim(e.home),'[[:space:]]+',' ','g'))) as home,
      lower(public.unaccent(regexp_replace(trim(e.away),'[[:space:]]+',' ','g'))) as away
    from sharp.events e where e.id=p_event_id
  ), matched as materialized (
    select distinct d.provider_event from fixture f join sharp.pinnfeed_drops d on d.sport=f.sport
      and d.starts_at between f.start_ts-interval '10 minutes' and f.start_ts+interval '10 minutes'
      and lower(public.unaccent(regexp_replace(trim(d.home),'[[:space:]]+',' ','g')))=f.home
      and lower(public.unaccent(regexp_replace(trim(d.away),'[[:space:]]+',' ','g')))=f.away
    where f.home<>'' and f.away<>'' and f.home<>f.away limit 2
  )
  select d.stage,d.period,d.mtype,d.selection,d.line,d.drop_pct,d.moved_at,d.delay_seconds,d.market_id
  from sharp.pinnfeed_drops d where (select count(*) from matched)=1 and d.provider_event=(select min(m.provider_event) from matched m)
    and (p_before_at is null or (d.moved_at,d.market_id,d.selection)<(p_before_at,p_before_market,p_before_selection))
  order by d.moved_at desc,d.market_id desc,d.selection desc limit 9
$$;
revoke all on function sharp.match_pinnfeed_history(bigint,timestamptz,text,text) from public;
grant execute on function sharp.match_pinnfeed_history(bigint,timestamptz,text,text) to anon,authenticated,service_role;
