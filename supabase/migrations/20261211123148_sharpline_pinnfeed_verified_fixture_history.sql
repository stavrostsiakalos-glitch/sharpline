-- A regular prematch event and its explicitly linked in-play listing can
-- describe one fixture. Corners/cards and unrelated similarly named listings
-- must never be shown as prices on the match itself.
create table sharp.pinnfeed_fixture_groups (
  provider_group bigint primary key,
  event_id bigint not null unique references sharp.events(id) on delete restrict
);
create table sharp.pinnfeed_fixture_links (
  provider_event bigint primary key references sharp.pinnfeed_events(provider_event),
  provider_group bigint not null references sharp.pinnfeed_fixture_groups(provider_group),
  revision bigint not null references sharp.board_fixture_history(id),
  sport text not null, home text not null, away text not null, starts_at timestamptz not null,
  matched_at timestamptz not null default now()
);
create index pinnfeed_event_cursor on sharp.pinnfeed_drops(provider_event,moved_at desc,market_id desc,selection desc);
create index pinnfeed_event_parent on sharp.pinnfeed_events(parent_event) where parent_event is not null;
create index pinnfeed_fixture_links_group on sharp.pinnfeed_fixture_links(provider_group);
create index board_fixture_revision_kickoff on sharp.board_fixture_history(start_ts);
alter table sharp.pinnfeed_fixture_groups enable row level security;
alter table sharp.pinnfeed_fixture_links enable row level security;
revoke all on sharp.pinnfeed_fixture_groups,sharp.pinnfeed_fixture_links from public,anon,authenticated;
grant select on sharp.pinnfeed_fixture_groups,sharp.pinnfeed_fixture_links to service_role;

create function sharp.pinnfeed_name(text) returns text language sql stable strict set search_path='' as $$
  select lower(public.unaccent(regexp_replace(trim($1),'[[:space:]]+',' ','g')))
$$;
create function sharp.pinnfeed_league(text) returns text language sql stable strict set search_path='' as $$
  select regexp_replace(lower(public.unaccent($1)),'[^[:alnum:]]','','g')
$$;
create function sharp.pinnfeed_sport(text) returns text language sql immutable strict set search_path='' as $$
  select case lower($1) when 'futbol' then 'soccer' when 'football' then 'soccer'
    when 'basket' then 'basketball' when 'tenis' then 'tennis' when 'ice_hockey' then 'hockey'
    when 'american_football' then 'american-football' else lower($1) end
$$;

-- Audited aliases are narrow to one feed sport and literal normalized league.
-- Youth/women/reserve markers in team and league names remain significant.
create table sharp.pinnfeed_competitions (
  sport text not null,provider_league text not null,board_league text not null,
  primary key(sport,provider_league,board_league)
);
alter table sharp.pinnfeed_competitions enable row level security;
revoke all on sharp.pinnfeed_competitions from public,anon,authenticated;
grant select on sharp.pinnfeed_competitions to service_role;
insert into sharp.pinnfeed_competitions values
  ('soccer','indonesiachampionship','indonesiacham'),
  ('soccer','israelpremierleague','ipl'),
  ('soccer','egypt2nddivisiona','egy2'),
  ('soccer','northmacedonia1stleague','nmfl1');

