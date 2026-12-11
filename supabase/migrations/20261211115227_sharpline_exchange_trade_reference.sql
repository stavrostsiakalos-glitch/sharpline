-- The existing fixture match already checks sport, both participants, kickoff,
-- a unique provider event and a fresh cache read. Return only full-time-result
-- prices actually seen at Smarkets' last_executed_prices endpoint.
create function sharp.match_exchange_trades(p_event_id bigint)
returns table (selection text, price numeric, observed_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with runners as (
    select p.market_id, matched.updated_at as observed_at, upper(trim(item->>'name')) as runner,
      upper(trim(e.home)) as home, upper(trim(e.away)) as away,
      case when jsonb_typeof(item->'price') = 'number' then (item->>'price')::numeric end as price
    from sharp.match_turnover(p_event_id) matched
    join public.px_markets p on (p.source,p.market_id)=(matched.source,matched.market_id)
    join sharp.events e on e.id=p_event_id
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(p.outcomes)='array' then p.outcomes else '[]'::jsonb end
    ) item
    where matched.source='smarkets' and matched.market_name='Full-time result'
  ), mapped as (
    select case when runner='X' then 'DRAW'
      when public.unaccent(runner)=public.unaccent(home) then 'HOME'
      when public.unaccent(runner)=public.unaccent(away) then 'AWAY' end as side,
      runners.price, runners.observed_at
    from runners
  )
  select side, min(mapped.price), max(mapped.observed_at)
  from mapped
  where side is not null and mapped.price>1
  group by side having count(*)=1
$$;
revoke all on function sharp.match_exchange_trades(bigint) from public;
grant execute on function sharp.match_exchange_trades(bigint) to anon, authenticated, service_role;
