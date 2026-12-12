-- PropLine: pre-match offers for existing, uniquely matched SharpLine fixtures.
-- No account data or keys here. Only the cron owner may fetch and write offers.
create table sharp.gr_leagues(
 code text primary key check(code ~ '^[a-z0-9_]+$'), sport text not null, league text, priority numeric not null default 1,
 polled timestamptz, retry timestamptz, last_count int
);
create table sharp.gr_jobs(
 req bigint primary key,code text references sharp.gr_leagues, sent timestamptz default now(),done timestamptz, status int, remaining int, n int, issue text
);
create index gr_sent on sharp.gr_jobs(sent);
create table sharp.gr_fixtures(
 event_id bigint primary key references sharp.events(id) on delete cascade, kickoff timestamptz not null,code text references sharp.gr_leagues,provider_id text not null,
 unique(code,provider_id)
);
alter table sharp.gr_jobs enable row level security;
alter table sharp.gr_leagues enable row level security;
alter table sharp.gr_fixtures enable row level security;
revoke all on sharp.gr_jobs,sharp.gr_leagues,sharp.gr_fixtures from public,anon,authenticated;

insert into sharp.books(code,name) values('STOIXIMAN','Stoiximan'),('NOVIBET','Novibet'),('PAMESTOIXIMA','Pame Stoixima') on conflict do nothing;
-- Extra weight goes to smaller competitions, regardless of country. Tennis includes ITF.
insert into sharp.gr_leagues(code,sport,league,priority) values
 ('soccer_greek_super_league','futbol','Greece Super League 1',1),
 ('soccer_greek_super_league_2','futbol','Greece Super League 2',3),
 ('basketball_greece_basket_league','basket','Greece Basket League',1),
 ('basketball_greece_a1_women','basket','Greece A1 Women',3),
 ('basketball_greece_elite_league','basket','Greece Elite League',3),
 ('tennis','tennis',null,3),('basketball_nba','basket','NBA',1),('basketball_ncaab','basket','NCAAB',1.7),
 ('basketball_euroleague','basket','Euroleague',1.3),
 ('soccer_epl','futbol','England Premier League',1),('soccer_germany_bundesliga2','futbol','Germany Bundesliga II',3),
 ('soccer_championship','futbol','England Championship',3),('soccer_italy_serie_b','futbol','Italy Serie B',3),
 ('soccer_spain_segunda_division','futbol','Spain Segunda',3),('soccer_a_league','futbol','A-League',1.7),
 ('soccer_turkey_super_lig','futbol','Türkiye Super Lig',1),('soccer_scottish_premiership','futbol','Scotland Premiership',1.5),
 ('soccer_eredivisie','futbol','Netherlands Eredivisie',1),('soccer_belgium_pro_league','futbol','Belgium First Division A',1.5),
 ('soccer_swiss_super_league','futbol','Switzerland Super League',1.5),('soccer_primeira_liga','futbol','Portugal Primeira Liga',1),
 ('soccer_la_liga','futbol','Spain La Liga',1),('soccer_serie_a','futbol','Italy Serie A',1),
 ('soccer_bundesliga','futbol','Germany Bundesliga I',1),('soccer_ligue_1','futbol','France Ligue 1',1),
 ('soccer_uefa_champions_league','futbol','UEFA Champions League',1),
 ('soccer_uefa_europa_league','futbol','UEFA Europa League',1),
 ('soccer_uefa_conference_league','futbol','UEFA Conference League',1),
 ('table_tennis','table_tennis',null,3),
 ('soccer_england_league2','futbol','England League 2',3),
 ('soccer_netherlands_eerste_divisie','futbol','Netherlands Eerste Divisie',3),
 ('soccer_japan_j2_league','futbol','Japan J2-League',3),
 ('basketball_finland_korisliiga','basket','Finland Korisliiga',2),
 ('basketball_germany_bbl','basket','Germany Bundesliga',1.5),
 ('basketball_eurocup','basket','Eurocup',1.5),
 ('basketball_france_lnb','basket','France Ligue A',1.5),
 ('basketball_italy_lega_a','basket','Italy Lega 1',1.5),
 ('basketball_turkey_bsl','basket','Türkiye BSL',1.5),
 ('basketball_spain_acb','basket','Spain Liga ACB',1.5);

