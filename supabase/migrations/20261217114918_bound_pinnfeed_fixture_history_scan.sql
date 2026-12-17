-- Restrict history scans to the outermost possible candidate kickoffs.
-- Keep the existing identity checks, ambiguity rules, ACL and owner.
set local lock_timeout = '1400ms';
CREATE OR REPLACE FUNCTION sharp.bind_pinnfeed_fixtures(p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      -- Every verified start is within 20 minutes of the requested range.
      -- The 10-minute matching tolerance makes this a lossless index bound.
      and h.start_ts between p_start-interval '30 minutes' and p_end+interval '30 minutes'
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
$function$;
