-- Hourly full-time football prices from OddFeeds. The external key belongs
-- exclusively to the edge runtime. Database tickets are short-lived and single use.
create table sharp.oddfeeds_runs(
 req bigint primary key, queued timestamptz not null default now(), ticket_hash bytea,
 claimed timestamptz, finished timestamptz, charged integer not null default 0,
 result text, stats jsonb, retry_at timestamptz
);
create table sharp.oddfeeds_state(
 singleton boolean primary key default true check(singleton),
 leagues jsonb not null default '[]', matches jsonb not null default '[]',
 leagues_at timestamptz, matches_at timestamptz
);
insert into sharp.oddfeeds_state default values;
create table sharp.oddfeeds_links(
 event_id bigint primary key references sharp.events(id) on delete cascade,
 provider_id bigint not null unique, home text not null, away text not null, league text not null,
 kickoff timestamptz not null, seen_at timestamptz not null
);
alter table sharp.oddfeeds_runs enable row level security;
alter table sharp.oddfeeds_state enable row level security;
alter table sharp.oddfeeds_links enable row level security;
revoke all on sharp.oddfeeds_runs,sharp.oddfeeds_state,sharp.oddfeeds_links from public,anon,authenticated;
grant select,insert,update,delete on sharp.oddfeeds_runs,sharp.oddfeeds_state,sharp.oddfeeds_links to service_role;

create function sharp.oddfeeds_queue() returns bigint language plpgsql set search_path='' as $f$
declare ticket text; rid bigint;
begin
 if not pg_try_advisory_xact_lock(781035435) then return null; end if;
 update sharp.oddfeeds_runs set result='expired',ticket_hash=null,finished=now()
 where finished is null and queued<now()-interval '3 minutes';
 if exists(select from sharp.oddfeeds_runs where retry_at>now() or
   date_trunc('minute',queued)>date_trunc('minute',now())-interval '60 minutes') then return null; end if;
 delete from sharp.oddfeeds_runs where queued<now()-interval '62 days';
 if (select coalesce(sum(charged),0) from sharp.oddfeeds_runs where queued>=now()-interval '31 days')>=950
 then return null; end if;
 ticket:=encode(extensions.gen_random_bytes(32),'hex');
 select net.http_post(
   url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/poll-oddfeeds',
   headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),
   body:='{}'::jsonb,timeout_milliseconds:=55000
 ) into rid;
 insert into sharp.oddfeeds_runs(req,ticket_hash) values(rid,extensions.digest(ticket,'sha256'));
 return rid;
end $f$;
revoke all on function sharp.oddfeeds_queue() from public,anon,authenticated,service_role;

create function sharp.oddfeeds_claim(p_ticket text) returns jsonb language plpgsql set search_path='' as $f$
declare rid bigint; state sharp.oddfeeds_state; refresh boolean; discover boolean; cost integer;
begin
 if p_ticket is null or p_ticket !~ '^[0-9a-f]{64}$' then return null; end if;
 update sharp.oddfeeds_runs set claimed=now(),ticket_hash=null where
  ticket_hash=extensions.digest(p_ticket,'sha256') and claimed is null and finished is null
  and queued>=now()-interval '2 minutes' returning req into rid;
 if not found then return null; end if;
 select * into strict state from sharp.oddfeeds_state where singleton for update;
 refresh:=state.leagues_at is null or state.leagues_at<now()-interval '11 hours 55 minutes';
 discover:=refresh or state.matches_at is null or state.matches_at<now()-interval '5 hours 55 minutes';
 -- Precharge the maximum number of calls, including any network failures.
 cost:=1+refresh::int+discover::int;
 if (select coalesce(sum(charged),0) from sharp.oddfeeds_runs where queued>=now()-interval '31 days')+cost>950 then
  update sharp.oddfeeds_runs set finished=now(),result='quota' where req=rid;
  return null;
 end if;
 update sharp.oddfeeds_runs set charged=cost where req=rid;
 return jsonb_build_object('req',rid,'need_leagues',refresh,'need_matches',discover,
      'leagues',state.leagues,'matches',case when discover then '[]'::jsonb else state.matches end);
end $f$;
revoke all on function sharp.oddfeeds_claim(text) from public,anon,authenticated;
grant execute on function sharp.oddfeeds_claim(text) to service_role;

create function sharp.oddfeeds_finish(p_id bigint,p_payload jsonb) returns integer
language plpgsql set search_path='' as $f$
declare
 stamp timestamptz:=now(); outcome text:=p_payload->>'result';
 x record; target sharp.events; prior sharp.oddfeeds_links;
 linked int:=0; own int:=0; companies int:=0; markets int:=0; moves_n int:=0;
 offered text[]:='{}'; accepted bigint[]:='{}'; continuous boolean; valid_offers jsonb; inserted int;
