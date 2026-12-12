-- First-half pre-match quotes and actual HT/FT combinations. Preserve FT allocation.
set local lock_timeout='1400ms';
insert into sharp.books(code,name) values ('BETMGM','BetMGM'),('BET365_5D','bet365 · 5DollarFootballAPI') on conflict do nothing;

-- Never send a trial to Telegram, even as corroboration of an existing signal.
-- Preserve the existing rules, including the live score guard.
do $patch$
declare src text; marker text:=$a$and m.mtype in ('1X2','HDP','TOT') and m.period in ('FT','1H','B365_GAME')$a$;
begin
 select pg_get_functiondef('sharp.telegram_sport_candidates(text,timestamptz)'::regprocedure) into strict src;
 if position(marker in src)=0 then raise exception 'Unexpected Telegram candidate rule'; end if;
 execute replace(src,marker,marker||$b$
    and m.book not in ('BET365_5D','BETMGM')
    and not (m.period='1H' and m.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA'))$b$);
end $patch$;

-- Both separately priced reversals must be present in one 9-outcome market.
-- Team mapping uses the fixture names, never the order of selections.
CREATE OR REPLACE FUNCTION sharp.gr_parse(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS TABLE(eid bigint, pid text, kickoff timestamp with time zone, book text, period text, mtype text, selection text, line numeric, odds numeric, seen timestamp with time zone, changed timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select e.id eid,least(e.start_ts,(ev->>'commence_time')::timestamptz) kickoff,ev->>'id' pid,e.sport,ev->'bookmakers' books,
 sharp.gr_name(g.code,ev->>'home_team') hm,sharp.gr_name(g.code,ev->>'away_team') aw
 from sharp.gr_leagues g cross join jsonb_array_elements(p_body) ev
 join sharp.events e on e.start_ts between (ev->>'commence_time')::timestamptz-interval '4 minutes' and (ev->>'commence_time')::timestamptz+case when p_code='basketball_nba' then interval '10 minutes' else interval '4 minutes' end
 where g.code=p_code and ev->>'sport_key'=p_code and ev->>'live'='false' and ev->>'is_outright'='false'
 and ev->>'id' is not null and e.sport=g.sport and e.status='pre'
 and (g.league is null or lower(e.league)=lower(g.league))
 and e.ext_key like 'movi:%'
 and e.start_ts between p_time+interval '1 second' and p_time+interval '72 hours'
 and (ev->>'commence_time')::timestamptz>p_time
 and sharp.gr_name(g.code,e.home)=sharp.gr_name(g.code,ev->>'home_team')
 and sharp.gr_name(g.code,e.away)=sharp.gr_name(g.code,ev->>'away_team')
 and e.home<>e.away
 and (p_code<>'table_tennis' or (e.start_ts=(ev->>'commence_time')::timestamptz and
       sharp.gr_name(g.code,e.home)<>sharp.gr_name(g.code,e.away)))
), one_match as (
 select *,count(*) over(partition by pid) n1,count(*) over(partition by eid) n2 from candidates
), sides as (
 select f.eid,f.pid,f.kickoff,f.sport,case when b->>'key'='pinnacle' then 'PINNACLE_PL' else upper(b->>'key') end book,
 case when m->>'period'='h1' then '1H' when sport='basket' then 'GR_GAME' else 'FT' end period,
 case m->>'key' when 'h2h' then '1X2' when 'spreads' then 'HDP' when 'totals' then 'TOT' when 'half_time_full_time' then 'HTFT' end mt,
 case m->>'key' when 'totals' then upper(o->>'name') when 'half_time_full_time' then
   case when f.hm<>f.aw and cardinality(string_to_array(o->>'name',' - '))=2 then
     case array[sharp.gr_name(p_code,split_part(o->>'name',' - ',1)),sharp.gr_name(p_code,split_part(o->>'name',' - ',2))]
       when array[f.hm,f.aw] then '1/2' when array[f.aw,f.hm] then '2/1' end end
   else upper(o->>'side') end sel,
 (o->>'point')::numeric ln,(o->>'price')::numeric us,
 coalesce(o->>'last_seen_at',m->>'last_update')::timestamptz obs,(o->>'last_change_at')::timestamptz ch
 from one_match f cross join jsonb_array_elements(f.books) b cross join jsonb_array_elements(b->'markets') m
 cross join jsonb_array_elements(m->'outcomes') o
 where f.n1=1 and f.n2=1 and m->>'team' is null and m->>'suspended_at' is null and m->>'line_type'='main'
 and (
  (m->>'period' is null and case when p_code in ('volleyball','badminton') then b->>'key' in ('pinnacle','bovada','unibet','sazka') else
   (b->>'key' in ('stoiximan','novibet','pamestoixima') or
    (sharp.extra_winner_books(p_code) and m->>'key'='h2h' and b->>'key' in ('pinnacle','bovada','unibet','sazka'))) end
   and (m->>'key'='h2h' or (m->>'key'='totals' and sport in ('futbol','basket')) or (m->>'key'='spreads' and sport='basket')))
  or (sport='futbol' and f.hm<>f.aw and b->>'key' in ('pinnacle','bovada','novibet','unibet','stoiximan','pamestoixima','sazka','betmgm')
    and ((m->>'period'='h1' and m->>'key' in ('h2h','totals','spreads'))
      or (m->>'period' is null and m->>'key'='half_time_full_time' and jsonb_array_length(m->'outcomes')=9)))
 )
), good as (
 select eid,pid,book,period,mt from sides where mt<>'HTFT' or sel is not null group by eid,pid,book,period,mt,sport
 having count(*)=case when sport='futbol' and mt='1X2' then 3 else 2 end
 and count(distinct sel)=count(*) and count(us)=count(*) and min(abs(us))>=100 and max(abs(us))<=99999
 and count(obs)=count(*) and min(obs)>=p_time-case when p_code='table_tennis' then interval '10 minutes' else interval '20 minutes' end and max(obs)<=p_time+interval '15 seconds'
 and bool_and(ch is null or ch<=obs)
 and case when mt='HTFT' then count(ln)=0 and bool_and(sel in ('1/2','2/1'))
  when mt='1X2' then count(ln)=0 and bool_and(sel in ('HOME','AWAY','DRAW'))
   and count(*) filter(where sel='DRAW')=case when sport='futbol' then 1 else 0 end
  when mt='HDP' then count(ln)=2 and sum(ln)=0 and bool_and(sel in ('HOME','AWAY'))
  when mt='TOT' then count(ln)=2 and min(ln)=max(ln) and bool_and(sel in ('OVER','UNDER')) end
)
select s.eid,s.pid,s.kickoff,s.book,s.period,s.mt,s.sel,s.ln,round(1+case when us<0 then -100/us else us/100 end,3),s.obs,coalesce(s.ch,s.obs)
from sides s join good g using(eid,pid,book,period,mt)
where s.sel is not null and s.eid is not null

$function$
;
CREATE OR REPLACE FUNCTION sharp.gr_apply(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare quotes jsonb;
begin
 if jsonb_typeof(p_body) is distinct from 'array' or p_time is null then raise exception 'Missing response';end if;
 select coalesce(jsonb_agg(to_jsonb(q)),'[]') into quotes from sharp.gr_parse(p_code,p_body,p_time) q
 where q.kickoff>now();
 insert into sharp.gr_fixtures(event_id,code,provider_id,kickoff)
 select distinct (a->>'eid')::bigint,p_code,a->>'pid',(a->>'kickoff')::timestamptz from jsonb_array_elements(quotes) a
 on conflict do nothing;
 -- Re-verify identity and cap availability at the earlier of the two start times.
 with signed as (
 select distinct (a->>'eid')::bigint eid,a->>'pid' pid,(a->>'kickoff')::timestamptz k from jsonb_array_elements(quotes) a
 )
 update sharp.gr_fixtures f set kickoff=q.k from signed q where f.code=p_code and f.provider_id=q.pid and f.event_id=q.eid and f.kickoff<>q.k;
 -- A missing contract ends continuity. Do not invent a suspension or leave a stale price active.
 delete from sharp.latest l using sharp.gr_fixtures f where f.code=p_code and f.event_id=l.event_id
 and l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') and not exists(
  select from jsonb_array_elements(quotes) q where (q->>'eid')::bigint=l.event_id and q->>'pid'=f.provider_id
  and (q->>'book',q->>'mtype',q->>'selection',q->>'period')=(l.book,l.mtype,l.selection,l.period)
 );
 with readings as materialized (
  select q.*,l.odds prior,l.source_at baseline,l.line old_line
  from jsonb_to_recordset(quotes) q(eid bigint,pid text,book text,period text,mtype text,selection text,line numeric,odds numeric,seen timestamptz,changed timestamptz)
  join sharp.gr_fixtures f on f.event_id=q.eid and f.provider_id=q.pid and f.code=p_code
  left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=(q.eid,q.book,q.period,q.mtype,q.selection)
  where q.odds>1 and (l.source_at is null or q.seen>l.source_at)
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
end $function$
;
CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 for j in select g.*,r.status_code,r.content,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req where g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  nrows:=null;reason:=null;
  quota:=coalesce(j.headers->>'x-daily-remaining',j.headers->>'x-ratelimit-remaining')::int;
  if j.status_code=200 and j.sent>now()-interval '5 minutes' then
   begin
    nrows:=sharp.gr_apply(j.code,j.content::jsonb,j.created);
   exception when others then reason:=sqlstate;end;
  else reason:=coalesce(j.status_code::text,'timeout');end if;
  update sharp.gr_jobs set done=now(),status=j.status_code,n=nrows,issue=reason,remaining=quota where req=j.req;
  update sharp.gr_leagues set last_count=nrows,retry=case when reason is not null then now()+interval '10 minutes'
    when nrows=0 then now()+case when j.code='table_tennis' then interval '20 minutes' when j.code in ('tennis','soccer_championship','soccer_germany_bundesliga2','soccer_italy_serie_b','soccer_spain_segunda_division') then interval '45 minutes' else interval '4 hours' end end where code=j.code;
 end loop;
 -- Collect outstanding HTTP responses frequently. Keep housekeeping and dispatch on the 90 s slot.
 if exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)) then return;end if;
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM')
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
    jsonb_build_object('period','all','markets','h2h,spreads,totals,half_time_full_time',
      'bookmakers','stoiximan,novibet,pamestoixima,pinnacle,bovada,unibet,sazka,betmgm')
   when provider in ('volleyball','badminton') then jsonb_build_object('markets','h2h','bookmakers','pinnacle,bovada,unibet,sazka') when sharp.extra_winner_books(provider) then
  jsonb_build_object('markets',case when provider='table_tennis' then 'h2h' else 'h2h,spreads,totals' end,
   'bookmakers','stoiximan,novibet,pamestoixima,pinnacle,bovada,unibet,sazka')
  else jsonb_build_object('markets','h2h,spreads,totals','bookmakers','stoiximan,novibet,pamestoixima') end,
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=22000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$
;
CREATE OR REPLACE FUNCTION sharp.pack_drops(lo bigint, hi bigint, include_signals boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare n int;
begin
 if not pg_try_advisory_xact_lock(6263641) then return -1;end if;
 with incoming as (
  select 'move' kind,id source_id,event_id eid,stage,coalesce(source_at,ts) stamp,
    100*(1-odds_to::float8/odds_from::float8) pct,archive_fixture_id revision
  from (select * from sharp.line_moves union all select * from sharp.cold_moves where lo=0) all_prices where id between lo and hi and stage=baseline_stage and stage in ('pre','live')
   and ts>=now()-interval '24 hours' and coalesce(source_at,ts) between now()-interval '24 hours' and now()
   and line_from is not distinct from line_to and odds_from>odds_to and odds_to>1
   and ((mtype in ('1X2','HTFT') and line_to is null) or (mtype in ('HDP','TOT','COR') and line_to is not null))
  union all
  select 'logged',id,event_id,stage,ts,100*(1-odds_to::float8/odds_from::float8),archive_fixture_id
   from sharp.signals where include_signals and stage in ('pre','live') and odds_from>odds_to and odds_to>1
    and ts between now()-(case when lo=0 then interval '24 hours' else interval '10 minutes' end) and now()
 ), ranked as (
  select i.*,max(pct) over(partition by eid,stage order by stamp desc,pct desc,source_id desc,kind desc
   rows between unbounded preceding and 1 preceding) newer from incoming i
 )
 insert into sharp.drop_frontier
 select kind,source_id,eid,stage,stamp,pct,revision from ranked i
 where (newer is null or pct>newer)
 and not exists(select from sharp.drop_frontier f where f.eid=i.eid and f.stage=i.stage and f.stamp>=i.stamp and f.pct>=i.pct)
 on conflict do nothing;
 get diagnostics n=row_count;
 delete from sharp.drop_frontier f where f.stamp<now()-interval '24 hours' or exists(
 select from sharp.drop_frontier x where x.eid=f.eid and x.stage=f.stage and x.stamp>f.stamp and x.pct>=f.pct);
 return n;
end $function$
;
