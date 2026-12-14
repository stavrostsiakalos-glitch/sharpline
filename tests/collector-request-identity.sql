-- Disposable PostgreSQL 17 only. All functions, HTTP stubs and data use pg_temp.
begin;
set local statement_timeout='12s';
create temp table gr_leagues(code text primary key,sport text,league text,priority numeric default 1,polled timestamptz,retry timestamptz,last_count int);
create temp table gr_jobs(req bigint primary key,code text references pg_temp.gr_leagues,sent timestamptz default now(),done timestamptz,
 status int,remaining int,n int,issue text,received int,priced int,market_cursor int,market_rows int,market_checked_at timestamptz,market_error text);
create temp table gr_fixtures(code text,event_id bigint,kickoff timestamptz);
create temp table events(id bigint primary key,ext_key text,sport text,league text,home text,away text,start_ts timestamptz,status text,updated_at timestamptz,last_move_ts timestamptz);
create temp table latest(event_id bigint,book text,source_at timestamptz,seen_at timestamptz);
create temp table five_targets(pid bigint primary key,eid bigint,kickoff timestamptz,league text,home text,away text,listed timestamptz,polled timestamptz,lines jsonb,moved bool);
create temp table five_jobs(req bigint primary key,pid bigint,sent timestamptz not null default now(),done timestamptz,
 status int,n int,issue text,pg int,win timestamptz,more boolean,received int,market_rows int,market_error text);
create temp table _http_response(id bigint,status_code int,created timestamptz,content text,headers jsonb default '{}');
create temp table decrypted_secrets(name text,decrypted_secret text);
create temp table written(feed text, item text);
create temp sequence mock_requests start 41;
create function pg_temp.http_get(url text,params jsonb default null,headers jsonb default null,timeout_milliseconds int default 0)
 returns bigint language sql as $$select nextval('pg_temp.mock_requests')$$;
create function pg_temp.market_feed_enabled(text) returns boolean language sql as $$select true$$;
create function pg_temp.gr_market_params(text,boolean) returns jsonb language sql as $$select '{}'::jsonb$$;
create function pg_temp.gr_apply(text,jsonb,timestamptz) returns int language sql as $$
 insert into pg_temp.written values ('primary',$2->0->>'id'); select jsonb_array_length($2)$$;
create function pg_temp.five_list(jsonb,timestamptz) returns int language sql as $$
 insert into pg_temp.written values ('list',$1->'data'->0->>'id');select jsonb_array_length($1->'data')$$;
create function pg_temp.five_prices(jsonb,bigint,timestamptz) returns int language sql as $$
 insert into pg_temp.written values ('detail',$1->>'id');select 1$$;
create function pg_temp.gr_market_events(text,jsonb,timestamptz) returns setof jsonb language sql as $$
 select jsonb_array_elements($2)$$;
create function pg_temp.record_market_batch(text,jsonb) returns int language sql as $$
 insert into pg_temp.written values ('extra',$2->0->>'id');select jsonb_array_length($2)$$;
create function pg_temp.market_close_missing(text,text,text[],timestamptz) returns int language sql as $$select 0$$;

insert into pg_temp.gr_leagues(code,sport) values('nba','basket');
insert into pg_temp.gr_jobs(req,code,sent,done,status,n,received,remaining) values
 (41,'nba',now()-interval '14 minutes',now()-interval '13 minutes',200,500,90,997),
 (21,'nba',now(),null,null,null,null,null),
 (23,'nba',now(),now(),200,1,1,974);
insert into pg_temp.five_jobs(req,sent,done,status,n,pg) values
 (42,now()-interval '12 minutes',now()-interval '11 minutes',200,50,1),(22,now(),null,null,null,1);
insert into pg_temp._http_response values (23,200,now(),'[{"id":"cache","sport_key":"nba"}]');

/*REQUEST_IDENTITY*/

