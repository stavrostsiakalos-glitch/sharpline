-- propline-stream-pages.mjs supplies the mock collector schema and both migrations.
-- Capture the exact objects that reach each parser. Detect any duplicate delivery.
create temp table primaries(body jsonb);
create temp table delivered(id text primary key, item jsonb);
create temp table closures(feed text, scope text, ids text[], stamp timestamptz);
create temp table failures(id text);
create or replace function pg_temp.gr_apply(text,jsonb,timestamptz) returns int language sql as $$
 insert into pg_temp.primaries values($2);select jsonb_array_length($2)$$;
create or replace function pg_temp.record_market_batch(text,jsonb) returns int language plpgsql as $$
begin
 if $1<>'PropLine' then raise exception 'wrong feed';end if;
 insert into pg_temp.delivered select x->>'id',x from jsonb_array_elements($2) x;
 if exists(select from pg_temp.failures f join pg_temp.delivered d using(id))
 then raise query_canceled using message='test timeout after partial page writes';end if;
 return jsonb_array_length($2);
end $$;
create or replace function pg_temp.market_close_missing(text,text,text[],timestamptz) returns int language sql as $$
 insert into pg_temp.closures values($1,$2,$3,$4);select 0$$;

-- Rollout must finish a pre-existing response without reapplying its primary prices.
do $test$
begin
 if pg_temp.gr_market_tick()<>1 then raise exception 'rollout job missed';end if;
 if not exists(select from pg_temp.delivered where id='cache')
   or exists(select from pg_temp.primaries) or exists(select from pg_temp.gr_market_queue)
 then raise exception 'incorrect adoption';end if;
end $test$;
truncate pg_temp.delivered,pg_temp.closures;

-- One book only has extra markets. One fixture is larger than a worker page.
create temp table expected as
 select n,jsonb_build_object('id','f'||n,'sport_key','nba','bookmakers',
 '[{"key":"local","markets":[
     {"key":"h2h","line_type":"main","outcomes":[{"side":"home","price":110}]},
     {"key":"totals","line_type":"main","period":"h1"},
     {"key":"spreads","line_type":"main"},
     {"key":"half_time_full_time","line_type":"main"},
     {"key":"totals","line_type":"alternate","period":"q2","point":45.5}]},
   {"key":"other","markets":[{"key":"player_points","player_id":3,"period":"q1",
     "outcomes":[{"name":"Over","point":5.5,"price":125}]}]}]'::jsonb,
 'metadata',case when n=235 then repeat('x',1210000) else 'original' end) item
 from generate_series(1,331) n;

do $test$
declare
 original timestamptz:=now()-interval '30 seconds';
 seen timestamptz:=now()-interval '20 seconds';
 boot uuid:=pg_temp.collector_epoch();
 cursor_before_retry int; result int;