create function sharp.bind_pinnfeed_fixtures(p_start timestamptz,p_end timestamptz) returns void
language sql volatile security definer set search_path='' as $$
  with verified as materialized (
    select p.*,coalesce(p.parent_event,p.provider_event) as root,
      sharp.pinnfeed_name(p.home) as hk,sharp.pinnfeed_name(p.away) as ak,sharp.pinnfeed_league(p.league) as competition
    from sharp.pinnfeed_events p where p.starts_at between p_start-interval '20 minutes' and p_end+interval '20 minutes'
      and lower(trim(p.units))='regular' and not p.special
      -- A live-only rootless listing is not sufficient proof of the regular
      -- match family when another live layout copies its names and clock.
      and (p.parent_event is not null or exists(select from sharp.pinnfeed_drops d
        where d.provider_event=p.provider_event and d.stage='pre') or exists(
        select from sharp.pinnfeed_events child where child.parent_event=p.provider_event
        and not child.special and lower(trim(child.units))='regular'
        and (child.sport,sharp.pinnfeed_name(child.home),sharp.pinnfeed_name(child.away),sharp.pinnfeed_league(child.league))=
            (p.sport,sharp.pinnfeed_name(p.home),sharp.pinnfeed_name(p.away),sharp.pinnfeed_league(p.league))))
  ), candidates as materialized(
    select distinct on (p.provider_event,coalesce(l.is_id,h.event_id))
      p.provider_event,p.root,p.sport,p.hk,p.ak,p.starts_at,coalesce(l.is_id,h.event_id) as fixture,h.id as revision
    from verified p join sharp.board_fixture_history h on h.start_ts between
      p.starts_at-interval '10 minutes' and p.starts_at+interval '10 minutes'
      and sharp.pinnfeed_sport(h.sport)=p.sport and sharp.pinnfeed_name(h.home)=p.hk and sharp.pinnfeed_name(h.away)=p.ak
    left join sharp.board_archive_pairs l on l.xbet_id=h.event_id
    where p.hk<>'' and p.ak<>'' and p.hk<>p.ak and p.competition<>'' and
      (p.competition=sharp.pinnfeed_league(h.league) or exists(select 1 from sharp.pinnfeed_competitions c
         where (c.sport,c.provider_league,c.board_league)=(p.sport,p.competition,sharp.pinnfeed_league(h.league))))
    order by p.provider_event,coalesce(l.is_id,h.event_id),abs(extract(epoch from h.start_ts-p.starts_at)),h.ts,h.id
  ), edges as (select distinct root,fixture from candidates), decisions as (
    select e.*,count(*) over(partition by root) as fixtures,count(*) over(partition by fixture) as roots from edges e
  ), safe as materialized(select root,fixture from decisions where roots=1 and fixtures=1),
  new_groups as (
    insert into sharp.pinnfeed_fixture_groups(provider_group,event_id)
    select s.root,s.fixture from safe s where not exists(
      select 1 from sharp.pinnfeed_fixture_groups g left join sharp.board_archive_pairs l on l.xbet_id=g.event_id
      where coalesce(l.is_id,g.event_id)=s.fixture or g.provider_group=s.root)
    on conflict do nothing returning provider_group,event_id
  ), assigned as (
    select provider_group,event_id from new_groups
    union all select g.provider_group,coalesce(l.is_id,g.event_id) from sharp.pinnfeed_fixture_groups g
      left join sharp.board_archive_pairs l on l.xbet_id=g.event_id
  )
  insert into sharp.pinnfeed_fixture_links(provider_event,provider_group,revision,sport,home,away,starts_at)
    select c.provider_event,c.root,c.revision,c.sport,c.hk,c.ak,c.starts_at from candidates c
    join safe s on (s.root,s.fixture)=(c.root,c.fixture)
    join assigned a on (a.provider_group,a.event_id)=(c.root,c.fixture)
    on conflict do nothing
$$;
revoke all on function sharp.bind_pinnfeed_fixtures(timestamptz,timestamptz) from public,anon,authenticated;

create function sharp.bind_pinnfeed_metadata_batch() returns trigger
language plpgsql security definer set search_path='' as $$
declare lo timestamptz; hi timestamptz;
begin
  select min(starts_at),max(starts_at) into lo,hi from refreshed;
  if lo is not null then perform sharp.bind_pinnfeed_fixtures(lo,hi); end if;
  return null;
end;$$;
create function sharp.bind_pinnfeed_fixture_batch() returns trigger
language plpgsql security definer set search_path='' as $$
declare lo timestamptz; hi timestamptz;
begin
  select min(start_ts),max(start_ts) into lo,hi from refreshed;
  if exists(select from sharp.pinnfeed_events where starts_at between lo-interval '10 minutes' and hi+interval '10 minutes')
    then perform sharp.bind_pinnfeed_fixtures(lo,hi); end if;
  return null;
end;$$;
create function sharp.bind_pinnfeed_pair_batch() returns trigger
language plpgsql security definer set search_path='' as $$
declare lo timestamptz; hi timestamptz;
begin
  select min(h.start_ts),max(h.start_ts) into lo,hi from refreshed b join sharp.board_fixture_history h
    on h.event_id in (b.is_id,b.xbet_id);
  if lo is not null then perform sharp.bind_pinnfeed_fixtures(lo,hi); end if;
  return null;
end;$$;
revoke all on function sharp.bind_pinnfeed_metadata_batch(),sharp.bind_pinnfeed_fixture_batch(),sharp.bind_pinnfeed_pair_batch() from public,anon,authenticated;
create trigger bind_new_source_metadata after insert on sharp.pinnfeed_events referencing new table as refreshed
for each statement execute function sharp.bind_pinnfeed_metadata_batch();
create trigger bind_updated_source_metadata after update on sharp.pinnfeed_events referencing new table as refreshed
for each statement execute function sharp.bind_pinnfeed_metadata_batch();
create trigger bind_new_fixture_history after insert on sharp.board_fixture_history referencing new table as refreshed
for each statement execute function sharp.bind_pinnfeed_fixture_batch();
create trigger bind_new_fixture_pairs after insert on sharp.board_archive_pairs referencing new table as refreshed
for each statement execute function sharp.bind_pinnfeed_pair_batch();

select sharp.bind_pinnfeed_fixtures(min(starts_at),max(starts_at)) from sharp.pinnfeed_events;