do $test$
declare initial uuid:=pg_temp.collector_epoch();
begin
 if initial is null or pg_temp.collector_epoch() is distinct from initial then raise exception 'unstable epoch';end if;
 if pg_temp.gr_market_tick()<>1 then raise exception 'existing market page was not adopted';end if;
 -- A reply predating the request must not match. In-flight requests may still return.
 insert into pg_temp._http_response values
  (21,200,now()-interval '1 second','[{"id":"stale","sport_key":"nba"}]'),
  (22,200,now()-interval '1 second','{"success":1,"data":[{"id":"stale"}],"pagination":{"page":1,"has_more":false}}');
 perform pg_temp.gr_tick(); perform pg_temp.five_tick();
 if (select done from pg_temp.gr_jobs where req=21) is not null or (select done from pg_temp.five_jobs where req=22) is not null
 then raise exception 'accepted stale reply';end if;
 insert into pg_temp._http_response values
  (21,200,now(),'[{"id":"first","sport_key":"nba"}]'),
  (22,200,now(),'{"success":1,"data":[{"id":"page"}],"pagination":{"page":1,"has_more":false}}');
 perform pg_temp.gr_tick(); perform pg_temp.five_tick();
 if not exists(select from pg_temp.written where feed='primary' and item='first')
    or not exists(select from pg_temp.written where feed='list' and item='page')
    or (select count(*) from pg_temp._http_response where id=22)<>1
    or not exists(select from pg_temp._http_response where id=22 and created<now())
 then raise exception 'failed to adopt a live job or removed an unrelated response';end if;
 -- A substituted reply with the same ID and shape is not the confirmed primary batch.
 update pg_temp._http_response set created=now()+interval '1 second',content='[{"id":"wrong","sport_key":"nba"}]'
  where id=21 and created=now();
 if pg_temp.gr_market_tick()<>-1 then raise exception 're-read a mismatched reply';end if;

 -- Both unlogged relations are empty after automatic recovery. Keep the logged
 -- history and quotas. Old pending jobs must not consume new replies with reused IDs.
 insert into pg_temp.gr_jobs(req,code,sent) values(77,'nba',now()-interval '6 seconds');
 insert into pg_temp.five_jobs(req,sent,pid) values(78,now()-interval '7 seconds',99);
 insert into pg_temp.gr_jobs(req,code,sent,done,status,received,net_received)
  values(79,'nba',now()-interval '4 seconds',now(),200,1,now());
 truncate pg_temp.collector_run,pg_temp._http_response;
 insert into pg_temp.gr_jobs(req,code) values(77,'nba');
 insert into pg_temp.five_jobs(req,pid) values(78,100);
 if pg_temp.collector_epoch() is not distinct from initial then raise exception 'crash marker reused';end if;
 insert into pg_temp._http_response values
  (77,200,now(),'[{"id":"fresh","sport_key":"nba"}]','{"x-daily-remaining":"971"}'),
  (78,200,now(),'{"success":1,"id":"detail"}','{}'),
  (79,200,now(),'[{"id":"wrong","sport_key":"nba"}]','{}');
 perform pg_temp.gr_tick();perform pg_temp.five_tick();
 if pg_temp.gr_market_tick()<>1 then raise exception 'fresh market reply missed';end if;
 if not exists(select from pg_temp.gr_jobs where req=77 and issue='restart' and status is null)
  or not exists(select from pg_temp.gr_jobs where req=77 and remaining=971 and market_rows=1 and issue is null)
  or not exists(select from pg_temp.five_jobs where req=78 and pid=99 and issue='restart')
  or not exists(select from pg_temp.five_jobs where req=78 and pid=100 and n=1 and issue is null)
  or not exists(select from pg_temp.gr_jobs where req=79 and market_error='restart')
  or exists(select from pg_temp.written where item in ('wrong','stale'))
  or (select count(*) from pg_temp.written where item='detail')<>1
  or (select count(*) from pg_temp.written where item='fresh')<>2
 then raise exception 'request identity lost after crash';end if;

 -- Exercise the actual dispatch paths with mocks that reissue completed IDs.
 update pg_temp.gr_jobs set sent=sent-interval '5 minutes' where sent>now()-interval '3 minutes';
 update pg_temp.five_jobs set sent=sent-interval '5 minutes' where sent>now()-interval '3 minutes';
 insert into pg_temp.decrypted_secrets values('sharpline_propline_key','local-only'),('sharpline_5dollar_key','local-only');
 insert into pg_temp.events(id,ext_key,sport,start_ts,status) values(1,'movi:1','basket',now()+interval '1 hour','pre');
 perform pg_temp.gr_tick();perform pg_temp.five_tick();
 if not exists(select from pg_temp.gr_jobs where req=41 and sent=now() and done is null)
    or not exists(select from pg_temp.five_jobs where req=42 and sent=now() and done is null)
 then raise exception 'new IDs rejected';end if;
 insert into pg_temp._http_response values
  (41,200,now(),'[{"id":"another","sport_key":"nba"}]'),
  (42,200,now(),'{"success":1,"data":[{"id":"another-page"}],"pagination":{"page":1,"has_more":false}}');
 perform pg_temp.gr_tick();perform pg_temp.five_tick();
 if pg_temp.gr_market_tick()<>1
    or not exists(select from pg_temp.gr_jobs where req=41 and remaining=997 and n=500 and received=90 and market_rows is null)
    or not exists(select from pg_temp.five_jobs where req=42 and n=50)
    or not exists(select from pg_temp.gr_jobs where req=41 and n=1 and sent=now())
    or not exists(select from pg_temp.five_jobs where req=42 and n=1 and sent=now())
 then raise exception 'history or budget overwritten';end if;
end $test$;
rollback;
