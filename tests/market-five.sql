-- Inject 20261213210002_market_five.sql at the marker with the same pg_temp
-- substitution and role revocation removal as tests/coverage-sql.mjs.
begin;
set local statement_timeout='10s';
create temp table five_jobs(pid bigint,sent timestamptz,done timestamptz,received integer);
create temp table events(id bigint primary key,ext_key text,sport text,home text,away text,league text,
 status text,start_ts timestamptz);
create temp table five_targets(pid bigint primary key,eid bigint,home text,away text,league text,
 kickoff timestamptz,provider_kickoff timestamptz,listed timestamptz);
create temp table latest(event_id bigint,book text,period text,mtype text,selection text,
 line numeric,odds numeric,stage text,source_at timestamptz);
create temp table captured(batch jsonb);
create temp table flags(enabled boolean,fail boolean,primary_calls int);
insert into pg_temp.flags values(true,false,0);
create function pg_temp.market_feed_enabled(text) returns boolean language sql stable as $$
 select enabled and $1='5Dollar' from pg_temp.flags
$$;
create function pg_temp.record_market_batch(text,jsonb) returns integer language plpgsql as $$
begin
 if $1<>'5Dollar' or (select fail from pg_temp.flags) then raise exception 'test failure';end if;
 insert into pg_temp.captured values($2);
 return (select sum(jsonb_array_length(ev->'quotes'))::int from jsonb_array_elements($2) ev);
end $$;
create function pg_temp.five_list(body jsonb,stamp timestamptz) returns integer language plpgsql as $$
begin update pg_temp.flags set primary_calls=primary_calls+1;return 3;end $$;
create function pg_temp.five_prices(body jsonb,expected bigint,stamp timestamptz) returns integer language plpgsql as $$
begin update pg_temp.flags set primary_calls=primary_calls+1;return 6;end $$;
/*MIGRATION*/

insert into pg_temp.five_jobs(pid,sent) values(null,now()),(9,now());
insert into pg_temp.events values(44,'five:9','futbol','Home','Away','League','pre',now()+interval '1 hour');
insert into pg_temp.five_targets values(9,44,'Home','Away','League',now()+interval '1 hour',now()+interval '1 hour',now());
insert into pg_temp.latest values
 (44,'BET365_5D','FT','1X2','HOME',null,2.4,'pre',now()),
 (44,'BET365_5D','1H','TOT','OVER',1.5,2.2,'pre',now()),
 (44,'BET365_5D','1H','TOT','UNDER',1.25,1.8,'pre',now());
