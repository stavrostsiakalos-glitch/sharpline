set local lock_timeout='3s';
-- The owner-only report uses the existing result sweep. Keep this table private.
-- The history id is provenance, not a foreign key: signals have shorter retention.
alter table sharp.stats_picks
  add column if not exists pace jsonb,
  add column board_signal_id bigint,
  add column graded_at timestamptz,
  add column changed_at timestamptz not null default now(),
  add column close_odds numeric,
  add column close_at timestamptz,
  add constraint stats_valid_close check (
    (close_at is null and close_odds is null) or
    (close_at is not null and close_odds is not null and close_odds>1 and close_odds<'Infinity'::numeric
      and sent<close_at and close_at<kickoff and close_at>=kickoff-interval '10 minutes')
  );
create index stats_changed_time on sharp.stats_picks(changed_at);
create index stats_graded_time on sharp.stats_picks(sent desc,k desc) where board_signal_id is not null and result is not null;
create index stats_capture_time on sharp.stats_picks(sent desc,k desc);
create index stats_legacy_time on sharp.stats_picks(sent desc) where board_signal_id is null;
create index stats_confirmed_provider on sharp.stats_picks(provider) where result is not null;
create index stats_due_close on sharp.stats_picks(kickoff)
  where board_signal_id is not null and close_at is null;
create index stats_waiting_match on sharp.stats_picks(kickoff)
  where provider is null and result is null;

-- Use the first time a result was known to us, never a nominal match end.
-- Corrections reset the clock. Repeated sweeps of the same result do not.
-- Historical results with no verifiable receipt time stay undated.
create function sharp.stats_stamp_grade() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' or new.result is distinct from old.result then
    new.graded_at:=case when new.result->>'score' is not null then clock_timestamp() end;
  end if;
  if tg_op='INSERT' or new is distinct from old then new.changed_at:=clock_timestamp(); end if;
  return new;
end $$;
revoke all on function sharp.stats_stamp_grade() from public,anon,authenticated;
create trigger stats_stamp_grade before insert or update on sharp.stats_picks
  for each row execute function sharp.stats_stamp_grade();

-- v_signals takes the fixture's phase. Independently confirm the quote's own
-- phase as well, including for a book on a fixture shared by several feeds.
create function sharp.stats_observed(s sharp.signals) returns boolean
language plpgsql stable strict set search_path='' as $$
begin
  if to_regclass('sharp.tick_samples') is null then
    return exists(select from sharp.ticks t
      where (t.event_id,t.ts,t.book,t.period,t.mtype,t.selection,t.odds)=
            (s.event_id,s.ts,s.book,s.period,s.mtype,s.selection,s.odds_to)
        and t.line is not distinct from s.line and t.stage='pre');
  end if;
  if exists(select from sharp.tick_samples t
      where (t.event_id,t.ts,t.book,t.period,t.mtype,t.selection,t.odds)=
            (s.event_id,s.ts,s.book,s.period,s.mtype,s.selection,s.odds_to)
        and t.line is not distinct from s.line and t.stage='pre') then return true; end if;
  -- Only needed for backfills. Packed pages group adjacent observations and
  -- carry the maximum collection time. Refuse unverified older observations
  -- instead of decompressing an entire fixture on every sweep.
  if s.ts>now()-interval '6 hours' then return false; end if;
  return exists(
    select from sharp.move_pages p cross join lateral unnest(p.moves) with ordinality m
    where p.event_id=s.event_id and p.collected>=s.ts and p.collected<s.ts+interval '1 hour'
      and p.tick_ids[m.ordinality] is not null and m.stage='pre'
      and (m.ts,m.book,m.period,m.mtype,m.selection,m.odds_to)=
          (s.ts,s.book,s.period,s.mtype,s.selection,s.odds_to)
      and m.line_to is not distinct from s.line
    union all
    select from sharp.sample_pages p cross join lateral unnest(p.samples) t
    where p.event_id=s.event_id and p.collected>=s.ts and p.collected<s.ts+interval '1 hour'
      and (t.ts,t.book,t.period,t.mtype,t.selection,t.odds)=
          (s.ts,s.book,s.period,s.mtype,s.selection,s.odds_to)
      and t.line is not distinct from s.line and t.stage='pre'
  );
end $$;
revoke all on function sharp.stats_observed(sharp.signals) from public,anon,authenticated;

create or replace function sharp.stats_capture() returns void
language plpgsql set search_path='' as $$
declare
  archive_end timestamptz;
  replay_from timestamptz;
  recent bigint[];
