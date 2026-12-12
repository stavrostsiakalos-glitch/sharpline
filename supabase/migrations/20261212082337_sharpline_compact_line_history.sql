-- Compact line history for the same match cards as price drops.
-- Keep the home spread or the Over side of a total, with an explicit side fallback.
create table sharp.line_cards(
 eid bigint not null,stage text not null,period text not null,mtype text not null,
 stamp timestamptz not null,rev bigint not null,mid bigint not null,prefer boolean not null,
 primary key(eid,stage,period,mtype)
);
alter table sharp.line_cards enable row level security;
revoke all on sharp.line_cards from public,anon,authenticated;

create function sharp.refresh_line_cards(initial boolean default false) returns void language sql set search_path='' as $$
 with candidates as (
 select m.event_id eid,m.stage,m.period,m.mtype,coalesce(m.source_at,m.ts) stamp,coalesce(m.archive_fixture_id,-m.event_id) rev,
        m.id mid,m.selection in ('HOME','OVER') prefer
 from sharp.line_moves m
 where m.ts>=now()-case when initial then interval '24 hours' else interval '10 minutes' end
 and coalesce(m.source_at,m.ts) between now()-interval '24 hours' and now()
 and m.line_from<>m.line_to and m.stage=m.baseline_stage and m.stage in ('live','pre')
 and m.odds_from>1 and m.odds_to>1 and m.period is not null
 and ((m.mtype='HDP' and m.selection in ('HOME','AWAY')) or (m.mtype='TOT' and m.selection in ('OVER','UNDER')))
 ), recent as (
 select distinct on(eid,stage,period,mtype) * from candidates
 order by eid,stage,period,mtype,stamp desc,prefer desc,mid desc
 )
 insert into sharp.line_cards as c select * from recent
 on conflict(eid,stage,period,mtype) do update set stamp=excluded.stamp,rev=excluded.rev,mid=excluded.mid,prefer=excluded.prefer
 where (excluded.stamp,excluded.prefer,excluded.mid)>(c.stamp,c.prefer,c.mid);
 delete from sharp.line_cards where stamp<now()-interval '24 hours';
$$;

create function sharp.world_line_heads() returns jsonb language sql stable security definer set search_path='' as $$
 with entries as materialized (
  select c.eid,c.stage,c.stamp,c.rev,h.start_ts,
   (select jsonb_strip_nulls(to_jsonb(m)-'archive_fixture_id') from sharp.line_moves m where m.id=c.mid and m.event_id=c.eid) raw
  from sharp.line_cards c join sharp.board_fixture_history h on h.id=c.rev and h.event_id=c.eid
  where c.stamp>=now()-interval '24 hours'
 ), items as (
  select 'move' kind,eid event_id,stage,stamp ts,rev revision,start_ts kickoff_at,raw as data from entries where raw is not null
 ), fixtures as (
  select h.id revision,h.event_id id,h.home,h.away,h.sport,h.league,h.start_ts,h.ts updated_at,h.status,h.ext_key
  from sharp.board_fixture_history h where h.id in (select rev from entries)
 )
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(i)) from items i),'[]'::jsonb),
  'revisions',coalesce((select jsonb_agg(to_jsonb(f)) from fixtures f),'[]'::jsonb))
$$;
revoke all on function sharp.refresh_line_cards(boolean),sharp.world_line_heads() from public,anon,authenticated;
grant execute on function sharp.world_line_heads() to anon,authenticated;
select sharp.refresh_line_cards(true);
select cron.schedule('sharp_board_lines','2-59/4 * * * *','select sharp.refresh_line_cards()');
notify pgrst,'reload schema';
