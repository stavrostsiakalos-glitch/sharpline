-- Four extra competition checks inside the existing UTC request allowance.
-- The regular rotation retains all 960 slots. Use only a confirmed daily balance.
-- Verified keys: https://prop-line.com/changelog (Copa del Rey, Coupe de France,
-- Coppa Italia, basketball_eurocup). Exact fixture names from the Movi board.
set local lock_timeout='1400ms';
update sharp.gr_leagues g set league='Euro Cup'
where g.code='basketball_eurocup' and g.sport='basket' and g.league='Eurocup'
  and g.polled is null and not exists(select from sharp.gr_fixtures f where f.code=g.code);

insert into sharp.gr_leagues(code,sport,league,priority) values
 ('soccer_spain_copa_del_rey','futbol','Spain Copa del Rey',1),
 ('soccer_france_coupe_de_france','futbol','France Cup',1),
 ('soccer_italy_coppa_italia','futbol','Coppa Italia',1)
on conflict(code) do nothing;

CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO '' SET jit TO off
AS $function$
declare extra_codes constant text[]:=array['basketball_eurocup','soccer_spain_copa_del_rey',
 'soccer_france_coupe_de_france','soccer_italy_coppa_italia']; boot uuid; j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text; wide boolean; received_count int; priced_count int;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 boot:=sharp.collector_epoch();
 update sharp.gr_jobs set done=now(),issue='restart' where done is null and net_epoch is distinct from boot;
 for j in select g.*,r.status_code,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req and r.created>=g.sent
 where g.net_epoch=boot and g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  wide:=j.code<>all(extra_codes) and sharp.market_feed_enabled('PropLine');
  nrows:=null;reason:=null;received_count:=null;priced_count:=null;
  quota:=case when (j.headers->>'x-daily-remaining') ~ '^[0-9]{1,6}$' then (j.headers->>'x-daily-remaining')::int
    when j.headers->>'x-daily-remaining' is null and (j.headers->>'x-ratelimit-remaining') ~ '^[0-9]{1,6}$'
      then (j.headers->>'x-ratelimit-remaining')::int end;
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
 if exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)) then
 -- A supplemental request may only follow a confirmed regular success. Keep
 -- 8 requests and one for every remaining UTC slot, even on a restart.
 if extract(epoch from now())-slot*90 not between 10 and 35 then return;end if;
 if not exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)
    and code<>all(extra_codes) and done is not null and issue is null and status=200
    and remaining between (959-slot%960)+9 and 1000)
  or exists(select from sharp.gr_jobs where done is null
    or (sent>=since and remaining<(959-slot%960)+9)
    or (sent>=to_timestamp(slot*90) and code=any(extra_codes))
    or (status in (401,403) and sent>now()-interval '1 hour')
    or (status=429 and sent>now()-interval '15 minutes'))
  or (select count(*) from sharp.gr_jobs where sent>=since)>=992
  or (select count(*) from sharp.gr_jobs where sent>=since and code=any(extra_codes))>=32
  then return;end if;
 with upcoming as (
  select g.code,g.polled,min(e.start_ts) k from sharp.gr_leagues g join sharp.events e
   on e.sport=g.sport and lower(e.league)=lower(g.league)
  where g.code=any(extra_codes) and e.ext_key like 'movi:%' and e.status='pre'
    and e.start_ts between now()+interval '1 minute' and now()+interval '72 hours'
    and (g.retry is null or g.retry<=now()) and (g.polled is null or g.polled<=now()-interval '12 minutes')
  group by g.code,g.polled
 ), demand as (
  select u.*, (select count(*) from sharp.gr_jobs jobs where jobs.code=u.code and jobs.sent>=since) n
  from upcoming u
 )
 select code into provider from demand
 where n<8 and (polled is null or polled<=now()-interval '4 hours'
   or (n%2=1 and polled>=now()-interval '40 minutes') or k<=now()+interval '75 minutes')
 order by (n%2=1 and polled>=now()-interval '40 minutes') desc nulls last,k,code limit 1;
 else
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
 and (f.kickoff<=now() or e.status<>'pre' or e.start_ts<=now() or l.source_at<now()-interval '60 minutes');
 delete from sharp.gr_jobs where sent<since-interval '7 days';
 if exists(select from sharp.gr_jobs where (sent>=to_timestamp(slot*90) or (done is null and code<>all(extra_codes)))
  or (sent>=since and remaining<=5) or (status in (401,403) and sent>now()-interval '1 hour') or (status=429 and sent>now()-interval '15 minutes'))
  or (select count(*) from sharp.gr_jobs where sent>=since and code<>all(extra_codes))>=960
  or (select count(*) from sharp.gr_jobs where sent>=since)>=992 then return;end if;
 -- Rotate one league per slot. Prefer small leagues, the final hour and recently moving fixtures.
 with upcoming as (
  select g.code,g.polled,g.priority,min(e.start_ts) k,max(e.last_move_ts) recent
  from sharp.gr_leagues g join sharp.events e on e.sport=g.sport and (g.league is null or lower(e.league)=lower(g.league))
  where g.code<>all(extra_codes) and e.ext_key like 'movi:%' and e.status='pre' and e.start_ts between now()+interval '1 minute' and now()+interval '72 hours'
   and (g.retry is null or g.retry<=now()) and (g.polled is null or g.polled<=now()-interval '3 minutes')
  group by g.code
 )
 select code into provider from upcoming
 order by (code='table_tennis' and (polled is null or polled<=now()-interval '6 minutes')) desc,
 polled is null desc,(polled<now()-interval '100 minutes') desc,extract(epoch from now()-coalesce(polled,now()-interval '1 day'))*priority*
 (case when k<now()+interval '1 hour' then 7 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 end if;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=sharp.gr_market_params(provider,provider<>all(extra_codes) and sharp.market_feed_enabled('PropLine')
   and sharp.market_feed_enabled('PropLineRequests')),
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=case when provider=any(extra_codes) then 15000 else 40000 end) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$;
