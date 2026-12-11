create table sharp.movi_bindings(
  provider_id text primary key, event_id bigint not null unique references sharp.events(id) on delete cascade,
  sport text not null, home text not null, away text not null, last_slot bigint not null
);
create table sharp.movi_poll_state(
  singleton boolean primary key default true check(singleton), month date not null, requests integer not null,
  last_slot bigint, retry_at timestamptz, completed_slot bigint
);
alter table sharp.movi_bindings enable row level security;
alter table sharp.movi_poll_state enable row level security;
revoke all on sharp.movi_bindings,sharp.movi_poll_state from public,anon,authenticated;
grant select,insert,update on sharp.movi_bindings,sharp.movi_poll_state to service_role;
insert into sharp.movi_poll_state(singleton,month,requests) values(true,date_trunc('month',now() at time zone 'UTC')::date,0);

create function sharp.reserve_movi_poll() returns bigint language sql volatile set search_path='' as $$
  with current_slot as (
    select floor(extract(epoch from now()) / 600)::bigint as slot,date_trunc('month',now() at time zone 'UTC')::date as utc_month
  )
  update sharp.movi_poll_state s set month=c.utc_month,last_slot=c.slot,
    requests=case when s.month=c.utc_month then s.requests+1 else 1 end,retry_at=null
  from current_slot c where (s.last_slot is null or s.last_slot<c.slot) and (s.retry_at is null or s.retry_at<=now())
    and (s.month<>c.utc_month or s.requests<4464)
  returning s.last_slot;
$$;
create function sharp.defer_movi_poll(p_slot bigint,p_seconds integer) returns void language sql set search_path='' as $$
  update sharp.movi_poll_state set retry_at=now()+make_interval(secs=>least(2678400,greatest(600,p_seconds)))
  where last_slot=p_slot;
$$;
create function sharp.movi_name(t text) returns text language sql stable set search_path='' as $$
  select lower(public.unaccent(trim(regexp_replace(coalesce(t,''),'[[:space:]]+',' ','g'))));
$$;
-- League divisions occasionally encode categories outside team names. If a
-- category is present in just one source, conservatively keep separate fixtures.
create function sharp.movi_category(t text) returns text[] language sql stable set search_path='' as $$
  select coalesce(array_agg(distinct m[1] order by m[1]),'{}'::text[])
  from regexp_matches(sharp.movi_name(t),'\m(women|ladies|girls|femin[a-z]*|frau[a-z]*|w|u[- ]?[0-9]{2}|under[- ][0-9]{2}|reserves?|youth|boys|junior[a-z]*)\M','g') m;
$$;

create function sharp.ingest_movi_fixtures(p_slot bigint,p_fixtures jsonb) returns integer
language plpgsql set search_path='' as $$
declare
  m jsonb; binding sharp.movi_bindings%rowtype; event_id_found bigint; candidates bigint[];
  seen timestamptz; kickoff timestamptz; quotes jsonb; total integer:=0;
