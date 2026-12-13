-- Replace the marker with the migration, changing sharp. to pg_temp. and
-- create table to create temp table. Omit NOTIFY, REVOKE, GRANT for local roles.
begin;
set local statement_timeout='10s';
create temp table events(id bigint primary key,ext_key text unique,sport text,home text,away text,status text,start_ts timestamptz);
create temp table movi_bindings(provider_id text primary key,event_id bigint,sport text,home text,away text);
create temp table oddslink_prices(provider_id text,event_id bigint,home text,away text,kickoff timestamptz);
/*MARKET_SERIES*/
create function pg_temp.sample_market(q jsonb,age int,extra jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_array(jsonb_build_object('provider_id','17','scope','football','sport','futbol',
 'home','A','away','B','league','Local','starts_at',now()+interval '3 hours','stage','pre',
 'observed_at',now()-age*interval '1 second','quotes',coalesce(
   (select jsonb_agg(jsonb_build_object('book','LOCAL','period','1H','market','TOT','selection','OVER',
     'line',1.5,'odds',2,'source_at',now()-age*interval '1 second')||x)
    from jsonb_array_elements(q) x),'[]'::jsonb))||extra)
$$;
do $test$
declare base jsonb:='[{},{"line":1.25},{"period":"FT"},{"subject":"home"},{"variant":"cards"},
 {"line":null,"market":"1X2","selection":"HOME"},{"line":null,"market":"1X2","selection":"AWAY"}]';
 fresh jsonb; result integer; bad jsonb;
