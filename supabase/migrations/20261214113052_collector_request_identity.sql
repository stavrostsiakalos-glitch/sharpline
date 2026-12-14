-- pg_net's queue, responses and ID sequence are unlogged. Match their crash
-- lifetime with a private marker. Jobs stay logged for rate limits and history.
set local lock_timeout='1250ms';

create unlogged table sharp.collector_run(
 singleton boolean primary key default true check(singleton),
 epoch uuid not null default gen_random_uuid()
);
alter table sharp.collector_run enable row level security;
revoke all on sharp.collector_run from public,anon,authenticated,service_role;

create function sharp.collector_epoch() returns uuid
language plpgsql volatile security invoker set search_path='' as $epoch$
declare boot uuid;
begin
 select epoch into boot from sharp.collector_run where singleton;
 if not found then
  -- The two pollers can be the first to return concurrently.
  insert into sharp.collector_run default values on conflict(singleton) do nothing;
  select epoch into strict boot from sharp.collector_run where singleton;
 end if;
 return boot;
end $epoch$;
revoke all on function sharp.collector_epoch() from public,anon,authenticated,service_role;

-- Don't interleave an old consumer with the switchover. The same short lock
-- timeout also covers the advisory locks held by the three existing workers.
do $lock$
begin
 perform pg_advisory_xact_lock(6263659);
 perform pg_advisory_xact_lock(6263694);
 perform pg_advisory_xact_lock(6263698);
end $lock$;

alter table sharp.gr_jobs drop constraint gr_jobs_pkey,
 add constraint gr_jobs_pkey primary key(req,sent),
 add column net_epoch uuid,add column net_received timestamptz;
alter table sharp.five_jobs drop constraint five_jobs_pkey,
 add constraint five_jobs_pkey primary key(req,sent),add column net_epoch uuid;

-- Set defaults only on new inserts. Leave historical counters and outcomes
-- untouched. Carry across current in-flight jobs, including completed primary
-- PropLine jobs whose matching HTTP reply is still waiting for market parsing.
alter table sharp.gr_jobs alter column net_epoch set default sharp.collector_epoch();
alter table sharp.five_jobs alter column net_epoch set default sharp.collector_epoch();
do $adopt$
declare boot uuid:=sharp.collector_epoch();
begin
 update sharp.gr_jobs set net_epoch=boot where done is null and sent>=pg_postmaster_start_time();
 update sharp.five_jobs set net_epoch=boot where done is null and sent>=pg_postmaster_start_time();
 update sharp.gr_jobs g set net_epoch=boot,net_received=r.created
 from net._http_response r where g.req=r.id and g.sent>=pg_postmaster_start_time()
  and g.done is not null and g.status=200 and g.issue is null and g.sent>now()-interval '5 minutes'
  and g.market_checked_at is null and r.status_code=200 and r.created>=g.sent and r.created<=g.done;
end $adopt$;

CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare boot uuid; j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text; payload jsonb; received_count int; priced_count int;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 boot:=sharp.collector_epoch();
 update sharp.gr_jobs set done=now(),issue='restart' where done is null and net_epoch is distinct from boot;
 for j in select g.*,r.status_code,r.content,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req and r.created>=g.sent
 where g.net_epoch=boot and g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  nrows:=null;reason:=null;received_count:=null;priced_count:=null;
  quota:=coalesce(j.headers->>'x-daily-remaining',j.headers->>'x-ratelimit-remaining')::int;
  if j.status_code=200 and j.sent>now()-interval '5 minutes' then
   begin
    payload:=j.content::jsonb;
    received_count:=jsonb_array_length(payload);
    nrows:=sharp.gr_apply(j.code,payload,j.created);
    payload:=null;
    select count(*) into priced_count from sharp.gr_fixtures f
     where f.code=j.code and f.kickoff>now() and exists(
       select from sharp.latest l where l.event_id=f.event_id and l.seen_at=j.created
        and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
     );
   exception when others then reason:=sqlstate;nrows:=null;priced_count:=null;payload:=null;end;
  else reason:=coalesce(j.status_code::text,'timeout');end if;
  update sharp.gr_jobs set done=now(),status=j.status_code,n=nrows,issue=reason,remaining=quota,
    received=received_count,priced=priced_count,net_received=j.created
    where req=j.req and sent=j.sent;
  update sharp.gr_leagues set last_count=nrows,retry=case when reason is not null then now()+interval '10 minutes'
    when nrows=0 then now()+case when j.code='table_tennis' then interval '20 minutes' when j.code in ('tennis','soccer_championship','soccer_germany_bundesliga2','soccer_italy_serie_b','soccer_spain_segunda_division') then interval '45 minutes' else interval '4 hours' end end where code=j.code;
 end loop;
 -- Collect outstanding HTTP responses frequently. Keep housekeeping and dispatch on the 90 s slot.
 if exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)) then return;end if;
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
 and (f.kickoff<=now() or e.status<>'pre' or e.start_ts<=now() or l.source_at<now()-interval '60 minutes');
 delete from sharp.gr_jobs where sent<since-interval '7 days';
 if exists(select from sharp.gr_jobs where (sent>=to_timestamp(slot*90) or done is null)
  or (sent>=since and remaining<=5) or (status in (401,403) and sent>now()-interval '1 hour') or (status=429 and sent>now()-interval '15 minutes'))
  or (select count(*) from sharp.gr_jobs where sent>=since)>=960 then return;end if;
 -- Rotate one league per slot. Prefer small leagues, the final hour and recently moving fixtures.
 with upcoming as (
  select g.code,g.polled,g.priority,min(e.start_ts) k,max(e.last_move_ts) recent
  from sharp.gr_leagues g join sharp.events e on e.sport=g.sport and (g.league is null or lower(e.league)=lower(g.league))
  where e.ext_key like 'movi:%' and e.status='pre' and e.start_ts between now()+interval '1 minute' and now()+interval '72 hours'
   and (g.retry is null or g.retry<=now()) and (g.polled is null or g.polled<=now()-interval '3 minutes')
  group by g.code
 )
 select code into provider from upcoming
 order by (code='table_tennis' and (polled is null or polled<=now()-interval '6 minutes')) desc,
 polled is null desc,(polled<now()-interval '100 minutes') desc,extract(epoch from now()-coalesce(polled,now()-interval '1 day'))*priority*
 (case when k<now()+interval '1 hour' then 7 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=sharp.gr_market_params(provider,sharp.market_feed_enabled('PropLine')
   and sharp.market_feed_enabled('PropLineRequests')
   and not exists(select from sharp.gr_jobs where code=provider and sent>now()-interval '1 day'
     and (issue is not null or status<>200))),
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=40000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$;

CREATE OR REPLACE FUNCTION sharp.five_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare boot uuid; j record; lastlist sharp.five_jobs%rowtype; a record; body jsonb; rows_seen int;page_received int; err text; has_more boolean;
 api text; auth jsonb; rid bigint; budget int; page_no int; from_ts timestamptz;
begin
 if not pg_try_advisory_xact_lock(6263698) then return; end if;
 boot:=sharp.collector_epoch();
 update sharp.five_jobs set done=now(),issue='restart' where done is null and net_epoch is distinct from boot;
 for j in select g.*,r.status_code,r.content,r.created from sharp.five_jobs g
  left join net._http_response r on r.id=g.req and r.created>=g.sent
  where g.net_epoch=boot and g.done is null and (r.id is not null or g.sent<now()-interval '60 seconds') order by g.req loop
  rows_seen:=null;page_received:=null;err:=null;has_more:=null;
  if j.status_code=200 and j.sent>=now()-interval '60 seconds' then
   begin
    body:=j.content::jsonb;
    if body->>'success' is distinct from '1' then err:='invalid';
    elsif j.pid is null then
     if (body#>>'{pagination,page}')::int is distinct from j.pg then raise exception 'Wrong page';end if;
     page_received:=jsonb_array_length(body->'data');
     has_more:=(body#>>'{pagination,has_more}')::boolean;
     if has_more is null or (has_more and page_received=0) then raise exception 'Invalid pagination';end if;
     rows_seen:=sharp.five_list(body,j.sent);
    else rows_seen:=sharp.five_prices(body,j.pid,j.sent);
    end if;
   exception when others then err:=sqlstate;end;
  else err:=case when j.status_code=200 then 'stale' else coalesce(j.status_code::text,'timeout') end;
  end if;
  update sharp.five_jobs set done=now(),status=j.status_code,n=rows_seen,received=page_received,issue=err,more=has_more
    where req=j.req and sent=j.sent;
  -- Discard only consumed HTTP cache entries, never price or movement history.
  if err is null then delete from net._http_response where id=j.req and created=j.created;end if;
 end loop;
 delete from sharp.five_jobs where done<now()-interval '2 hours';
 delete from sharp.latest l using sharp.five_targets t,sharp.events e
 where l.event_id=t.eid and e.id=t.eid and l.book='BET365_5D'
  and (e.status<>'pre' or least(e.start_ts,t.kickoff)<=now() or l.source_at<now()-interval '60 minutes'
   or (e.home,e.away,e.league) is distinct from (t.home,t.away,t.league));
 update sharp.events e set status='ended',updated_at=now() from sharp.five_targets t
 where e.id=t.eid and e.ext_key='five:'||t.pid and e.status='pre' and e.start_ts<=now();
 delete from sharp.five_targets where kickoff<=now() or listed<now()-interval '90 minutes';
 if exists(select from sharp.five_jobs where (status in (401,403) and sent>now()-interval '1 hour')
   or (status=429 and sent>now()-interval '2 minutes')) or
  (select count(*) from sharp.five_jobs where done>now()-interval '90 seconds' and issue is not null)>=4 then return;end if;
 select least(3,9-count(*)) into budget from sharp.five_jobs where sent>now()-interval '61 seconds';
 if budget<=0 then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_5dollar_key';
 if nullif(api,'') is null then return;end if;
 auth:=jsonb_build_object('Authorization','Bearer '||api,'Accept','application/json');
 select * into lastlist from sharp.five_jobs where pid is null order by sent desc limit 1;
 if lastlist.req is null or (lastlist.done is not null and lastlist.sent<=now()-
    case when lastlist.more then interval '30 seconds' else interval '3 minutes' end) then
  page_no:=1; from_ts:=date_trunc('second',now());
  -- Follow has_more within the requested day, preserving the existing cadence and retry path.
  if lastlist.more and lastlist.issue is null and lastlist.win>now()-interval '24 hours' then
   page_no:=lastlist.pg+1;from_ts:=lastlist.win;
  end if;
  select net.http_get(url:='https://api.5dollarfootballapi.com/v1/fixtures',
   params:=jsonb_build_object('status','scheduled','include','odds','per_page','50','page',page_no::text,
    'start_time',extract(epoch from from_ts)::bigint::text,'end_time',extract(epoch from from_ts+interval '24 hours')::bigint::text),
   headers:=auth,timeout_milliseconds:=17000) into rid;
  insert into sharp.five_jobs(req,pg,win) values(rid,page_no,from_ts);
  budget:=budget-1;
 end if;
 -- Age-weighted rotation avoids starvation. Give the last hour and changed lines priority.
 for a in select t.pid from sharp.five_targets t join sharp.events e on e.id=t.eid
  where t.lines<>'{}'::jsonb and t.listed>now()-interval '25 minutes' and t.kickoff>now()+interval '20 seconds'
   and e.status='pre' and e.start_ts>now()+interval '20 seconds'
   and (e.home,e.away,e.league)=(t.home,t.away,t.league)
   and (t.polled is null or t.polled<now()-interval '60 seconds')
   and not exists(select from sharp.five_jobs q where q.pid=t.pid and q.done is null)
  order by extract(epoch from now()-coalesce(t.polled,t.listed-interval '8 minutes'))*
   (case when t.kickoff<now()+interval '1 hour' then 8 when t.kickoff<now()+interval '4 hours' then 3 else 1 end)*
   (case when t.moved then 4 else 1 end) desc,t.kickoff,t.pid limit budget loop
  select net.http_get(url:='https://api.5dollarfootballapi.com/v1/fixtures/'||a.pid||'/odds',
   headers:=auth,timeout_milliseconds:=17000) into rid;
  insert into sharp.five_jobs(req,pid) values(rid,a.pid);
  update sharp.five_targets set polled=now(),moved=false where pid=a.pid;
 end loop;
end $function$;

create or replace function sharp.gr_market_tick()
returns integer language plpgsql set search_path='' as $fn$
declare boot uuid; j record; raw jsonb; page jsonb; ids text[]; fixture_count int; pos int; batch jsonb;
        num int:=0; amount int:=0; page_end int; seen timestamptz;
begin
 if not sharp.market_feed_enabled('PropLine') or not pg_try_advisory_xact_lock(6263694) then return 0;end if;
 boot:=sharp.collector_epoch();
 update sharp.gr_jobs set market_checked_at=now(),market_error='restart'
  where done is not null and status=200 and issue is null and sent>now()-interval '5 minutes'
   and market_checked_at is null and net_epoch is distinct from boot;
 select g.req,g.sent,g.net_received,g.code,g.market_cursor,g.received,g.market_rows into j from sharp.gr_jobs g
 where g.net_epoch=boot and g.done is not null and g.status=200 and g.issue is null and g.sent>now()-interval '5 minutes'
  and g.market_checked_at is null order by g.sent,g.req limit 1 for update skip locked;
 if not found then return 0;end if;
 begin
  select r.created,r.content::jsonb into strict seen,raw from net._http_response r
   where r.id=j.req and r.created=j.net_received and r.created>=j.sent and r.status_code=200;
  fixture_count:=jsonb_array_length(raw);
  if fixture_count is distinct from j.received or fixture_count is null then raise exception 'partial response';end if;
  pos:=coalesce(j.market_cursor,0);
  -- Reject ambiguous IDs before slicing so duplicates on two pages cannot
  -- be paired. The affected job remains visible for diagnosis.
  select case when count(*)=count(distinct ev->>'id')
    and coalesce(bool_and(coalesce(ev->>'sport_key'=j.code and trim(ev->>'id')<>'',false)),true)
    then coalesce(array_agg(ev->>'id'),'{}'::text[]) end
    into ids from jsonb_array_elements(raw) ev;
  if ids is null then raise exception 'invalid scope or duplicate provider ID';end if;
  page_end:=pos;
  while page_end<fixture_count and page_end<pos+150 and amount<2600000 loop
   amount:=amount+pg_column_size(raw->page_end);
   page_end:=page_end+1;
  end loop;
  select coalesce(jsonb_agg(raw->i order by i),'[]'::jsonb) into page
   from generate_series(pos,page_end-1) i;
  for batch in select jsonb_agg(item) from sharp.gr_market_events(j.code,page,seen)
    with ordinality as x(item,idx) group by (idx-1)/8
  loop num:=num+sharp.record_market_batch('PropLine',batch);end loop;
  if page_end=fixture_count then perform sharp.market_close_missing('PropLine',j.code,ids,seen);end if;
  update sharp.gr_jobs set market_checked_at=case when page_end=fixture_count then seen end,market_cursor=page_end,
      market_rows=coalesce(j.market_rows,0)+num,market_error=null where req=j.req and sent=j.sent;
 exception when others then
  update sharp.gr_jobs set market_checked_at=now(),market_error=sqlstate where req=j.req and sent=j.sent;
  return -1;
 end;
 return num;
end $fn$;
revoke all on function sharp.gr_market_tick() from public,anon,authenticated;