do $test$
declare f jsonb; body jsonb; batch jsonb; detail jsonb; quotes jsonb;
begin
 f:=jsonb_build_object('id',9,'status','scheduled','kickoff_utc',now()+interval '1 hour',
  'teams','{"home":{"name":"Home"},"away":{"name":"Away"}}'::jsonb,'league','{"name":"League"}'::jsonb,
  'odds','{"1x2":{"opening":{"home":4.00},"closing":{"home":2.4,"draw":3.3,"away":3.5}},
     "card_line":{"closing":3.5},"goal_line_half":{"closing":1.5},"corner_line":{"closing":9}}'::jsonb);
 body:=jsonb_build_object('success',1,'data',jsonb_build_array(f,
   jsonb_set(f,'{id}','10')||'{"odds":{"1x2":{"closing":{"home":1.75}}}}'::jsonb,
   jsonb_set(f,'{id}','11'),jsonb_set(f,'{id}','11'),jsonb_set(f,'{status}','"finished"')));
 -- Duplicate provider IDs must not bind, including a conflicting status.
 if exists(select from pg_temp.five_market_events(body,null,now()) ev where ev->>'provider_id' in ('9','11'))
  then raise exception 'ambiguous event';end if;
 body:=body#-'{data,4}';
 if pg_temp.five_list(body,now())<>3 then raise exception 'list return changed';end if;
 select c.batch into strict batch from pg_temp.captured c;
 if jsonb_array_length(batch)<>2 or not exists(select from jsonb_array_elements(batch) ev
   where ev @> '{"provider_id":"9","scope":"list","event_id":44,"quotes":[{"market":"1X2","odds":2.4,"primary_quote":true}]}'::jsonb
    and jsonb_array_length(ev->'quotes')=3)
   or not exists(select from jsonb_array_elements(batch) ev where ev->>'event_id' is null and ev->>'provider_id'='10'
     and jsonb_array_length(ev->'quotes')=1)
   or not exists(select from pg_temp.five_jobs where pid is null and market_rows=4)
 then raise exception 'list prices or scalar hints %',batch;end if;
 delete from pg_temp.captured;
 detail:='{"success":1,"data":{"fixture_id":9,"bookmakers":[{"slug":"bet365","odds":{
   "1x2":{"closing":{"home":1.92,"draw":3.3,"away":3.5}},
   "asian_handicap":{"closing":{"line":-0.5,"home":2.1,"away":1.9}},
   "goal_line":{"closing":{"line":2.5,"over":2.8,"under":1.4}},
   "corner_line":{"closing":{"line":9.5,"over":1.8,"under":2.1}},
   "corner_asian":{"closing":{"line":-1,"home":2.1,"away":1.7}},
   "card_line":{"closing":{"line":3.5,"over":1.7,"under":2.2}},
   "card_asian":{"closing":{"line":0,"home":1.95,"away":1.95}},
   "btts":{"closing":{"yes":1.9,"no":1.85}},
   "goal_line_fixed":[
    {"line":1.5,"opening":{"over":1.27},"closing":{"over":1.3,"under":3.6}},
    {"line":2.5,"closing":{"over":2.75,"under":1.45}},
    {"line":3.5,"opening":{"over":2.9},"closing":null},
    {"line":4.5,"closing":{"over":6.2},"suspended_at":"paused"},
    {"line":5.5,"closing":{"over":8.8},"inplay":{"over":7.8}}],
   "1x2_half":{"closing":{"home":3.9,"draw":2.2,"away":2.3}},
   "asian_handicap_half":{"closing":{"line":-0.25,"home":1.9,"away":1.8}},
   "goal_line_half":{"closing":{"line":1.5,"over":2.2,"under":1.8}},
   "corner_line_half":{"closing":{"line":5,"over":1.85,"under":1.95}},
   "new_half":{"closing":{"yes":1.7,"no":"broken","updated":1000,"12":4.3,"0-0":5}},
   "correct_score":{"closing":{"1-0":6,"0:0":8,"score_id":234}},
   "double_chance_half":{"closing":{"1x":1.45,"X2":1.6,"12":1.7,"timestamp":600}},
   "card_line_half":{"line":2.5,"closing":{"line":1.5,"over":2.9}},
   "bad_line":{"closing":3.5},
   "bad":{"closing":{"line":"bad","over":2.1}}
  }},{"slug":"other","odds":{"1x2":{"closing":{"home":2.2,"draw":2.4,"away":3.3}},
   "goal_line":{"closing":{"over":2.3,"under":1.5}}}}]}}';
 if pg_temp.five_prices(detail,9,now())<>6 then raise exception 'detail return changed';end if;
 select c.batch into strict batch from pg_temp.captured c;
 if jsonb_array_length(batch)<>2 or not exists(select from jsonb_array_elements(batch) ev
   where jsonb_array_length(ev->'quotes')=3 and ev @>
    '{"provider_id":"9","event_id":44,"scope":"list","quotes":[{"book":"BET365_5D","period":"FT",
      "market":"1X2","selection":"HOME","odds":1.92,"primary_quote":false}]}'::jsonb)
 then raise exception 'detail winner must use original list identity %',batch;end if;
 select ev->'quotes' into strict quotes from jsonb_array_elements(batch) ev where ev->>'scope'='detail';
 if jsonb_array_length(quotes)<>36
  or not quotes @> '[
   {"book":"BET365_5D","period":"1H","market":"1X2","selection":"HOME","odds":3.9},
   {"book":"BET365_5D","period":"1H","market":"TOT","selection":"OVER","line":1.5,"odds":2.2,"primary_quote":true},
   {"book":"BET365_5D","period":"1H","market":"TOT","selection":"UNDER","line":1.5,"primary_quote":false},
   {"market":"TOT","period":"FT","variant":"fixed","line":2.5,"odds":2.75},
   {"market":"TOT","period":"FT","variant":null,"line":2.5,"odds":2.8},
   {"market":"HDP","period":"1H","line":0.25,"selection":"AWAY"},
   {"market":"COR_HDP","line":1,"selection":"AWAY"},
   {"market":"CRD_HDP","line":0},{"market":"BTTS","selection":"NO"},
   {"market":"new","period":"1H","selection":"YES","odds":1.7},
   {"market":"correct_score","selection":"1-0","odds":6},
   {"market":"correct_score","selection":"0:0","odds":8},
   {"market":"double_chance","period":"1H","selection":"1X","odds":1.45},
   {"book":"OTHER_5D","period":"FT","market":"1X2","selection":"HOME"}
  ]'::jsonb or (select count(*) from jsonb_array_elements(quotes) q where q->>'primary_quote'='true')<>1
  or exists(select from jsonb_array_elements(quotes) q where q @> '{"book":"BET365_5D","period":"FT","market":"1X2"}')
 then raise exception 'detail contracts %',quotes;end if;
 if exists(select from pg_temp.five_market_events(detail#-'{data,bookmakers,0,odds,1x2}',9,now()) ev
      where ev->>'scope'='list')
 then raise exception 'omitted winner on detail must leave list untouched';end if;
 if exists(select from pg_temp.five_market_events(jsonb_set(detail,'{data,bookmakers}',
   '[{"slug":"bet365","odds":{"1x2":{"closing":{"home":1.92}}}}]'),9,now()) ev
      where ev->>'scope'='detail')
 then raise exception 'winner-only update withdrew other markets';end if;
 if not exists(select from pg_temp.five_market_events(
      jsonb_set(detail,'{data,bookmakers,0,odds,1x2,closing}','null'),9,now()) ev
      where ev->>'scope'='list' and ev->'quotes'='[]'::jsonb)
 then raise exception 'explicit winner withdrawal on detail';end if;
 if exists(select from pg_temp.five_market_events(detail,8,now())) or
   exists(select from pg_temp.five_market_events(detail,9,now()-interval '61 seconds'))
 then raise exception 'mismatched detail';end if;
 if not exists(select from pg_temp.five_market_events(jsonb_set(detail,'{data,bookmakers}','[]'),9,now()) ev
     where ev->'quotes'='[]'::jsonb)
 then raise exception 'withdrawn scope should close';end if;
 update pg_temp.flags set enabled=false;
 if pg_temp.five_prices(detail,9,now())<>6 or (select count(*) from pg_temp.captured)<>1 then
  raise exception 'disabled switch';end if;
 update pg_temp.flags set enabled=true,fail=true;
 if pg_temp.five_prices(detail,9,now())<>6 then raise exception 'primary return lost on error';end if;
 if (select primary_calls from pg_temp.flags)<>4 or not exists(select from pg_temp.five_jobs
    where pid=9 and market_error='P0001' and market_rows is null)
 then raise exception 'error isolation';end if;
end $test$;
select true as tested;
rollback;