begin
 perform 1 from sharp.oddfeeds_runs where req=p_id and claimed>=stamp-interval '3 minutes'
  and finished is null for update;
 if not found then return null; end if;
 if outcome is null or outcome !~ '^[a-z0-9_]{1,48}$' then raise exception 'Invalid poll status'; end if;
 if outcome='ok' and jsonb_typeof(p_payload->'events')='array'
    and jsonb_array_length(p_payload->'events') between 1 and 25 then
  for x in
    select s.*,count(*) over(partition by id) copies from jsonb_to_recordset(p_payload->'events')
     s(id bigint,home text,away text,league text,country text,ko timestamptz,prices jsonb)
     order by id
  loop
   if x.copies<>1 or x.id is null or x.id<=0 or x.ko is null or x.ko<=stamp or x.ko>stamp+interval '4 days'
    or least(length(coalesce(x.home,'')),length(coalesce(x.away,'')),length(coalesce(x.league,'')))<1
    or greatest(length(x.home),length(x.away),length(x.league))>240 or x.home=x.away
    or jsonb_typeof(x.prices) is distinct from 'array' then continue; end if;
   select jsonb_agg(q) into valid_offers from (
    select b.*,count(*) over(partition by book) copies from jsonb_to_recordset(x.prices)
      b(book text,name text,h numeric,d numeric,a numeric,source_at timestamptz)
   ) q where q.copies=1 and q.book ~ '^OF_[A-Z0-9]{1,60}$' and q.name ~ '^[^<>[:cntrl:]]{1,100}$'
     and q.h>1 and q.d>1 and q.a>1 and 1/q.h+1/q.d+1/q.a between 0.9 and 1.35
     and q.source_at<=stamp+interval '5 seconds' and q.source_at<x.ko;
   if valid_offers is null then continue; end if;

   -- Only match an unambiguous fixture of the same competition, orientation and time.
   -- Prefer MoviOdds over other exact duplicates. Do not mix first and reserve teams.
   select e.* into target from sharp.events e join (
    select a.id, dense_rank() over(order by pr) as priority,count(*) over(partition by pr) as copies
    from (
     select f.id,case split_part(f.ext_key,':',1) when 'movi' then 1 when 'pl' then 2
       when 'five' then 3 when '1xbet' then 4 else 5 end pr
     from sharp.events f where f.sport='futbol' and f.status='pre' and f.start_ts>stamp
       and f.start_ts between x.ko-interval '4 minutes' and x.ko+interval '4 minutes'
       and split_part(f.ext_key,':',1) in ('movi','pl','five','1xbet','ol')
       and lower(f.league)=lower(x.league)
       and sharp.oddslink_name(f.home)=sharp.oddslink_name(x.home)
       and sharp.oddslink_name(f.away)=sharp.oddslink_name(x.away)
    ) a
   ) ranked on ranked.id=e.id and ranked.priority=1 and ranked.copies=1;
   if not found then
    insert into sharp.events as prev(ext_key,sport,league,home,away,start_ts,status,updated_at)
      values('of:'||x.id,'futbol',x.league,x.home,x.away,x.ko,'pre',stamp)
    on conflict(ext_key) do update set start_ts=excluded.start_ts,updated_at=stamp
      where prev.sport='futbol' and prev.status='pre' and prev.start_ts>stamp
       and (prev.home,prev.away,prev.league)=(excluded.home,excluded.away,excluded.league)
    returning * into target;
   end if;
   if target.id is null or target.id=any(accepted) then continue; end if;
   select * into prior from sharp.oddfeeds_links where event_id=target.id;
   continuous:=found and prior.provider_id=x.id and prior.seen_at>stamp-interval '90 minutes'
     and (prior.home,prior.away,prior.league)=(target.home,target.away,target.league)
     and abs(extract(epoch from prior.kickoff-x.ko))<=240;
   delete from sharp.oddfeeds_links where provider_id=x.id and event_id<>target.id;
   insert into sharp.oddfeeds_links(event_id,provider_id,home,away,league,kickoff,seen_at)
    values(target.id,x.id,target.home,target.away,target.league,x.ko,stamp)
   on conflict(event_id) do update set provider_id=excluded.provider_id,home=excluded.home,
    away=excluded.away,league=excluded.league,kickoff=excluded.kickoff,seen_at=stamp;
   insert into sharp.books(code,name,kind)
    select book,name,case when book='OF_PINNACLE' then 'sharp' else 'soft' end
    from jsonb_to_recordset(valid_offers) q(book text,name text) order by book on conflict(code) do nothing;

   offered:=offered||array(select target.id::text||':'||book from jsonb_to_recordset(valid_offers) q(book text));
   with offers as materialized (
    select * from jsonb_to_recordset(valid_offers) b(book text,h numeric,d numeric,a numeric,source_at timestamptz)
    where not continuous or not exists (
      select from sharp.latest l where l.event_id=target.id and l.book=b.book and l.period='FT' and l.mtype='1X2'
       and (l.source_at>b.source_at or (l.source_at=b.source_at and l.odds<>
         case l.selection when 'HOME' then b.h when 'AWAY' then b.a else b.d end)))
   ), readings as materialized (
    select b.book,q.sel,q.od,b.source_at,l.odds was,l.seen_at last_seen,l.source_at was_at,
      (continuous and l.seen_at=prior.seen_at and l.stage='pre' and l.line is null) as same
    from offers b cross join lateral (values('HOME',b.h),('DRAW',b.d),('AWAY',b.a)) q(sel,od)
    left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=(target.id,b.book,'FT','1X2',q.sel)
   ), samples as (
    insert into sharp.tick_samples(event_id,book,period,mtype,selection,line,odds,stage,ts)
     select target.id,book,'FT','1X2',sel,null,od,'pre',stamp from readings
      where same is not true or was is distinct from od
   ), moves as (
    insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,
      pct,stage,baseline_stage,baseline_at,source_at,quote_at,observed_at,ts)
    select target.id,book,'FT','1X2',sel,null,null,was,od,round(100*(od-was)/was,2),
      'pre','pre',last_seen,source_at,source_at,stamp,stamp from readings
     where same and was>1 and was<>od and source_at>was_at and source_at>=last_seen-interval '5 seconds'
    returning event_id
   ), prices as (
    insert into sharp.latest as old(event_id,book,period,mtype,selection,line,odds,stage,seen_at,source_at,quote_at,ts)
    select target.id,book,'FT','1X2',sel,null,od,'pre',stamp,source_at,source_at,stamp from readings
    on conflict(event_id,book,period,mtype,selection) do update set
     ts=case when continuous and old.odds=excluded.odds and old.seen_at=prior.seen_at then old.ts else stamp end,
     odds=excluded.odds,line=null,stage='pre',seen_at=stamp,source_at=excluded.source_at,quote_at=excluded.quote_at
    returning book
   ) select count(*) into inserted from moves;
   if inserted>0 then
    update sharp.events set last_move_ts=stamp where id=target.id;
    moves_n:=moves_n+inserted;
   end if;
   accepted:=array_append(accepted,target.id);
  end loop;
  select count(distinct l.event_id),count(distinct l.event_id) filter(where e.ext_key like 'of:%'),
    count(distinct l.book),count(*)/3 into linked,own,companies,markets
  from sharp.latest l join sharp.events e on e.id=l.event_id where l.event_id=any(accepted)
    and left(l.book,3)='OF_' and l.seen_at=stamp;
  if linked>0 then
   -- Missing operators break the previous baseline. Archive and ticks are retained.
   -- A late reply cannot erase an accepted newer quote or extend its original time.
   delete from sharp.latest where left(book,3)='OF_' and period='FT' and mtype='1X2' and seen_at<stamp
    and (seen_at<=stamp-interval '90 minutes' or not ((event_id::text||':'||book)=any(offered)));
   delete from sharp.oddfeeds_links where seen_at<stamp;
  else outcome:='no_valid_prices'; end if;
 elsif outcome='ok' then outcome:='empty'; end if;
 if jsonb_typeof(p_payload->'leagues')='array' and jsonb_array_length(p_payload->'leagues') between 1 and 100 then
  update sharp.oddfeeds_state set leagues=p_payload->'leagues',leagues_at=stamp;
 end if;
 if jsonb_typeof(p_payload->'matches')='array' and jsonb_array_length(p_payload->'matches') between 1 and 3000 then
  update sharp.oddfeeds_state set matches=p_payload->'matches',matches_at=stamp;
 end if;
 update sharp.oddfeeds_runs set finished=stamp,result=outcome,
   stats=jsonb_build_object('events',linked,'standalone',own,'books',companies,'markets',markets,'moves',moves_n,
    'discovery',p_payload->'counts'),
   retry_at=case when coalesce((p_payload->>'retry')::int,0)>0 then
    stamp+make_interval(secs=>(p_payload->>'retry')::int) end where req=p_id;
 return linked;
