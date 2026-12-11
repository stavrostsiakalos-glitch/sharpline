-- A bulk collector can insert hundreds of fixture revisions in one transaction
-- via row triggers. Reconcile only when a revision can resolve a known listing.
create or replace function sharp.bind_pinnfeed_fixture_batch() returns trigger
language plpgsql security definer set search_path='' as $$
declare lo timestamptz; hi timestamptz;
begin
  select min(h.start_ts),max(h.start_ts) into lo,hi from refreshed h where exists(
    select 1 from sharp.pinnfeed_events p where p.sport=sharp.pinnfeed_sport(h.sport)
      and p.starts_at between h.start_ts-interval '10 minutes' and h.start_ts+interval '10 minutes'
      and lower(trim(p.units))='regular' and not p.special and not exists(
        select from sharp.pinnfeed_fixture_links l where l.provider_event=p.provider_event)
      and sharp.pinnfeed_name(h.home)=sharp.pinnfeed_name(p.home) and sharp.pinnfeed_name(h.away)=sharp.pinnfeed_name(p.away));
  if lo is not null then perform sharp.bind_pinnfeed_fixtures(lo,hi); end if;
  return null;
end;$$;
