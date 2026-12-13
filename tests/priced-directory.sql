-- Use the fixture schema and pg_temp OddsLink migration from the companion test.
-- Execute through the test runner, in a single transaction with ROLLBACK.
begin;
set local statement_timeout='12s';
/*ODDSLINK_SETUP*/
create temp table movi_bindings(event_id bigint,last_slot bigint);
create temp table movi_poll_state(completed_slot bigint);
insert into pg_temp.movi_poll_state values (123);
/*DIRECTORY*/
insert into pg_temp.oddslink_runs(req,claimed,result) values(1,now(),'reading'),(2,now(),'reading');

create function pg_temp.snapshot(later boolean) returns jsonb language sql stable as $$
 select jsonb_build_object('books',jsonb_build_array('OL_LOCAL','OL_SECOND'),'fixtures',
  jsonb_agg(jsonb_build_object('id',i::text,'home','Home '||i,'away','Visitors '||i,
    'league','district_cup','ko',now()+interval '96 hours',
    'prices',jsonb_build_array(jsonb_build_object('book','OL_LOCAL',
      'source_at',case when later then now() else now()-interval '1 hour' end,
      'h',case when later and i=1 then 1.60 else 2.00 end,'d',3.3,'a',4.00))||
      case when later and i=2 then jsonb_build_array(jsonb_build_object('book','OL_SECOND',
         'source_at',now(),'h',1.60,'d',3.3,'a',4.00)) else '[]'::jsonb end)))
 from generate_series(1,1000) i
$$;
do $test$
declare schedule jsonb;
begin
 if pg_temp.oddslink_finish(1,'ok',1000,pg_temp.snapshot(false),100,0)<>1000 then raise exception 'missing priced fixture';end if;
 schedule:=pg_temp.world_fixtures();
 if jsonb_array_length(schedule)<>1000 or
  (select count(distinct x->>'id') from jsonb_array_elements(schedule) x
   where x->>'source_prefix'='ol' and (x->'books')?'OL_LOCAL')<>1000
  or exists(select from pg_temp.line_moves) then raise exception 'first poll must be a baseline only';end if;
 update pg_temp.oddslink_prices set seen_at=now()-interval '60 minutes';
 update pg_temp.latest set seen_at=now()-interval '60 minutes';
 perform pg_temp.oddslink_finish(2,'ok',1000,pg_temp.snapshot(true),99,0);
 schedule:=pg_temp.world_fixtures();
 if jsonb_array_length(schedule)<>1000 or not exists(select from jsonb_array_elements(schedule) x
   where x->>'home'='Home 2' and (x->'books') ?& array['OL_LOCAL','OL_SECOND'])
  or (select count(*) from pg_temp.feed_book_list() where feed='OddsLink')<>2 then raise exception 'wrong directory';end if;
 if (select count(*) from pg_temp.line_moves)<>1 or
  not exists(select from pg_temp.line_moves m join pg_temp.events e on e.id=m.event_id
    where e.ext_key='ol:1' and m.book='OL_LOCAL' and m.selection='HOME' and m.odds_from=2 and m.odds_to=1.6 and m.pct=-20)
 then raise exception 'missed single-book drop or mixed sources';end if;
 update pg_temp.oddslink_prices set seen_at=now()-interval '76 minutes';
 if jsonb_array_length(pg_temp.world_fixtures())<>0 then raise exception 'expired hourly rows leaked into directory';end if;
 insert into pg_temp.events(ext_key,sport,league,home,away,start_ts,updated_at)
  select src,'futbol','Test',src,'Opponent',now()+interval '96 hours',now()-interval '7 hours'
  from unnest(array['pl:foo:1','five:2','movi:old','movi:idle','pl:expired:3']) src;
 insert into pg_temp.latest(event_id,book,period,mtype,selection,odds,stage,seen_at)
  select id,case when ext_key='five:2' then 'BET365_5D' else 'PL_LOCAL' end,
   'FT','1X2','HOME',2.4,'pre',case when ext_key='pl:expired:3' then now()-interval '61 minutes' else now() end
  from pg_temp.events where ext_key not like 'ol:%' and ext_key<>'movi:idle';
 if jsonb_array_length(pg_temp.world_fixtures())<>3 then raise exception 'missing independent coverage or stale rows';end if;
end $test$;
select true as tested,count(*) as moves,min(pct) as change_pct from pg_temp.line_moves;
rollback;
