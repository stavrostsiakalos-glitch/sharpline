-- A PropLine team total and a match total share the raw key TOT.
-- Resolve only exact team identities before filtering and pagination.
-- Neither series storage nor its natural key changes.
create or replace function sharp.market_display_key(provider text,home text,away text,
 native_market text,period text,subject text,variant text)
returns text language sql immutable parallel safe as $$
 select case
  when provider='PropLine' and native_market='TOT' and subject like 'Team %' then
   case when home<>away and subject='Team '||home then 'prop_home_total'
        when home<>away and subject='Team '||away then 'prop_away_total'
        else 'prop_team_total' end
  when provider='MoviOdds' and period='UNSPECIFIED' then
   case when variant like '["50404","",["line",%' then 'MoviOdds 50404'
        when variant like '["50461","",["line",%' then 'MoviOdds 50461'
        when variant like '["10143","",["line",%' then 'MoviOdds 10143'
        else native_market end
  else native_market end
$$;
revoke all on function sharp.market_display_key(text,text,text,text,text,text,text) from public,anon,authenticated;

create or replace function sharp.market_prices(p_filters jsonb default '{}', p_before bigint default null,
 p_events bigint[] default null, p_metric text default null, p_min numeric default 0)
returns table(id bigint,feed text,provider_id text,scope text,event_id bigint,
 sport text,home text,away text,league text,starts_at timestamptz,stage text,
 book text,period text,market text,selection text,line numeric,subject text,variant text,
 opening numeric,previous numeric,odds numeric,total_pct numeric,step_pct numeric,
 seen_at timestamptz,changed_at timestamptz,primary_quote boolean,source_at timestamptz)
language sql stable security definer set search_path='' as $$
 select c.id,s.feed,s.provider_id,s.scope,s.event_id,s.sport,s.home,s.away,s.league,s.starts_at,s.stage,
 c.book,c.period,display.market,c.selection,c.line,c.subject,c.variant,c.opening,c.previous,c.odds,
 case when c.previous is not null then (c.odds-c.opening)*100/c.opening end,
 case when c.previous is not null then (c.odds-c.previous)*100/c.previous end,
 c.seen_at,c.changed_at,c.primary_quote,c.source_at
 from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
 cross join lateral (select sharp.market_display_key(s.feed,s.home,s.away,c.market,c.period,c.subject,c.variant) as market) display
 where s.expires_at>now() and s.expires_at>s.seen_at
   and (p_before is null or c.id<p_before)
   and (p_events is null or s.event_id=any(p_events))
   and jsonb_typeof(p_filters)='object'
   -- Validate both optional lists once per request. A present null, scalar,
   -- empty list, blank key or mixed list rejects the whole request.
   and not exists (
    select from (values (p_filters->'markets'),(p_filters->'selections')) f(items)
    where f.items is not null and case when jsonb_typeof(f.items)='array' then
      jsonb_array_length(f.items)=0 or exists (
        select from jsonb_array_elements(f.items) item(code)
        where jsonb_typeof(item.code)<>'string' or (item.code #>> '{}') ~ '^[[:space:]]*$'
      )
      else true end
   )
   and (p_filters->>'sport' is null or s.sport=p_filters->>'sport')
   and (p_filters->>'feed' is null or s.feed=p_filters->>'feed')
   and (p_filters->>'stage' is null or s.stage=p_filters->>'stage')
   and (p_filters->>'scope' is null or s.scope=p_filters->>'scope')
   and (p_filters->>'provider_id' is null or s.provider_id=p_filters->>'provider_id')
   and (p_filters->>'board' is distinct from 'true' or (p_metric is not null and
        c.previous>c.odds and c.changed_at>=now()-interval '24 hours'))
   and (p_filters->>'book' is null or c.book=p_filters->>'book')
   and (p_filters->>'market' is null or display.market=p_filters->>'market')
   -- The two native score groups have one market code per exact score.
   -- A group adds those codes to an optional list, preserving each raw score.
   and (not (p_filters ? 'score_group') or (p_filters->'score_group') in ('"12"'::jsonb,'"15"'::jsonb))
   and (not (p_filters ? 'markets' or p_filters ? 'score_group')
        or (p_filters->'markets') ? display.market
        or (s.sport='futbol' and s.feed='MoviOdds' and c.market ~ '^(12|15)[|][0-9]{1,2}-[0-9]{1,2}$'
            and split_part(c.market,'|',1)=p_filters->>'score_group'))
   and (p_filters->>'period' is null or c.period=p_filters->>'period'
       or (p_filters->>'board'='true' and (c.period,p_filters->>'period') in (('H1','1H'),('H2','2H'))))
   and (p_filters->>'selection' is null or c.selection=p_filters->>'selection')
   and (not (p_filters ? 'selections') or (p_filters->'selections') ? c.selection)
   and (p_filters->>'line' is null or c.line=case when jsonb_typeof(p_filters->'line')='number'
       then (p_filters->>'line')::numeric end)
   and (p_filters->>'quick' is null or (c.subject='' and (c.variant='' or (s.feed='5Dollar' and c.variant='fixed' and c.market='TOT')) and c.period in ('1H','H1') and
     case p_filters->>'quick'
      when '1X2' then c.market='1X2'
      when 'OVER15' then c.market='TOT' and c.selection='OVER' and c.line=1.5
      else false end))
   and (p_metric is null or (c.previous is not null and p_min>=0 and
    case p_metric
     when 'total' then c.odds<c.opening and (c.opening-c.odds)*100>=p_min*c.opening
     when 'step' then c.odds<c.previous and (c.previous-c.odds)*100>=p_min*c.previous
     else false end))
 order by c.id desc limit (case when p_filters->>'board'='true' then 500 else 51 end)
$$;


create or replace function sharp.market_drop_options(p_events bigint[] default null,p_filters jsonb default '{}')
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(menu) order by menu.sport,menu.market),'[]'::jsonb)
 from (
  select s.sport,sharp.market_display_key(s.feed,s.home,s.away,c.market,c.period,c.subject,c.variant) as market,array_agg(distinct c.period) periods,array_agg(distinct c.selection) selections,
   array_agg(distinct c.book) books,array_agg(distinct s.feed) feeds
  from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
  where s.expires_at>now() and s.expires_at>s.seen_at
   and (p_events is null or s.event_id=any(p_events))
   and jsonb_typeof(p_filters)='object'
   and (p_filters->>'scope' is null or s.scope=p_filters->>'scope')
   and (p_filters->>'provider_id' is null or s.provider_id=p_filters->>'provider_id')
   and (p_filters->>'feed' is null or s.feed=p_filters->>'feed')
  group by 1,2
 ) menu
$$;

notify pgrst,'reload schema';
