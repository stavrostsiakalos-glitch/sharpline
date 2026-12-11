alter table sharp.latest add column seen_at timestamptz, add column source_at timestamptz;
CREATE OR REPLACE FUNCTION sharp.ingest_readings(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'sharp'
AS $function$
declare
  r jsonb; v_event_id bigint; v_last sharp.latest%rowtype;
  n_ticks int := 0; n_moves int := 0; v_pct numeric; v_line numeric; v_odds numeric;
begin
  for r in select value from jsonb_array_elements(p) loop
    insert into sharp.books(code, name) values (r->>'book', r->>'book') on conflict (code) do nothing;

    insert into sharp.events(ext_key, sport, league, home, away, start_ts, status)
    values (r->>'ext_key', r->>'sport', r->>'league', r->>'home', r->>'away',
            nullif(r->>'start','')::timestamptz, coalesce(r->>'status','pre'))
    on conflict (ext_key) do update set league = excluded.league, start_ts = excluded.start_ts,
            status = excluded.status, updated_at = now()
    returning id into v_event_id;

    v_line := nullif(r->>'line','')::numeric;
    v_odds := (r->>'odds')::numeric;

    select * into v_last from sharp.latest
      where event_id = v_event_id and book = r->>'book' and period = r->>'period'
        and mtype = r->>'mtype' and selection = r->>'selection';

    if not found then
      insert into sharp.latest(event_id,book,period,mtype,selection,line,odds,seen_at,source_at)
        values (v_event_id, r->>'book', r->>'period', r->>'mtype', r->>'selection', v_line, v_odds, now(),nullif(r->>'as_of','')::timestamptz);
      insert into sharp.ticks(event_id,book,period,mtype,selection,line,odds)
        values (v_event_id, r->>'book', r->>'period', r->>'mtype', r->>'selection', v_line, v_odds);
      n_ticks := n_ticks + 1;
    elsif v_last.odds is distinct from v_odds or v_last.line is distinct from v_line then
      v_pct := case when v_last.odds > 0 then round((v_odds - v_last.odds) / v_last.odds * 100, 2) end;
      insert into sharp.ticks(event_id,book,period,mtype,selection,line,odds)
        values (v_event_id, r->>'book', r->>'period', r->>'mtype', r->>'selection', v_line, v_odds);
      insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,pct)
        values (v_event_id, r->>'book', r->>'period', r->>'mtype', r->>'selection',
                v_last.line, v_line, v_last.odds, v_odds, v_pct);
      update sharp.latest set line = v_line, odds = v_odds, ts = now(),seen_at=now(),source_at=nullif(r->>'as_of','')::timestamptz
        where event_id = v_event_id and book = r->>'book' and period = r->>'period'
          and mtype = r->>'mtype' and selection = r->>'selection';
      update sharp.events set last_move_ts = now() where id = v_event_id;
      n_ticks := n_ticks + 1; n_moves := n_moves + 1;
    else
      update sharp.latest set seen_at=now(),source_at=nullif(r->>'as_of','')::timestamptz
      where event_id=v_event_id and book=r->>'book' and period=r->>'period' and mtype=r->>'mtype' and selection=r->>'selection';
    end if;
  end loop;
  return jsonb_build_object('ticks', n_ticks, 'moves', n_moves);
end $function$
;
