-- finish_movi_poll can close hundreds of fixtures in one transaction. Each
-- closure writes a history row. The PinnFeed matcher only needs another pass
-- when the identity or kickoff changed, or when no prior revision exists.
-- All history, including each ended transition, is retained.
create or replace function sharp.bind_pinnfeed_fixture_batch() returns trigger
language plpgsql security definer set search_path='' as $$
declare lo timestamptz; hi timestamptz;
begin
  with eligible as materialized (
    select h.sport,h.start_ts,h.home,h.away
    from refreshed h
    where case when h.status='ended' and h.ext_key like 'movi:%'
      and h.stage_entry and not h.legacy then
      coalesce((
        select (prev.ext_key,prev.sport,prev.league,prev.home,prev.away,prev.start_ts)
          is distinct from (h.ext_key,h.sport,h.league,h.home,h.away,h.start_ts)
        from sharp.board_fixture_history prev
        where prev.event_id=h.event_id and (prev.ts,prev.id)<(h.ts,h.id)
        order by prev.ts desc,prev.id desc limit 1
      ),true)
      else true end
  )
  select min(h.start_ts),max(h.start_ts) into lo,hi
  from eligible h cross join lateral (
    select 1 from sharp.pinnfeed_events p
    where p.sport=sharp.pinnfeed_sport(h.sport)
      and p.starts_at between h.start_ts-interval '10 minutes' and h.start_ts+interval '10 minutes'
      and lower(trim(p.units))='regular' and not p.special
      and not exists(select from sharp.pinnfeed_fixture_links l where l.provider_event=p.provider_event)
      and sharp.pinnfeed_name(h.home)=sharp.pinnfeed_name(p.home)
      and sharp.pinnfeed_name(h.away)=sharp.pinnfeed_name(p.away)
    limit 1
  ) matched;
  if lo is not null then perform sharp.bind_pinnfeed_fixtures(lo,hi); end if;
  return null;
end;$$;