end $f$;
revoke all on function sharp.oddfeeds_finish(bigint,jsonb) from public,anon,authenticated;
grant execute on function sharp.oddfeeds_finish(bigint,jsonb) to service_role;
CREATE OR REPLACE FUNCTION sharp.feed_book_list()
 RETURNS TABLE(book text, label text, feed text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with ol as (
   select distinct u.code from sharp.oddslink_runs r
   cross join lateral unnest(r.received_books) u(code)
   union select p.book from sharp.oddslink_prices p
   union select b.code from sharp.books b where left(b.code,3)='OL_' or b.code='PINNACLE_OL'
 )
 select b.code,b.name,
   case when left(b.code,3)='PL_' or b.code in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') then 'PropLine'
        when b.code='BET365_5D' then '5DollarFootballAPI'
        when b.code='BET365_MOVI' then 'MoviOdds'
        when b.code in ('1XBET','22BET') then '1xBet'
        when b.code='PINNACLE' then 'PinnFeed'
        when left(b.code,3)='OF_' then 'OddFeeds'
        else 'InferSports' end
 from sharp.books b where left(b.code,3)<>'OL_' and b.code<>'PINNACLE_OL'
   and b.code ~ '^[A-Z0-9][A-Z0-9_-]*$'
 union all
 select ol.code,case when ol.code='PINNACLE_OL' then 'Pinnacle'
         else initcap(replace(substr(ol.code,4),'_',' ')) end,'OddsLink'
 from ol where ol.code='PINNACLE_OL' or ol.code ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$'
 order by 3,2,1
$function$
;

CREATE OR REPLACE FUNCTION sharp.world_fixtures()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select e.id,e.sport,e.league,e.home,e.away,e.start_ts,e.status,
   case when split_part(e.ext_key,':',1) in ('movi','pl','five','ol','of','is','1xbet')
        then split_part(e.ext_key,':',1) end source_prefix,
   (e.status='live' or e.updated_at>now()-interval '6 hours')
    and (e.ext_key not like 'movi:%' or exists(
      select 1 from sharp.movi_bindings b cross join sharp.movi_poll_state s
      where b.event_id=e.id and b.last_slot>=coalesce(s.completed_slot,0))) listed
 from sharp.events e
 where (e.status='pre' and e.start_ts>now())
    or (e.status='live' and e.updated_at>now()-interval '15 minutes')
), prices as (
 select c.id,l.book,max(case when left(l.book,3)='OF_' then l.seen_at else coalesce(l.source_at,l.seen_at) end) seen
 from candidates c join sharp.latest l on c.id=l.event_id and c.status=l.stage
 where l.odds>1 and coalesce(l.source_at,l.seen_at) is not null
   and left(l.book,3)<>'OL_' and l.book<>'PINNACLE_OL'
   and case when left(l.book,3)='OF_' then c.status='pre' and c.sport='futbol'
     and l.seen_at>now()-interval '90 minutes' and exists(
       select from sharp.oddfeeds_links o where o.event_id=c.id and o.kickoff>now()
       and (c.home,c.away,c.league)=(o.home,o.away,o.league)
       and abs(extract(epoch from c.start_ts-o.kickoff))<=240)
     when left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') or l.book='BET365_5D'
     then coalesce(l.source_at,l.seen_at)>now()-interval '60 minutes'
     else c.listed end
 group by c.id,l.book
 union all
 -- The hourly projection and match desk apply identical expiry and identity checks.
 select c.id,p.book,p.source_at
 from sharp.oddslink_prices p join candidates c on c.id=p.event_id
 join sharp.events e on e.id=p.event_id
 where c.status='pre' and c.sport='futbol'
   and (c.source_prefix in ('movi','pl','five') or e.ext_key='ol:'||p.provider_id)
   and (c.home,c.away,c.league)=(p.home,p.away,p.league)
   and c.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
), summary as (
 select id,jsonb_object_agg(book,seen) books from prices group by id
)
select coalesce(jsonb_agg((to_jsonb(c)-'listed')||jsonb_build_object('books',coalesce(s.books,'{}'::jsonb))
 order by c.start_ts,c.id),'[]'::jsonb)
