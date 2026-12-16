// Only run on an empty, disposable PostgreSQL cluster.
// node tests/prematch-capture.mjs | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../supabase/migrations/20261216103429_sharpline_prematch_analytics.sql',import.meta.url),'utf8');
const base=readFileSync(new URL('../supabase/migrations/20261212050542_sharpline_private_statistics.sql',import.meta.url),'utf8');
const tables=base.slice(base.indexOf('create table sharp.stats_keys'),base.indexOf('create function sharp.stats_capture'));
console.log(`
begin;
create schema sharp;
create schema extensions;
create role anon;
create role authenticated;
create function extensions.digest(text,text) returns bytea language sql as $$select convert_to($1,'UTF8')$$;
${tables}
alter table sharp.stats_picks add column pace jsonb;
insert into sharp.stats_keys(digest) values (extensions.digest('test-only','sha256'));
create table sharp.events(id bigint primary key,sport text,league text,home text,away text,start_ts timestamptz);
create table sharp.movi_bindings(event_id bigint unique,provider_id text primary key,sport text,home text,away text);
create table sharp.board_fixture_history(id bigint primary key,event_id bigint,ext_key text,sport text,league text,
 home text,away text,start_ts timestamptz,status text,legacy boolean,ts timestamptz);
create table sharp.signals(id bigint primary key,event_id bigint,archive_fixture_id bigint,
 ts timestamptz,baseline_at timestamptz,book text,period text,mtype text,selection text,line numeric,
 odds_from numeric,odds_to numeric,stage text);
create table sharp.ticks(event_id bigint,ts timestamptz,book text,period text,mtype text,selection text,
 line numeric,odds numeric,stage text);
create table sharp.latest(event_id bigint,book text,period text,mtype text,selection text,line numeric,
 odds numeric,stage text,seen_at timestamptz,source_at timestamptz);
create table sharp.line_moves(id bigint,event_id bigint,ts timestamptz,stage text,baseline_stage text,
 book text,period text,mtype text,selection text,line_from numeric,line_to numeric,odds_from numeric,odds_to numeric,observed_at timestamptz,source_at timestamptz);
create function sharp.stats_pace(bigint) returns jsonb language sql as $$
 select jsonb_build_object('kind','sudden','steps',1,'seconds',45) where $1=1$$;
insert into sharp.events select n,'futbol','Cup','H'||n,'A'||n,now()+interval '10 minutes'
 from generate_series(1,13) n;
update sharp.events set start_ts=now()-interval '10 minutes' where id=2;
update sharp.events set start_ts=now()-interval '40 minutes' where id=3;
insert into sharp.board_fixture_history
 select id,id,'is:'||id,sport,league,home,away,start_ts,case when id=5 then 'live' else 'pre' end,id=6 from sharp.events;
update sharp.events set start_ts=now()+interval '2 hours' where id=7;
insert into sharp.events select id+100,sport,league,home,away,start_ts from sharp.events where id in (8,9,10);
insert into sharp.events select 209,sport,league,home,away,start_ts from sharp.events where id=9;
update sharp.events set league='Other Cup' where id=110;
insert into sharp.movi_bindings select id,'provider'||id,sport,home,away from sharp.events where id in (1,2,7,108,109,209,110);
insert into sharp.stats_picks(k,eid,sport,league,home,away,kickoff,provider,book,price,fall,sent,result)
 select jsonb_build_array(id,'pre','FT','1X2','DRAW',null)::text,id,sport,league,home,away,start_ts,
 'provider'||id,'old',2,14,now()-interval '1 day','{"score":"2-0"}' from sharp.events where id=2;
insert into sharp.signals
 select n,n,n,now()-interval '30 minutes',now()-interval '31 minutes','new','FT','1X2','HOME',null,2.50,2.20,
   case when n=4 then 'live' else 'pre' end from generate_series(1,13) n;
update sharp.signals set archive_fixture_id=1 where id=11;
update sharp.signals set ts=now()-interval '25 hours',baseline_at=now()-interval '26 hours' where id=12;
update sharp.signals set baseline_at=ts where id=13;
insert into sharp.signals
 select n,1,1,now()-case when n=15 then interval '12 minutes' else interval '30 minutes' end,
  now()-interval '31 minutes','B'||n,'FT',case when n in (16,17) then 'HDP' else '1X2' end,
  case when n in (16,17) then 'AWAY' else 'HOME' end,case when n=16 then 0.250 else null end,
  2.5,case when n=15 then 1.10 else 1.98 end,'pre'
 from generate_series(14,17) n;
insert into sharp.signals
 select 18,2,2,ts,baseline_at,'B18','FT','1X2','DRAW',null,3,1.9,'pre' from sharp.signals where id=2;
insert into sharp.line_moves
 select 1,event_id,ts,stage,stage,book,period,mtype,selection,line,line,odds_from,odds_to from sharp.signals where id=14;
insert into sharp.ticks select event_id,ts,book,period,mtype,selection,line,odds_to,stage from sharp.signals;
-- Both a newer quote after kickoff and pre-match quotes on a different contract are irrelevant.
insert into sharp.latest values
 (2,'new','FT','1X2','HOME',null,1.3,'live',now()-interval '9 minutes',null),
 (2,'other','FT','1X2','HOME',null,1.4,'pre',now()-interval '11 minutes',null),
 (2,'new','1H','1X2','HOME',null,1.5,'pre',now()-interval '11 minutes',null),
 (2,'new','FT','1X2','AWAY',null,1.6,'pre',now()-interval '11 minutes',null);
insert into sharp.line_moves
 select n,2,now()-n*interval '1 minute','pre','pre','new','FT','1X2','HOME',null,null,2.2,1.8+n/100.0,
  now()-n*interval '1 minute'-interval '5 seconds' from generate_series(10,15) n;
-- No Telegram, HTTP, cron, or generic score sources exist in this database.
${migration}
select sharp.stats_capture();
do $$
declare report jsonb;
begin
 if (select count(*) from sharp.stats_picks)<>8 then raise exception 'unexpected capture count'; end if;
 if (select array_agg(board_signal_id order by board_signal_id) from sharp.stats_picks where board_signal_id is not null)
     is distinct from array[2,7,8,9,10,14,16]::bigint[] then raise exception 'wrong cohort'; end if;
 if not exists(select from sharp.stats_picks where board_signal_id=14 and price=1.98 and book='B14'
   and pace->>'kind'='sudden' and fall=20.8) then raise exception 'first time, tie break, or pace'; end if;
 if not exists(select from sharp.stats_picks where board_signal_id=16 and k='[1, "pre", "FT", "HDP", "AWAY", -0.25]'
    and pace is null) then raise exception 'line direction or unrelated pace'; end if;
 if (select count(*) from sharp.stats_picks where eid=2 and result->>'score'='2-0')<>2
    or not exists(select from sharp.stats_picks where board_signal_id is null and price=2 and book='old')
    then raise exception 'exact result reuse and immutable archive'; end if;
 if exists(select from sharp.stats_picks where eid in (7,9,10) and provider is not null)
   or not exists(select from sharp.stats_picks where eid=8 and provider='provider108')
   then raise exception 'rescheduled, ambiguous or different competition'; end if;
 if has_function_privilege('anon','sharp.stats_capture()','EXECUTE')
   or has_table_privilege('anon','sharp.stats_picks','SELECT')
   or not has_function_privilege('authenticated','sharp.stats_read(text,int)','EXECUTE') then raise exception 'permissions'; end if;
 begin
   perform sharp.stats_read('incorrect',7);
   raise exception 'owner guard missing';
 exception when raise_exception then if sqlerrm<>'locked' then raise; end if;
 end;
 report:=sharp.stats_read('test-only',7);
 if not (report->'rows' @> '[{"origin":"board","lead":40,"b":"B14","linked":true},{"origin":"legacy","b":"old"},{"linked":false}]')
    then raise exception 'report metadata'; end if;
end $$;
-- A re-run catches a late binding and an adjacent-minute pre-match signal.
insert into sharp.movi_bindings select id,'provider10',sport,home,away from sharp.events where id=10;
insert into sharp.signals
 select 19,2,2,now()-interval '10 minutes 1 second',now()-interval '11 minutes','late','1H','1X2','AWAY',null,3,2,'pre';
insert into sharp.ticks select event_id,ts,book,period,mtype,selection,line,odds_to,stage from sharp.signals where id=19;
select sharp.stats_capture();
do $$begin
 if not exists(select from sharp.stats_picks where eid=10 and provider='provider10') then raise exception 'late binding'; end if;
 if not (sharp.stats_read('test-only',7)->'rows' @> '[{"lead":0,"b":"late","origin":"board"}]') then raise exception 'sub-minute signal'; end if;
end $$;
do $$
declare report jsonb; page jsonb; items jsonb:='[]'; stamp timestamptz;
begin
 report:=sharp.stats_read('test-only',7);
 if not exists(select from jsonb_array_elements(report->'rows') x where x->>'b'='new' and x->>'h'='H2'
   and (x->>'close')::numeric=1.91 and (x->>'closeAt')::timestamptz=now()-interval '11 minutes 5 seconds'
   and (x->>'sentAt')::timestamptz=now()-interval '30 minutes' and (x->>'kickoffAt')::timestamptz=now()-interval '10 minutes'
   and x->>'gradedAt' is not null) then raise exception 'close or timestamp metadata'; end if;
 if exists(select from sharp.stats_picks where board_signal_id is null and graded_at is not null)
    then raise exception 'unverifiable archive grade'; end if;
 if has_function_privilege('anon','sharp.stats_report(text,int,int,timestamptz,text,timestamptz,boolean)','EXECUTE') or
   not has_function_privilege('anon','sharp.stats_page(text,int,int,timestamptz,text)','EXECUTE')
    then raise exception 'private pagination'; end if;
 begin
   perform sharp.stats_page('incorrect',7,3,null,null);
   raise exception 'owner guard missing';
 exception when raise_exception then if sqlerrm<>'locked' then raise; end if;
 end;
 for j in 1..8 loop
   page:=sharp.stats_page('test-only',7,2,(page#>>'{next,sent}')::timestamptz,page#>>'{next,k}');
   if jsonb_array_length(page->'rows')>2 then raise exception 'oversized page'; end if;
   items:=items||(page->'rows');
   exit when page->>'next' is null;
 end loop;
 if items is distinct from report->'rows' then raise exception 'missing or duplicated keyset page'; end if;
 if jsonb_array_length(sharp.stats_sync('test-only',null,null,null,true)->'rows')<>2 then
  raise exception 'only known board results on background load'; end if;
 if jsonb_array_length(sharp.stats_sync('test-only',null,null,now()+interval '10 minutes',false)->'rows')<>0 then
  raise exception 'incremental cutoff'; end if;
 begin
  perform sharp.stats_sync('wrong',null,null,null,true);
  raise exception 'unguarded sync';
 exception when raise_exception then if sqlerrm<>'locked' then raise; end if;
 end;
 select graded_at into stamp from sharp.stats_picks where board_signal_id=2;
 update sharp.stats_picks set result=result where board_signal_id=2;
 if (select graded_at from sharp.stats_picks where board_signal_id=2) is distinct from stamp
   then raise exception 'repeated result touched grade'; end if;
 update sharp.stats_picks set result='{"score":"2-1"}' where board_signal_id=2;
 if (select graded_at from sharp.stats_picks where board_signal_id=2)<=stamp
   then raise exception 'result correction did not reset grade'; end if;
end $$;

-- Selection-relative normalization must not flip the sign of a raw comparison.
-- A stale, reversed or shifted price, or one received after kickoff, is never a close.
insert into sharp.events select n,'futbol','Cup','H'||n,'A'||n,now()-interval '4 minutes'
 from generate_series(20,29) n;
insert into sharp.board_fixture_history
 select id,id,'is:'||id,sport,league,home,away,start_ts,'pre',false,now()-interval '45 minutes' from sharp.events where id between 20 and 29;
insert into sharp.signals
 select n,n,n,now()-interval '16 minutes',now()-interval '20 minutes','CROWN','FT','HDP','AWAY',0.25,2.2,1.8,'pre'
 from generate_series(20,29) n;
insert into sharp.ticks select event_id,ts,book,period,mtype,selection,line,odds_to,case when id=27 then 'live' else 'pre' end
 from sharp.signals where id between 20 and 28;
insert into sharp.latest select n,'CROWN','FT','HDP','AWAY',case when n=21 then -0.25 else 0.25 end,1.8,
 case when n=22 then 'live' else 'pre' end,
 now()-case when n=23 then interval '4 minutes' else interval '5 minutes' end,
 now()-case when n=24 then interval '15 minutes' when n=25 then interval '4 minutes' else interval '6 minutes' end
 from generate_series(20,29) n;
insert into sharp.line_moves select 21,21,now()-interval '7 minutes','pre','pre','CROWN','FT','HDP','AWAY',0.25,0.25,1.8,1.7;
insert into sharp.board_fixture_history values(126,26,'is:26','futbol','Cup','H26','A26',now()-interval '4 minutes','live',false,now()-interval '7 minutes');
update sharp.events set start_ts=now()-interval '15 minutes' where id=28;
drop function sharp.stats_pace(bigint);
select sharp.stats_capture();
do $$begin
 if exists(select from sharp.stats_picks where board_signal_id in (27,29)) then raise exception 'missing or live proof'; end if;
 if (select count(*) from sharp.stats_picks where eid between 20 and 29)<>8 then raise exception 'unverified proof'; end if;
 if (select array_agg(board_signal_id) from sharp.stats_picks where eid between 20 and 29 and close_odds is not null)
     is distinct from array[20]::bigint[] then raise exception 'wrong closing cohort'; end if;
end $$;
-- Check the deployed hot/cold tick layout independently of the simple table layout.
create table sharp.tick_samples as select * from sharp.ticks;
create table sharp.move_pages(event_id bigint,collected timestamptz,moves sharp.line_moves[],tick_ids bigint[]);
create table sharp.sample_pages(event_id bigint,collected timestamptz,samples sharp.tick_samples[]);
insert into sharp.sample_pages select 2,now()-interval '7 hours',
 array_agg(row(event_id,now()-interval '7 hours',book,period,mtype,selection,line,odds,stage)::sharp.tick_samples)
 from sharp.tick_samples where event_id=2;
insert into sharp.move_pages select 1,now()-interval '7 hours',
 array_agg(row(id,event_id,now()-interval '7 hours',stage,baseline_stage,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,observed_at,source_at)::sharp.line_moves),
 array_agg(id) from sharp.line_moves where event_id=1;
do $$
declare s sharp.signals;
begin
 select * into s from sharp.signals where id=2;
 if not sharp.stats_observed(s) then raise exception 'hot tick'; end if;
 s.ts:=now()-interval '7 hours';
 if not sharp.stats_observed(s) then raise exception 'sample page'; end if;
 select * into s from sharp.signals where id=14;
 s.ts:=now()-interval '7 hours';
 if not sharp.stats_observed(s) then raise exception 'move page'; end if;
 s.book:='different';
 if sharp.stats_observed(s) then raise exception 'wrong provider in archive'; end if;
end $$;
rollback;
`);
