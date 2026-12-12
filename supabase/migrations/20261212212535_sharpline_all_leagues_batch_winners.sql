-- Reuse the list response for full-match prices across every covered league.
-- No additional API calls. Only detail requests require available half-time lines.
set local lock_timeout='1400ms';
create function sharp.five_winners(body jsonb, stamp timestamptz) returns void
language plpgsql set search_path='' as $$
begin
 if stamp is null or stamp<now()-interval '60 seconds' or stamp>now() then return;end if;
 with incoming as materialized (
  select t.eid,x#>'{odds,1x2,closing}' c,x#>>'{odds,1x2,inplay}' live
  from jsonb_array_elements(body->'data') x join sharp.five_targets t on t.pid::text=x->>'id'
  where t.listed=stamp and t.kickoff>now() and x->>'status'='scheduled'
 ), valid as (
  select * from incoming where live is null and jsonb_typeof(c->'home')='number'
   and jsonb_typeof(c->'draw')='number' and jsonb_typeof(c->'away')='number'
   and (c->>'home')::numeric>1 and (c->>'draw')::numeric>1 and (c->>'away')::numeric>1
   and greatest((c->>'home')::numeric,(c->>'draw')::numeric,(c->>'away')::numeric)<1000
 ), missing as (
  delete from sharp.latest l using incoming i where l.event_id=i.eid and l.book='BET365_5D'
   and l.period='FT' and l.mtype='1X2' and l.source_at<stamp and not exists(select from valid v where v.eid=i.eid)
 ), readings as materialized (
  select v.eid,upper(s.side) sel,(v.c->>s.side)::numeric od,l.odds prior,l.source_at baseline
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
 on conflict(event_id,book,period,mtype,selection) do update set odds=excluded.odds,
 ts=case when old.odds<>excluded.odds then now() else old.ts end,seen_at=stamp,source_at=stamp,
 quote_at=case when old.odds<>excluded.odds then stamp else old.quote_at end,stage='pre';
end $$;
revoke all on function sharp.five_winners(jsonb,timestamptz) from public,anon,authenticated;

create or replace function sharp.five_list(body jsonb, stamp timestamptz) returns int
language plpgsql set search_path='' as $$
declare hits int;
begin
 if jsonb_typeof(body->'data') is distinct from 'array' then raise exception 'Missing fixtures'; end if;
 with incoming as materialized (
  select (x->>'id')::bigint pid,(x->>'kickoff_utc')::timestamptz ko,
   case x#>>'{league,name}' when 'Australia A-League' then 'A-League' else x#>>'{league,name}' end lg,
   sharp.gr_name('five',x#>>'{teams,home,name}') hm,sharp.gr_name('five',x#>>'{teams,away,name}') aw,
   jsonb_strip_nulls(jsonb_build_object('HDP',x#>'{odds,asian_handicap_half,closing}',
    'TOT',x#>'{odds,goal_line_half,closing}','COR',x#>'{odds,corner_line_half,closing}')) listed_lines
  from jsonb_array_elements(body->'data') x where x->>'status'='scheduled' and x->>'id' ~ '^[0-9]{1,18}$'
 ), matches as (
  select i.*,e.id eid,e.start_ts,e.league,e.home,e.away,count(*) over(partition by i.pid) np,count(*) over(partition by e.id) ne
  from incoming i join sharp.events e on e.status='pre' and e.sport='futbol' and e.ext_key like 'movi:%'
   and e.start_ts between i.ko-interval '4 minutes' and i.ko+interval '4 minutes'
   and lower(e.league)=lower(i.lg) and sharp.gr_name('five',e.home)=i.hm and sharp.gr_name('five',e.away)=i.aw
  where least(i.ko,e.start_ts)>now() and i.hm<>i.aw and i.hm<>'' and i.aw<>''
 )
 insert into sharp.five_targets as old(pid,eid,kickoff,league,home,away,listed,lines)
 select m.pid,m.eid,least(m.ko,m.start_ts),m.league,m.home,m.away,stamp,m.listed_lines from matches m
 where m.np=1 and m.ne=1 and not exists(select from sharp.five_targets t where t.eid=m.eid and t.pid<>m.pid)
 on conflict (pid) do update set kickoff=excluded.kickoff,listed=excluded.listed,
  lines=excluded.lines,moved=old.moved or old.lines<>excluded.lines
 where (old.eid,old.league,old.home,old.away)=(excluded.eid,excluded.league,excluded.home,excluded.away)
  and old.listed<excluded.listed;
 get diagnostics hits=row_count;
 perform sharp.five_winners(body,stamp);
 return hits;
end $$;

create or replace function sharp.five_tick() returns void language plpgsql set search_path='' as $$
declare j record; lastlist sharp.five_jobs%rowtype; a record; body jsonb; rows_seen int; err text; has_more boolean;
 api text; auth jsonb; rid bigint; budget int; page_no int; from_ts timestamptz;
begin
 if not pg_try_advisory_xact_lock(6263698) then return; end if;
 for j in select g.*,r.status_code,r.content from sharp.five_jobs g left join net._http_response r on r.id=g.req
  where g.done is null and (r.id is not null or g.sent<now()-interval '60 seconds') order by g.req loop
  rows_seen:=null;err:=null;has_more:=null;
  if j.status_code=200 and j.sent>=now()-interval '60 seconds' then
   begin
    body:=j.content::jsonb;
    if body->>'success' is distinct from '1' then err:='invalid';
    elsif j.pid is null then
     if (body#>>'{pagination,page}')::int is distinct from j.pg then raise exception 'Wrong page';end if;
     rows_seen:=sharp.five_list(body,j.sent);has_more:=(body#>>'{pagination,has_more}')::boolean;
    else rows_seen:=sharp.five_prices(body,j.pid,j.sent);
    end if;
   exception when others then err:=sqlstate;end;
  else err:=case when j.status_code=200 then 'stale' else coalesce(j.status_code::text,'timeout') end;
  end if;
  update sharp.five_jobs set done=now(),status=j.status_code,n=rows_seen,issue=err,more=has_more where req=j.req;
  -- Discard only consumed HTTP cache entries, never price or movement history.
  if err is null then delete from net._http_response where id=j.req;end if;
 end loop;
 delete from sharp.five_jobs where done<now()-interval '2 hours';
 delete from sharp.latest l using sharp.five_targets t,sharp.events e
 where l.event_id=t.eid and e.id=t.eid and l.book='BET365_5D'
  and (e.status<>'pre' or least(e.start_ts,t.kickoff)<=now() or l.source_at<now()-interval '60 minutes'
   or (e.home,e.away,e.league) is distinct from (t.home,t.away,t.league));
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
  if lastlist.more and lastlist.pg<30 and lastlist.win>now()-interval '20 minutes' then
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
end $$;
