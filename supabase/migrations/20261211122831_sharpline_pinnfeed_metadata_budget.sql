-- Drops do not carry the event units. Keep the provider's classification
-- server-side and charge both endpoints against the same daily budget.
create table sharp.pinnfeed_events (
  provider_event bigint primary key check(provider_event>0),
  sport text not null, home text not null, away text not null, starts_at timestamptz not null,
  units text not null, parent_event bigint check(parent_event>0), special boolean not null, league text not null
);
create index pinnfeed_events_fixture on sharp.pinnfeed_events(sport,starts_at);
alter table sharp.pinnfeed_events enable row level security;
revoke all on sharp.pinnfeed_events from public,anon,authenticated;
grant select,insert,update on sharp.pinnfeed_events to service_role;
alter table sharp.pinnfeed_poll add column metadata_after timestamptz not null default '-infinity';

create function sharp.claim_pinnfeed_metadata() returns table(provider_event bigint)
language plpgsql security invoker set search_path='' as $$
declare today date := (now() at time zone 'UTC')::date; wanted bigint[];
begin
  perform 1 from sharp.pinnfeed_poll p
    where p.singleton and p.metadata_after<=now() and p.next_at<=now() and (p.utc_day is distinct from today or p.calls<900)
    for update;
  if not found then return; end if;
  select array_agg(q.id) into wanted from(
    select d.provider_event id from sharp.pinnfeed_drops d left join sharp.pinnfeed_events e on e.provider_event=d.provider_event
    where d.moved_at between now()-interval '2 hours' and now() and (e.provider_event is null or trim(e.units)='')
    group by d.provider_event order by max(d.moved_at) desc,d.provider_event limit 180
  ) q;
  if wanted is null then return; end if;
  update sharp.pinnfeed_poll p set metadata_after=clock_timestamp()+interval '10 minutes',
    utc_day=today,calls=case when p.utc_day=today then p.calls+1 else 1 end where p.singleton;
  return query select unnest(wanted);
end $$;
revoke all on function sharp.claim_pinnfeed_metadata() from public,anon,authenticated;
grant execute on function sharp.claim_pinnfeed_metadata() to service_role;
