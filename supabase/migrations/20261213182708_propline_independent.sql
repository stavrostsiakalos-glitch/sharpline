-- PropLine fixtures are independent of coverage from other providers.
-- Existing price, freshness, continuity, retry and request-limit rules remain in force.
set local lock_timeout='1400ms';
alter table sharp.gr_jobs add column if not exists received integer,
                          add column if not exists priced integer;

CREATE OR REPLACE FUNCTION sharp.gr_parse(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS TABLE(eid bigint, pid text, kickoff timestamp with time zone, book text, period text, mtype text, selection text, line numeric, odds numeric, seen timestamp with time zone, changed timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
-- The body can be tens of MB. Keep only the JSON array offsets and identity
-- fields in the joins and defer the bookmaker expansion until identity is known.
with raw as materialized (
 select (pos-1)::int idx,ev->>'id' pid,g.sport,g.league,
        case when pg_input_is_valid(ev->>'commence_time','timestamptz')
          then (ev->>'commence_time')::timestamptz end starts,
        case when jsonb_typeof(ev->'home_team')='string' then sharp.gr_name(p_code,ev->>'home_team') end hm,
        case when jsonb_typeof(ev->'away_team')='string' then sharp.gr_name(p_code,ev->>'away_team') end aw,
        count(*) over(partition by ev->>'id') copies
 from sharp.gr_leagues g cross join jsonb_array_elements(p_body) with ordinality as x(ev,pos)
 where g.code=p_code and ev->>'sport_key'=p_code and ev->>'live'='false' and ev->>'is_outright'='false'
   and ev->>'id' ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$'
), fixtures as materialized (
 select r.*,f.event_id bound
 from raw r left join sharp.gr_fixtures f on f.code=p_code and f.provider_id=r.pid
 where r.copies=1 and r.starts>p_time and isfinite(r.starts) and r.hm<>'' and r.aw<>'' and r.hm<>r.aw
), candidates as materialized (
 select f.pid,e.id,case when e.ext_key='pl:'||p_code||':'||f.pid then f.starts else e.start_ts end start_ts,count(*) over(partition by f.pid) n1,count(*) over(partition by e.id) n2
 from fixtures f join sharp.events e
  on e.sport=f.sport and e.status='pre'
  and (f.league is null or lower(e.league)=lower(f.league))
  and ((f.bound=e.id and e.ext_key='pl:'||p_code||':'||f.pid and e.updated_at<=p_time)
   or (e.ext_key not like 'pl:%' and e.start_ts>p_time and (p_code<>'table_tennis' or e.start_ts=f.starts)
    and e.start_ts between f.starts-interval '4 minutes' and f.starts+
      case when p_code='basketball_nba' then interval '10 minutes' else interval '4 minutes' end))
 where ((f.bound=e.id and (e.ext_key='pl:'||p_code||':'||f.pid or e.ext_key like 'movi:%'
            or e.ext_key like 'ol:%' or e.ext_key like 'five:%'))
     or (f.bound is null and (e.ext_key like 'movi:%' or e.ext_key like 'ol:%' or e.ext_key like 'five:%')
         and not exists(select from sharp.gr_fixtures taken where taken.event_id=e.id)))
  and sharp.gr_name(p_code,e.home)=f.hm and sharp.gr_name(p_code,e.away)=f.aw
), one_match as (
 -- Never reassign a known provider ID after a change of identity. New ambiguous
 -- fixtures receive their own event, never the first of several possible matches.
 select c.id eid,f.pid,least(c.start_ts,f.starts) kickoff,f.sport,f.hm,f.aw,f.idx
 from fixtures f left join candidates c on c.pid=f.pid and c.n1=1 and c.n2=1
 where f.bound is null or f.bound=c.id
), sides as (
 select f.eid,f.pid,f.kickoff,f.sport,sharp.pl_book(b->>'key') book,
 case when m->>'period'='h1' then '1H' when sport='basket' then 'GR_GAME' else 'FT' end period,
 case m->>'key' when 'h2h' then '1X2' when 'spreads' then 'HDP' when 'totals' then 'TOT' when 'half_time_full_time' then 'HTFT' end mt,
 case m->>'key' when 'totals' then upper(o->>'name') when 'half_time_full_time' then
   case when f.hm<>f.aw and cardinality(string_to_array(o->>'name',' - '))=2 then
     case array[sharp.gr_name(p_code,split_part(o->>'name',' - ',1)),sharp.gr_name(p_code,split_part(o->>'name',' - ',2))]
       when array[f.hm,f.aw] then '1/2' when array[f.aw,f.hm] then '2/1' end end
   else upper(o->>'side') end sel,
 case when o->>'point' is null then null
      when pg_input_is_valid(o->>'point','numeric') then (o->>'point')::numeric else 'NaN'::numeric end ln,
 case when pg_input_is_valid(o->>'price','numeric') then (o->>'price')::numeric end us,
 case when pg_input_is_valid(coalesce(o->>'last_seen_at',m->>'last_update'),'timestamptz')
      then coalesce(o->>'last_seen_at',m->>'last_update')::timestamptz end obs,
 case when o->>'last_change_at' is null then null
      when pg_input_is_valid(o->>'last_change_at','timestamptz') then (o->>'last_change_at')::timestamptz
      else 'infinity'::timestamptz end ch
 from one_match f cross join jsonb_array_elements(case when jsonb_typeof(p_body->f.idx->'bookmakers')='array'
   then p_body->f.idx->'bookmakers' end) b cross join jsonb_array_elements(case when jsonb_typeof(b->'markets')='array' then b->'markets' end) m
 cross join jsonb_array_elements(case when jsonb_typeof(m->'outcomes')='array' then m->'outcomes' end) o
 where m->>'team' is null and m->>'suspended_at' is null and m->>'line_type'='main'
 and sharp.pl_book(b->>'key') is not null
 and (
   (m->>'period' is null and (m->>'key'='h2h' or (m->>'key' in ('totals','spreads') and sport in ('futbol','basket'))))
   or (sport='futbol' and f.hm<>f.aw and (
     (m->>'period'='h1' and m->>'key' in ('h2h','totals','spreads'))
     or (m->>'period' is null and m->>'key'='half_time_full_time' and jsonb_array_length(case when jsonb_typeof(m->'outcomes')='array' then m->'outcomes' end)=9)
   ))
 )
), good as (
 select pid,book,period,mt from sides where mt<>'HTFT' or sel is not null group by pid,book,period,mt,sport
 having count(*)=case when sport='futbol' and mt='1X2' then 3 else 2 end
 and count(distinct sel)=count(*) and count(us)=count(*) and min(abs(us))>=100 and max(us)<=99999
 -- An American -100000 is a representable 1.001. Reject prices rounding to 1.000.
 and min(us)>-200000
 and count(obs)=count(*) and min(obs)>=p_time-case when p_code='table_tennis' then interval '10 minutes' else interval '20 minutes' end and max(obs)<=p_time+interval '15 seconds'
 and bool_and(ch is null or (isfinite(ch) and ch<obs+interval '1 second'))
 and bool_and(ln is null or abs(ln)<'Infinity'::numeric)
 and case when mt='HTFT' then count(ln)=0 and bool_and(sel in ('1/2','2/1'))
  when mt='1X2' then count(ln)=0 and bool_and(sel in ('HOME','AWAY','DRAW'))
   and count(*) filter(where sel='DRAW')=case when sport='futbol' then 1 else 0 end
  when mt='HDP' then count(ln)=2 and sum(ln)=0 and bool_and(sel in ('HOME','AWAY'))
  when mt='TOT' then count(ln)=2 and min(ln)=max(ln) and bool_and(sel in ('OVER','UNDER')) end
)
select s.eid,s.pid,s.kickoff,s.book,s.period,s.mt,s.sel,s.ln,round(1+case when us<0 then -100/us else us/100 end,3),s.obs,
 -- A provider can stamp the change milliseconds after observation. Cap the
 -- change at the observation so no future timestamp can start a price path.
 least(s.ch,s.obs)
from sides s join good g using(pid,book,period,mt)
where s.sel is not null

$function$;

CREATE OR REPLACE FUNCTION sharp.gr_apply(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare quotes jsonb; newly_bound bigint[];
begin
 if jsonb_typeof(p_body) is distinct from 'array' or p_time is null or not isfinite(p_time) then raise exception 'Missing response';end if;
 -- Register every valid bookmaker code, even when no main market is open.
 insert into sharp.books(code,name)
 select code,initcap(replace(substr(code,4),'_',' ')) from (
  select distinct sharp.pl_book(b->>'key') code
  from jsonb_array_elements(p_body) ev
  cross join lateral jsonb_array_elements(case when jsonb_typeof(ev->'bookmakers')='array' then ev->'bookmakers' end) b
 ) received where left(code,3)='PL_' order by code on conflict (code) do nothing;
 select coalesce(jsonb_agg(to_jsonb(q)),'[]') into quotes from sharp.gr_parse(p_code,p_body,p_time) q
 where q.kickoff>now();
 -- Create an event only after the market validation above has succeeded.
 -- Keep unrelated fixtures, including already linked Movi fixtures, untouched.
 with priced as materialized (
   select distinct q.eid,q.pid,q.kickoff from jsonb_to_recordset(quotes) q(eid bigint,pid text,kickoff timestamptz)
 ), created as (
   insert into sharp.events(ext_key,sport,league,home,away,start_ts,status,updated_at)
   select 'pl:'||p_code||':'||q.pid,g.sport,
       coalesce(g.league,nullif(trim(ev->>'sport_title'),''),replace(p_code,'_',' ')),
       trim(ev->>'home_team'),trim(ev->>'away_team'),q.kickoff,'pre',p_time
   from jsonb_array_elements(p_body) ev join priced q on q.pid=ev->>'id' and q.eid is null
   join sharp.gr_leagues g on g.code=p_code
   where ev->>'sport_key'=p_code and ev->>'live'='false' and ev->>'is_outright'='false'
   on conflict(ext_key) do nothing returning id,ext_key,start_ts
 ), bound as (
   insert into sharp.gr_fixtures(event_id,code,provider_id,kickoff)
   select eid,p_code,pid,kickoff from priced where eid is not null
   union all
   select c.id,p_code,q.pid,c.start_ts from created c join priced q on c.ext_key='pl:'||p_code||':'||q.pid
   on conflict do nothing returning event_id
 )
 select coalesce(array_agg(event_id),'{}') into newly_bound from bound;
 -- Re-verify identity and cap availability at the earlier of the two start times.
 -- An independent fixture can be postponed. Invalidate its pre-match PL
 -- baseline before moving it, leaving other providers and history untouched.
 delete from sharp.latest l using sharp.events e,sharp.gr_fixtures f,
   (select distinct eid,pid,kickoff from jsonb_to_recordset(quotes) q(eid bigint,pid text,kickoff timestamptz)) q
 where e.id=q.eid and e.ext_key='pl:'||p_code||':'||q.pid and e.start_ts<>q.kickoff
   and f.event_id=e.id and f.code=p_code and f.provider_id=q.pid and l.event_id=e.id
   and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'));
 with signed as (
  select distinct q.eid,q.pid,q.kickoff from jsonb_to_recordset(quotes) q(eid bigint,pid text,kickoff timestamptz)
 )
 update sharp.gr_fixtures f set kickoff=q.kickoff from signed q
 where f.code=p_code and f.provider_id=q.pid and f.event_id=q.eid and f.kickoff<>q.kickoff;
 update sharp.events e set updated_at=p_time,start_ts=f.kickoff
 from sharp.gr_fixtures f
 where f.code=p_code and f.event_id=e.id and e.ext_key='pl:'||p_code||':'||f.provider_id
 and e.status='pre' and e.updated_at<=p_time
 and f.provider_id in (select pid from jsonb_to_recordset(quotes) q(pid text));
 -- A new binding always starts a baseline, even if a stale unrelated
 -- PropLine quote already exists on the destination event.
 delete from sharp.latest l where l.event_id=any(newly_bound)
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'));
 -- Keep NOT EXISTS as a top-level condition for a set-based anti-join on large boards.
 -- A missing contract ends continuity. Do not invent a suspension or leave a stale price active.
 with incoming as materialized (
  select * from jsonb_to_recordset(quotes) q(eid bigint,pid text,book text,mtype text,selection text,period text)
 )
 delete from sharp.latest l using sharp.gr_fixtures f where f.code=p_code and f.event_id=l.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
 and (l.seen_at is null or l.seen_at<=p_time) and not exists(
  select from incoming q where q.pid=f.provider_id and q.eid=l.event_id
  and (q.book,q.mtype,q.selection,q.period)=(l.book,l.mtype,l.selection,l.period)
 );
 with readings as materialized (
  select f.event_id eid,q.book,q.period,q.mtype,q.selection,q.line,q.odds,q.seen,q.changed,l.odds prior,l.source_at baseline,l.line old_line
  from jsonb_to_recordset(quotes) q(eid bigint,pid text,book text,period text,mtype text,selection text,line numeric,odds numeric,seen timestamptz,changed timestamptz)
  join sharp.gr_fixtures f on f.provider_id=q.pid and f.code=p_code
   and (f.event_id=q.eid or (q.eid is null and f.event_id=any(newly_bound)))
  left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=(f.event_id,q.book,q.period,q.mtype,q.selection)
  where q.odds>1 and (l.source_at is null or q.seen>l.source_at) and (l.seen_at is null or l.seen_at<=p_time)
  and (l.odds is null or l.line is distinct from q.line or q.changed>l.quote_at or (q.changed=l.quote_at and q.odds=l.odds))
 ), ticks as (
  insert into sharp.tick_samples(event_id,book,period,mtype,selection,line,odds,stage)
  select eid,book,period,mtype,selection,line,odds,'pre' from readings
  where prior is distinct from odds or line is distinct from old_line
 ), moves as (
  insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,pct,stage,baseline_stage,baseline_at,source_at,quote_at,observed_at)
  select eid,book,period,mtype,selection,old_line,line,prior,odds,round(100*(odds-prior)/prior,2),
   'pre','pre',baseline,case when old_line is distinct from line then seen else changed end,changed,seen
  from readings where prior>1 and baseline>=seen-interval '60 minutes'
   and (old_line is distinct from line or (prior<>odds and changed>baseline))
  returning event_id
 ), touched as (
  update sharp.events set last_move_ts=now() where id in(select event_id from moves)
 )
 insert into sharp.latest(event_id,book,period,mtype,selection,line,odds,stage,seen_at,source_at,quote_at)
 select eid,book,period,mtype,selection,line,odds,'pre',p_time,seen,changed from readings
 on conflict(event_id,book,period,mtype,selection) do update set odds=excluded.odds,line=excluded.line,
 ts=case when sharp.latest.odds<>excluded.odds or sharp.latest.line is distinct from excluded.line then now() else sharp.latest.ts end,
 seen_at=excluded.seen_at,source_at=excluded.source_at,quote_at=excluded.quote_at,stage='pre';
 return jsonb_array_length(quotes);
end $function$;

CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text; payload jsonb; received_count int; priced_count int;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 for j in select g.*,r.status_code,r.content,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req where g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  nrows:=null;reason:=null;received_count:=null;priced_count:=null;
  quota:=coalesce(j.headers->>'x-daily-remaining',j.headers->>'x-ratelimit-remaining')::int;
  if j.status_code=200 and j.sent>now()-interval '5 minutes' then
   begin
    payload:=j.content::jsonb;
    received_count:=jsonb_array_length(payload);
    nrows:=sharp.gr_apply(j.code,payload,j.created);
    payload:=null;
    select count(*) into priced_count from sharp.gr_fixtures f
     where f.code=j.code and f.kickoff>now() and exists(
       select from sharp.latest l where l.event_id=f.event_id and l.seen_at=j.created
        and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
     );
   exception when others then reason:=sqlstate;nrows:=null;priced_count:=null;payload:=null;end;
  else reason:=coalesce(j.status_code::text,'timeout');end if;
  update sharp.gr_jobs set done=now(),status=j.status_code,n=nrows,issue=reason,remaining=quota,
    received=received_count,priced=priced_count where req=j.req;
  update sharp.gr_leagues set last_count=nrows,retry=case when reason is not null then now()+interval '10 minutes'
    when nrows=0 then now()+case when j.code='table_tennis' then interval '20 minutes' when j.code in ('tennis','soccer_championship','soccer_germany_bundesliga2','soccer_italy_serie_b','soccer_spain_segunda_division') then interval '45 minutes' else interval '4 hours' end end where code=j.code;
 end loop;
 -- Collect outstanding HTTP responses frequently. Keep housekeeping and dispatch on the 90 s slot.
 if exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)) then return;end if;
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
 and (f.kickoff<=now() or e.status<>'pre' or e.start_ts<=now() or l.source_at<now()-interval '60 minutes');
 delete from sharp.gr_jobs where sent<since-interval '7 days';
 if exists(select from sharp.gr_jobs where (sent>=to_timestamp(slot*90) or done is null)
  or (sent>=since and remaining<=5) or (status in (401,403) and sent>now()-interval '1 hour') or (status=429 and sent>now()-interval '15 minutes'))
  or (select count(*) from sharp.gr_jobs where sent>=since)>=960 then return;end if;
 -- Rotate one league per slot. Prefer small leagues, the final hour and recently moving fixtures.
 with upcoming as (
  select g.code,g.polled,g.priority,min(e.start_ts) k,max(e.last_move_ts) recent
  from sharp.gr_leagues g join sharp.events e on e.sport=g.sport and (g.league is null or lower(e.league)=lower(g.league))
  where e.ext_key like 'movi:%' and e.status='pre' and e.start_ts between now()+interval '1 minute' and now()+interval '72 hours'
   and (g.retry is null or g.retry<=now()) and (g.polled is null or g.polled<=now()-interval '3 minutes')
  group by g.code
 )
 select code into provider from upcoming
 order by (code='table_tennis' and (polled is null or polled<=now()-interval '6 minutes')) desc,
 polled is null desc,(polled<now()-interval '100 minutes') desc,extract(epoch from now()-coalesce(polled,now()-interval '1 day'))*priority*
 (case when k<now()+interval '1 hour' then 7 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=case when left(provider,7)='soccer_' then
    jsonb_build_object('period','all','markets','h2h,spreads,totals,half_time_full_time','bookmakers','all')
   else jsonb_build_object('markets',case when provider in ('table_tennis','volleyball','badminton') then 'h2h'
    else 'h2h,spreads,totals' end,'bookmakers','all') end,
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=40000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$;