create function sharp.gr_name(code text,t text) returns text language plpgsql stable set search_path='' as $$
declare s text:=trim(regexp_replace(sharp.movi_name(t),'[^[:alnum:]]+',' ','g'));
begin
 if code in ('tennis','table_tennis') then return s;end if;
 -- Preserve age, gender and reserve indicators. These aliases apply only within a single competition.
 if code='basketball_nba' then
  return coalesce(substring(s from '(trail blazers|76ers|grizzlies|bucks|wizards|hornets|magic|cavaliers|warriors|heat|knicks|suns|timberwolves|jazz|nuggets|hawks|nets|pistons|thunder|bulls|celtics|pacers|raptors|lakers|clippers|kings|pelicans|rockets|spurs|mavericks)$'),s);
 end if;
 if code='basketball_france_lnb' then
  return case s when 'bourg en bresse' then 'bourg' when 'paris basketball' then 'paris'
   when 'boulazac basket dordogne' then 'boulazac' when 'elan chalon' then 'chalon saone'
   when 'sluc nancy basket' then 'nancy' when 'saint quentin basket ball' then 'saint quentin' else s end;
 elsif code='basketball_italy_lega_a' then
  return case s when 'aquila basket trento' then 'trento' when 'derthona basket' then 'tortona'
   when 'olimpia milano' then 'milano' when 'reggiana' then 'reggio emilia' when 'scaligera basket verona' then 'verona'
   when 'trieste 2004' then 'trieste' when 'universo treviso basket' then 'treviso' else s end;
 elsif code='basketball_turkey_bsl' then
  return case s when 'bordo bk' then 'bordo basketbol' when 'fenerbahce istanbul' then 'fenerbahce' else s end;
 elsif code='basketball_spain_acb' and s='leche rio breogan' then return 'breogan';
 end if;
 if code='basketball_greece_a1_women' then s:=regexp_replace(s,' w$',''); end if;
 s:=trim(regexp_replace(regexp_replace(s,'^(fc|vfl|cd|ud) ',''),' (fc|cf|bc)$',''));
 return case s
  when 'panetolikos' then 'panaitolikos' when 'iraklis 1908' then 'iraklis'
  when 'aris salonika' then 'aris thessaloniki' when 'paok salonika' then 'paok'
  when 'ae kifisias' then 'kifisia' when 'athens kallithea' then 'kallithea'
  when 'paok salonika b' then 'paok b' when 'pyrgos afc' then 'pas pyrgos'
  when 'olympiakos' then 'olympiacos' when 'gs iraklis' then 'iraklis'
  when 'as karditsas' then 'karditsa' when 'gs amarousiou' then 'marousi'
  when 'aek athens' then 'aek' when 'vikos falcons' then 'vikos' when 'ae doxa lefkadas' then 'doxa lefkadas'
  when 'gs sofadon' then 'sofadon' when 'gas komotinis' then 'gas komotini'
  when 'os age chalkidas' then 'age chalkida' when 'ne megaridos' then 'ne megaridas'
  when 'as anagennisi petralonon' then 'anagennisi' when 'paok thessaloniki' then 'paok'
  when 'kronos ag dimitriou' then 'kronos agiou dimitriou' when 'olympiacos piraeus' then 'olympiacos'
  when 'man utd' then 'manchester united' when 'man city' then 'manchester city'
  when 'leeds united' then 'leeds' when 'coventry city' then 'coventry'
  when 'preston north end' then 'preston' when 'stoke city' then 'stoke' when 'west bromwich' then 'west brom'
  when 'cardiff city' then 'cardiff' when 'wolves' then 'wolverhampton' when 'charlton athletic' then 'charlton'
  when 'swansea city' then 'swansea' when 'sheffield united' then 'sheff utd' when 'norwich city' then 'norwich'
  when 'virtus entella' then 'entella' when 'hellas verona' then 'verona' when 'sporting de gijon' then 'sporting gijon'
  when '1 fc heidenheim' then 'heidenheim' when 'energie cottbus' then 'cottbus'
  when 'hertha bsc' then 'hertha berlin' when 'sv darmstadt 98' then 'darmstadt'
  else s end;
end $$;

