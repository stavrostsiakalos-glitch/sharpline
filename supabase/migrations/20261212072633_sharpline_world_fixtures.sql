-- Keep real, named fixtures even before an eligible main price is available.
-- Missing quotes are never inserted as ticks or interpreted as suspensions.
CREATE OR REPLACE FUNCTION sharp.ingest_movi_fixtures(p_slot bigint, p_fixtures jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      if kickoff is null or nullif(trim(m->>'home'),'') is null or nullif(trim(m->>'away'),'') is null then continue; end if;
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
end;$function$

;
-- The directory is independent of the scanner thresholds. Expose only public
-- fixture labels and last observations, never provider metadata or credentials.
create function sharp.world_fixtures() returns jsonb language sql stable security definer set search_path='' as $$
with candidates as materialized (
 select e.id,e.sport,e.league,e.home,e.away,e.start_ts,e.status
 from sharp.events e
 where ((e.status='pre' and e.start_ts>now() and e.updated_at>now()-interval '6 hours')
    or (e.status='live' and e.updated_at>now()-interval '15 minutes'))
 and (e.ext_key not like 'movi:%' or exists(
   select 1 from sharp.movi_bindings b cross join sharp.movi_poll_state s
   where b.event_id=e.id and b.last_slot>=coalesce(s.completed_slot,0)))
), prices as (
 select c.id,l.book,max(coalesce(l.source_at,l.seen_at)) seen
 from candidates c join sharp.latest l on c.id=l.event_id and c.status=l.stage
 where l.odds>1 and coalesce(l.source_at,l.seen_at) is not null group by c.id,l.book
), summary as (
 select id,jsonb_object_agg(book,seen) books from prices group by id
)
select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('books',coalesce(s.books,'{}'::jsonb)) order by c.start_ts,c.id),'[]'::jsonb)
from candidates c left join summary s using(id)
$$;
revoke all on function sharp.world_fixtures() from public;
grant execute on function sharp.world_fixtures() to anon,authenticated;
notify pgrst,'reload schema';
