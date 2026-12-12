-- Compact rolling frontier. For a given fixture/phase, a newer drop of at least
-- the same size supersedes an older one for every possible minimum percentage.
-- Raw observations and the independent archive remain intact.
create table sharp.drop_frontier(
 kind text not null, source_id bigint not null, eid bigint not null, stage text not null,
 stamp timestamptz not null, pct double precision not null, revision bigint,
 primary key(kind,source_id)
);
create index drop_frontier_match on sharp.drop_frontier(eid,stage,stamp);
alter table sharp.drop_frontier enable row level security;
revoke all on sharp.drop_frontier from public,anon,authenticated;

create function sharp.pack_drops(lo bigint,hi bigint,include_signals boolean default false) returns int
language plpgsql set search_path='' as $$
declare n int;
begin
 if not pg_try_advisory_xact_lock(6263641) then return -1;end if;
 with incoming as (
  select 'move' kind,id source_id,event_id eid,stage,coalesce(source_at,ts) stamp,
    100*(1-odds_to::float8/odds_from::float8) pct,archive_fixture_id revision
  from sharp.line_moves where id between lo and hi and stage=baseline_stage and stage in ('pre','live')
   and ts>=now()-interval '24 hours' and coalesce(source_at,ts) between now()-interval '24 hours' and now()
   and line_from is not distinct from line_to and odds_from>odds_to and odds_to>1
   and ((mtype='1X2' and line_to is null) or (mtype in ('HDP','TOT') and line_to is not null))
  union all
  select 'logged',id,event_id,stage,ts,100*(1-odds_to::float8/odds_from::float8),archive_fixture_id
   from sharp.signals where include_signals and stage in ('pre','live') and odds_from>odds_to and odds_to>1
    and ts between now()-(case when lo=0 then interval '24 hours' else interval '10 minutes' end) and now()
 ), ranked as (
  select i.*,max(pct) over(partition by eid,stage order by stamp desc,pct desc,source_id desc,kind desc
   rows between unbounded preceding and 1 preceding) newer from incoming i
 )
 insert into sharp.drop_frontier
 select kind,source_id,eid,stage,stamp,pct,revision from ranked i
 where (newer is null or pct>newer)
 and not exists(select from sharp.drop_frontier f where f.eid=i.eid and f.stage=i.stage and f.stamp>=i.stamp and f.pct>=i.pct)
 on conflict do nothing;
 get diagnostics n=row_count;
 delete from sharp.drop_frontier f where f.stamp<now()-interval '24 hours' or exists(
 select from sharp.drop_frontier x where x.eid=f.eid and x.stage=f.stage and x.stamp>f.stamp and x.pct>=f.pct);
 return n;
end $$;

create function sharp.update_drop_frontier() returns int language sql set search_path='' as $$
 select sharp.pack_drops(coalesce((select id from sharp.line_moves where ts>=now()-interval '6 minutes' order by ts asc limit 1),9223372036854775807),
  (select max(id) from sharp.line_moves),true);
$$;
revoke all on function sharp.pack_drops(bigint,bigint,boolean),sharp.update_drop_frontier() from public,anon,authenticated;
-- One recent qualifying observation for each fixture and phase. Limit per fixture
-- rather than across the entire board, so quiet competitions remain searchable.
create function sharp.world_drop_heads(p_min_drop numeric default 3) returns jsonb
language sql stable security definer set search_path='' as $$
with heads as materialized (
 select distinct on(eid,stage) source_id id,eid event_id,stage,stamp t,kind,revision rev
 from sharp.drop_frontier where stamp>=now()-interval '24 hours' and pct+1e-9>=greatest(0,coalesce(p_min_drop,3))::double precision
 order by eid,stage,stamp desc,pct desc,source_id desc,kind desc
), items as (
 select d.kind,d.event_id,d.stage,d.t as ts,h.id as revision,h.start_ts as kickoff_at,
 case when d.kind='move' then (select jsonb_strip_nulls(to_jsonb(m)-'archive_fixture_id') from sharp.line_moves m where m.id=d.id)
 else (select jsonb_strip_nulls(to_jsonb(s)-'archive_fixture_id') from sharp.signals s where s.id=d.id) end as data
 from heads d join sharp.board_fixture_history h on h.id=coalesce(d.rev,-d.event_id)
), fixtures as (
 select h.id revision,h.event_id id,h.home,h.away,h.sport,h.league,h.start_ts,h.ts updated_at,h.status,h.ext_key
 from sharp.board_fixture_history h where h.id in (select revision from items)
)
select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(i)) from items i),'[]'::jsonb),
 'revisions',coalesce((select jsonb_agg(to_jsonb(f) order by updated_at) from fixtures f),'[]'::jsonb))
$$;
revoke all on function sharp.world_drop_heads(numeric) from public;
grant execute on function sharp.world_drop_heads(numeric) to anon,authenticated;
notify pgrst,'reload schema';
select cron.schedule('sharp_world_drops','*/3 * * * *','select sharp.update_drop_frontier()');