begin
 update pg_temp.gr_jobs set sent=original where req=21;
 insert into pg_temp._http_response values
  (21,200,seen,(select json_agg(item order by n)::text from pg_temp.expected),'{"x-daily-remaining":"970"}');
 perform pg_temp.gr_tick();
 if not exists(select from pg_temp.gr_jobs where req=21 and received=331 and n=331 and market_staged and issue is null)
  or (select count(*) from pg_temp.primaries)<>1
  or not exists(select from pg_temp.primaries where jsonb_array_length(body)=331
     and body#>>'{0,bookmakers,0,key}'='local' and body#>>'{0,bookmakers,1,key}'='other'
     and body#>'{0,bookmakers,0,markets}'=(select (item#>'{bookmakers,0,markets}')-4 from pg_temp.expected where n=1)
     and body#>'{0,bookmakers,1,markets}'='[]'::jsonb)
  or (select count(*) from pg_temp.gr_market_queue q join pg_temp.expected e
      on q.pos=e.n and q.body::jsonb=e.item and q.provider_id=e.item->>'id')<>331
 then raise exception 'primary projection or full queue mismatch';end if;

 -- Fail in the second page. Earlier writes survive, all work in that page rolls back.
 insert into pg_temp.failures values('f51');
 result:=pg_temp.gr_market_tick();
 select market_cursor into strict cursor_before_retry from pg_temp.gr_jobs where req=21;
 if result<>-1 or cursor_before_retry not between 1 and 50
  or not exists(select from pg_temp.gr_jobs where req=21 and market_rows=market_cursor and market_error='57014'
     and market_retry_at>now() and market_checked_at is null and market_failures=1)
  or (select count(*) from pg_temp.delivered)<>cursor_before_retry
  or exists(select from pg_temp.gr_market_queue where (pos<=cursor_before_retry)<>(body is null))
  or exists(select from pg_temp.closures)
 then raise exception 'failed page advanced or closed scope';end if;

 -- A reset loses HTTP responses and reuses ID 21 while the first queue is unfinished.
 truncate pg_temp.collector_run,pg_temp._http_response,pg_temp.failures;
 insert into pg_temp.gr_jobs(req,code) values(21,'nba');
 insert into pg_temp._http_response values(21,200,now(),'[{"id":"fresh","sport_key":"nba"}]');
 perform pg_temp.gr_tick();
 if boot=pg_temp.collector_epoch() or (select count(*) from pg_temp.gr_market_queue)<>332
 then raise exception 'reused request displaced queued prices';end if;
 if pg_temp.gr_market_tick()<>0 then raise exception 'bypassed retry or reordered league';end if;
 update pg_temp.gr_jobs set market_retry_at=now() where req=21 and sent=original;
 for i in 1..10 loop
  result:=pg_temp.gr_market_tick();
  if result<1 or result>150 then raise exception 'retry failed or exceeded fixture budget';end if;
  exit when exists(select from pg_temp.gr_jobs where req=21 and sent=original and market_checked_at is not null);
  if exists(select from pg_temp.closures) then raise exception 'closed on a partial response';end if;
 end loop;
 if not exists(select from pg_temp.gr_jobs where req=21 and sent=original and market_cursor=331
      and market_rows=331 and remaining=970 and market_checked_at=seen and market_error is null
      and market_failures=0 and market_retry_at is null)
  or (select count(*) from pg_temp.delivered)<>331
  or (select count(*) from pg_temp.delivered d join pg_temp.expected e on d.item=e.item and d.id=e.item->>'id')<>331
  or (select count(*) from pg_temp.closures)<>1
  or not exists(select from pg_temp.closures where feed='PropLine' and scope='nba' and stamp=seen
     and ids=array(select item->>'id' from pg_temp.expected order by n))
 then raise exception 'incomplete, altered or reordered delivery';end if;
 if pg_temp.gr_market_tick()<>1 then raise exception 'new job lost after recovery';end if;
 if not exists(select from pg_temp.delivered where id='fresh')
  or not exists(select from pg_temp.closures where ids=array['fresh'] and stamp=now())
  or (select count(*) from pg_temp.primaries)<>2 or exists(select from pg_temp.gr_market_queue)
 then raise exception 'job or scope crossover';end if;
end $test$;

-- Invalid snapshots must never withdraw other fixtures. A valid empty array can.
truncate pg_temp.delivered,pg_temp.closures;
do $test$
begin
 for k in 1..4 loop
  insert into pg_temp.gr_jobs(req,code) values(100+k,'nba');
  insert into pg_temp._http_response values(100+k,200,now(),case k
    when 1 then '[{"id":"a","sport_key":"nba"},{"id":"b","sport_key":"nba"}]'
    when 2 then '[{"id":"a","sport_key":"nba"},{"id":"a","sport_key":"nba"}]'
    when 3 then '[{"id":"a","sport_key":"tennis"}]'
    else '[]' end);
  perform pg_temp.gr_tick();
  if k=1 then delete from pg_temp.gr_market_queue where req=101 and pos=2;end if;
  if k<4 then
   if pg_temp.gr_market_tick()<>-1 then raise exception 'accepted invalid scope %',k;end if;
   if exists(select from pg_temp.closures) or exists(select from pg_temp.delivered)
   then raise exception 'invalid scope reached the writer';end if;
   delete from pg_temp.gr_jobs where req=100+k;
  else
   if pg_temp.gr_market_tick()<>0 then raise exception 'empty array rejected';end if;
   if not exists(select from pg_temp.closures where scope='nba' and ids='{}'::text[])
   then raise exception 'empty array failed to close scope';end if;
  end if;
 end loop;
end $test$;
rollback;