create function sharp.gr_parse(p_code text,p_body jsonb,p_time timestamptz)
returns table (eid bigint,pid text,kickoff timestamptz,book text,period text,mtype text,selection text,line numeric,odds numeric,seen timestamptz,changed timestamptz)
language sql stable set search_path='' as $$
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
), one_match as (
 select *,count(*) over(partition by pid) n1,count(*) over(partition by eid) n2 from candidates
), sides as (
 select f.eid,f.pid,f.kickoff,f.sport,upper(b->>'key') book,
 case when sport='basket' then 'GR_GAME' else 'FT' end period,
 case m->>'key' when 'h2h' then '1X2' when 'spreads' then 'HDP' when 'totals' then 'TOT' end mt,
 case when m->>'key'='totals' then upper(o->>'name') else upper(o->>'side') end sel,
 (o->>'point')::numeric ln,(o->>'price')::numeric us,
 coalesce(o->>'last_seen_at',m->>'last_update')::timestamptz obs,(o->>'last_change_at')::timestamptz ch
 from one_match f cross join jsonb_array_elements(f.books) b cross join jsonb_array_elements(b->'markets') m
 cross join jsonb_array_elements(m->'outcomes') o
 where f.n1=1 and f.n2=1 and b->>'key' in ('stoiximan','novibet','pamestoixima')
 and m->>'period' is null and m->>'team' is null and m->>'suspended_at' is null and m->>'line_type'='main'
 and (m->>'key'='h2h' or (m->>'key'='totals' and sport in ('futbol','basket')) or (m->>'key'='spreads' and sport='basket'))
), good as (
 select eid,pid,book,period,mt from sides group by eid,pid,book,period,mt,sport
 having count(*)=case when sport='futbol' and mt='1X2' then 3 else 2 end
 and count(distinct sel)=count(*) and count(us)=count(*) and min(abs(us))>=100 and max(abs(us))<=99999
 and count(obs)=count(*) and min(obs)>=p_time-interval '20 minutes' and max(obs)<=p_time+interval '15 seconds'
 and bool_and(ch is null or ch<=obs)
 and case when mt='1X2' then count(ln)=0 and bool_and(sel in ('HOME','AWAY','DRAW'))
   and count(*) filter(where sel='DRAW')=case when sport='futbol' then 1 else 0 end
  when mt='HDP' then count(ln)=2 and sum(ln)=0 and bool_and(sel in ('HOME','AWAY'))
  when mt='TOT' then count(ln)=2 and min(ln)=max(ln) and bool_and(sel in ('OVER','UNDER')) end
)
select s.eid,s.pid,s.kickoff,s.book,s.period,s.mt,s.sel,s.ln,round(1+case when us<0 then -100/us else us/100 end,3),s.obs,coalesce(s.ch,s.obs)
from sides s join good g using(eid,pid,book,period,mt)

$$;


-- Keep basketball game lines distinct from regulation-only and bet365-specific scopes.
alter table sharp.ticks drop constraint ticks_period_check,
 add constraint ticks_period_check check(period in ('FT','1H','2H','B365_GAME','GR_GAME')) not valid;

create function sharp.gr_apply(p_code text,p_body jsonb,p_time timestamptz)
returns int language plpgsql set search_path='' as $$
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
 and l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA') and not exists(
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
  insert into sharp.ticks(event_id,book,period,mtype,selection,line,odds,stage)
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
end $$;

create function sharp.gr_tick() returns void language plpgsql set search_path='' as $$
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
    when nrows=0 then now()+case when j.code in ('tennis','soccer_championship','soccer_germany_bundesliga2','soccer_italy_serie_b','soccer_spain_segunda_division') then interval '45 minutes' else interval '4 hours' end end where code=j.code;
 end loop;
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA')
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
 order by polled is null desc,(polled<now()-interval '100 minutes') desc,extract(epoch from now()-coalesce(polled,now()-interval '1 day'))*priority*
 (case when k<now()+interval '1 hour' then 5 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=jsonb_build_object('markets','h2h,spreads,totals','bookmakers','stoiximan,novibet,pamestoixima'),
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=22000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $$;
revoke all on function sharp.gr_apply(text,jsonb,timestamptz),sharp.gr_name(text,text),sharp.gr_parse(text,jsonb,timestamptz),sharp.gr_tick() from public,anon,authenticated;
select cron.schedule('sharp_gr_prices','* * * * *','select sharp.gr_tick()');
