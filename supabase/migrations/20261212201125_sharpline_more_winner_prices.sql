set local lock_timeout='1400ms';
-- Add the alternative winner books to a single existing request per competition.
-- Keep totals & handicaps on the original allowlist (settlement conventions).
create function sharp.extra_winner_books(code text) returns boolean language sql immutable set search_path='' as $$
 select code in ('table_tennis',
   'soccer_spain_segunda_division',
   'soccer_japan_j2_league',
   'soccer_championship',
   'soccer_argentina_primera',
   'soccer_germany_bundesliga2',
   'soccer_italy_serie_b',
   'soccer_liga_mx',
   'soccer_england_league2',
   'soccer_greek_super_league_2',
   'soccer_netherlands_eerste_divisie',
   'soccer_england_efl_cup')
$$;
revoke all on function sharp.extra_winner_books(text) from public,anon,authenticated;
insert into sharp.gr_leagues(code,sport,league,priority)
 values ('soccer_england_efl_cup','futbol','England EFL Cup',2) on conflict do nothing;
update sharp.gr_leagues set retry=null,polled=null where code='table_tennis' and last_count=0;

CREATE OR REPLACE FUNCTION sharp.gr_parse(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS TABLE(eid bigint, pid text, kickoff timestamp with time zone, book text, period text, mtype text, selection text, line numeric, odds numeric, seen timestamp with time zone, changed timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select e.id eid,least(e.start_ts,(ev->>'commence_time')::timestamptz) kickoff,ev->>'id' pid,e.sport,ev->'bookmakers' books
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
 case when sport='basket' then 'GR_GAME' else 'FT' end period,
 case m->>'key' when 'h2h' then '1X2' when 'spreads' then 'HDP' when 'totals' then 'TOT' end mt,
 case when m->>'key'='totals' then upper(o->>'name') else upper(o->>'side') end sel,
 (o->>'point')::numeric ln,(o->>'price')::numeric us,
 coalesce(o->>'last_seen_at',m->>'last_update')::timestamptz obs,(o->>'last_change_at')::timestamptz ch
 from one_match f cross join jsonb_array_elements(f.books) b cross join jsonb_array_elements(b->'markets') m
 cross join jsonb_array_elements(m->'outcomes') o
 where f.n1=1 and f.n2=1 and case when p_code in ('volleyball','badminton') then b->>'key' in ('pinnacle','bovada','unibet','sazka') else
  (b->>'key' in ('stoiximan','novibet','pamestoixima') or
   (sharp.extra_winner_books(p_code) and m->>'key'='h2h' and b->>'key' in ('pinnacle','bovada','unibet','sazka'))) end
 and m->>'period' is null and m->>'team' is null and m->>'suspended_at' is null and m->>'line_type'='main'
 and (m->>'key'='h2h' or (m->>'key'='totals' and sport in ('futbol','basket')) or (m->>'key'='spreads' and sport='basket'))
), good as (
 select eid,pid,book,period,mt from sides group by eid,pid,book,period,mt,sport
 having count(*)=case when sport='futbol' and mt='1X2' then 3 else 2 end
 and count(distinct sel)=count(*) and count(us)=count(*) and min(abs(us))>=100 and max(abs(us))<=99999
 and count(obs)=count(*) and min(obs)>=p_time-case when p_code='table_tennis' then interval '10 minutes' else interval '20 minutes' end and max(obs)<=p_time+interval '15 seconds'
 and bool_and(ch is null or ch<=obs)
 and case when mt='1X2' then count(ln)=0 and bool_and(sel in ('HOME','AWAY','DRAW'))
   and count(*) filter(where sel='DRAW')=case when sport='futbol' then 1 else 0 end
  when mt='HDP' then count(ln)=2 and sum(ln)=0 and bool_and(sel in ('HOME','AWAY'))
  when mt='TOT' then count(ln)=2 and min(ln)=max(ln) and bool_and(sel in ('OVER','UNDER')) end
)
select s.eid,s.pid,s.kickoff,s.book,s.period,s.mt,s.sel,s.ln,round(1+case when us<0 then -100/us else us/100 end,3),s.obs,coalesce(s.ch,s.obs)
from sides s join good g using(eid,pid,book,period,mt)

$function$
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
 and l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA')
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
 (case when k<now()+interval '1 hour' then 5 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=case when provider in ('volleyball','badminton') then jsonb_build_object('markets','h2h','bookmakers','pinnacle,bovada,unibet,sazka') when sharp.extra_winner_books(provider) then
  jsonb_build_object('markets',case when provider='table_tennis' then 'h2h' else 'h2h,spreads,totals' end,
   'bookmakers','stoiximan,novibet,pamestoixima,pinnacle,bovada,unibet,sazka')
  else jsonb_build_object('markets','h2h,spreads,totals','bookmakers','stoiximan,novibet,pamestoixima') end,
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=22000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$
;