begin
  -- The existing archive is a different cohort. Never extend it retroactively.
  select coalesce(max(sent),'-infinity'::timestamptz) into archive_end
    from sharp.stats_picks where board_signal_id is null;
  -- The logger considers quotes from the last ten minutes. Replay an hour
  -- across simultaneous commits, and catch up fully after missed sweeps.
  select greatest(archive_end,max(sent)-interval '1 hour') into replay_from
    from sharp.stats_picks where board_signal_id is not null;

  with eligible as (
    select s.id,s.event_id,s.ts,s.book,s.period,s.mtype,s.selection,s.line,
      s.odds_from,s.odds_to,h.sport,h.league,h.home,h.away,h.start_ts,
      trim_scale(case when s.book<>'BET365_MOVI' and (h.ext_key like 'is:%' or
        (h.ext_key not like '1xbet:%' and s.book in ('PINNACLE','CROWN','M8BET','NOVA88','HKJC','MACAU','SBOBET')))
        and s.mtype='HDP' and s.selection='AWAY' then -s.line else s.line end) as side_line
    from sharp.signals s
    join sharp.board_fixture_history h on h.id=s.archive_fixture_id and h.event_id=s.event_id
    where s.ts>=replay_from and s.ts>archive_end and s.ts<=now()
      and s.stage='pre' and h.status='pre' and h.legacy is false
      and s.baseline_at<s.ts and s.ts<h.start_ts
      and s.odds_to>1 and s.odds_to<s.odds_from and s.odds_from<'Infinity'::numeric
      and s.book is not null and s.period is not null and s.selection is not null
      and ((s.mtype='1X2' and s.line is null)
        or (s.mtype in ('HDP','TOT','COR','CRD') and s.line is not null))
  ), firsts as materialized (
    -- Use the first eligible observation, never the deepest future drop.
    -- Collapse simultaneous books by relative fall, breaking exact ties by id.
    select distinct on (event_id,period,mtype,selection,side_line)
      *,jsonb_build_array(event_id,'pre',period,mtype,selection,side_line)::text as contract
    from eligible
    order by event_id,period,mtype,selection,side_line,ts,odds_to/odds_from,id
  ), added as (
    insert into sharp.stats_picks(k,sent,eid,sport,league,home,away,kickoff,
      book,price,fall,board_signal_id)
    select contract,ts,event_id,sport,league,home,away,start_ts,book,odds_to,
      100*(odds_from-odds_to)/odds_from,id
    from firsts f
    where not exists(select from sharp.stats_picks p where p.k=f.contract)
      and (select sharp.stats_observed(x) from sharp.signals x where x.id=f.id)
    on conflict(k) do nothing
    returning board_signal_id,sent
  )
  -- Pace is optional. Only evaluate a bounded set of new, exact, same-line
  -- movements. An opening price or a missing timeline cannot prove speed.
  select array_agg(board_signal_id) into recent from (
    select board_signal_id from added where sent>=now()-interval '90 minutes'
    order by sent desc,board_signal_id limit 48
  ) fresh;
  if recent is not null and to_regprocedure('sharp.stats_pace(bigint)') is not null then
    update sharp.stats_picks p set pace=sharp.stats_pace(m.id)
    from sharp.signals s cross join lateral (
      select l.id from sharp.line_moves l
      where l.event_id=s.event_id and l.ts=s.ts and l.stage='pre' and l.baseline_stage='pre'
        and (l.book,l.period,l.mtype,l.selection)=(s.book,s.period,s.mtype,s.selection)
        and l.line_from is not distinct from s.line and l.line_to is not distinct from s.line
        and (l.odds_from,l.odds_to)=(s.odds_from,s.odds_to)
      order by l.id limit 1
    ) m
    where s.id=any(recent) and p.board_signal_id=s.id and p.sent=s.ts
      and p.sent>=now()-interval '90 minutes';
  end if;

  -- Use the last observed pre-kickoff quote, including a re-observation of
  -- an unchanged price. The latest table can already have been overwritten
  -- in play. The final ten minutes are retained in line_moves for six hours.
  -- Recheck only recent kickoffs. Leave older backfilled closes unknown.
  with due as materialized (
    select p.k,p.kickoff,p.sent,p.eid,p.book,s.period,s.mtype,s.selection,s.line
    from sharp.stats_picks p
    join sharp.signals s on s.id=p.board_signal_id and s.event_id=p.eid
    join sharp.events e on e.id=p.eid
      and (e.sport,e.league,e.home,e.away,e.start_ts)=(p.sport,p.league,p.home,p.away,p.kickoff)
    where p.board_signal_id is not null and p.close_at is null
      and p.kickoff between now()-interval '5 hours' and now()-interval '1 minute'
  ), closing as (
    select d.k,q.observed,q.odds from due d
    cross join lateral (
      -- Match the line *after* taking the most recent observation so that a
      -- move to a different total/handicap cannot resurrect a stale price.
      select c.* from (
        select l.seen_at received,coalesce(l.source_at,l.seen_at) observed,l.odds,l.line,l.stage
        from sharp.latest l
        where (l.event_id,l.book,l.period,l.mtype,l.selection)=(d.eid,d.book,d.period,d.mtype,d.selection)
          and l.seen_at>=d.kickoff-interval '10 minutes' and l.seen_at<d.kickoff
        union all
        select m.ts,coalesce(m.observed_at,m.source_at,m.ts),m.odds_to,m.line_to,m.stage
        from sharp.line_moves m
        where (m.event_id,m.book,m.period,m.mtype,m.selection)=(d.eid,d.book,d.period,d.mtype,d.selection)
          and m.ts>=d.kickoff-interval '10 minutes' and m.ts<d.kickoff
      ) c order by c.received desc,c.observed desc limit 1
    ) q
    where q.stage='pre' and q.line is not distinct from d.line
      and q.observed>d.sent and q.observed<=q.received and q.observed>=d.kickoff-interval '10 minutes'
      and q.odds>1 and q.odds<'Infinity'::numeric
      and not exists(select from sharp.board_fixture_history h where h.event_id=d.eid
        and h.ts>=d.sent and h.ts<d.kickoff and h.status='live')
  )
  update sharp.stats_picks p set close_at=q.observed,close_odds=q.odds
    from closing q where p.k=q.k and p.close_at is null;

  -- Resolve late provider bindings only on an exact fixture match. Keep the
  -- original time and teams even when a provider reschedules or reuses an id.
  update sharp.stats_picks p set provider=b.provider_id
    from sharp.movi_bindings b join sharp.events e on e.id=b.event_id
    where p.provider is null and p.result is null and p.eid=b.event_id
      and p.kickoff>=now()-interval '7 days'
      and (b.sport,b.home,b.away)=(p.sport,p.home,p.away)
      and (e.sport,e.league,e.home,e.away,e.start_ts)=(p.sport,p.league,p.home,p.away,p.kickoff);

  -- The same game can also have a separate feed id. Only use an alternate
  -- when even the competition and team order match and the link is unique.
  with aliases as (
    select p.k,min(b.provider_id) provider
    from sharp.stats_picks p
    join sharp.events e on (e.sport,e.league,e.home,e.away,e.start_ts)
      =(p.sport,p.league,p.home,p.away,p.kickoff)
    join sharp.movi_bindings b on b.event_id=e.id
      and (b.sport,b.home,b.away)=(e.sport,e.home,e.away)
    where p.board_signal_id is not null and p.provider is null and p.result is null
      and p.kickoff>=now()-interval '7 days'
      and p.sport in ('futbol','basket','tennis','table_tennis')
      and btrim(p.league)<>'' and btrim(p.home)<>'' and btrim(p.away)<>'' and p.home<>p.away
      and not exists(select from sharp.movi_bindings own where own.event_id=p.eid)
    group by p.k having count(*)=1
  )
  update sharp.stats_picks p set provider=a.provider from aliases a
    where p.k=a.k and p.provider is null and p.result is null;

  -- Only reuse an already adjudicated, unambiguous fixture. An ended status,
  -- the absence of a match or a partial live score is not a result.
  with confirmed as (
    select dst.k,(array_agg(distinct src.result))[1] as final
    from sharp.stats_picks dst join sharp.stats_picks src
      on (src.provider,src.sport,src.home,src.away,src.kickoff)
        =(dst.provider,dst.sport,dst.home,dst.away,dst.kickoff)
        and (src.eid=dst.eid or src.league=dst.league)
    where dst.board_signal_id is not null and dst.result is null
      and dst.provider is not null and dst.kickoff between now()-interval '7 days' and now()
      and src.result is not null and src.result->>'score' is not null
    group by dst.k having count(distinct src.result)=1
  )
  update sharp.stats_picks p set result=c.final from confirmed c
    where p.k=c.k and p.result is null;
