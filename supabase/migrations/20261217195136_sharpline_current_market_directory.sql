-- The directory only needs the current list of books. Re-use the exact
-- contracts that passed the existing upsert, including empty snapshots.
-- An older or missing entry is never substituted for a different version.
create table sharp.market_book_sets(
 source_id bigint primary key references sharp.market_sources(id) on delete cascade,
 seen_at timestamptz not null,
 books text[] not null,
 max_step numeric, max_total numeric
);
alter table sharp.market_book_sets enable row level security;
revoke all on sharp.market_book_sets from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION sharp.record_market_batch(p_feed text, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
 if jsonb_typeof(p_rows) is distinct from 'array' or p_feed is null or
   p_feed not in ('PropLine','5Dollar','MoviOdds','InferSports','1xBet','OddsLink','PinnFeed')
 then return 0;end if;
 with input as materialized (
  select x->>'provider_id' pid,x->>'scope' scope,x->>'sport' sport,x->>'home' home,
   x->>'away' away,nullif(x->>'league','') league,x->>'stage' stage,x->'quotes' quotes,
   case when pg_input_is_valid(x->>'event_id','bigint') then (x->>'event_id')::bigint end eid,
   case when pg_input_is_valid(x->>'starts_at','timestamptz') then (x->>'starts_at')::timestamptz end kickoff,
   case when pg_input_is_valid(x->>'observed_at','timestamptz') then (x->>'observed_at')::timestamptz end observed,
   count(*) over(partition by x->>'scope',x->>'provider_id') copies,
   case when x->>'stage'='live' then interval '5 minutes'
        when p_feed='OddsLink' then interval '75 minutes'
        when p_feed='5Dollar' and x->>'scope'='list' then interval '15 minutes'
        when p_feed in ('PropLine','5Dollar') then interval '60 minutes'
        else interval '10 minutes' end ttl
  from jsonb_array_elements(p_rows) x
  where jsonb_typeof(x->'quotes')='array'
 ), fixtures as (
  select i.*,coalesce(i.eid,p.event_id,e.id) verified
  from input i
  left join (
    select provider_id,home,away,kickoff,min(event_id) event_id
    from sharp.oddslink_prices where p_feed='OddsLink' and provider_id is not null
    group by provider_id,home,away,kickoff having count(distinct event_id)=1
  ) p on (p.provider_id,p.home,p.away,p.kickoff)=(i.pid,i.home,i.away,i.kickoff)
  left join sharp.movi_bindings b on p_feed='MoviOdds' and b.provider_id=i.pid
   and (b.sport,b.home,b.away)=(i.sport,i.home,i.away)
  left join sharp.events e on e.id=coalesce(b.event_id,
    (select m.id from sharp.events m where m.ext_key=case
      when p_feed='MoviOdds' then 'movi:'||i.pid when p_feed='InferSports' then 'is:'||i.pid when p_feed='1xBet' then '1xbet:'||i.pid end
      and (m.sport,m.home,m.away)=(i.sport,i.home,i.away)))
    and e.status=i.stage and e.sport=i.sport
    and (e.start_ts is not distinct from i.kickoff or abs(extract(epoch from e.start_ts-i.kickoff))<=600)
  where i.copies=1 and btrim(pid)<>'' and btrim(i.scope)<>'' and octet_length(pid)+octet_length(i.scope)<=1800
    and btrim(i.home)<>'' and btrim(i.away)<>'' and i.home<>i.away and btrim(i.sport)<>''
    and (i.eid is null or i.eid>0)
    and (i.stage='live' or (i.stage='pre' and i.kickoff>greatest(observed,now())))
    and (i.kickoff is null or isfinite(i.kickoff))
    and observed between now()-ttl and clock_timestamp()+interval '15 seconds'
 ), accepted as (
  insert into sharp.market_sources as old
   (feed,scope,provider_id,event_id,sport,home,away,league,starts_at,stage,seen_at,expires_at)
  select p_feed,scope,pid,verified,sport,home,away,league,kickoff,stage,observed,
     case when stage='pre' then least(kickoff,observed+ttl) else observed+ttl end
   from fixtures order by scope,pid
  on conflict(feed,scope,provider_id) do update set
   prior_at=case when (old.expires_at>excluded.seen_at or
      -- MoviOdds uses 570 s slots with a 60 s schedule. A valid next confirmation
      -- can arrive just after the display TTL, especially during live play.
      -- Keep the display expiry strict, never bridge a withdrawal or a missed slot.
      (old.feed='MoviOdds' and old.expires_at>old.seen_at and
       excluded.seen_at<=old.seen_at+interval '630 seconds')) and
      (old.sport,old.home,old.away,old.league,old.starts_at,old.stage)
      is not distinct from
      (excluded.sport,excluded.home,excluded.away,excluded.league,excluded.starts_at,excluded.stage)
      and (old.event_id is null or old.event_id=excluded.event_id)
     then old.seen_at end,
   event_id=excluded.event_id,home=excluded.home,away=excluded.away,sport=excluded.sport,league=excluded.league,
   starts_at=excluded.starts_at,stage=excluded.stage,seen_at=excluded.seen_at,expires_at=excluded.expires_at
  where old.seen_at<excluded.seen_at
  returning id,provider_id,scope,prior_at,seen_at,stage
 ), offers as (
  select a.id sid,a.seen_at,a.prior_at,a.stage,
   q->>'book' book,q->>'period' period,q->>'market' market,q->>'selection' selection,
   coalesce(q->>'subject','') subject,coalesce(q->>'variant','') variant,
   case when jsonb_typeof(q->'line')='number' then (q->>'line')::numeric end line,
   case when jsonb_typeof(q->'odds')='number' and q->>'suspended' is distinct from 'true'
      and coalesce(q->>'availability','open')='open' then (q->>'odds')::numeric end odds,
   case when pg_input_is_valid(q->>'source_at','timestamptz') then (q->>'source_at')::timestamptz end source_at,
   coalesce(q->>'primary_quote'='true',false) primary_quote
  from accepted a join input i on (a.scope,a.provider_id)=(i.scope,i.pid)
  cross join lateral jsonb_array_elements(i.quotes) q
  where (q->>'line' is null or (jsonb_typeof(q->'line')='number' and octet_length(q->>'line')<=80))
 ), contracts as (
  select sid,seen_at,prior_at,book,period,market,selection,line,subject,variant,
   min(odds) odds,max(source_at) source_at,bool_or(primary_quote) primary_quote
  from offers
  where btrim(book)<>'' and btrim(period)<>'' and btrim(market)<>'' and btrim(selection)<>''
    and octet_length(book||period||market||selection||subject||variant)<=1800
  group by sid,seen_at,prior_at,book,period,market,selection,line,subject,variant
  having count(odds)=count(*) and min(odds)>1 and min(odds)=max(odds)
     and count(source_at)=count(*) and bool_and(isfinite(source_at))
     and max(source_at)<=least(seen_at,clock_timestamp())+interval '15 seconds'
 ), saved as (
 insert into sharp.market_contracts as old
   (source_id,book,period,market,selection,line,subject,variant,opening,odds,
    source_at,seen_at,prior_at,primary_quote)
 select sid,book,period,market,selection,line,subject,variant,odds,odds,
   source_at,seen_at,prior_at,primary_quote
 from contracts
 on conflict on constraint market_contract_identity do update set
  opening=case when old.seen_at=excluded.prior_at then old.opening else excluded.odds end,
  previous=case when old.seen_at=excluded.prior_at then
    case when old.odds=excluded.odds then old.previous else old.odds end end,
  changed_at=case when old.seen_at=excluded.prior_at then
    case when old.odds=excluded.odds then old.changed_at else excluded.seen_at end end,
  odds=excluded.odds,source_at=excluded.source_at,seen_at=excluded.seen_at,
  prior_at=excluded.prior_at,primary_quote=excluded.primary_quote
 where old.seen_at<excluded.seen_at and
   (old.seen_at is distinct from excluded.prior_at or old.source_at<excluded.source_at
    or (old.source_at=excluded.source_at and old.odds=excluded.odds))
 returning source_id,book,odds,opening,previous,changed_at
 ), indexed as (
  insert into sharp.market_book_sets as previous(source_id,seen_at,books,max_step,max_total)
  select a.id,a.seen_at,coalesce(array_agg(distinct q.book order by q.book)
    filter(where q.odds>1 and q.odds<'Infinity'::numeric),'{}'::text[]),
    -- Conservative upper bounds only. The query checks exact numeric thresholds,
    -- time, stage, per-book identity and all original filters on the stored rows.
    max(ceil(100*(q.previous-q.odds)/q.previous)+1)
     filter(where q.changed_at is not null and q.previous>q.odds),
    max(ceil(100*(q.opening-q.odds)/q.opening)+1)
     filter(where q.changed_at is not null and q.previous>q.odds and q.opening>q.odds)
  from accepted a left join saved q on q.source_id=a.id
  group by a.id,a.seen_at
  on conflict (source_id) do update set seen_at=excluded.seen_at,books=excluded.books,
    max_step=excluded.max_step,max_total=excluded.max_total
    where previous.seen_at<excluded.seen_at
 )
 select count(*) into n from saved;
 return n;
end $function$
;

CREATE OR REPLACE FUNCTION sharp.market_directory(p_before bigint DEFAULT NULL::bigint)
 RETURNS TABLE(source_key text, feed text, scope text, provider_id text, sport text, league text, home text, away text, stage text, starts_at timestamp with time zone, seen_at timestamp with time zone, expires_at timestamp with time zone, books text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.id::text,s.feed,s.scope,s.provider_id,s.sport,s.league,s.home,s.away,s.stage,
         s.starts_at,s.seen_at,s.expires_at,prices.books
  from sharp.market_sources s
  left join sharp.market_book_sets idx on idx.source_id=s.id and idx.seen_at=s.seen_at
  cross join lateral (
    select case when idx.source_id is not null then idx.books else (
    -- Walk the (source_id, book, ...) index to the first live contract
    -- per operator. A single operator may have thousands of market rows.
    with recursive active_books(book) as (
     (select c.book from sharp.market_contracts c where c.source_id=s.id and c.seen_at=s.seen_at
       and c.odds>1 and c.odds<'Infinity'::numeric order by c.book limit 1)
     union all
     select nxt.book from active_books b
     cross join lateral (
       select c.book from sharp.market_contracts c
       where c.source_id=s.id and c.book>b.book and c.seen_at=s.seen_at
        and c.odds>1 and c.odds<'Infinity'::numeric order by c.book limit 1
     ) nxt
    )
    select array_agg(book order by book) books from active_books
    ) end as books
  ) prices
  where (p_before is null or s.id<p_before)
    and s.expires_at>now() and s.expires_at>s.seen_at and s.seen_at<=now()+interval '15 seconds'
    and (s.stage='live' or (s.stage='pre' and s.starts_at>now()))
    and cardinality(prices.books)>0
  order by s.id desc limit 500
$function$
;
CREATE OR REPLACE FUNCTION sharp.market_prices(p_filters jsonb DEFAULT '{}'::jsonb, p_before bigint DEFAULT NULL::bigint, p_events bigint[] DEFAULT NULL::bigint[], p_metric text DEFAULT NULL::text, p_min numeric DEFAULT 0)
 RETURNS TABLE(id bigint, feed text, provider_id text, scope text, event_id bigint, sport text, home text, away text, league text, starts_at timestamp with time zone, stage text, book text, period text, market text, selection text, line numeric, subject text, variant text, opening numeric, previous numeric, odds numeric, total_pct numeric, step_pct numeric, seen_at timestamp with time zone, changed_at timestamp with time zone, primary_quote boolean, source_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
begin
 return query
 select c.id,s.feed,s.provider_id,s.scope,s.event_id,s.sport,s.home,s.away,s.league,s.starts_at,s.stage,
 c.book,c.period,display.market,c.selection,c.line,c.subject,c.variant,c.opening,c.previous,c.odds,
 case when c.previous is not null then (c.odds-c.opening)*100/c.opening end,
 case when c.previous is not null then (c.odds-c.previous)*100/c.previous end,
 c.seen_at,c.changed_at,c.primary_quote,c.source_at
 from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
 cross join lateral (select sharp.market_display_key(s.feed,s.home,s.away,c.market,c.period,c.subject,c.variant) as market) display
 where s.expires_at>now() and s.expires_at>s.seen_at
   -- Skip only known versions that cannot contain a qualifying drop.
   -- With other price requests this predicate folds to true.
   and (p_filters->>'board' is distinct from 'true' or (s.id,s.seen_at) not in (
    select k.source_id,k.seen_at from sharp.market_book_sets k
    where ((case p_metric when 'total' then k.max_total when 'step' then k.max_step end)>=p_min) is not true
   ))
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
 order by c.id desc limit (case when p_filters->>'board'='true' then 500 else 51 end);
end;
$function$
;
