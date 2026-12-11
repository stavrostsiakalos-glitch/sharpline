-- Preserve derived percentages and their timestamps for match history.
create table sharp.pinnfeed_drops (
  provider_event bigint not null, market_id text not null, sport text not null,
  home text not null, away text not null, starts_at timestamptz not null,
  stage text not null check (stage in ('pre','live')),
  period text not null check (period in ('FT','1H')),
  mtype text not null check (mtype in ('ml','ah','ou')),
  selection text not null check (selection in ('home','away','draw','over','under')),
  line numeric, drop_pct numeric(5,2) not null check(drop_pct >= 3 and drop_pct < 100),
  moved_at timestamptz not null, delay_seconds integer not null check (delay_seconds between 0 and 600),
  primary key(provider_event,market_id,selection,moved_at)
);
create index pinnfeed_fixture_idx on sharp.pinnfeed_drops(sport,starts_at);
create index pinnfeed_moved_idx on sharp.pinnfeed_drops(moved_at);
alter table sharp.pinnfeed_drops enable row level security;
revoke all on sharp.pinnfeed_drops from public, anon, authenticated;
grant select,insert,update,delete on sharp.pinnfeed_drops to service_role;

create table sharp.pinnfeed_poll (
  singleton boolean primary key check(singleton), utc_day date, calls integer not null default 0,
  next_at timestamptz not null default '-infinity', last_slot bigint
);
insert into sharp.pinnfeed_poll(singleton) values(true);
alter table sharp.pinnfeed_poll enable row level security;
revoke all on sharp.pinnfeed_poll from public, anon, authenticated;
grant select,update on sharp.pinnfeed_poll to service_role;

create function sharp.claim_pinnfeed_poll() returns boolean language plpgsql
security invoker set search_path = '' as $$
declare today date := (now() at time zone 'UTC')::date;
  slot bigint := floor(extract(epoch from now()) / 120)::bigint;
begin
  update sharp.pinnfeed_poll set last_slot=slot, utc_day = today,
    calls = case when utc_day = today then calls + 1 else 1 end
  where singleton and next_at <= now() and last_slot is distinct from slot
    and (utc_day is distinct from today or calls < 900);
  return found;
end $$;
revoke all on function sharp.claim_pinnfeed_poll() from public, anon, authenticated;
grant execute on function sharp.claim_pinnfeed_poll() to service_role;

create function sharp.match_pinnfeed_drops(p_event_id bigint)
returns table (stage text, period text, mtype text, selection text, line numeric, drop_pct numeric,
  moved_at timestamptz, delay_seconds integer)
language sql stable security definer set search_path = '' as $$
  with fixture as (
    select e.start_ts, e.status,
      case lower(e.sport) when 'futbol' then 'soccer' when 'football' then 'soccer'
        when 'basket' then 'basketball' when 'tenis' then 'tennis' when 'ice_hockey' then 'hockey'
        when 'american_football' then 'american-football' else lower(e.sport) end as sport,
      lower(public.unaccent(regexp_replace(trim(e.home),'[[:space:]]+',' ','g'))) as home,
      lower(public.unaccent(regexp_replace(trim(e.away),'[[:space:]]+',' ','g'))) as away
    from sharp.events e where e.id = p_event_id
      and (e.status = 'live' or (e.status = 'pre' and e.start_ts > now()))
  ), candidates as (
    select d.* from fixture f join sharp.pinnfeed_drops d
      on d.sport = f.sport and d.stage = f.status and d.starts_at between
        f.start_ts - interval '10 minutes' and f.start_ts + interval '10 minutes'
      and lower(public.unaccent(regexp_replace(trim(d.home),'[[:space:]]+',' ','g'))) = f.home
      and lower(public.unaccent(regexp_replace(trim(d.away),'[[:space:]]+',' ','g'))) = f.away
    where f.home <> '' and f.away <> '' and f.home <> f.away and
      d.moved_at between now() - interval '10 minutes' and now()
  ), movements as (
    select distinct on (c.period,c.mtype,c.selection,c.line)
      c.stage,c.period,c.mtype,c.selection,c.line,c.drop_pct,c.moved_at,c.delay_seconds
    from candidates c where (select count(distinct d.provider_event) from candidates d) = 1
    order by c.period,c.mtype,c.selection,c.line,c.moved_at desc,c.drop_pct desc
  )
  select m.* from movements m order by m.moved_at desc,m.drop_pct desc,m.period,m.mtype,m.selection limit 3
$$;
revoke all on function sharp.match_pinnfeed_drops(bigint) from public;
grant execute on function sharp.match_pinnfeed_drops(bigint) to anon, authenticated, service_role;