begin
  perform 1 from sharp.movi_poll_state where last_slot=p_slot and completed_slot is distinct from p_slot for share;
  if not found then return 0; end if;
  for m in select value from jsonb_array_elements(p_fixtures) loop
    seen:=(m->>'observed_at')::timestamptz;
    kickoff:=(m->>'start')::timestamptz;
    if seen is null or seen>clock_timestamp()+interval '15 seconds' or m->>'status' not in ('pre','live') then continue; end if;
    perform pg_advisory_xact_lock(hashtextextended('sharp.movi:'||(m->>'id'),0));
    select * into binding from sharp.movi_bindings where provider_id=m->>'id';
    if found then
      if binding.sport<>m->>'sport' or sharp.movi_name(binding.home)<>sharp.movi_name(m->>'home')
         or sharp.movi_name(binding.away)<>sharp.movi_name(m->>'away') then continue; end if;
      event_id_found:=binding.event_id;
    else
      if jsonb_array_length(m->'readings')=0 then continue; end if;
      event_id_found:=null;
      if not coalesce((m->>'estimated')::boolean,false) then
        select array_agg(e.id order by e.id) into candidates from sharp.events e
        where (e.ext_key like 'is:%' or e.ext_key like '1xbet:%') and e.sport=m->>'sport'
          and e.start_ts between kickoff-interval '10 minutes' and kickoff+interval '10 minutes'
          and sharp.movi_name(e.home)=sharp.movi_name(m->>'home') and sharp.movi_name(e.away)=sharp.movi_name(m->>'away')
          and sharp.movi_category(e.league)=sharp.movi_category(m->>'league');
        if cardinality(candidates)=1 then event_id_found:=candidates[1];
        elsif cardinality(candidates)=2 then
          select v.is_id into event_id_found from sharp.v_match v
          where v.is_id=any(candidates) and v.xbet_id=any(candidates)
            and not exists(select 1 from sharp.v_match other where other.is_id=v.is_id and other.xbet_id<>v.xbet_id)
            and not exists(select 1 from sharp.v_match other where other.xbet_id=v.xbet_id and other.is_id<>v.is_id);
        end if;
      end if;
      if event_id_found is not null then
        perform pg_advisory_xact_lock(hashtextextended('sharp.movi.event:'||event_id_found,0));
        if exists(select from sharp.movi_bindings where event_id=event_id_found) then event_id_found:=null; end if;
      end if;
      if event_id_found is null then
        insert into sharp.events(ext_key,sport,league,home,away,start_ts,status,updated_at)
        values ('movi:'||(m->>'id'),m->>'sport',m->>'league',m->>'home',m->>'away',kickoff,m->>'status',seen)
        on conflict(ext_key) do update set updated_at=excluded.updated_at returning id into event_id_found;
      end if;
      insert into sharp.movi_bindings(provider_id,event_id,sport,home,away,last_slot)
      values (m->>'id',event_id_found,m->>'sport',m->>'home',m->>'away',p_slot);
    end if;

    update sharp.movi_bindings set last_slot=p_slot where provider_id=m->>'id';
    update sharp.events set status=m->>'status',league=m->>'league',start_ts=kickoff,updated_at=seen
    where id=event_id_found and ext_key='movi:'||(m->>'id');
    if m->>'score_as_of' is not null and m->>'status'='live' then
      update sharp.events set score_home=(m->>'score_home')::integer,score_away=(m->>'score_away')::integer,
        score_as_of=(m->>'score_as_of')::timestamptz,clock=null
      where id=event_id_found and ext_key='movi:'||(m->>'id')
        and (score_as_of is null or score_as_of<(m->>'score_as_of')::timestamptz);
    end if;
    -- Absence or suspension in a complete snapshot ends continuity of that selection.
    -- Retain the tick/move history, never present the old latest quote as still open.
    delete from sharp.latest l where l.event_id=event_id_found and l.book='BET365_MOVI' and
      (l.stage is distinct from m->>'status' or not exists(select 1 from jsonb_array_elements(m->'readings') q
      where (q->>'period',q->>'mtype',q->>'selection')=(l.period,l.mtype,l.selection)));
    select jsonb_agg(q||jsonb_build_object('book','BET365_MOVI','movi_id',m->>'id','status',m->>'status')) into quotes
      from jsonb_array_elements(m->'readings') q;
    if quotes is not null then
      perform sharp.ingest_readings(quotes);
      total:=total+jsonb_array_length(quotes);
    end if;
  end loop;
  return total;
end;$$;

create function sharp.finish_movi_poll(p_slot bigint) returns void language plpgsql set search_path='' as $$
begin
  update sharp.movi_poll_state set completed_slot=p_slot where last_slot=p_slot and completed_slot is distinct from p_slot;
  if not found then return; end if;
  delete from sharp.latest l using sharp.movi_bindings b where b.last_slot<p_slot and l.event_id=b.event_id and l.book='BET365_MOVI';
  update sharp.events e set status='ended',updated_at=now() from sharp.movi_bindings b where b.last_slot<p_slot and e.id=b.event_id
    and e.ext_key='movi:'||b.provider_id and e.status<>'ended' and e.start_ts<now();
end;$$;
revoke all on function sharp.reserve_movi_poll(),sharp.defer_movi_poll(bigint,integer),sharp.movi_name(text),
  sharp.movi_category(text),sharp.ingest_movi_fixtures(bigint,jsonb),sharp.finish_movi_poll(bigint) from public,anon,authenticated;
grant execute on function sharp.reserve_movi_poll(),sharp.defer_movi_poll(bigint,integer),sharp.movi_name(text),
  sharp.movi_category(text),sharp.ingest_movi_fixtures(bigint,jsonb),sharp.finish_movi_poll(bigint) to service_role;
