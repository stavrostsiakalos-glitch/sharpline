-- Preserve the identifiers already used by saved filters and historical data.
-- Namespace other providers so, for example, bet365 via PropLine never overwrites MoviOdds.
create or replace function sharp.pl_book(k text) returns text
language sql immutable strict parallel safe set search_path='' as $$
 select case when k ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then
   case when upper(k)='PINNACLE' then 'PINNACLE_PL'
    when upper(k) in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','BOVADA','UNIBET','SAZKA','BETMGM') then upper(k)
    else 'PL_'||upper(k) end end
$$;
revoke all on function sharp.pl_book(text) from public,anon,authenticated;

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
 from one_match f cross join jsonb_array_elements(case when jsonb_typeof(f.books)='array' then f.books end) b cross join jsonb_array_elements(case when jsonb_typeof(b->'markets')='array' then b->'markets' end) m
 cross join jsonb_array_elements(case when jsonb_typeof(m->'outcomes')='array' then m->'outcomes' end) o
 where f.n1=1 and f.n2=1 and m->>'team' is null and m->>'suspended_at' is null and m->>'line_type'='main'
 and sharp.pl_book(b->>'key') is not null
 and (
   (m->>'period' is null and (m->>'key'='h2h' or (m->>'key' in ('totals','spreads') and sport in ('futbol','basket'))))
   or (sport='futbol' and f.hm<>f.aw and (
     (m->>'period'='h1' and m->>'key' in ('h2h','totals','spreads'))
     or (m->>'period' is null and m->>'key'='half_time_full_time' and jsonb_array_length(case when jsonb_typeof(m->'outcomes')='array' then m->'outcomes' end)=9)
   ))
 )
), good as (
 select eid,pid,book,period,mt from sides where mt<>'HTFT' or sel is not null group by eid,pid,book,period,mt,sport
 having count(*)=case when sport='futbol' and mt='1X2' then 3 else 2 end
 and count(distinct sel)=count(*) and count(us)=count(*) and min(abs(us))>=100 and max(abs(us))<=99999
 and count(obs)=count(*) and min(obs)>=p_time-case when p_code='table_tennis' then interval '10 minutes' else interval '20 minutes' end and max(obs)<=p_time+interval '15 seconds'
 and bool_and(ch is null or (isfinite(ch) and ch<=obs))
 and bool_and(ln is null or abs(ln)<'Infinity'::numeric)
 and case when mt='HTFT' then count(ln)=0 and bool_and(sel in ('1/2','2/1'))
  when mt='1X2' then count(ln)=0 and bool_and(sel in ('HOME','AWAY','DRAW'))
   and count(*) filter(where sel='DRAW')=case when sport='futbol' then 1 else 0 end
  when mt='HDP' then count(ln)=2 and sum(ln)=0 and bool_and(sel in ('HOME','AWAY'))
  when mt='TOT' then count(ln)=2 and min(ln)=max(ln) and bool_and(sel in ('OVER','UNDER')) end
)
select s.eid,s.pid,s.kickoff,s.book,s.period,s.mt,s.sel,s.ln,round(1+case when us<0 then -100/us else us/100 end,3),s.obs,coalesce(s.ch,s.obs)
from sides s join good g using(eid,pid,book,period,mt)
where s.sel is not null and s.eid is not null

$function$;

CREATE OR REPLACE FUNCTION sharp.gr_apply(p_code text, p_body jsonb, p_time timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare quotes jsonb;
begin
 if jsonb_typeof(p_body) is distinct from 'array' or p_time is null then raise exception 'Missing response';end if;
 -- Register even books on unmatched fixtures. Never turn those into prices or moves.
 insert into sharp.books(code,name)
 select code,initcap(replace(substr(code,4),'_',' ')) from (
  select distinct sharp.pl_book(b->>'key') code
  from jsonb_array_elements(p_body) ev
  cross join lateral jsonb_array_elements(case when jsonb_typeof(ev->'bookmakers')='array' then ev->'bookmakers' end) b
 ) received where left(code,3)='PL_' order by code on conflict (code) do nothing;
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
 with incoming as materialized (
  select * from jsonb_to_recordset(quotes) q(eid bigint,pid text,book text,mtype text,selection text,period text)
 )
 delete from sharp.latest l using sharp.gr_fixtures f where f.code=p_code and f.event_id=l.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM')) and not exists(
  select from incoming q where q.eid=l.event_id and q.pid=f.provider_id
  and (q.book,q.mtype,q.selection,q.period)=(l.book,l.mtype,l.selection,l.period)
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
end $function$;

-- Leave the existing scheduler, credentials, retry loop, 90s slots and 960/day cap in place.
do $patch$
declare src text:=pg_get_functiondef('sharp.gr_tick()'::regprocedure);
  old_params text:=$old$params:=case when left(provider,7)='soccer_' then
    jsonb_build_object('period','all','markets','h2h,spreads,totals,half_time_full_time',
      'bookmakers','stoiximan,novibet,pamestoixima,pinnacle,bovada,unibet,sazka,betmgm')
   when provider in ('volleyball','badminton') then jsonb_build_object('markets','h2h','bookmakers','pinnacle,bovada,unibet,sazka') when sharp.extra_winner_books(provider) then
  jsonb_build_object('markets',case when provider='table_tennis' then 'h2h' else 'h2h,spreads,totals' end,
   'bookmakers','stoiximan,novibet,pamestoixima,pinnacle,bovada,unibet,sazka')
  else jsonb_build_object('markets','h2h,spreads,totals','bookmakers','stoiximan,novibet,pamestoixima') end$old$;
  old_books text:=$old$l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM')$old$;
begin
 if position(old_params in src)=0 or position(old_books in src)=0 then
    raise exception 'Unexpected gr_tick definition'; end if;
 src:=replace(src,old_params,$new$params:=case when left(provider,7)='soccer_' then
    jsonb_build_object('period','all','markets','h2h,spreads,totals,half_time_full_time','bookmakers','all')
   else jsonb_build_object('markets',case when provider in ('table_tennis','volleyball','badminton') then 'h2h'
    else 'h2h,spreads,totals' end,'bookmakers','all') end$new$);
 src:=replace(src,old_books,$new$(left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))$new$);
 execute replace(src,'timeout_milliseconds:=22000','timeout_milliseconds:=40000');
end $patch$;
