alter table sharp.latest add column quote_at timestamptz;
alter table sharp.line_moves add column quote_at timestamptz, add column observed_at timestamptz;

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
    insert into sharp.events(ext_key,sport,league,home,away,start_ts,status)
    values (r->>'ext_key',r->>'sport',r->>'league',r->>'home',r->>'away',
            nullif(r->>'start','')::timestamptz,coalesce(r->>'status','pre'))
    on conflict (ext_key) do update set league=excluded.league, start_ts=excluded.start_ts,
      status=excluded.status, updated_at=now()
    returning * into fixture;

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