create or replace function sharp.ingest_readings(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $body$
declare
  r jsonb;
  fixture sharp.events%rowtype;
  prior sharp.latest%rowtype;
  new_odds numeric;
  new_line numeric;
  change_pct numeric;
  source_time timestamptz;
  observed_time timestamptz;
  quote_time timestamptz;
  movement_time timestamptz;
  baseline_time timestamptz;
  has_score boolean;
  phase text;
  n_ticks integer := 0;
  n_moves integer := 0;
begin
  for r in select value from jsonb_array_elements(p) loop
    phase := case when r->>'status' in ('pre','live') then r->>'status' end;
    new_line := nullif(r->>'line','')::numeric;
    new_odds := (r->>'odds')::numeric;
    source_time := nullif(r->>'as_of','')::timestamptz;
    observed_time := coalesce(source_time,now());
    quote_time := nullif(r->>'quote_at','')::timestamptz;
    if quote_time>observed_time then continue; end if;

    insert into sharp.books(code,name) values (r->>'book',r->>'book')
    on conflict (code) do nothing;
    if r->>'book'='BET365_MOVI' then
      select e.* into strict fixture from sharp.movi_bindings b join sharp.events e on e.id=b.event_id
      where b.provider_id=r->>'movi_id';
    else
      insert into sharp.events(ext_key,sport,league,home,away,start_ts,status)
      values (r->>'ext_key',r->>'sport',r->>'league',r->>'home',r->>'away',
              nullif(r->>'start','')::timestamptz,coalesce(r->>'status','pre'))
      on conflict (ext_key) do update set league=excluded.league, start_ts=excluded.start_ts,
        status=excluded.status, updated_at=now()
      returning * into fixture;
    end if;

    select * into prior from sharp.latest
    where (event_id,book,period,mtype,selection) =
      (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
    if not found then
      insert into sharp.latest(event_id,book,period,mtype,selection,line,odds,seen_at,source_at,stage,quote_at)
      values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',
              new_line,new_odds,now(),source_time,phase,quote_time);
    else
      if source_time < prior.source_at then continue; end if;
      if prior.line is not distinct from new_line and prior.stage is not distinct from phase and
        (quote_time < prior.quote_at or (quote_time=prior.quote_at and prior.odds<>new_odds)) then continue; end if;
      if prior.line is not distinct from new_line and prior.odds is not distinct from new_odds then
        update sharp.latest set seen_at=now(),source_at=source_time,stage=phase,quote_at=quote_time
        where (event_id,book,period,mtype,selection) =
          (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
        continue;
      end if;
      change_pct := case when prior.odds>0 then round(100*(new_odds-prior.odds)/prior.odds,2) end;
      -- The timestamp of an unchanged quote can precede its freshest observation.
      -- A switch of the displayed main line is observed in the snapshot; it is
      -- not a price change on the newly selected line at its original quote time.
      movement_time := case when prior.line is not distinct from new_line and prior.stage is not distinct from phase
        then coalesce(quote_time,source_time) else source_time end;
      baseline_time := coalesce(prior.source_at,prior.seen_at,prior.ts);
      if baseline_time>movement_time then baseline_time:=prior.quote_at; end if;
      has_score := phase='live' and fixture.score_home is not null and fixture.score_away is not null
        and fixture.score_as_of between coalesce(movement_time,observed_time)-interval '2 minutes' and coalesce(movement_time,observed_time);
      insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,
        odds_from,odds_to,pct,stage,baseline_stage,baseline_at,source_at,score_home,score_away,score_as_of,clock,quote_at,observed_at)
      values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',prior.line,new_line,
        prior.odds,new_odds,change_pct,phase,prior.stage,baseline_time,
        movement_time,case when has_score then fixture.score_home end,case when has_score then fixture.score_away end,
        case when has_score then fixture.score_as_of end,case when has_score then fixture.clock end,quote_time,observed_time);
      update sharp.latest set line=new_line,odds=new_odds,ts=now(),seen_at=now(),source_at=source_time,stage=phase,quote_at=quote_time
      where (event_id,book,period,mtype,selection) =
        (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection');
      update sharp.events set last_move_ts=now() where id=fixture.id;
      n_moves := n_moves+1;
    end if;
    insert into sharp.ticks(event_id,book,period,mtype,selection,line,odds,stage)
    values (fixture.id,r->>'book',r->>'period',r->>'mtype',r->>'selection',new_line,new_odds,phase);
    n_ticks := n_ticks+1;
  end loop;
  return jsonb_build_object('ticks',n_ticks,'moves',n_moves);
end;
$body$;