begin
 if pg_temp.market_feed_enabled('5Dollar') then raise exception 'default opt in';end if;
 insert into pg_temp.market_feed_switches values('5Dollar',true);
 if not pg_temp.market_feed_enabled('5Dollar') then raise exception 'missing opt in';end if;
 result:=pg_temp.record_market_batch('PropLine',pg_temp.sample_market(base,270));
 if result<>7 or (select count(*) from pg_temp.market_prices())<>7 or
  exists(select from pg_temp.market_prices() where previous is not null or changed_at is not null or total_pct is not null)
 then raise exception 'first poll %',result;end if;
 fresh:=jsonb_set(base,'{0}','{"odds":1.6,"primary_quote":true}')
  ||'[{"book":"SECOND","odds":1.4},{"line":1.75,"odds":1.3}]'::jsonb;
 result:=pg_temp.record_market_batch('PropLine',pg_temp.sample_market(fresh,240,'{"event_id":101}'));
 if result<>9 or (select count(*) from pg_temp.market_prices() where step_pct is not null)<>1 or
 not exists(select from pg_temp.market_prices() where total_pct=-20 and step_pct=-20 and line=1.5 and period='1H'
  and changed_at=now()-interval '240 seconds' and opening=2 and primary_quote)
 then raise exception 'same contract or false change %',result;end if;
 if (select count(*) from pg_temp.market_prices('{"board":true,"feed":"PropLine","scope":"football","provider_id":"17","quick":"OVER15"}',null,null,'total',20))<>1 or
    exists(select from pg_temp.market_prices('{"board":true}',null,null,null)) or
    exists(select from pg_temp.market_prices('{"scope":"other"}')) or
    exists(select from pg_temp.market_prices('{"provider_id":"18"}'))
 then raise exception 'board and fixture scope';end if;
 if (select count(*) from pg_temp.market_prices('{"quick":"OVER15","book":"LOCAL","feed":"PropLine","stage":"pre","sport":"futbol"}',
     null,array[101]::bigint[],'total',20))<>1 or
    (select count(*) from pg_temp.market_prices('{"quick":"1X2"}'))<>2 or
    (select count(*) from pg_temp.market_prices('{"line":1.25}'))<>1 or
    exists(select from pg_temp.market_prices('{"quick":"OVER15"}',null,null,'step',20.01)) or
    exists(select from pg_temp.market_prices('{}',null,array[999]::bigint[]))
 then raise exception 'server filters';end if;
 if jsonb_array_length(pg_temp.market_drop_options(array[101]::bigint[]))<>2 or
    pg_temp.market_drop_options(array[55]::bigint[])<>'[]'::jsonb or
    pg_temp.market_drop_options(null,'{"scope":"other"}')<>'[]'::jsonb or
    not (pg_temp.market_drop_options(null,'{"scope":"football","provider_id":"17","feed":"PropLine"}')
        @> '[{"market":"TOT","periods":["1H","FT"],"books":["SECOND"],"selections":["OVER"]}]'::jsonb)
 then raise exception 'fixture options';end if;
 if pg_temp.record_market_batch('PropLine',pg_temp.sample_market(base,240))<>0 or
  pg_temp.record_market_batch('PropLine',pg_temp.sample_market(base,260))<>0 or
  pg_temp.record_market_batch('PropLine',pg_temp.sample_market(base,-120))<>0 then raise exception 'replay or future snapshot';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market(fresh,230,'{"event_id":101}'));
 if not exists(select from pg_temp.market_prices() where changed_at=now()-interval '240 seconds' and previous=2)
 then raise exception 'unchanged quote generated a move';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.5}]',220,'{"event_id":101}'));
 if (select count(*) from pg_temp.market_prices())<>1 or
 not exists(select from pg_temp.market_prices() where total_pct=-25 and step_pct=-6.25 and previous=1.6)
 then raise exception 'consecutive and total';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.30},{"odds":1.32},{"line":1.25}]',210,'{"event_id":101}'));
 if (select count(*) from pg_temp.market_prices())<>1 or exists(select from pg_temp.market_prices() where changed_at is not null)
 then raise exception 'contradictory quote or missed withdrawal';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.3},{"line":1.25,"suspended":true}]',200,'{"event_id":101}'));
 if (select count(*) from pg_temp.market_prices())<>1 or exists(select from pg_temp.market_prices() where changed_at is not null)
 then raise exception 'suspended quote';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[]',190));
 if exists(select from pg_temp.market_prices()) then raise exception 'empty snapshot';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.22}]',180));
 perform pg_temp.record_market_batch('5Dollar',pg_temp.sample_market('[{"odds":1.15}]',180));
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.16}]',170,'{"scope":"other"}'));
 if (select count(*) from pg_temp.market_prices())<>3 or exists(select from pg_temp.market_prices() where changed_at is not null)
 then raise exception 'feed or scope isolation';end if;
 if pg_temp.market_close_missing('PropLine','football',array['17'],now()-interval '155 seconds')<>0 or
    pg_temp.market_close_missing('PropLine','football','{}',now()-interval '150 seconds')<>1
 then raise exception 'withdrawal';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.11}]',140));
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.09}]',130,'{"home":"C"}'));
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":1.08}]',120,'{"home":"C","stage":"live"}'));
 if exists(select from pg_temp.market_prices() where changed_at is not null) then raise exception 'identity or stage reset';end if;
 insert into pg_temp.events values(10,'is:17','futbol','A','B','pre',now()+interval '3 hours');
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market('[{"odds":1.7}]',100));
 if not exists(select from pg_temp.market_prices() where event_id=10 and feed='InferSports')
 then raise exception 'external identity';end if;
 update pg_temp.market_sources set expires_at=now()-interval '3 seconds' where feed='InferSports';
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market('[{"odds":1.2}]',1));
 if not exists(select from pg_temp.market_prices() where event_id=10 and opening=1.2 and previous is null)
 then raise exception 'expiry';end if;
 if not exists(select from pg_temp.market_options() where kind='selection' and value='OVER')
 then raise exception 'option projection';end if;
 insert into pg_temp.oddslink_prices values('17',10,'A','B',now()+interval '3 hours');
 perform pg_temp.record_market_batch('OddsLink',pg_temp.sample_market('[{"odds":1.7}]',100));
 if not exists(select from pg_temp.market_prices() where event_id=10 and feed='OddsLink')
 then raise exception 'OddsLink identity';end if;
 insert into pg_temp.oddslink_prices values('17',11,'A','B',now()+interval '3 hours');
 perform pg_temp.record_market_batch('OddsLink',pg_temp.sample_market('[{"odds":1.3}]',80));
 if not exists(select from pg_temp.market_prices() where event_id is null and changed_at is null and feed='OddsLink')
 then raise exception 'ambiguous OddsLink identity';end if;
 fresh:=pg_temp.sample_market('[{"odds":1.5}]',120);
 perform pg_temp.record_market_batch('1xBet',fresh);
 -- A fresh observation can confirm an unchanged quote with an old source stamp.
 fresh:=jsonb_set(fresh,'{0,observed_at}',to_jsonb(now()-interval '90 seconds'));
 if pg_temp.record_market_batch('1xBet',fresh)<>1 then raise exception 'unchanged source';end if;
 fresh:=jsonb_set(fresh,'{0,observed_at}',to_jsonb(now()-interval '70 seconds'));
 if pg_temp.record_market_batch('1xBet',jsonb_set(fresh,'{0,quotes,0,odds}','1.2'))<>0
 then raise exception 'same source timestamp changed price';end if;
 perform pg_temp.record_market_batch('1xBet',pg_temp.sample_market('[{"odds":1.25}]',60));
 if not exists(select from pg_temp.market_prices() where feed='1xBet' and opening=1.25 and previous is null)
 then raise exception 'interrupted source';end if;
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(
   (select jsonb_agg(jsonb_build_object('line',i)) from generate_series(1,111) i),20));
 if (select count(*) from pg_temp.market_prices('{"feed":"MoviOdds"}'))<>51 or
    (select count(*) from pg_temp.market_prices('{"feed":"MoviOdds"}',
       (select min(id) from pg_temp.market_prices('{"feed":"MoviOdds"}'))))<>51 or
    (select count(*) from pg_temp.market_prices('{"feed":"MoviOdds","line":111}'))<>1
 then raise exception 'keyset pagination';end if;
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(
   (select jsonb_agg(jsonb_build_object('line',i,'odds',1.50)) from generate_series(1,111) i),18));
 if (select count(*) from pg_temp.market_prices('{"board":true,"feed":"MoviOdds"}',null,null,'total',20))<>111
 then raise exception 'board page size';end if;
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(
   (select jsonb_agg(jsonb_build_object('line',i,'odds',1.55)) from generate_series(1,111) i),16));
 if exists(select from pg_temp.market_prices('{"board":true,"feed":"MoviOdds"}',null,null,'total',20))
 then raise exception 'rebound in drops';end if;
 -- A fresh MoviOdds live update may be received after the five-minute
 -- display TTL. A missing slot or explicit withdrawal must still reset.
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market('[{}]',290,'{"stage":"live","provider_id":"16"}'));
 update pg_temp.market_sources set seen_at=now()-interval '610 seconds',expires_at=now()-interval '310 seconds' where provider_id='16';
 update pg_temp.market_contracts set seen_at=now()-interval '610 seconds' where source_id in (select id from pg_temp.market_sources where provider_id='16');
 if exists(select from pg_temp.market_prices('{"provider_id":"16"}')) then raise exception 'stale live display';end if;
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market('[{"odds":1.5}]',10,'{"stage":"live","provider_id":"16"}'));
 if not exists(select from pg_temp.market_prices('{"provider_id":"16"}') where previous=2 and opening=2)
 then raise exception 'missed valid confirmation';end if;
 perform pg_temp.market_close_missing('MoviOdds','football','{}',now()-interval '8 seconds');
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market('[{"odds":1.4}]',5,'{"stage":"live","provider_id":"16"}'));
 if not exists(select from pg_temp.market_prices('{"provider_id":"16"}') where previous is null)
 then raise exception 'withdrawn baseline';end if;
 perform pg_temp.record_market_batch('5Dollar',pg_temp.sample_market('[{"variant":"fixed"},{"variant":"cards"}]',15));
 if (select count(*) from pg_temp.market_prices('{"quick":"OVER15","feed":"5Dollar"}'))<>1
 then raise exception 'fixed goals line';end if;
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(
 '[{"market":"Lima","selection":"Yes","line":null,"period":"UNSPECIFIED","variant":"[\"50404\",\"\",[\"line\",\"Lima\"]]"},
   {"market":"Milan","selection":"Yes","line":null,"period":"UNSPECIFIED","variant":"[\"50461\",\"\",[\"line\",\"Milan\"]]"},
   {"market":"Cusco","selection":"Yes","line":null,"period":"UNSPECIFIED","variant":"[\"50404\",\"\",[\"line\",\"Cusco\"]]"},
   {"market":"1.5, 2.0","selection":"OVER","line":null,"period":"UNSPECIFIED","variant":"[\"10143\",\"\",[\"line\",\"1.5, 2.0\"]]"}]',3,'{"provider_id":"other"}'));
 if (select count(distinct variant) from pg_temp.market_prices('{"market":"MoviOdds 50404"}'))<>2 or
    (select count(*) from pg_temp.market_prices('{"market":"MoviOdds 10143"}'))<>1 or
    (select count(*) from pg_temp.market_prices('{"market":"MoviOdds 50461"}'))<>1 or
    jsonb_array_length(pg_temp.market_drop_options(null,'{"provider_id":"other"}'))<>3
 then raise exception 'native display groups';end if;
 if (select count(distinct variant) from pg_temp.market_prices(
      '{"markets":["MoviOdds 50404","MoviOdds 50461"],"selections":["Yes"]}'))<>3 or
    (select count(*) from pg_temp.market_prices('{"markets":["MoviOdds 10143"]}'))<>1 or
    exists(select from pg_temp.market_prices('{"markets":["Lima","Cusco"]}'))
 then raise exception 'market lists must use the projected native key';end if;

 fresh:='[{"market":"G19","selection":"T180","line":null},
          {"market":"BTTS","selection":"YES","line":null},
          {"market":"both_teams_to_score","selection":"Yes","line":null},
          {"market":"BTTS","selection":"NO","line":null},
          {"market":"other","selection":"YES","line":null}]';
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market(fresh,30,'{"provider_id":"aliases"}'));
 fresh:=jsonb_set(fresh,'{0,odds}','1.5');
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market(fresh,20,'{"provider_id":"aliases"}'));
 -- Place the target rows behind a full page of unrelated, newer contracts.
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market(
   (select jsonb_agg(jsonb_build_object('line',i)) from generate_series(1,60) i),10,'{"provider_id":"newer"}'));
 if (select count(*) from pg_temp.market_prices(
      '{"markets":["G19","both_teams_to_score","BTTS","BTTS"],"selections":["YES","Yes","T180"]}'))<>3 or
    (select count(*) from pg_temp.market_prices('{"markets":["BTTS"]}'))<>2 or
    (select count(*) from pg_temp.market_prices('{"provider_id":"aliases","selections":["YES"]}'))<>2 or
    exists(select from pg_temp.market_prices('{"markets":["btts"]}')) or
    exists(select from pg_temp.market_prices('{"markets":["BTTS"],"selections":["Yes"]}'))
 then raise exception 'exact list membership before pagination';end if;
 if (select count(*) from pg_temp.market_prices('{"market":"BTTS","selection":"YES"}'))<>1 or
    (select count(*) from pg_temp.market_prices(
      '{"market":"BTTS","markets":["BTTS","G19"],"selection":"YES","selections":["YES","NO"]}'))<>1 or
    exists(select from pg_temp.market_prices('{"market":"G19","markets":["BTTS"]}')) or
    exists(select from pg_temp.market_prices('{"selection":"NO","selections":["YES"]}'))
 then raise exception 'scalar and list filters must intersect';end if;
 if not exists(select from pg_temp.market_prices(
      '{"board":true,"markets":["G19","BTTS"],"selections":["T180","YES"]}',null,null,'total',25) filtered
      join pg_temp.market_prices('{"market":"G19","selection":"T180"}') original using(id)
      where to_jsonb(filtered)=to_jsonb(original) and filtered.total_pct=-25) or
    exists(select from pg_temp.market_prices(
      '{"board":true,"markets":["G19"],"selections":["T180"]}',null,null,'step',25.01))
 then raise exception 'preserve raw IDs, prices and drop thresholds';end if;
 for bad in select value from jsonb_array_elements(
   '[null,true,0,"G19","T180",{"G19":true,"T180":true},[],["G19","T180",null],
     ["G19","T180",0],["G19","T180",false],["G19","T180",{}],["G19","T180",[]],
     ["G19","T180",""],["G19","T180","   "]]')
 loop
  if exists(select from pg_temp.market_prices(jsonb_build_object('markets',bad))) or
     exists(select from pg_temp.market_prices(jsonb_build_object('selections',bad)))
  then raise exception 'malformed alias list must fail closed: %',bad;end if;
 end loop;
 fresh:='[{"market":"12|0-0","selection":"T180","line":null},
          {"market":"12|10-11","selection":"Yes","line":null},
          {"market":"15|1-2","selection":"Yes","line":null},
          {"market":"12|100-1","selection":"Yes","line":null},
          {"market":"12|3-2x","selection":"Yes","line":null},
          {"market":"12|3:2","selection":"Yes","line":null},
          {"market":"112|3-2","selection":"Yes","line":null}]';
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(fresh,30,'{"provider_id":"score"}'));
 perform pg_temp.record_market_batch('MoviOdds',pg_temp.sample_market(fresh,30,'{"provider_id":"other_sport","sport":"tennis"}'));
 perform pg_temp.record_market_batch('InferSports',pg_temp.sample_market(fresh,30,'{"provider_id":"score"}'));
 if (select count(*) from pg_temp.market_prices('{"score_group":"12"}'))<>2 or
    (select count(*) from pg_temp.market_prices('{"score_group":"15"}'))<>1 or
    not exists(select from pg_temp.market_prices('{"score_group":"12","selections":["Yes"]}')
               where market='12|10-11' and feed='MoviOdds' and sport='futbol') or
    (select count(*) from pg_temp.market_prices('{"score_group":"12","markets":["G19"]}'))<>3 or
    (select count(*) from pg_temp.market_prices('{"score_group":"12","markets":["G19"],"selections":["T180"]}'))<>2 or
    exists(select from pg_temp.market_prices('{"score_group":"12","market":"15|1-2"}')) or
    exists(select from pg_temp.market_prices('{"score_group":"12","markets":[]}')) or
    exists(select from pg_temp.market_prices('{"score_group":"12","markets":["G19",null]}'))
 then raise exception 'exact MoviOdds football score groups and alias union';end if;
 for bad in select value from jsonb_array_elements('[null,""," 12","12 ","13","12|0-0",12,true,["12"],{}]')
 loop
  if exists(select from pg_temp.market_prices(jsonb_build_object('score_group',bad,'markets',jsonb_build_array('G19'))))
  then raise exception 'invalid score group must not fall through to market list: %',bad;end if;
 end loop;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market(
   '[{},{"subject":"Team A"},{"subject":"Team B"},{"subject":"Team A FC"}]',60,'{"provider_id":"totals"}'));
 if (select count(*) from pg_temp.market_prices('{"provider_id":"totals","market":"TOT"}'))<>1 or
    (select count(*) from pg_temp.market_prices('{"provider_id":"totals","quick":"OVER15"}'))<>1 or
    not exists(select from pg_temp.market_prices('{"provider_id":"totals","markets":["prop_home_total","G15"]}') where subject='Team A') or
    not exists(select from pg_temp.market_prices('{"provider_id":"totals","market":"prop_away_total"}') where subject='Team B') or
    not exists(select from pg_temp.market_prices('{"provider_id":"totals","market":"prop_team_total"}') where subject='Team A FC') or
    jsonb_array_length(pg_temp.market_drop_options(null,'{"provider_id":"totals"}'))<>4 or
    pg_temp.market_display_key('Other','A','B','TOT','FT','Team B','')<>'TOT' or
    pg_temp.market_display_key('PropLine','A','A','TOT','FT','Team A','')<>'prop_team_total'
 then raise exception 'team totals must use exact team identities, separate from match goals';end if;
end $test$;
select true as tested;
rollback;
