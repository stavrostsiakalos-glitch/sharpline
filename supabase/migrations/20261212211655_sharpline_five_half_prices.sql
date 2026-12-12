-- Pro feed. No raw API bodies or credentials in the application schema.
set local lock_timeout='1400ms';
create table sharp.five_targets(
 pid bigint primary key, eid bigint not null unique references sharp.events(id) on delete cascade,
 kickoff timestamptz not null, league text not null, home text not null, away text not null,
 listed timestamptz not null, polled timestamptz, lines jsonb not null, moved boolean not null default false
);
create table sharp.five_jobs(
 req bigint primary key, pid bigint, sent timestamptz not null default now(), done timestamptz,
 status int, n int, issue text, pg int, win timestamptz, more boolean
);
create index five_jobs_recent on sharp.five_jobs(sent desc);
create index five_jobs_pending on sharp.five_jobs(req) where done is null;
alter table sharp.five_targets enable row level security;
alter table sharp.five_jobs enable row level security;
revoke all on sharp.five_targets,sharp.five_jobs from public,anon,authenticated;

-- Scheduled list prices are lines only. Match on both names, competition and kickoff.
create function sharp.five_list(body jsonb, stamp timestamptz) returns int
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
  where least(i.ko,e.start_ts)>now() and i.hm<>i.aw and i.hm<>'' and i.aw<>'' and i.listed_lines<>'{}'::jsonb
 )
 insert into sharp.five_targets as old(pid,eid,kickoff,league,home,away,listed,lines)
 select m.pid,m.eid,least(m.ko,m.start_ts),m.league,m.home,m.away,stamp,m.listed_lines from matches m
 where m.np=1 and m.ne=1 and not exists(select from sharp.five_targets t where t.eid=m.eid and t.pid<>m.pid)
 on conflict (pid) do update set kickoff=excluded.kickoff,listed=excluded.listed,
  lines=excluded.lines,moved=old.moved or old.lines<>excluded.lines
 where (old.eid,old.league,old.home,old.away)=(excluded.eid,excluded.league,excluded.home,excluded.away)
  and old.listed<excluded.listed;
 get diagnostics hits=row_count;
 return hits;
end $$;

-- Each closing pair is a current pre-match observation, not an opening-time backfill.
-- A spread is home-relative on the wire and selection-relative in the SharpLine rows.
create function sharp.five_parse(body jsonb, expected bigint)
returns table(mt text,sel text,ln numeric,od numeric)
language sql immutable set search_path='' as $$
 with book as (
  select b->'odds' odds,count(*) over() n from jsonb_array_elements(body#>'{data,bookmakers}') b
  where b->>'slug'='bet365' and body#>>'{data,fixture_id}'=expected::text and body->>'success'='1'
 ), markets as (
  select k.*,odds->k.key->'closing' c from book cross join (values
   ('asian_handicap_half','HDP','home','away'),('goal_line_half','TOT','over','under'),
   ('corner_line_half','COR','over','under')) k(key,market,a,b)
  where n=1 and odds->k.key->>'inplay' is null and odds->k.key->>'suspended_at' is null
 ), pairs as materialized (
  select market,a,b,(c->>'line')::numeric l,(c->>a)::numeric oa,(c->>b)::numeric ob from markets
  where jsonb_typeof(c->'line')='number' and jsonb_typeof(c->a)='number' and jsonb_typeof(c->b)='number'
 ), valid as (
  select * from pairs where l*4=trunc(l*4) and abs(l)<=40 and (market='HDP' or l>=0)
   and oa>1 and ob>1 and oa<=100 and ob<=100
 )
 select market,upper(a),l,oa from valid
 union all select market,upper(b),case when market='HDP' then -l else l end,ob from valid
$$;

create function sharp.five_prices(body jsonb, expected bigint, stamp timestamptz) returns int
language plpgsql set search_path='' as $$
declare target bigint; quotes jsonb;
begin
 if body#>>'{data,fixture_id}' is distinct from expected::text or jsonb_typeof(body#>'{data,bookmakers}') is distinct from 'array'
 then raise exception 'Unexpected fixture'; end if;
 select t.eid into target from sharp.five_targets t join sharp.events e on e.id=t.eid
 where t.pid=expected and e.status='pre' and e.sport='futbol' and e.ext_key like 'movi:%'
  and (e.home,e.away,e.league)=(t.home,t.away,t.league) and t.kickoff>now() and e.start_ts>now()
  and e.start_ts between t.kickoff and t.kickoff+interval '4 minutes'
  and t.listed>now()-interval '25 minutes' and stamp between now()-interval '60 seconds' and now();
 if target is null then return 0; end if;
 select coalesce(jsonb_agg(to_jsonb(p)),'[]') into quotes from sharp.five_parse(body,expected) p;
 -- An incomplete pair ends continuity for this source only. All history remains.
 delete from sharp.latest l where l.event_id=target and l.book='BET365_5D' and l.period='1H' and l.source_at<stamp
  and not exists(select from jsonb_array_elements(quotes) q where q->>'mt'=l.mtype and q->>'sel'=l.selection);
 with readings as materialized (
  select q.*,l.odds prior,l.source_at baseline,l.line old_line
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
end $$;

-- One serialized queue for listing and detail requests. At most nine per rolling
-- 61 seconds, including retries, leaving margin below the Pro limit of ten.
create function sharp.five_tick() returns void language plpgsql set search_path='' as $$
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
  where t.listed>now()-interval '25 minutes' and t.kickoff>now()+interval '20 seconds'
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
revoke all on function sharp.five_list(jsonb,timestamptz),sharp.five_parse(jsonb,bigint),
 sharp.five_prices(jsonb,bigint,timestamptz),sharp.five_tick() from public,anon,authenticated;
select cron.schedule('sharp_five_half','15 seconds','select sharp.five_tick()');