-- Both the archive and the compatibility read resolve the same durable identity.
-- Restrict payloads to confirmed regular listings, and preserve the upstream
-- participant identities and kickoff used when each listing was first bound.
create function sharp.verified_pinnfeed_links(p_event_id bigint) returns setof sharp.pinnfeed_fixture_links
language sql stable security definer set search_path='' as $$
  with local_ids as (
    select p_event_id as id union select l.is_id from sharp.board_archive_pairs l where l.xbet_id=p_event_id
    union select l.xbet_id from sharp.board_archive_pairs l where l.is_id=p_event_id
  ), groups_found as (select g.provider_group from sharp.pinnfeed_fixture_groups g join local_ids l on l.id=g.event_id)
  select l.* from sharp.pinnfeed_fixture_links l join sharp.pinnfeed_events e on e.provider_event=l.provider_event
  where l.provider_group=(select min(provider_group) from groups_found having count(*)=1)
    and lower(trim(e.units))='regular' and not e.special and coalesce(e.parent_event,e.provider_event)=l.provider_group

$$;
revoke all on function sharp.verified_pinnfeed_links(bigint) from public,anon,authenticated;
create or replace function sharp.match_pinnfeed_history(p_event_id bigint,p_before_at timestamptz default null,
  p_before_market text default '',p_before_selection text default '')
returns table(stage text,period text,mtype text,selection text,line numeric,drop_pct numeric,
  moved_at timestamptz,delay_seconds integer,market_id text)
language sql stable security definer set search_path='' as $$
  select d.stage,d.period,d.mtype,d.selection,d.line,d.drop_pct,d.moved_at,d.delay_seconds,d.market_id
  from sharp.verified_pinnfeed_links(p_event_id) l join sharp.pinnfeed_drops d on d.provider_event=l.provider_event
    and d.sport=l.sport and sharp.pinnfeed_name(d.home)=l.home and sharp.pinnfeed_name(d.away)=l.away
    and d.starts_at between l.starts_at-interval '10 minutes' and l.starts_at+interval '10 minutes'
  where p_before_at is null or (d.moved_at,d.market_id,d.selection)<(p_before_at,p_before_market,p_before_selection)
  order by d.moved_at desc,d.market_id desc,d.selection desc limit 9
$$;
create or replace function sharp.match_pinnfeed_drops(p_event_id bigint)
returns table(stage text,period text,mtype text,selection text,line numeric,drop_pct numeric,moved_at timestamptz,delay_seconds integer)
language sql stable security definer set search_path='' as $$
  select x.* from (
    select distinct on(d.period,d.mtype,d.selection,d.line) d.stage,d.period,d.mtype,d.selection,d.line,d.drop_pct,d.moved_at,d.delay_seconds
    from sharp.verified_pinnfeed_links(p_event_id) l join sharp.pinnfeed_drops d on d.provider_event=l.provider_event
    and d.sport=l.sport and sharp.pinnfeed_name(d.home)=l.home and sharp.pinnfeed_name(d.away)=l.away
    and d.starts_at between l.starts_at-interval '10 minutes' and l.starts_at+interval '10 minutes' join sharp.events e on e.id=p_event_id and e.status=d.stage
    where (e.status='live' or (e.status='pre' and e.start_ts>now())) and d.moved_at between now()-interval '10 minutes' and now()
    order by d.period,d.mtype,d.selection,d.line,d.moved_at desc,d.drop_pct desc
  ) x order by x.moved_at desc,x.drop_pct desc,x.period,x.mtype,x.selection limit 3
$$;

-- One sample every two minutes plus at most one metadata lookup every third
-- scheduled sample, with a combined UTC-day cap for both endpoints.
create or replace function sharp.claim_pinnfeed_poll() returns boolean language plpgsql
security invoker set search_path = '' as $$
declare today date := (now() at time zone 'UTC')::date;
  slot bigint := floor(extract(epoch from now()) / 120)::bigint;
begin
  update sharp.pinnfeed_poll set last_slot=slot, utc_day = today,
    calls = case when utc_day = today then calls + 1 else 1 end
  where singleton and next_at <= now() and last_slot is distinct from slot
    and (utc_day is distinct from today or calls < 970);
  return found;
end $$;
create or replace function sharp.claim_pinnfeed_metadata() returns table(provider_event bigint)
language plpgsql security invoker set search_path='' as $$
declare today date := (now() at time zone 'UTC')::date; wanted bigint[];
begin
  perform 1 from sharp.pinnfeed_poll p
    where p.singleton and p.metadata_after<=now() and p.next_at<=now() and (p.utc_day is distinct from today or p.calls<970)
    for update;
  if not found then return; end if;
  select array_agg(q.id) into wanted from(
    select d.provider_event id from sharp.pinnfeed_drops d left join sharp.pinnfeed_events e on e.provider_event=d.provider_event
    where d.moved_at between now()-interval '2 hours' and now() and (e.provider_event is null or trim(e.units)='')
    group by d.provider_event order by max(d.moved_at) desc,d.provider_event limit 180
  ) q;
  if wanted is null then return; end if;
  update sharp.pinnfeed_poll p set metadata_after=clock_timestamp()+interval '340 seconds',
    utc_day=today,calls=case when p.utc_day=today then p.calls+1 else 1 end where p.singleton;
  return query select unnest(wanted);
end $$;
