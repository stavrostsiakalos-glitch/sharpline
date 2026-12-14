-- Parse the HTTP array once. TOAST each original fixture separately so subsequent
-- workers never have to decompress the whole response to advance the cursor.
-- The private queue is logged. A committed page can finish after pg_net resets.
set local lock_timeout='1250ms';
do $lock$
begin
 perform pg_advisory_xact_lock(6263659);
 perform pg_advisory_xact_lock(6263694);
end $lock$;
alter table sharp.gr_jobs add column market_staged boolean,
 add column market_last_run timestamptz, add column market_retry_at timestamptz,
 add column market_failures int not null default 0;

create table sharp.gr_market_queue(
 req bigint not null, sent timestamptz not null, pos integer not null,
 provider_id text, valid_scope boolean not null, bytes integer not null, body text,
 primary key(req,sent,pos),
 foreign key(req,sent) references sharp.gr_jobs(req,sent) on delete cascade
);
alter table sharp.gr_market_queue enable row level security;
revoke all on sharp.gr_market_queue from public,anon,authenticated,service_role;

-- gr_apply needs a *single* league snapshot for fixture binding and withdrawal.
-- Project its existing gr_parse inputs only, keeping all bookmaker registrations.
-- All other markets, alternate lines and periods live in the unabridged queue.
create function sharp.gr_primary_piece(ev jsonb) returns jsonb
language sql immutable set search_path='' as $piece$
 select case when jsonb_typeof(ev->'bookmakers')='array' then
  (ev-'bookmakers') || jsonb_build_object('bookmakers',coalesce((
    select jsonb_agg(jsonb_build_object('key',b->'key','markets',coalesce((
      select jsonb_agg(m) from jsonb_array_elements(
        case when jsonb_typeof(b->'markets')='array' then b->'markets' end) m
      where m->>'line_type'='main' and m->>'key' in ('h2h','spreads','totals','half_time_full_time')
    ),'[]'::jsonb))) from jsonb_array_elements(ev->'bookmakers') b
  ),'[]'::jsonb)) else ev end
$piece$;
revoke all on function sharp.gr_primary_piece(jsonb) from public,anon,authenticated,service_role;

create function sharp.gr_stage_response(p_req bigint,p_sent timestamptz,p_code text,p_seen timestamptz,
 p_primary boolean,p_wide boolean,out received integer,out applied integer)
language plpgsql set search_path='' set work_mem='2MB' set jit=off as $stage$
declare row_in record; item jsonb; main jsonb[]:='{}'; matched boolean:=false;
 -- An explicit cursor prevents PL/pgSQL prefetching dozens of large fixtures.
 payload no scroll cursor for
   select a.raw::text as body,a.ord from net._http_response r
   left join lateral json_array_elements(r.content::json) with ordinality a(raw,ord) on true
   where r.id=p_req and r.created=p_seen and r.created>=p_sent and r.status_code=200
     and r.content is not null;
begin
 received:=0;
 open payload;
 loop
  fetch next from payload into row_in;
  exit when not found;
  matched:=true;
  if row_in.ord is null then continue;end if;
  received:=received+1;
  item:=row_in.body::jsonb;
  if p_wide then
   insert into sharp.gr_market_queue(req,sent,pos,provider_id,valid_scope,bytes,body)
    values(p_req,p_sent,received,item->>'id',
     coalesce(item->>'sport_key'=p_code and btrim(item->>'id')<>'',false),
     octet_length(row_in.body),row_in.body);
  end if;
  if p_primary then main[received]:=sharp.gr_primary_piece(item);end if;
 end loop;
 close payload;
 -- A missing HTTP reply is different from a valid empty array.
 if not matched then raise no_data_found;end if;
 item:=null;
 if p_primary then applied:=sharp.gr_apply(p_code,to_jsonb(main),p_seen);end if;
end $stage$;
revoke all on function sharp.gr_stage_response(bigint,timestamptz,text,timestamptz,boolean,boolean)
 from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO '' SET jit TO off