from candidates c left join summary s using(id)
where s.id is not null or (c.listed and coalesce(c.source_prefix,'') not in ('pl','five','ol','of'))
$function$
;

CREATE OR REPLACE FUNCTION sharp.book_updates()
 RETURNS TABLE(book text, stamp timestamp with time zone, kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select l.book::text, max(case when left(l.book,3)='OF_' then l.seen_at else coalesce(l.source_at,l.seen_at) end), 'quote'::text
 from sharp.latest l where l.seen_at is not null group by l.book
 union all select 'PINNACLE',max(p.moved_at),'drop' from sharp.pinnfeed_drops p
$function$
;

create or replace view sharp.v_signals with (security_invoker=true) as
 WITH current_quotes AS (
         SELECT l.event_id,
            l.book,
            l.period,
            l.mtype,
            l.selection,
            l.line,
            l.odds,
            l.ts,
            l.seen_at,
            l.source_at,
            l.stage,
            e.home,
            e.away,
            e.league,
            e.sport,
            e.status,
            e.start_ts
           FROM sharp.latest l
             JOIN sharp.events e ON e.id = l.event_id
          WHERE (left(l.book,3)<>'OF_' OR (l.stage='pre' and e.status='pre' and l.seen_at=l.ts))
            AND (e.status = ANY (ARRAY['pre'::text, 'live'::text])) AND (l.mtype = ANY (ARRAY['HDP'::text, 'TOT'::text, '1X2'::text, 'COR'::text, 'CRD'::text])) AND l.ts > (now() - '00:10:00'::interval) AND l.odds > 1::numeric AND (e.status = 'pre'::text AND e.start_ts >= now() AND e.start_ts <= (now() + '72:00:00'::interval) OR e.status = 'live'::text AND l.ts >= e.start_ts)
        ), measured AS (
         SELECT c.event_id,
            c.book,
            c.period,
            c.mtype,
            c.selection,
            c.line,
            c.odds,
            c.ts,
            c.seen_at,
            c.source_at,
            c.stage,
            c.home,
            c.away,
            c.league,
            c.sport,
            c.status,
            c.start_ts,
            ref.odds AS odds_from,
            ref.ts AS baseline_at,
            ref.kind
           FROM current_quotes c
             CROSS JOIN LATERAL ( SELECT fast.odds,
                    fast.ts,
                    'window'::text AS kind
                   FROM ( SELECT t.odds,
                            t.ts
                           FROM sharp.tick_samples t
                          WHERE t.event_id = c.event_id AND t.book = c.book AND t.period = c.period AND t.mtype = c.mtype AND t.selection = c.selection AND NOT t.line IS DISTINCT FROM c.line AND t.ts >= (c.ts - '00:03:00'::interval) AND t.ts < c.ts AND (t.stage = c.status OR t.stage IS NULL AND (c.status = 'pre'::text OR t.ts >= c.start_ts))
                          ORDER BY t.odds DESC, t.ts DESC
                         LIMIT 1) fast
                  WHERE left(c.book,3)<>'OF_' and c.odds <= (fast.odds * 0.92)
                UNION ALL
                 SELECT opening.odds,
                    opening.ts,
                    'opening'::text AS text
                   FROM ( SELECT t.odds,
                            t.ts
                           FROM sharp.ticks t
                          WHERE c.status = 'pre'::text AND t.event_id = c.event_id AND t.book = c.book AND t.period = c.period AND t.mtype = c.mtype AND t.selection = c.selection AND NOT t.line IS DISTINCT FROM c.line AND t.ts < c.ts AND (t.stage = 'pre'::text OR t.stage IS NULL)
                          ORDER BY t.ts, t.id
                         LIMIT 1) opening
                  WHERE left(c.book,3)<>'OF_' and c.odds <= (opening.odds * 0.93)
                UNION ALL
                -- Hourly snapshots cannot establish a three-minute move. Only a
                -- verified change between consecutive observations can qualify.
                SELECT m.odds_from,m.baseline_at,'hourly'::text
                FROM sharp.line_moves m
                WHERE left(c.book,3)='OF_' and m.event_id=c.event_id and m.book=c.book
                  and m.period=c.period and m.mtype=c.mtype and m.selection=c.selection
                  and m.stage='pre' and m.baseline_stage='pre' and m.ts=c.ts and m.odds_to=c.odds
                  and m.baseline_at between c.ts-interval '90 minutes' and c.ts
                  and c.odds<=m.odds_from*0.93) ref
        )
 SELECT DISTINCT ON (event_id, book, period, mtype, selection) event_id,
    book,
    period,
    mtype,
    selection,
    line,
    odds_from,
    odds AS odds_to,
    round(100::numeric * (odds - odds_from) / odds_from, 2) AS pct,
    home,
    away,
    league,
    sport,
    status,
    start_ts,
    ts AS ts_now,
    baseline_at,
    kind AS baseline_kind
   FROM measured
  ORDER BY event_id, book, period, mtype, selection, odds_from DESC, baseline_at DESC, kind DESC;
