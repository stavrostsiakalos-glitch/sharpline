-- The existing requests are for scheduled football fixtures and pre-match
-- detail. Keep the queue, quota, scheduling, original prices and alerts intact.
set local lock_timeout='1400ms';

alter table sharp.five_jobs
 add column market_rows integer,
 add column market_error text;

create function sharp.five_market_events(body jsonb, expected bigint, stamp timestamptz)
returns setof jsonb language sql stable set search_path='' set jit=off as $parser$
with listed as materialized (
 select x,(x->>'id')::bigint pid,count(*) over(partition by x->>'id') copies,
   case when pg_input_is_valid(x->>'kickoff_utc','timestamptz') then (x->>'kickoff_utc')::timestamptz end ko,
   trim(x#>>'{teams,home,name}') home,trim(x#>>'{teams,away,name}') away,trim(x#>>'{league,name}') league
 from jsonb_array_elements(case when expected is null and jsonb_typeof(body->'data')='array'
   then body->'data' end) x
 where x->>'id' ~ '^[1-9][0-9]{0,17}$'
), incoming as materialized (
 -- Use the same verified names for an event across both endpoints, even
 -- when a legacy host and the provider use different aliases.
 select i.pid,e.id eid,i.ko,coalesce(e.home,i.home) home,coalesce(e.away,i.away) away,
   coalesce(e.league,i.league) league,'list' scope,
   jsonb_build_array(jsonb_build_object('slug','bet365','odds',i.x->'odds')) books
 from listed i left join sharp.five_targets t on t.pid=i.pid
 left join sharp.events e on e.id=t.eid and e.sport='futbol' and e.status='pre'
   and e.start_ts>now() and t.kickoff>now() and t.provider_kickoff=i.ko
   and (e.home,e.away,e.league)=(t.home,t.away,t.league)
   and e.start_ts between i.ko-interval '4 minutes' and i.ko+interval '4 minutes'
 where i.copies=1 and i.x->>'status'='scheduled' and i.ko>now() and isfinite(i.ko)
   and i.league<>'' and i.home<>'' and i.away<>'' and lower(i.home)<>lower(i.away)
   and (t.pid is null or (t.listed=stamp and e.id is not null))
 union all
 select t.pid,e.id,coalesce(t.provider_kickoff,t.kickoff),e.home,e.away,e.league,'detail',
   body#>'{data,bookmakers}'
 from sharp.five_targets t join sharp.events e on e.id=t.eid
 where t.pid=expected and body#>>'{data,fixture_id}'=expected::text
   and jsonb_typeof(body#>'{data,bookmakers}')='array'
   and e.status='pre' and e.sport='futbol'
   and (e.ext_key like 'movi:%' or e.ext_key like 'pl:%' or e.ext_key like 'ol:%' or e.ext_key='five:'||t.pid)
   and (e.home,e.away,e.league)=(t.home,t.away,t.league)
   and t.listed<=stamp and t.listed>now()-interval '25 minutes' and t.kickoff>now()
   and e.start_ts between t.kickoff and t.kickoff+interval '4 minutes'
), fixtures as materialized (
 -- List snapshots own exactly one market, Bet365 FT 1X2. Detail can update
 -- that same series if present. Its absence on detail leaves the list alone.
 -- All other documented list fields are scalar line hints, never odds.
 -- A winner-only update cannot establish withdrawal of detail markets.
 select * from incoming i where i.scope='list' or i.books='[]'::jsonb or exists(
   select from jsonb_array_elements(i.books) b
   where lower(b->>'slug')<>'bet365' or
    (case when jsonb_typeof(b->'odds')='object' then (b->'odds')-'1x2' end)<>'{}'::jsonb
 )
 union all
 select i.pid,i.eid,i.ko,i.home,i.away,i.league,'list',i.books
 from incoming i where i.scope='detail' and exists(
   select from jsonb_array_elements(i.books) b
   where lower(b->>'slug')='bet365' and jsonb_typeof(b->'odds')='object' and b->'odds' ? '1x2'
 )
), active as materialized (
 -- A price is a side in a current closing object. An opening quote, a
 -- suspended market or a scalar such as closing: 1.5 cannot create a tick.
 select f.pid,f.eid,f.scope,upper(b->>'slug')||'_5D' book,
   case when m.key like '%\_second\_half' then '2H'
        when m.key like '%\_half' then '1H' else 'FT' end period,
   regexp_replace(m.key,'(_second)?_half$','') base,
   entry,entry->'closing' c,coalesce(entry#>'{closing,line}',entry->'line') raw_line
 from fixtures f cross join lateral jsonb_array_elements(f.books) b
 cross join lateral jsonb_each(case when jsonb_typeof(b->'odds')='object' then b->'odds' end) m
 cross join lateral jsonb_array_elements(case when jsonb_typeof(m.value)='array'
    then m.value else jsonb_build_array(m.value) end) entry
 where b->>'slug' ~* '^[a-z0-9][a-z0-9_-]*$' and trim(m.key)<>''
   and (f.scope='list')=(lower(b->>'slug')='bet365' and m.key='1x2')
   and jsonb_typeof(entry->'closing')='object'
   and entry->>'inplay' is null and entry->>'suspended_at' is null and b->>'suspended_at' is null
   and coalesce(entry->>'suspended','false')='false' and coalesce(b->>'suspended','false')='false'
   and coalesce(entry->>'status','open') not in ('closed','settled','suspended')
   and (entry->>'line' is null or entry#>>'{closing,line}' is null or entry->'line'=entry#>'{closing,line}')
), contracts as materialized (
 select a.pid,a.eid,a.scope,a.book,a.period,
   case base when '1x2' then '1X2' when 'asian_handicap' then 'HDP'
    when 'goal_line' then 'TOT' when 'goal_line_fixed' then 'TOT'
    when 'corner_line' then 'COR' when 'card_line' then 'CRD'
    when 'corner_asian' then 'COR_HDP' when 'card_asian' then 'CRD_HDP'
    when 'btts' then 'BTTS' else base end market,
   nullif(concat_ws(' · ',case when base='goal_line_fixed' then 'fixed' end,
      nullif(entry->>'variant',''),nullif(entry->>'unit','')),'') variant,
   nullif(concat_ws(' · ',nullif(entry->>'subject',''),'Team '||nullif(entry->>'team',''),
       'Player '||nullif(entry->>'player','')),'') subject,
   upper(side.key) selection,
   case when jsonb_typeof(raw_line)='number' then (raw_line::numeric)*
     case when side.key='away' and base in ('asian_handicap','corner_asian','card_asian') then -1 else 1 end end ln,
   case when jsonb_typeof(side.value)='number' then side.value::numeric end odds
 from active a cross join lateral jsonb_each(c) side
 -- Explicit outcomes only. Do not treat arbitrary numeric metadata as odds.
 where (side.key in ('home','away','draw','over','under','yes','no')
     or (base in ('correct_score','exact_score') and side.key ~ '^[0-9]+[-:][0-9]+$')
     or (base='double_chance' and lower(side.key) in ('1x','x2','12','home_draw','draw_away','home_away')))
   and (raw_line is null or jsonb_typeof(raw_line)='number')
   and (base not in ('1x2','btts','correct_score','exact_score','double_chance') or raw_line is null)
   and (base not in ('goal_line','goal_line_fixed','corner_line','card_line','asian_handicap','corner_asian','card_asian')
     or jsonb_typeof(raw_line)='number')
), grouped as (
 select q.pid,q.scope,jsonb_agg(jsonb_build_object(
   'book',q.book,'period',q.period,'market',q.market,'selection',q.selection,'line',q.ln,
   'subject',q.subject,'variant',q.variant,'odds',q.odds,'source_at',stamp,
   'primary_quote',l.event_id is not null)) quotes
 from contracts q left join sharp.latest l on q.variant is null and q.subject is null
   and (l.event_id,l.book,l.period,l.mtype,l.selection)=(q.eid,q.book,q.period,q.market,q.selection)
   and l.odds=q.odds and l.line is not distinct from q.ln and l.source_at=stamp and l.stage='pre'
 where q.odds>1 group by q.pid,q.scope
)
select jsonb_build_object('provider_id',f.pid::text,'scope',f.scope,'event_id',f.eid,
   'sport','futbol','home',f.home,'away',f.away,'league',f.league,'starts_at',f.ko,
   'stage','pre','observed_at',stamp,'quotes',coalesce(g.quotes,'[]'::jsonb))
from fixtures f left join grouped g using(pid,scope)
where body->>'success'='1' and stamp between now()-interval '60 seconds' and now()
$parser$;
revoke all on function sharp.five_market_events(jsonb,bigint,timestamptz) from public,anon,authenticated;

-- The paged list is not an authoritative inventory of every match. Only a
-- supplied fixture may expire one of its own scopes, including by empty quotes.
create function sharp.five_capture_markets(body jsonb, expected bigint, stamp timestamptz)
returns void language plpgsql set search_path='' as $fn$
declare batch jsonb; accepted_count int:=0;
begin
 if sharp.market_feed_enabled('5Dollar') then
  select jsonb_agg(item) into batch from sharp.five_market_events(body,expected,stamp) item;
  if batch is not null then accepted_count:=sharp.record_market_batch('5Dollar',batch); end if;
  update sharp.five_jobs set market_rows=accepted_count,market_error=null
   where done is null and sent=stamp and pid is not distinct from expected;
 end if;
exception when others then
 -- Do not lose the old ingestion on a parsing, storage or telemetry failure.
 raise warning '5Dollar supplemental markets failed (%)',sqlstate;
 begin
  update sharp.five_jobs set market_rows=null,market_error=sqlstate
   where done is null and sent=stamp and pid is not distinct from expected;
 exception when others then raise warning '5Dollar supplemental telemetry failed (%)',sqlstate;
 end;
end $fn$;
revoke all on function sharp.five_capture_markets(jsonb,bigint,timestamptz) from public,anon,authenticated;

alter function sharp.five_list(jsonb,timestamptz) rename to five_list_primary;
create function sharp.five_list(body jsonb, stamp timestamptz)
returns integer language plpgsql set search_path='' as $fn$
declare hits int;
begin
 hits:=sharp.five_list_primary(body,stamp);
 perform sharp.five_capture_markets(body,null,stamp);
 return hits;
end $fn$;
revoke all on function sharp.five_list(jsonb,timestamptz) from public,anon,authenticated;

alter function sharp.five_prices(jsonb,bigint,timestamptz) rename to five_prices_primary;
create function sharp.five_prices(body jsonb, expected bigint, stamp timestamptz)
returns integer language plpgsql set search_path='' as $fn$
declare hits int;
begin
 hits:=sharp.five_prices_primary(body,expected,stamp);
 perform sharp.five_capture_markets(body,expected,stamp);
 return hits;
end $fn$;
revoke all on function sharp.five_prices(jsonb,bigint,timestamptz) from public,anon,authenticated;
