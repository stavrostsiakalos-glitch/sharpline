-- Replace the marker with the PropLine market migration using pg_temp schema.
-- Provider responses and writer below are local stubs, with no HTTP access.
begin;
set local statement_timeout='10s';
create temp table gr_leagues(code text primary key,sport text,league text);
create temp table gr_fixtures(code text,provider_id text,event_id bigint,primary key(code,provider_id));
create temp table events(id bigint primary key,home text,away text,league text,start_ts timestamptz,status text,sport text);
create temp table latest(event_id bigint,book text,period text,mtype text,selection text,stage text,
 line numeric,odds numeric,source_at timestamptz,seen_at timestamptz);
create temp table gr_jobs(req bigint primary key,code text,n int,remaining int,received int,priced int,done timestamptz,sent timestamptz,status int,issue text);
create temp table _http_response(id bigint,status_code int,created timestamptz,content text);
create temp table controls(enabled boolean,fail boolean,legacy_writes int);
insert into pg_temp.controls values(false,false,0);
create temp table captured(item jsonb);
create temp table closed(scope text,ids text[]);
create function pg_temp.gr_name(text,text) returns text language sql immutable as $$
 select regexp_replace(lower(trim($2)),' fc$','')
$$;
create function pg_temp.pl_book(text) returns text language sql immutable as $$
 select case when $1 ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' then 'PL_'||upper($1) end
$$;
create function pg_temp.pending(src text,body jsonb)
returns void language plpgsql as $$
declare nr int;
begin
 update pg_temp.controls set legacy_writes=legacy_writes+1 returning legacy_writes into nr;
 insert into pg_temp.gr_jobs(req,code,received,done,sent,status) values(nr,src,jsonb_array_length(body),now(),now(),200);
 insert into pg_temp._http_response values(nr,200,now(),body::text);
end $$;
create function pg_temp.market_feed_enabled(text) returns boolean language sql stable as $$
 select enabled and $1='PropLine' from pg_temp.controls $$;
create function pg_temp.record_market_batch(text,jsonb) returns integer language plpgsql as $$
begin
 if $1<>'PropLine' then raise exception 'Wrong feed';end if;
 if (select fail from pg_temp.controls) then raise exception 'Injected error';end if;
 insert into pg_temp.captured select value from jsonb_array_elements($2);
 return (select sum(jsonb_array_length(value->'quotes'))::int from jsonb_array_elements($2));
end $$;
create function pg_temp.market_close_missing(text,text,text[],timestamptz) returns integer language plpgsql as $$
begin insert into pg_temp.closed values($2,$3);return 0;end $$;
/*PL_MARKETS*/
insert into pg_temp.gr_leagues values ('soccer_test','futbol','Test'),('tennis','tennis',null);
insert into pg_temp.gr_fixtures values ('soccer_test','1',21),('soccer_test','2',22);
insert into pg_temp.events values
 (21,'Home','Away','Test',now()+interval '1 hour','pre','futbol'),
 (22,'Wrong','Teams','Test',now()+interval '1 hour','pre','futbol');
insert into pg_temp.latest values(21,'PL_SOLO','1H','TOT','OVER','pre',1.25,2,now(),now());
create temp view quotes as select item->>'provider_id' pid,q from pg_temp.captured
 cross join lateral jsonb_array_elements(item->'quotes') q;
