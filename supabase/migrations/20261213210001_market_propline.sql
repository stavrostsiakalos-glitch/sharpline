-- Reuse the response already obtained by gr_tick, including incomplete markets,
-- team and player contracts, in-play games and fixtures with no board binding.
-- No dispatch, budget, bookmaker selection or existing market logic changes.
set local lock_timeout='1400ms';

alter table sharp.gr_jobs
  add column market_cursor integer,
  add column market_checked_at timestamptz,
  add column market_rows integer,
  add column market_error text;

create function sharp.gr_market_events(p_code text,p_body jsonb,p_time timestamptz)
returns setof jsonb language sql stable set search_path='' as $parser$
with raw as materialized (
 select (pos-1)::int idx,ev->>'id' pid,g.sport,g.league configured_league,
    coalesce(g.league,nullif(trim(ev->>'sport_title'),''),replace(p_code,'_',' ')) league,
    trim(ev->>'home_team') home,trim(ev->>'away_team') away,
    case ev->>'live' when 'true' then 'live' when 'false' then 'pre' end stage,
    ev->>'suspended_at' is null and coalesce(ev->>'suspended','false')='false'
      and lower(coalesce(ev->>'status','open')) not in ('suspended','closed','settled','finished','cancelled') offers_open,
    case when pg_input_is_valid(ev->>'commence_time','timestamptz')
         then (ev->>'commence_time')::timestamptz end starts,
    count(*) over (partition by ev->>'id') copies
 from sharp.gr_leagues g cross join jsonb_array_elements(p_body) with ordinality as x(ev,pos)
 where g.code=p_code and ev->>'sport_key'=p_code and ev->>'is_outright'='false'
  and jsonb_typeof(ev->'id') in ('string','number') and trim(ev->>'id')<>''
  and jsonb_typeof(ev->'home_team')='string' and jsonb_typeof(ev->'away_team')='string'
  and jsonb_typeof(ev->'bookmakers')='array'
), fixtures as materialized (
 -- The provider ID is sufficient to track a series. A board link is optional
 -- and is retained only after repeating the identity and kickoff checks.
 select r.*,e.id eid,sharp.gr_name(p_code,r.home) hm,sharp.gr_name(p_code,r.away) aw
 from raw r left join sharp.gr_fixtures f on f.code=p_code and f.provider_id=r.pid
 left join sharp.events e on e.id=f.event_id and e.sport=r.sport and e.status=r.stage
    and (r.configured_league is null or lower(e.league)=lower(r.configured_league))
    and e.start_ts between r.starts-interval '4 minutes' and r.starts+
      case when p_code='basketball_nba' then interval '10 minutes' else interval '4 minutes' end
    and (p_code<>'table_tennis' or e.start_ts=r.starts)
    and (r.stage='live' or e.start_ts>p_time)
    and sharp.gr_name(p_code,e.home)=sharp.gr_name(p_code,r.home)
    and sharp.gr_name(p_code,e.away)=sharp.gr_name(p_code,r.away)
 where r.copies=1 and r.home<>'' and r.away<>'' and lower(r.home)<>lower(r.away)
   and isfinite(r.starts) and (r.stage='live' or (r.stage='pre' and r.starts>p_time))
), parsed as (
 select f.idx,f.eid,f.stage,f.home,f.away,f.hm,f.aw,sharp.pl_book(b->>'key') book,
   case lower(m->>'period')
    when 'h1' then '1H' when 'h2' then '2H'
    else coalesce(nullif(trim(m->>'period'),''),case when f.sport='basket' then 'GR_GAME' else 'FT' end)
   end period,
   case m->>'key' when 'h2h' then '1X2' when 'spreads' then 'HDP' when 'totals' then 'TOT'
     when 'half_time_full_time' then 'HTFT' else nullif(trim(m->>'key'),'') end market,
   nullif(trim(o->>'name'),'') label,nullif(trim(o->>'side'),'') side,
   coalesce(nullif(trim(m->>'team'),''),nullif(trim(o->>'team'),'')) team,
   coalesce(nullif(trim(o->>'player_id'),''),nullif(trim(m->>'player_id'),''),
            nullif(trim(o->>'player'),''),nullif(trim(m->>'player'),''),
            case when m->>'key' not in ('h2h','totals','spreads','half_time_full_time')
              then nullif(trim(o->>'description'),'') end) player,
   -- Main and alternate are roles, not part of a line's identity. Other
   -- market variants must stay separate. Never infer turnover from liquidity.
   nullif(concat_ws(' · ',
      case when m->>'line_type' not in ('main','alternate') then nullif(trim(m->>'line_type'),'') end,
      nullif(trim(m->>'variant'),''),nullif(trim(m->>'unit'),''),
      case when m->>'key' not in ('h2h','totals','spreads','half_time_full_time')
           then nullif(trim(m->>'description'),'') end),'') variant,
   case when coalesce(o->>'point',m->>'point') is null then null
        when pg_input_is_valid(coalesce(o->>'point',m->>'point'),'numeric')
          then coalesce(o->>'point',m->>'point')::numeric else 'NaN'::numeric end ln,
   case when pg_input_is_valid(o->>'price','numeric') then (o->>'price')::numeric end us,
   case when pg_input_is_valid(coalesce(o->>'last_seen_at',m->>'last_update'),'timestamptz')
        then coalesce(o->>'last_seen_at',m->>'last_update')::timestamptz end observed,
   case when o->>'last_change_at' is null then null
        when pg_input_is_valid(o->>'last_change_at','timestamptz') then (o->>'last_change_at')::timestamptz
        else 'infinity'::timestamptz end changed
 from fixtures f
 cross join lateral jsonb_array_elements(p_body->f.idx->'bookmakers') b
 cross join lateral jsonb_array_elements(case when jsonb_typeof(b->'markets')='array' then b->'markets' end) m
 cross join lateral jsonb_array_elements(case when jsonb_typeof(m->'outcomes')='array' then m->'outcomes' end) o
 where f.offers_open and m->>'suspended_at' is null and o->>'suspended_at' is null and b->>'suspended_at' is null
   and coalesce(m->>'suspended','false')='false' and coalesce(o->>'suspended','false')='false'
   and coalesce(b->>'suspended','false')='false'
   and lower(coalesce(b->>'status','open')) not in ('suspended','closed','settled')
   and lower(coalesce(m->>'status','open')) not in ('suspended','closed','settled')
   and lower(coalesce(o->>'status','open')) not in ('suspended','closed','settled')
), contracts as materialized (
 select idx, eid, stage, book, period, market, variant, ln,
   case when team is not null or player is not null then
     concat_ws(' · ','Team '||team,'Player '||player) end subject,
   case
     when market='HTFT' and hm<>aw and cardinality(string_to_array(label,' - '))=2 then
       coalesce(
        case sharp.gr_name(p_code,split_part(label,' - ',1)) when hm then '1' when aw then '2' when 'draw' then 'X' end
        ||'/'||
        case sharp.gr_name(p_code,split_part(label,' - ',2)) when hm then '1' when aw then '2' when 'draw' then 'X' end,
        label)
     when market='TOT' then upper(coalesce(label,side))
     when market in ('1X2','HDP') then coalesce(upper(side),
        case lower(label) when lower(home) then 'HOME' when lower(away) then 'AWAY' when 'draw' then 'DRAW' else label end)
     else coalesce(label,side) end selection,
   round(1+case when us<0 then -100/us else us/100 end,3) odds,observed
 from parsed
 where book is not null and market is not null and abs(us)>=100 and abs(us)<'Infinity'::numeric
   and (ln is null or abs(ln)<'Infinity'::numeric)
   and (market not in ('TOT','HDP') or ln is not null)
   and observed between p_time-
      case when stage='live' then interval '5 minutes'
           when p_code='table_tennis' then interval '10 minutes' else interval '20 minutes' end
      and p_time+interval '15 seconds'
   and (changed is null or (isfinite(changed) and changed<observed+interval '1 second'))
), grouped as (
 -- Each individual side survives even if no complete legacy market exists.
 -- The common engine resolves duplicate/conflicting quotes per contract.
 select q.idx,jsonb_agg(jsonb_build_object(
   'book',q.book,'period',q.period,'market',q.market,'selection',q.selection,
   'line',q.ln,'subject',q.subject,'variant',q.variant,'odds',q.odds,'source_at',q.observed,
   'primary_quote',l.event_id is not null)) quotes
 from contracts q
 left join sharp.latest l on q.subject is null and q.variant is null and q.stage='pre'
   and (l.event_id,l.book,l.period,l.mtype,l.selection,l.stage)=(q.eid,q.book,q.period,q.market,q.selection,q.stage)
   and l.odds=q.odds and l.line is not distinct from q.ln and l.source_at=q.observed and l.seen_at is not null
 where q.selection is not null and q.odds>1
 group by q.idx
)
select jsonb_build_object('provider_id',f.pid,'scope',p_code,'event_id',f.eid,'sport',f.sport,
       'home',f.home,'away',f.away,'league',f.league,'starts_at',f.starts,
       'stage',f.stage,'observed_at',p_time,'quotes',coalesce(g.quotes,'[]'::jsonb))
