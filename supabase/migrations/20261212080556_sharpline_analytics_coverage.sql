-- Internal monitoring only. No writes to the scanner, grading or notification tables.
create table sharp.monitor_sample (
  only_row boolean primary key default true check(only_row), scanned timestamptz not null,
  groups jsonb not null
);
alter table sharp.monitor_sample enable row level security;
revoke all on sharp.monitor_sample from public,anon,authenticated;

create function sharp.monitor_scan() returns void language sql set search_path='' as $$
with candidates as materialized (
 select e.id,e.sport,coalesce(e.league,'') league,e.status stage,e.start_ts
 from sharp.events e
 where ((e.status='pre' and e.start_ts>now() and e.updated_at>now()-interval '6 hours')
    or (e.status='live' and e.updated_at>now()-interval '15 minutes'))
 and (e.ext_key not like 'movi:%' or exists(
   select 1 from sharp.movi_bindings b cross join sharp.movi_poll_state s
   where b.event_id=e.id and b.last_slot>=coalesce(s.completed_slot,0)))
), fixture as (
 select c.id,c.sport,c.league,c.stage,c.start_ts,coalesce(l.book,'') book,
        max(l.seen_at) received,max(coalesce(l.source_at,l.seen_at)) observed
 from candidates c left join sharp.latest l on c.id=l.event_id and c.stage=l.stage and l.odds>1 and l.seen_at is not null
 group by 1,2,3,4,5,6
), sample as materialized (
 select sport,league,stage,book,count(*) n,max(received) received,max(observed) observed,
   case when stage='pre' then least(max(start_ts),now()+interval '24 hours') else now()+interval '20 minutes' end expires,
   null::timestamptz missing
 from fixture group by 1,2,3,4
), previous as (
 select p.* from sharp.monitor_sample s cross join lateral jsonb_to_recordset(s.groups)
  p(sport text,league text,stage text,book text,n bigint,received timestamptz,observed timestamptz,expires timestamptz,missing timestamptz)
 where p.book<>'' and p.expires>now() and (p.stage='pre' or exists (
  select from candidates x where (x.sport,x.league,x.stage)=(p.sport,p.league,p.stage)))
), combined as (
 select * from sample union all
 select p.sport,p.league,p.stage,p.book,0,p.received,p.observed,p.expires,coalesce(p.missing,now())
 from previous p where not exists(
   select from sample a where (a.sport,a.league,a.stage,a.book)=(p.sport,p.league,p.stage,p.book))
)
insert into sharp.monitor_sample(scanned,groups)
select now(),coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(c))),'[]'::jsonb) from combined c
on conflict(only_row) do update set scanned=excluded.scanned,groups=excluded.groups
$$;

-- An indexed fixture catalogue for trace selection. Include markets that were removed from latest.
create function sharp.trace_index() returns jsonb language sql stable security definer set search_path='' as $$
 with recent as (
   select event_id,max(ts) last_pause from sharp.market_incidents
   where ts>now()-interval '24 hours' group by 1
 )
 select coalesce(jsonb_agg(jsonb_build_array(e.id,e.sport,e.league,e.home,e.away,e.start_ts,r.last_pause)
  order by r.last_pause desc nulls last,e.last_move_ts desc nulls last,e.id),'[]'::jsonb)
 from sharp.events e left join recent r on r.event_id=e.id
 where r.event_id is not null or exists(select from sharp.ticks t where t.event_id=e.id
  and t.ts>=now()-interval '24 hours' and t.stage in ('pre','live') and t.odds>1)
$$;

-- Return the available raw lines only. Clients load the selected price stream lazily.
create function sharp.trace_menu(p_id bigint) returns jsonb language sql stable security definer set search_path='' as $$
 with streams as (
 select t.stage,t.book,t.period,t.mtype,t.line,t.selection,max(t.ts) stamp
 from sharp.ticks t where t.event_id=p_id and t.ts>=now()-interval '24 hours' and t.stage in ('pre','live') and t.odds>1
 group by 1,2,3,4,5,6
 ), pauses as (
 select i.stage,i.book,i.period,i.mtype,i.line,max(i.ts) paused from sharp.market_incidents i
 where i.event_id=p_id and i.ts>=now()-interval '24 hours' group by 1,2,3,4,5
 ), choices as (
 select * from streams union all
 select p.stage,p.book,p.period,p.mtype,p.line,null,p.paused from pauses p
 where not exists(select from streams s where (s.stage,s.book,s.period,s.mtype)=(p.stage,p.book,p.period,p.mtype)
 and s.line is not distinct from p.line)
 )
 select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('paused',p.paused)
 order by p.paused desc nulls last,c.stamp desc,c.selection),'[]'::jsonb)
 from choices c left join pauses p on (c.stage,c.book,c.period,c.mtype)=(p.stage,p.book,p.period,p.mtype)
 and c.line is not distinct from p.line