end $$;
revoke all on function sharp.stats_capture() from public,anon,authenticated;

-- Keep the original API and offer keyset pagination to newer clients.
-- Use the exact timestamp and text key in the cursor; several quotes can be
-- collected in one poll, and timestamp precision exceeds JavaScript's Date.
create function sharp.stats_report(p_key text,p_days int,p_limit int,p_sent timestamptz,p_k text,
  p_since timestamptz default null,p_graded boolean default false)
returns jsonb language plpgsql stable set search_path='' set timezone='UTC' as $$
declare today date:=(now() at time zone 'Europe/Athens')::date;
begin
  if not exists(select from sharp.stats_keys where digest=extensions.digest(p_key,'sha256'))
    then raise exception 'locked'; end if;
  if (p_sent is null)<>(p_k is null) then raise exception 'incomplete cursor'; end if;
  return (
    with batch as materialized (
      select * from sharp.stats_picks
      where sent>=((today-least(greatest(p_days,2),90)+1)::timestamp at time zone 'Europe/Athens')
        and sent<kickoff and k::jsonb->>1='pre'
        and (p_since is null or changed_at>=p_since-interval '2 minutes')
        and (not p_graded or (board_signal_id is not null and
             (result is not null or (p_since is not null and graded_at is null))))
        and (sent,k)<(coalesce(p_sent,'infinity'::timestamptz),coalesce(p_k,''))
      order by sent desc,k desc limit p_limit+1
    ), page as (
      select * from batch order by sent desc,k desc limit p_limit
    )
    select jsonb_build_object('today',today,'asOf',statement_timestamp(),
      'first',(select (min(sent) at time zone 'Europe/Athens')::date from sharp.stats_picks),
      'checked',(select max(slot) from sharp.stats_jobs where processed),
      'next',case when p_limit is not null and (select count(*) from batch)>p_limit then
        (select jsonb_build_object('sent',sent,'k',k) from page order by sent,k limit 1) end,
      'rows',coalesce(jsonb_agg(jsonb_build_object(
        's',sport,'l',league,'h',home,'a',away,'b',book,'o',price,'d',fall,
        't',to_char(kickoff at time zone 'Europe/Athens','YYYY-MM-DD HH24:MI'),
        'at',to_char(sent at time zone 'Europe/Athens','YYYY-MM-DD HH24:MI'),
        'sentAt',sent,'kickoffAt',kickoff,'gradedAt',graded_at,'close',close_odds,'closeAt',close_at,
        'c',k::jsonb,'r',result,'pace',pace,'linked',provider is not null,
        'lead',floor(extract(epoch from (kickoff-sent))/60)::int,
        'origin',case when board_signal_id is null then 'legacy' else 'board' end
      ) order by sent desc,k desc),'[]'::jsonb))
    from page
  );