from fixtures f left join grouped g using(idx)
$parser$;
revoke all on function sharp.gr_market_events(text,jsonb,timestamptz) from public,anon,authenticated;

-- Read a completed response in a separate transaction. No provider requests,
-- locks on the main board or changes to the primary gr_apply path. One page of
-- complete fixtures per invocation. Close missing fixtures only on the last page.
-- Workers are opt-in. The owner schedules this only after checking poll timings.
create function sharp.gr_market_tick()
returns integer language plpgsql set search_path='' as $fn$
declare j record; raw jsonb; page jsonb; ids text[]; fixture_count int; pos int; batch jsonb;
        num int:=0; amount int:=0; page_end int; seen timestamptz;
begin
 if not sharp.market_feed_enabled('PropLine') or not pg_try_advisory_xact_lock(6263694) then return 0;end if;
 select g.req,g.code,g.market_cursor,g.received,g.market_rows into j from sharp.gr_jobs g
 where g.done is not null and g.status=200 and g.issue is null and g.sent>now()-interval '5 minutes'
  and g.market_checked_at is null order by g.sent,g.req limit 1 for update skip locked;
 if not found then return 0;end if;
 begin
  select r.created,r.content::jsonb into strict seen,raw from net._http_response r
   where r.id=j.req and r.status_code=200;
  fixture_count:=jsonb_array_length(raw);
  if fixture_count is distinct from j.received or fixture_count is null then raise exception 'partial response';end if;
  pos:=coalesce(j.market_cursor,0);
  -- Reject ambiguous IDs before slicing so duplicates on two pages cannot
  -- be paired. The affected job remains visible for diagnosis.
  select case when count(*)=count(distinct ev->>'id')
    and coalesce(bool_and(coalesce(ev->>'sport_key'=j.code and trim(ev->>'id')<>'',false)),true)
    then coalesce(array_agg(ev->>'id'),'{}'::text[]) end
    into ids from jsonb_array_elements(raw) ev;
  if ids is null then raise exception 'invalid scope or duplicate provider ID';end if;
  page_end:=pos;
  while page_end<fixture_count and page_end<pos+150 and amount<2600000 loop
   amount:=amount+pg_column_size(raw->page_end);
   page_end:=page_end+1;
  end loop;
  select coalesce(jsonb_agg(raw->i order by i),'[]'::jsonb) into page
   from generate_series(pos,page_end-1) i;
  for batch in select jsonb_agg(item) from sharp.gr_market_events(j.code,page,seen)
    with ordinality as x(item,idx) group by (idx-1)/8
  loop num:=num+sharp.record_market_batch('PropLine',batch);end loop;
  if page_end=fixture_count then perform sharp.market_close_missing('PropLine',j.code,ids,seen);end if;
  update sharp.gr_jobs set market_checked_at=case when page_end=fixture_count then seen end,market_cursor=page_end,
      market_rows=coalesce(j.market_rows,0)+num,market_error=null where req=j.req;
 exception when others then
  update sharp.gr_jobs set market_checked_at=now(),market_error=sqlstate where req=j.req;
  return -1;
 end;
 return num;
end $fn$;
revoke all on function sharp.gr_market_tick() from public,anon,authenticated;
