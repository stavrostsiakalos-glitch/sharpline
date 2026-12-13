-- Supplemental market observations are independent of latest, line_moves and
-- alerts. Only an authoritative snapshot may withdraw a quote. Pages belonging
-- to distinct requests use separate scope keys. Never change the scope or
-- variant when an existing line merely moves between main and alternate.
set local lock_timeout='1400ms';

-- On staging only, opt in one SQL adapter at a time as the database owner:
-- insert into sharp.market_feed_switches(feed,enabled) values ('PropLine',true)
-- on conflict(feed) do update set enabled=excluded.enabled;
-- Edge adapters have their own opt-in configuration.
create table sharp.market_feed_switches(
  feed text primary key,
  enabled boolean not null default false
);
alter table sharp.market_feed_switches enable row level security;
revoke all on sharp.market_feed_switches from public,anon,authenticated,service_role;
grant select on sharp.market_feed_switches to service_role;
create function sharp.market_feed_enabled(p_feed text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from sharp.market_feed_switches where feed=p_feed and enabled)
$$;
revoke all on function sharp.market_feed_enabled(text) from public,anon,authenticated;
grant execute on function sharp.market_feed_enabled(text) to service_role;

-- A fixture is owned by a provider and scope, never by its optional board
-- association. A new stage, reschedule or changed team identity resets the
-- price path. A newly verified board association cannot create a move.
create table sharp.market_sources(
  id bigint generated always as identity primary key,
  feed text not null,
  scope text not null,
  provider_id text not null,
  event_id bigint,
  sport text not null,
  home text not null,
  away text not null,
  league text,
  starts_at timestamptz,
  stage text not null check(stage in ('pre','live')),
  seen_at timestamptz not null,
  prior_at timestamptz,
  expires_at timestamptz not null,
  unique(feed,scope,provider_id)
);
create index market_sources_expiry on sharp.market_sources(expires_at);
create index market_sources_board on sharp.market_sources(event_id) where event_id is not null;
create table sharp.market_contracts(
  id bigint generated always as identity primary key,
  source_id bigint not null references sharp.market_sources(id) on delete cascade,
  book text not null,
  period text not null,
  market text not null,
  selection text not null,
  line numeric,
  subject text not null,
  variant text not null,
  opening numeric not null,
  previous numeric,
  odds numeric not null check(odds>1),
  source_at timestamptz not null,
  seen_at timestamptz not null,
  prior_at timestamptz,
  changed_at timestamptz,
  primary_quote boolean not null,
  constraint market_contract_identity unique nulls not distinct
   (source_id,book,period,market,selection,line,subject,variant)
) with (fillfactor=78);
alter table sharp.market_sources enable row level security;
alter table sharp.market_contracts enable row level security;
revoke all on sharp.market_sources,sharp.market_contracts from public,anon,authenticated,service_role;
revoke all on sequence sharp.market_sources_id_seq,sharp.market_contracts_id_seq from public,anon,authenticated,service_role;

create function sharp.market_close_missing(p_feed text,p_scope text,p_present text[],p_stamp timestamptz)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if p_present is null or array_position(p_present,null) is not null or
    p_stamp is null or p_stamp not between now()-interval '75 minutes' and clock_timestamp()+interval '15 seconds'
 then return 0; end if;
 update sharp.market_sources s set expires_at=p_stamp,seen_at=p_stamp,prior_at=null
 where s.feed=p_feed and s.scope=p_scope and s.seen_at<p_stamp and s.expires_at>s.seen_at
   and not exists(select from unnest(p_present) p(pid) where p.pid=s.provider_id);
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function sharp.market_close_missing(text,text,text[],timestamptz) from public,anon,authenticated;
grant execute on function sharp.market_close_missing(text,text,text[],timestamptz) to service_role;

-- observed_at must be a new provider confirmation, not the age of an
-- unchanged price. source_at can refer to an older last actual price change.
-- Malformed offers are isolated to the affected contract. An empty quotes
-- array closes a fixture. A missing event in a partial page has no effect.
create function sharp.record_market_batch(p_feed text,p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $fn$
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
   prior_at=case when old.expires_at>excluded.seen_at and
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
 )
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
    or (old.source_at=excluded.source_at and old.odds=excluded.odds));
 get diagnostics n=row_count;
 return n;