$$;
-- https://live2sport.com/sports-api.php · personal non-commercial coverage sample.
-- One cached request each minute, rotating through sports. No bookmaker attribution or model inputs.
create table sharp.survey_sports (
  sport text primary key, seq int not null, request bigint, sent timestamptz, sampled timestamptz,
  stamp timestamptz, n int, available int, leagues jsonb, issue boolean default false
);
alter table sharp.survey_sports enable row level security;
revoke all on sharp.survey_sports from public,anon,authenticated;
insert into sharp.survey_sports(sport,seq)
 select sport,seq from unnest(array['soccer','table-tennis','basketball','tennis','volleyball','hockey','handball',
 'futsal','badminton','baseball','cricket','snooker','darts','rugby-union','rugby-league','esports','water-polo',
 'floorball','bandy','american-football','boxing','mma','beach-soccer','australian-football','canadian-football',
 'arena-football','pesapallo']) with ordinality as x(sport,seq);

create function sharp.survey_parse(body jsonb) returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb) from (
 select left(m->>'league',150) league, count(distinct m->>'id') n,
 count(distinct m->>'id') filter(where jsonb_typeof(m#>'{market_odds,home}')='number'
 and jsonb_typeof(m#>'{market_odds,away}')='number'
 and m#>'{market_odds,home}'>'1'::jsonb and m#>'{market_odds,away}'>'1'::jsonb) priced
 from jsonb_array_elements(body->'matches') m where m->>'sport'=body#>>'{meta,sport}'
 and nullif(m->>'league','') is not null and m->>'id' is not null
 group by 1
 ) g
$$;
create function sharp.survey_tick() returns void language plpgsql set search_path='' as $$
declare j record; raw jsonb; slug text; req bigint;
begin
 if not pg_try_advisory_xact_lock(61197749) then return;end if;
 for j in select s.sport,r.status_code,r.content from sharp.survey_sports s left join net._http_response r on s.request=r.id
 where s.request is not null and (r.id is not null or s.sent<now()-interval '3 minutes') loop
  begin
   if j.status_code is distinct from 200 or length(j.content)>1200000 then raise exception 'unavailable';end if;
   raw:=j.content::jsonb;
   if (raw->>'ok'='true' and raw#>>'{meta,sport}'=j.sport and jsonb_array_length(raw->'matches') between 0 and 250
    and (raw#>>'{meta,generated_utc}')::timestamptz between now()-interval '3 hours' and now()+interval '1 minute') is not true then
    raise exception 'bad sample'; end if;
   update sharp.survey_sports set request=null,sampled=now(),stamp=(raw#>>'{meta,generated_utc}')::timestamptz,
     n=jsonb_array_length(raw->'matches'),available=(raw#>>'{meta,total_for_date}')::int,
     leagues=sharp.survey_parse(raw),issue=false where sport=j.sport;
  exception when others then
   update sharp.survey_sports set request=null,issue=true where sport=j.sport;
  end;
 end loop;
 if exists(select from sharp.survey_sports where sent>now()-interval '50 seconds' or request is not null)
  or (select count(*)=3 and bool_and(issue) from (select issue from sharp.survey_sports where sent>now()-interval '10 minutes' order by sent desc limit 3) f)
  then return;end if;
 select sport into slug from sharp.survey_sports order by sent nulls first,seq limit 1;
 select net.http_get(url:='https://live2sport.com/api/v1/matches?sport='||slug||'&limit=250',timeout_milliseconds:=10000) into req;
 update sharp.survey_sports set sent=now(),request=req where sport=slug;
end $$;

create function sharp.analysis_coverage() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('now',now(),'scanned',scanned,'rows',groups,
 'survey',(select jsonb_agg(jsonb_build_object('sport',sport,'stamp',stamp,'n',n,'available',available,
 'leagues',leagues,'issue',issue) order by seq) from sharp.survey_sports),
 'pinnacle',(select max(moved_at) from sharp.pinnfeed_drops)) from sharp.monitor_sample
$$;
revoke all on function sharp.monitor_scan(),sharp.survey_parse(jsonb),sharp.survey_tick(),sharp.trace_index(),sharp.trace_menu(bigint),sharp.analysis_coverage() from public,anon,authenticated;
grant execute on function sharp.analysis_coverage(),sharp.trace_index(),sharp.trace_menu(bigint) to anon,authenticated;
select sharp.monitor_scan();
select cron.schedule('sharp_monitor_groups','1-59/5 * * * *','select sharp.monitor_scan()');
select cron.schedule('sharp_survey','* * * * *','select sharp.survey_tick()');
notify pgrst,'reload schema';
