-- The exchange cache has RLS with no client read policy. Expose only current
-- market volume for a fixture already listed on SharpLine.
create function sharp.match_turnover(p_event_id bigint)
returns table (
  source text, market_name text, volume numeric, currency text,
  updated_at timestamptz, market_id text
)
language sql stable security definer set search_path = ''
as $$
  with fixture as (
    select e.start_ts,
      case lower(e.sport)
        when 'futbol' then 'football' when 'soccer' then 'football'
        when 'basket' then 'basketball' when 'tenis' then 'tennis'
        else lower(e.sport)
      end as sport,
      lower(public.unaccent(regexp_replace(trim(e.home), '[[:space:]]+', ' ', 'g'))) as home,
      lower(public.unaccent(regexp_replace(trim(e.away), '[[:space:]]+', ' ', 'g'))) as away
    from sharp.events e
    where e.id = p_event_id
  ), candidates as (
    select p.source, p.event_id, p.market_name, p.volume, p.currency, p.updated_at, p.market_id
    from fixture f join public.px_markets p
      on p.starts_at between f.start_ts - interval '15 minutes' and f.start_ts + interval '15 minutes'
      and lower(p.sport) = f.sport
    cross join lateral (
      select lower(public.unaccent(regexp_replace(trim(p.event_name), '[[:space:]]+', ' ', 'g'))) as title
    ) names
    where f.home <> '' and f.away <> '' and f.home <> f.away
      -- Some leagues list the away team first. Keep age, sex, reserve and club qualifiers.
      and names.title in (f.home || ' - ' || f.away, f.away || ' - ' || f.home)
      and (p.source, p.currency) in (('smarkets', 'GBP'), ('polymarket', 'USD'))
      and p.event_id <> ''
      and p.updated_at between now() - interval '30 minutes' and now()
  ), unique_fixtures as (
    select c.source
    from candidates c group by c.source having count(distinct c.event_id) = 1
  )
  select c.source, c.market_name, c.volume, c.currency, c.updated_at, c.market_id
  from candidates c join unique_fixtures u on u.source = c.source
  -- The upstream cache also writes zero when a market has no reported amount.
  where c.market_name <> '' and c.volume > 0 and c.volume < 'Infinity'::numeric
  order by c.source, c.volume desc, c.market_id
$$;

revoke all on function sharp.match_turnover(bigint) from public;
grant execute on function sharp.match_turnover(bigint) to anon, authenticated, service_role;