end $fn$;
revoke all on function sharp.record_market_batch(text,jsonb) from public,anon,authenticated;
grant execute on function sharp.record_market_batch(text,jsonb) to service_role;

-- Return only the current snapshot. Expired and withdrawn prices cannot
-- participate. NULL changes mean first observations, never a 0% signal.
-- Apply filters, cursor and limit inside the definer boundary. Filtering a
-- SELECT * FROM a security-definer function later can spool the entire book.
create function sharp.market_prices(p_filters jsonb default '{}', p_before bigint default null,
 p_events bigint[] default null, p_metric text default null, p_min numeric default 0)
returns table(id bigint,feed text,provider_id text,scope text,event_id bigint,
 sport text,home text,away text,league text,starts_at timestamptz,stage text,
 book text,period text,market text,selection text,line numeric,subject text,variant text,
 opening numeric,previous numeric,odds numeric,total_pct numeric,step_pct numeric,
 seen_at timestamptz,changed_at timestamptz,primary_quote boolean,source_at timestamptz)
language sql stable security definer set search_path='' as $$
 select c.id,s.feed,s.provider_id,s.scope,s.event_id,s.sport,s.home,s.away,s.league,s.starts_at,s.stage,
 c.book,c.period,c.market,c.selection,c.line,c.subject,c.variant,c.opening,c.previous,c.odds,
 case when c.previous is not null then (c.odds-c.opening)*100/c.opening end,
 case when c.previous is not null then (c.odds-c.previous)*100/c.previous end,
 c.seen_at,c.changed_at,c.primary_quote,c.source_at
 from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
 where s.expires_at>now() and s.expires_at>s.seen_at
   and (p_before is null or c.id<p_before)
   and (p_events is null or s.event_id=any(p_events))
   and jsonb_typeof(p_filters)='object'
   and (p_filters->>'sport' is null or s.sport=p_filters->>'sport')
   and (p_filters->>'feed' is null or s.feed=p_filters->>'feed')
   and (p_filters->>'stage' is null or s.stage=p_filters->>'stage')
   and (p_filters->>'book' is null or c.book=p_filters->>'book')
   and (p_filters->>'market' is null or c.market=p_filters->>'market')
   and (p_filters->>'period' is null or c.period=p_filters->>'period')
   and (p_filters->>'selection' is null or c.selection=p_filters->>'selection')
   and (p_filters->>'line' is null or c.line=case when jsonb_typeof(p_filters->'line')='number'
       then (p_filters->>'line')::numeric end)
   and (p_filters->>'quick' is null or (c.subject='' and c.period in ('1H','H1') and
     case p_filters->>'quick'
      when '1X2' then c.market='1X2'
      when 'OVER15' then c.market='TOT' and c.selection='OVER' and c.line=1.5
      else false end))
   and (p_metric is null or (c.previous is not null and p_min>=0 and
    case p_metric
     when 'total' then c.odds<c.opening and (c.opening-c.odds)*100>=p_min*c.opening
     when 'step' then c.odds<c.previous and (c.previous-c.odds)*100>=p_min*c.previous
     else false end))
 order by c.id desc limit 51
$$;

create function sharp.market_options() returns table(kind text,value text)
language sql stable security definer set search_path='' as $$
 select distinct opt.kind,opt.value
 from sharp.market_sources s join sharp.market_contracts c on c.source_id=s.id and c.seen_at=s.seen_at
 cross join lateral (values ('sport',s.sport),('book',c.book),('period',c.period),('market',c.market),
  ('feed',s.feed),('selection',c.selection)) opt(kind,value)
 where s.expires_at>now() and s.expires_at>s.seen_at
$$;
revoke all on function sharp.market_prices(jsonb,bigint,bigint[],text,numeric),sharp.market_options() from public;
grant execute on function sharp.market_prices(jsonb,bigint,bigint[],text,numeric),sharp.market_options() to anon,authenticated,service_role;
notify pgrst,'reload schema';