do $test$
declare base jsonb; body jsonb; markets jsonb; f jsonb; n int;
begin
 base:=jsonb_build_object('sport_key','soccer_test','id','1','live',false,'is_outright',false,
  'home_team','Home','away_team','Away','commence_time',now()+interval '1 hour');
 markets:=(select jsonb_agg(x||jsonb_build_object('last_update',now()))
  from jsonb_array_elements('[
    {"key":"totals","line_type":"main","period":"h1","outcomes":[{"name":"Over","point":1.25,"price":100}]},
    {"key":"totals","line_type":"alternate","period":"h1","outcomes":[{"name":"Over","point":1.5,"price":150}]},
    {"key":"totals","line_type":"alternate","period":"h1","team":"Home","outcomes":[{"name":"Over","point":1.5,"price":150}]},
    {"key":"totals","line_type":"alternate","period":"h2","outcomes":[{"name":"Over","point":1.5,"price":-125}]},
    {"key":"h2h","period":"h1","outcomes":[{"side":"home","price":230}]},
    {"key":"spreads","period":"h2","line_type":"alternate","outcomes":[{"side":"away","point":-1.5,"price":135}]},
    {"key":"half_time_full_time","outcomes":[{"name":"Home - Home","price":180},{"name":"Draw - Draw","price":400},
        {"name":"Away - Draw","price":300},{"name":"Draw - Away","price":300},{"name":"Home FC - Away","price":500},
        {"name":"Away - Home","price":500},{"name":"Draw - Home","price":320},{"name":"Away - Away","price":200},
        {"name":"Home - Draw","price":400}]},
    {"key":"shots_on_target","period":"q1","outcomes":[{"player_id":25,"name":"Over","point":2.5,"price":110}]},
    {"key":"totals","suspended_at":"2026-01-01","outcomes":[{"name":"Over","point":4,"price":200}]},
    {"key":"spreads","outcomes":[{"side":"home","point":"broken","price":100}]},
    {"key":"totals","outcomes":[{"name":"Over","point":4,"price":false}]},
    {"key":"player_points","period":"q2","outcomes":[
      {"name":"Over","point":4.5,"description":"Player X","price":150},
      {"name":"Over","point":4.5,"description":"Player Y","price":120}]},
    {"key":"other","outcomes":[{"name":"Old","price":500,"last_seen_at":"2020-01-01T10:00:00Z"}]}
  ]'::jsonb) x);
 f:=base||jsonb_build_object('bookmakers',jsonb_build_array(jsonb_build_object('key','solo','markets',markets)));
 body:=jsonb_build_array(f,f||'{"id":"2"}'::jsonb,
  f||jsonb_build_object('id','3','live',true,'commence_time',now()-interval '10 minutes'),
  base||'{"id":"4","bookmakers":[]}'::jsonb,f||'{"id":"5","status":"SUSPENDED"}'::jsonb);
 perform pg_temp.pending('soccer_test',body);
 n:=pg_temp.gr_market_tick();
 if n<>0 or exists(select from pg_temp.captured) then raise exception 'opt-in guard';end if;
 update pg_temp.controls set enabled=true;
 n:=pg_temp.gr_market_tick();
 if n<>54 or (select count(*) from pg_temp.captured)<>5 or not exists(
   select from pg_temp.gr_jobs where code='soccer_test' and market_rows=54 and market_error is null)
 then raise exception 'batch count %, diagnostic %',(select count(*) from pg_temp.quotes),
   (select market_error from pg_temp.gr_jobs where req=1);end if;
 if (select count(*) from pg_temp.quotes where q->>'primary_quote'='true')<>1
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"1H","market":"TOT","line":1.25,"primary_quote":true}')
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"1H","market":"TOT","line":1.5,"odds":2.5,"subject":null}')
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"1H","market":"TOT","line":1.5,"subject":"Team Home"}')
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"2H","market":"TOT","line":1.5,"odds":1.8}')
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"1H","market":"1X2","selection":"HOME"}')
   or not exists(select from pg_temp.quotes where pid='1' and q @> '{"period":"2H","market":"HDP","selection":"AWAY","line":-1.5}')
   or (select count(distinct q->>'selection') from pg_temp.quotes where q->>'market'='HTFT')<>9
   or not exists(select from pg_temp.quotes where q @> '{"market":"HTFT","selection":"1/2"}')
   or not exists(select from pg_temp.quotes where q @> '{"market":"shots_on_target","subject":"Player 25","period":"q1"}')
   or (select count(distinct q->>'subject') from pg_temp.quotes where q->>'market'='player_points')<>2
 then raise exception 'contract isolation';end if;
 if not exists(select from pg_temp.captured where item @> '{"provider_id":"1","event_id":21}')
   or not exists(select from pg_temp.captured where item @> '{"provider_id":"2","event_id":null}')
   or not exists(select from pg_temp.captured where item @> '{"provider_id":"3","stage":"live","event_id":null}')
   or not exists(select from pg_temp.captured where item @> '{"provider_id":"4","quotes":[]}')
   or not exists(select from pg_temp.captured where item @> '{"provider_id":"5","quotes":[]}')
 then raise exception 'binding safety';end if;
 perform pg_temp.pending('tennis',(select jsonb_agg(f||jsonb_build_object('sport_key','tennis','id','t'||n0))
    from generate_series(1,157)n0));
 perform pg_temp.gr_market_tick();
 if exists(select from pg_temp.closed where scope='tennis') then raise exception 'page withdrawal';end if;
 perform pg_temp.gr_market_tick();
 if (select count(*) from pg_temp.captured where item->>'sport'='tennis')<>157 then raise exception 'sport or chunk limit';end if;
 perform pg_temp.pending('soccer_test','[]');perform pg_temp.gr_market_tick();
 if not exists(select from pg_temp.closed where scope='soccer_test' and cardinality(ids)=0) then raise exception 'stale league';end if;
 update pg_temp.controls set fail=true;
 perform pg_temp.pending('soccer_test',body);n:=pg_temp.gr_market_tick();
 if n<>-1 or (select legacy_writes from pg_temp.controls)<>4
   or not exists(select from pg_temp.gr_jobs where code='soccer_test' and market_error='P0001')
 then raise exception 'parallel failure must leave primary writes intact';end if;
end $test$;
select true as tested;
rollback;