AS $function$
declare boot uuid; j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text; wide boolean; received_count int; priced_count int;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 boot:=sharp.collector_epoch();
 update sharp.gr_jobs set done=now(),issue='restart' where done is null and net_epoch is distinct from boot;
 for j in select g.*,r.status_code,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req and r.created>=g.sent
 where g.net_epoch=boot and g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  wide:=sharp.market_feed_enabled('PropLine');
  nrows:=null;reason:=null;received_count:=null;priced_count:=null;
  quota:=coalesce(j.headers->>'x-daily-remaining',j.headers->>'x-ratelimit-remaining')::int;
  if j.status_code=200 and j.sent>now()-interval '5 minutes' then
   begin
    select s.received,s.applied into strict received_count,nrows
    from sharp.gr_stage_response(j.req,j.sent,j.code,j.created,true,wide) s;
    select count(*) into priced_count from sharp.gr_fixtures f
     where f.code=j.code and f.kickoff>now() and exists(
       select from sharp.latest l where l.event_id=f.event_id and l.seen_at=j.created
        and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
     );
   exception when others then reason:=sqlstate;nrows:=null;priced_count:=null;received_count:=null;end;
  else reason:=coalesce(j.status_code::text,'timeout');end if;
  update sharp.gr_jobs set done=now(),status=j.status_code,n=nrows,issue=reason,remaining=quota,
    received=received_count,priced=priced_count,net_received=j.created,
    market_staged=wide and reason is null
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
   and sharp.market_feed_enabled('PropLineRequests')),
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=40000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$;

-- Keep one fixture atomic. Time/byte limits yield the worker to the next tick,
-- never truncate the list. Other leagues can progress between pages.
create or replace function sharp.gr_market_tick()
returns integer language plpgsql set search_path='' set work_mem='3MB' set jit=off as $worker$
declare j record; part record; ids text[]; v_pos int; page_end int; fixture_count int;
 page jsonb; batch jsonb; v_bytes integer; num integer:=0; unit integer; written integer;
 started timestamptz:=clock_timestamp(); fault text;
