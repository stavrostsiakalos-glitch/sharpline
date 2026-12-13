-- One response even when native labels exceed the API row limit. The modal
-- scopes the lookup to the selected fixture. Drops caches its menu locally.
create function sharp.market_drop_options(p_events bigint[] default null,p_filters jsonb default '{}')
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(menu) order by menu.sport,menu.market),'[]'::jsonb)
 from (
  select s.sport,c.market,array_agg(distinct c.period) periods,array_agg(distinct c.selection) selections,
   array_agg(distinct c.book) books,array_agg(distinct s.feed) feeds
  from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
  where s.expires_at>now() and s.expires_at>s.seen_at
   and (p_events is null or s.event_id=any(p_events))
   and jsonb_typeof(p_filters)='object'
   and (p_filters->>'scope' is null or s.scope=p_filters->>'scope')
   and (p_filters->>'provider_id' is null or s.provider_id=p_filters->>'provider_id')
   and (p_filters->>'feed' is null or s.feed=p_filters->>'feed')
  group by s.sport,c.market
 ) menu
$$;
revoke all on function sharp.market_drop_options(bigint[],jsonb) from public;
grant execute on function sharp.market_drop_options(bigint[],jsonb) to anon,authenticated,service_role;
notify pgrst,'reload schema';