end $$;
revoke all on function sharp.stats_report(text,int,int,timestamptz,text,timestamptz,boolean) from public,anon,authenticated;

create or replace function sharp.stats_read(p_key text,p_days int) returns jsonb
language sql stable security definer set search_path='' as $$
  select sharp.stats_report(p_key,p_days,null,null,null)
$$;
create function sharp.stats_page(p_key text,p_days int,p_limit int,p_sent timestamptz,p_k text)
returns jsonb language sql stable security definer set search_path='' as $$
  select sharp.stats_report(p_key,p_days,least(greatest(p_limit,1),2000),p_sent,p_k)
$$;
revoke all on function sharp.stats_read(text,int),sharp.stats_page(text,int,int,timestamptz,text)
  from public,anon,authenticated;
grant execute on function sharp.stats_read(text,int),sharp.stats_page(text,int,int,timestamptz,text)
  to anon,authenticated;

-- Only fetch newly applied results and changes after the initial page set.
-- The client keeps the first page's timestamp to handle inserts during paging.
create function sharp.stats_sync(p_key text,p_sent timestamptz,p_k text,p_since timestamptz,p_graded boolean)
returns jsonb language sql stable security definer set search_path='' as $$
  select sharp.stats_report(p_key,90,2000,p_sent,p_k,p_since,coalesce(p_graded,true))
$$;
revoke all on function sharp.stats_sync(text,timestamptz,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function sharp.stats_sync(text,timestamptz,text,timestamptz,boolean) to anon,authenticated;
-- The existing stats job starts the capture after this transaction commits.
notify pgrst,'reload schema';