begin
 if not sharp.market_feed_enabled('PropLine') or not pg_try_advisory_xact_lock(6263694) then return 0;end if;
 select g.* into j from sharp.gr_jobs g
 where g.done is not null and g.status=200 and g.issue is null and g.market_checked_at is null
  and (g.market_staged or (g.market_staged is null and g.sent>now()-interval '5 minutes'))
  and (g.market_retry_at is null or g.market_retry_at<=now())
  and not exists(select from sharp.gr_jobs prior where prior.code=g.code and prior.sent<g.sent
   and prior.market_staged and prior.market_checked_at is null)
 order by coalesce(g.market_last_run,g.done),g.sent,g.req limit 1 for update of g skip locked;
 if not found then return 0;end if;
 v_pos:=coalesce(j.market_cursor,0);
 begin
  if j.net_received is null or j.net_received<j.sent then raise no_data_found;end if;
  if j.net_received<=now()-interval '60 minutes' then
   -- Aged out under the existing quote TTL. Never close a scope on a partial result.
   update sharp.gr_jobs set market_error='expired',market_checked_at=now()
    where req=j.req and sent=j.sent;
   delete from sharp.gr_market_queue where req=j.req and sent=j.sent;
   return -1;
  end if;
  if j.market_staged is null then
   -- Rolling deployment: finish the old worker's partial page without
   -- replaying gr_apply or binding a response from another server lifetime.
   if j.net_epoch is distinct from sharp.collector_epoch() then raise no_data_found;end if;
   perform sharp.gr_stage_response(j.req,j.sent,j.code,j.net_received,false,true);
   update sharp.gr_jobs set market_staged=true where req=j.req and sent=j.sent;
  end if;
  select count(*),case when count(*)=count(distinct q.provider_id)
    and coalesce(bool_and(q.valid_scope and (q.pos<=v_pos or q.body is not null)),true)
    and coalesce(max(q.pos),0)=count(*) and coalesce(min(q.pos),1)=1
    then coalesce(array_agg(q.provider_id order by q.pos),'{}'::text[]) end
    into fixture_count,ids from sharp.gr_market_queue q where q.req=j.req and q.sent=j.sent;
  if fixture_count is distinct from j.received or ids is null or v_pos>fixture_count or v_pos<0 then
   -- The logged snapshot is immutable. Retrying a malformed scope would
   -- block all subsequent polls of this league without repairing the input.
   update sharp.gr_jobs set market_error='invalid_scope',market_checked_at=now()
    where req=j.req and sent=j.sent;
   delete from sharp.gr_market_queue where req=j.req and sent=j.sent;
   return -1;
  end if;
  -- Finish multiple small pages while there is headroom under the
  -- scheduler's six-second timeout. Commit progress together at tick end.
  unit:=case when j.market_failures>0 then 256000 else 1200000 end;
  while v_pos<fixture_count loop
   page_end:=v_pos;v_bytes:=0;
   for part in select q.pos,q.bytes from sharp.gr_market_queue q
    where q.req=j.req and q.sent=j.sent and q.pos>v_pos order by q.pos limit least(32,150-(v_pos-coalesce(j.market_cursor,0)))
   loop
    exit when page_end>v_pos and v_bytes+part.bytes>unit;
    page_end:=part.pos;v_bytes:=v_bytes+part.bytes;
   end loop;
   if page_end<=v_pos then raise exception 'Missing page';end if;
   begin
    if page_end=v_pos+1 then
     select jsonb_build_array(q.body::jsonb) into strict page from sharp.gr_market_queue q
     where q.req=j.req and q.sent=j.sent and q.pos=page_end;
    else
     select jsonb_agg(q.body::jsonb order by q.pos) into page from sharp.gr_market_queue q
     where q.req=j.req and q.sent=j.sent and q.pos>v_pos and q.pos<=page_end;
    end if;
    written:=0;
    for batch in select jsonb_agg(item) from sharp.gr_market_events(j.code,page,j.net_received)
       with ordinality as x(item,idx) group by (idx-1)/8
    loop
     written:=written+sharp.record_market_batch('PropLine',batch);
    end loop;
    update sharp.gr_market_queue q set body=null where q.req=j.req and q.sent=j.sent
     and q.pos>v_pos and q.pos<=page_end;
    num:=num+written;v_pos:=page_end;page:=null;batch:=null;
   exception when query_canceled or others then
    fault:=sqlstate;exit;
   end;
   exit when v_pos-coalesce(j.market_cursor,0)>=150
    or clock_timestamp()-started>=interval '1800 milliseconds'
    or (v_pos<fixture_count and (select q.bytes from sharp.gr_market_queue q
      where q.req=j.req and q.sent=j.sent and q.pos=v_pos+1)>unit);
  end loop;
  if v_pos=fixture_count then
   perform sharp.market_close_missing('PropLine',j.code,ids,j.net_received);
   delete from sharp.gr_market_queue where req=j.req and sent=j.sent;
  end if;
 exception when others then
  -- This subtransaction has rolled back, including any provisional writes.
  fault:=sqlstate;num:=0;v_pos:=coalesce(j.market_cursor,0);
 end;
 update sharp.gr_jobs set market_last_run=clock_timestamp(),market_cursor=v_pos,
  market_rows=coalesce(j.market_rows,0)+num,market_error=fault,
  market_checked_at=case when fault is null and v_pos=fixture_count then j.net_received
    when fault='P0002' and j.market_staged is null then now() end,
  market_failures=case when fault is null then 0 else market_failures+1 end,
  market_retry_at=case when fault is not null then now()+least(120,10*(market_failures+1))*interval '1 second' end
 where req=j.req and sent=j.sent;
 return case when fault is null then num else -1 end;
end $worker$;
