-- Run against an isolated pg_temp schema after substituting the parser/consumer definitions.
begin;
set local statement_timeout='10s';
create temp table books(code text primary key,name text);
create temp table gr_leagues(code text,league text,sport text);
create temp table events(id bigint primary key,home text,away text,league text,start_ts timestamptz,
  ext_key text,sport text,status text,last_move_ts timestamptz);
create temp table gr_fixtures(event_id bigint primary key,code text,provider_id text,kickoff timestamptz);
create temp table latest(event_id bigint,book text,period text,mtype text,selection text,line numeric,odds numeric,
  stage text,ts timestamptz default now(),seen_at timestamptz,source_at timestamptz,quote_at timestamptz,
  primary key(event_id,book,period,mtype,selection));
create temp table tick_samples(event_id bigint,book text,period text,mtype text,selection text,line numeric,odds numeric,stage text);
create temp table line_moves(event_id bigint,book text references books,period text,mtype text,selection text,
  line_from numeric,line_to numeric,odds_from numeric,odds_to numeric,pct numeric,stage text,baseline_stage text,
  baseline_at timestamptz,source_at timestamptz,quote_at timestamptz,observed_at timestamptz);
create function pg_temp.gr_name(text,text) returns text language sql immutable as $$select lower($2)$$;
/*PARSER*/
insert into pg_temp.gr_leagues values ('soccer_test','Test','futbol');
insert into pg_temp.events values(1,'A','B','Test',now()+interval '2 hours','movi:1','futbol','pre',null);
insert into pg_temp.books values ('PINNACLE_PL','Pinnacle'), ('STOIXIMAN','Stoiximan');
insert into pg_temp.latest(event_id,book,period,mtype,selection,odds) values(1,'BET365_MOVI','FT','1X2','HOME',2);
do $test$
declare body jsonb; books_json jsonb; n int; stamp timestamptz;
begin
 for i in 1..3 loop
  stamp:=now()-interval '3 minutes'+i*interval '1 minute';
  select jsonb_agg(jsonb_build_object('key',k,'markets',jsonb_build_array(
    jsonb_build_object('key','h2h','line_type','main','last_update',stamp,'outcomes',jsonb_build_array(
      jsonb_build_object('side','home','price',case when k='broken' then 'x' when k='local_1' and i=2 then '-150' else '+140' end),
      jsonb_build_object('side','away','price',200),jsonb_build_object('side','draw','price',220))))))
  into books_json from unnest(array['pinnacle','stoiximan','local_1','bet365','broken','<script>']) k
  where i<3 or k<>'local_1';
  body:=jsonb_build_array(jsonb_build_object('home_team','A','away_team','B','sport_key','soccer_test','id','abc',
    'live',false,'is_outright',false,'commence_time',now()+interval '2 hours','bookmakers',books_json));
  n:=pg_temp.gr_apply('soccer_test',body,stamp);
  if n<>(case when i=3 then 9 else 12 end) then raise exception 'incorrect quote count %',n; end if;
 end loop;
 if (select count(*) from pg_temp.line_moves)<>1 or
    not exists(select from pg_temp.line_moves where book='PL_LOCAL_1' and pct<0) or
    exists(select from pg_temp.latest where book='PL_LOCAL_1') or
    (select count(*) from pg_temp.latest)<>10 or
    not exists(select from pg_temp.latest where book='BET365_MOVI') or
    not exists(select from pg_temp.latest where book='PL_BET365') or
    exists(select from pg_temp.books where code like '%<%') then raise exception 'continuity or isolation failed'; end if;
end $test$;
select true tested;
rollback;
