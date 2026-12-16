-- Additive, read-only API for the expanded market directory.
-- Same public quote fields as sharp.market_prices, plus expiry and cursor. One entry
-- per provider identity, not per contract. No event ID or joining assumptions.
create function sharp.market_directory(p_before bigint default null)
 returns table(source_key text,feed text,scope text,provider_id text,sport text,
   league text,home text,away text,stage text,starts_at timestamptz,
   seen_at timestamptz,expires_at timestamptz,books text[])
 language sql stable security definer set search_path='' as $$
  select s.id::text,s.feed,s.scope,s.provider_id,s.sport,s.league,s.home,s.away,s.stage,
         s.starts_at,s.seen_at,s.expires_at,prices.books
  from sharp.market_sources s
  cross join lateral (
    select array_agg(distinct c.book order by c.book) books
    from sharp.market_contracts c
    where c.source_id=s.id and c.seen_at=s.seen_at
      and c.odds>1 and c.odds<'Infinity'::numeric
  ) prices
  where (p_before is null or s.id<p_before)
    and s.expires_at>now() and s.expires_at>s.seen_at and s.seen_at<=now()+interval '15 seconds'
    and (s.stage='live' or (s.stage='pre' and s.starts_at>now()))
    and prices.books is not null
  order by s.id desc limit 500
$$;
revoke all on function sharp.market_directory(bigint) from public,anon,authenticated;
grant execute on function sharp.market_directory(bigint) to anon,authenticated;
notify pgrst,'reload schema';
