-- Isolated regression scenario. Substitute the marker with the migration
-- text, replacing 'sharp.' with 'pg_temp.', removing schema notifications
-- and using security invoker. No external requests or permanent changes.
begin;
set local statement_timeout='10s';
create temp table oddslink_runs(
  req bigint primary key,claimed timestamptz,finished timestamptz,result text,retry_at timestamptz,
  fetched int,valid int,matched int,additional int,remaining int
);
create temp table events(id bigint primary key,home text,away text,league text,start_ts timestamptz,
  ext_key text,sport text,status text);
create temp table latest(event_id bigint,book text,stage text,period text,mtype text,
  seen_at timestamptz,selection text);
create temp table oddslink_prices(
  event_id bigint primary key references pg_temp.events(id),home text,away text,league text,
  kickoff timestamptz,source_at timestamptz,seen_at timestamptz,h numeric,d numeric,a numeric
);
create function pg_temp.oddslink_name(t text) returns text language sql immutable as $$select lower(t)$$;
insert into pg_temp.events values
  (1,'Home','Away','A-League',now()+interval '2 hours','movi:1','futbol','pre'),
  (2,'Blue','Red','A-League',now()+interval '2 hours','movi:2','futbol','pre');
insert into pg_temp.oddslink_prices
  select id,home,away,league,start_ts,now()-interval '2 min',now()-interval '1 min',2,3,4
  from pg_temp.events where id=1;

/*MIGRATION*/

insert into pg_temp.oddslink_runs(req,claimed,result) select n,now(),'reading' from generate_series(1,3) n;
do $scenario$
declare
 base jsonb:=jsonb_build_object('id','aa','home','Home','away','Away','league','australia_a_league',
                              'ko',now()+interval '2 hours');
 price jsonb:=jsonb_build_object('source_at',now()-interval '5 sec','h',2,'d',3,'a',4);
 payload jsonb;
 n int;
begin
 if not exists(select from pg_temp.oddslink_prices where book='PINNACLE_OL' and event_id=1)
   then raise exception 'old snapshot was lost';end if;
 n:=pg_temp.oddslink_finish(1,'ok',1,jsonb_build_array(base||price),900,0);
 if n<>1 then raise exception 'legacy worker rejected';end if;
 update pg_temp.oddslink_prices set seen_at=now()-interval '1 minute' where event_id in (1,2);
 payload:=jsonb_build_object('books',jsonb_build_array('PINNACLE_OL','OL_NEW','OL_OTHER','OL_STALE'),
   'fixtures',jsonb_build_array(
     base||jsonb_build_object('prices',jsonb_build_array(
       price||'{"book":"PINNACLE_OL"}'::jsonb,price||'{"book":"OL_NEW"}'::jsonb,
       price||'{"book":"OL_OTHER"}'::jsonb,price||'{"book":"OL_OTHER"}'::jsonb,
       price||jsonb_build_object('book','OL_STALE','source_at',now()-interval '2 hours'))),
     base||jsonb_build_object('id','bb','home','Blue','away','Red',
                             'prices',jsonb_build_array(price||'{"book":"OL_OTHER"}'::jsonb))));
 n:=pg_temp.oddslink_finish(2,'ok',2,payload,899,0);
 if n<>2 or not exists(select from pg_temp.oddslink_runs where req=2 and valid=2 and matched=2
      and additional=1 and valid_books=3 and cardinality(received_books)=4 and matched_books=3 and matched_quotes=3)
   then raise exception 'incorrect count of fixtures or books';end if;
 if (select count(*) from pg_temp.oddslink_compare(array[1::bigint]))<>6 or
    (select count(*) from pg_temp.oddslink_compare(array[2::bigint]))<>3 or
    (select count(*) from pg_temp.oddslink_stamp())<>3 or
    exists(select from pg_temp.oddslink_compare(array[1,2,3]::bigint[]))
   then raise exception 'wrong comparison or stamp scope';end if;
 if pg_temp.oddslink_finish(2,'ok',2,payload,899,0)<>-1 then raise exception 'replayed claim';end if;
 update pg_temp.events set status='live' where id=1;
 if exists(select from pg_temp.oddslink_compare(array[1]::bigint[])) then raise exception 'in-play quote';end if;
 update pg_temp.oddslink_prices set seen_at=now()-interval '1 minute' where event_id in (1,2);
 perform pg_temp.oddslink_finish(3,'empty',0,'{"books":[],"fixtures":[]}'::jsonb,898,0);
 if exists(select from pg_temp.oddslink_prices) then raise exception 'stale price after empty snapshot';end if;
end $scenario$;
select true as tested;
rollback;
