-- A 5Dollar fixture has its own identity and prices. Exact, unambiguous matches
-- may share a host. Never reassign a live binding because a later feed arrived.
set local lock_timeout='1400ms';
alter table sharp.five_jobs add column if not exists received integer;
alter table sharp.five_targets add column if not exists provider_kickoff timestamptz;

create or replace function sharp.five_winner(x jsonb) returns jsonb
language sql immutable set search_path='' as $function$
 select case when market->>'inplay' is null and market->>'suspended_at' is null
   and jsonb_typeof(c->'home')='number' and jsonb_typeof(c->'draw')='number' and jsonb_typeof(c->'away')='number'
  then case when least((c->>'home')::numeric,(c->>'draw')::numeric,(c->>'away')::numeric)>1
   and greatest((c->>'home')::numeric,(c->>'draw')::numeric,(c->>'away')::numeric)<1000 then c end end
 from (select x#>'{odds,1x2}' market,x#>'{odds,1x2,closing}' c) q
$function$;
revoke all on function sharp.five_winner(jsonb) from public,anon,authenticated;

create or replace function sharp.five_list(body jsonb, stamp timestamptz) returns integer
language plpgsql set search_path='' as $function$
declare hits int;
begin
 if jsonb_typeof(body->'data') is distinct from 'array' then raise exception 'Missing fixtures'; end if;
 if body->>'success' is distinct from '1' or stamp is null or stamp not between now()-interval '60 seconds' and now()
 then return 0; end if;
 with raw as materialized (
  select x,(x->>'id')::bigint pid,count(*) over(partition by (x->>'id')::bigint) n,
   case when pg_catalog.pg_input_is_valid(x->>'kickoff_utc','timestamptz') then (x->>'kickoff_utc')::timestamptz end ko,
   case trim(x#>>'{league,name}') when 'Australia A-League' then 'A-League' else trim(x#>>'{league,name}') end lg,
   trim(x#>>'{teams,home,name}') home,trim(x#>>'{teams,away,name}') away,
   sharp.gr_name('five',x#>>'{teams,home,name}') hm,sharp.gr_name('five',x#>>'{teams,away,name}') aw,
   -- The list contains numeric half-time lines, not prices. A listed line
   -- queues the existing detail call and can never produce a tick by itself.
   coalesce((select jsonb_object_agg(k.mt,x->'odds'->k.key->'closing')
     from (values('asian_handicap_half','HDP'),('goal_line_half','TOT'),('corner_line_half','COR')) k(key,mt)
     where jsonb_typeof(x->'odds'->k.key->'closing')='number'
      and x->'odds'->k.key->>'suspended_at' is null and x->'odds'->k.key->>'inplay' is null),'{}'::jsonb) listed_lines
  from jsonb_array_elements(body->'data') x where x->>'id' ~ '^[1-9][0-9]{0,17}$'
 ), incoming as materialized (
  select i.*,t.eid bound,t.kickoff prior_ko,t.provider_kickoff prev_provider
  from raw i left join sharp.five_targets t on t.pid=i.pid
  where i.n=1 and i.x->>'status'='scheduled' and i.ko>now() and isfinite(i.ko)
   and i.hm<>i.aw and i.hm<>'' and i.aw<>'' and i.lg<>''
   and (t.pid is null or t.listed<stamp)
   and (t.pid is not null or sharp.five_winner(i.x) is not null or i.listed_lines<>'{}'::jsonb)
 ), candidates as materialized (
  select i.pid,e.id eid,e.start_ts,e.league,e.home,e.away,
   count(*) over(partition by i.pid) np,count(*) over(partition by e.id) ne
  from incoming i join sharp.events e on e.status='pre' and e.sport='futbol'
   and (e.ext_key like 'movi:%' or e.ext_key like 'pl:%' or e.ext_key like 'ol:%')
   and e.start_ts>now() and e.start_ts between i.ko-interval '4 minutes' and i.ko+interval '4 minutes'
   and lower(e.league)=lower(i.lg) and sharp.gr_name('five',e.home)=i.hm and sharp.gr_name('five',e.away)=i.aw
   and (i.bound is null or i.bound=e.id)
   -- The durable key survives a gap longer than the transient target cache.
   and (i.bound is not null or not exists(select from sharp.events own_event where own_event.ext_key='five:'||i.pid))
 ), matched as materialized (
  select c.* from candidates c join incoming i using(pid)
  where (i.bound=c.eid or (i.bound is null and c.np=1 and c.ne=1))
   and not exists(select from sharp.five_targets t where t.eid=c.eid and t.pid<>c.pid)
 ), own as (
  insert into sharp.events as old(ext_key,sport,league,home,away,start_ts,status,updated_at)
  select 'five:'||i.pid,'futbol',i.lg,i.home,i.away,i.ko,'pre',stamp
  from incoming i left join sharp.events host on host.id=i.bound
  where (i.bound is null or host.ext_key='five:'||i.pid)
   and not exists(select from matched m where m.pid=i.pid)
   and not exists(select from sharp.events alt join sharp.five_targets t on t.eid=alt.id
                  where alt.ext_key='five:'||i.pid and t.pid<>i.pid)
  on conflict(ext_key) do update set start_ts=excluded.start_ts,updated_at=excluded.updated_at
  where old.status='pre' and old.updated_at<=excluded.updated_at
   and (old.sport,old.league,old.home,old.away)=(excluded.sport,excluded.league,excluded.home,excluded.away)
  returning id eid,ext_key,start_ts,league,home,away
 ), hosts as (
  select pid,eid,start_ts,league,home,away from matched
  union all select substring(ext_key from 6)::bigint,eid,start_ts,league,home,away from own
 ), written as (
  insert into sharp.five_targets as old(pid,eid,kickoff,provider_kickoff,league,home,away,listed,lines)
  select i.pid,h.eid,least(i.ko,h.start_ts),i.ko,h.league,h.home,h.away,stamp,i.listed_lines
  from incoming i join hosts h using(pid)
  on conflict(pid) do update set kickoff=excluded.kickoff,provider_kickoff=excluded.provider_kickoff,
   listed=excluded.listed,lines=excluded.lines,moved=old.moved or old.lines<>excluded.lines
  where (old.eid,old.league,old.home,old.away)=(excluded.eid,excluded.league,excluded.home,excluded.away)
   and old.listed<excluded.listed
  returning pid,eid,kickoff
 ), reset as (
  -- A new binding or rescheduled fixture needs a new baseline. A vanished
  -- half-time line also ends its continuity, even before the next detail call.
  delete from sharp.latest l using written w,incoming i
  where w.pid=i.pid and l.event_id=w.eid and l.book='BET365_5D' and l.source_at<stamp
   and (i.bound is null or i.prior_ko<>w.kickoff or i.prev_provider<>i.ko
    or (l.period='1H' and not (i.listed_lines ? l.mtype)))
 )
 select count(*) into hits from written;
 perform sharp.five_winners(body,stamp);
 return hits;
end $function$;

CREATE OR REPLACE FUNCTION sharp.five_winners(body jsonb, stamp timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if body->>'success' is distinct from '1' or stamp is null or stamp<now()-interval '60 seconds' or stamp>now() then return;end if;
 with incoming as materialized (
  select t.eid,sharp.five_winner(x) c,count(*) over(partition by t.eid) n
  from jsonb_array_elements(body->'data') x join sharp.five_targets t on t.pid::text=x->>'id'
  join sharp.events e on e.id=t.eid
  where t.listed=stamp and t.kickoff>now() and x->>'status'='scheduled'
   and e.status='pre' and e.sport='futbol' and e.start_ts>now()
   and (e.home,e.away,e.league)=(t.home,t.away,t.league)
 ), valid as (
  select * from incoming where n=1 and c is not null
 ), missing as (
  delete from sharp.latest l using incoming i where l.event_id=i.eid and l.book='BET365_5D'
   and l.period='FT' and l.mtype='1X2' and l.source_at<stamp and not exists(select from valid v where v.eid=i.eid)
 ), readings as materialized (
  select v.eid,upper(s.side) sel,(v.c->>s.side)::numeric od,case when l.stage='pre' and l.line is null then l.odds end prior,l.source_at baseline
  from valid v cross join (values('home'),('draw'),('away')) s(side)
  left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=(v.eid,'BET365_5D','FT','1X2',upper(s.side))
  where l.source_at is null or l.source_at<stamp
 ), ticks as (
  insert into sharp.tick_samples(event_id,book,period,mtype,selection,line,odds,stage)
  select eid,'BET365_5D','FT','1X2',sel,null,od,'pre' from readings where prior is distinct from od
 ), moves as (
  insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,pct,stage,baseline_stage,baseline_at,source_at,quote_at,observed_at)
  select eid,'BET365_5D','FT','1X2',sel,null,null,prior,od,round(100*(od-prior)/prior,2),
   'pre','pre',baseline,stamp,stamp,stamp from readings
  where prior>1 and baseline>=stamp-interval '15 minutes' and baseline<stamp and prior<>od
  returning event_id
 ), touched as (
  update sharp.events set last_move_ts=now() where id in(select event_id from moves)
 )
 insert into sharp.latest as old(event_id,book,period,mtype,selection,line,odds,stage,seen_at,source_at,quote_at)
 select eid,'BET365_5D','FT','1X2',sel,null,od,'pre',stamp,stamp,stamp from readings
 on conflict(event_id,book,period,mtype,selection) do update set odds=excluded.odds,line=null,
 ts=case when old.odds<>excluded.odds then now() else old.ts end,seen_at=stamp,source_at=stamp,
 quote_at=case when old.odds<>excluded.odds then stamp else old.quote_at end,stage='pre';
end $function$;

CREATE OR REPLACE FUNCTION sharp.five_prices(body jsonb, expected bigint, stamp timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare target bigint; quotes jsonb;
begin
 if body#>>'{data,fixture_id}' is distinct from expected::text or jsonb_typeof(body#>'{data,bookmakers}') is distinct from 'array'
 then raise exception 'Unexpected fixture'; end if;
 select t.eid into target from sharp.five_targets t join sharp.events e on e.id=t.eid
 where t.pid=expected and e.status='pre' and e.sport='futbol' and (e.ext_key like 'movi:%' or e.ext_key like 'pl:%' or e.ext_key like 'ol:%' or e.ext_key='five:'||t.pid)
  and t.listed<=stamp and body->>'success'='1'
  and (e.home,e.away,e.league)=(t.home,t.away,t.league) and t.kickoff>now() and e.start_ts>now()
  and e.start_ts between t.kickoff and t.kickoff+interval '4 minutes'
  and t.listed>now()-interval '25 minutes' and stamp between now()-interval '60 seconds' and now();
 if target is null then return 0; end if;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]') into quotes from sharp.five_parse(body,expected) p;
 -- An incomplete pair ends continuity for this source only. All history remains.
 delete from sharp.latest l where l.event_id=target and l.book='BET365_5D' and l.period='1H' and l.source_at<stamp
  and not exists(select from jsonb_array_elements(quotes) q where q->>'mt'=l.mtype and q->>'sel'=l.selection);
 with readings as materialized (
  select q.*,case when l.stage='pre' and l.line is not null then l.odds end prior,l.source_at baseline,l.line old_line
  from jsonb_to_recordset(quotes) q(mt text,sel text,ln numeric,od numeric)
  left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=(target,'BET365_5D','1H',q.mt,q.sel)
  where l.source_at is null or l.source_at<stamp
 ), ticks as (
  insert into sharp.tick_samples(event_id,book,period,mtype,selection,line,odds,stage)
  select target,'BET365_5D','1H',mt,sel,ln,od,'pre' from readings
  where prior is distinct from od or old_line is distinct from ln
 ), moves as (
  insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,pct,stage,baseline_stage,baseline_at,source_at,quote_at,observed_at)
  select target,'BET365_5D','1H',mt,sel,old_line,ln,prior,od,round(100*(od-prior)/prior,2),
   'pre','pre',baseline,stamp,stamp,stamp from readings
  where prior>1 and baseline>=stamp-interval '60 minutes' and baseline<stamp and (old_line is distinct from ln or prior<>od)
  returning event_id
 ), touched as (
  update sharp.events set last_move_ts=now() where id in(select event_id from moves)
 )
 insert into sharp.latest as old(event_id,book,period,mtype,selection,line,odds,stage,seen_at,source_at,quote_at)
 select target,'BET365_5D','1H',mt,sel,ln,od,'pre',stamp,stamp,stamp from readings
 on conflict(event_id,book,period,mtype,selection) do update set odds=excluded.odds,line=excluded.line,
 ts=case when old.odds<>excluded.odds or old.line is distinct from excluded.line then now() else old.ts end,
 seen_at=stamp,source_at=stamp,stage='pre',
 quote_at=case when old.odds<>excluded.odds or old.line is distinct from excluded.line then stamp else old.quote_at end;
 return jsonb_array_length(quotes);
end $function$;

CREATE OR REPLACE FUNCTION sharp.five_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j record; lastlist sharp.five_jobs%rowtype; a record; body jsonb; rows_seen int;page_received int; err text; has_more boolean;
 api text; auth jsonb; rid bigint; budget int; page_no int; from_ts timestamptz;
begin
 if not pg_try_advisory_xact_lock(6263698) then return; end if;
 for j in select g.*,r.status_code,r.content from sharp.five_jobs g left join net._http_response r on r.id=g.req
  where g.done is null and (r.id is not null or g.sent<now()-interval '60 seconds') order by g.req loop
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
  update sharp.five_jobs set done=now(),status=j.status_code,n=rows_seen,received=page_received,issue=err,more=has_more where req=j.req;
  -- Discard only consumed HTTP cache entries, never price or movement history.
  if err is null then delete from net._http_response where id=j.req;end if;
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
