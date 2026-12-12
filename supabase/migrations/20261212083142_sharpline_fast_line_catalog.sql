-- Avoid a lookup in the raw movement history for every line on every page load.
-- Retain the last complete board snapshot if the periodic refresh fails.
create table sharp.line_catalog (singleton boolean primary key default true check(singleton), payload jsonb not null,built timestamptz not null);
alter table sharp.line_catalog enable row level security;
revoke all on sharp.line_catalog from public,anon,authenticated;
create function sharp.build_line_catalog() returns void language sql set search_path='' as $$
 insert into sharp.line_catalog(payload,built) values((
 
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

 ),now()) on conflict(singleton) do update set payload=excluded.payload,built=excluded.built
$$;
revoke all on function sharp.build_line_catalog() from public,anon,authenticated;
select sharp.build_line_catalog();
create or replace function sharp.world_line_heads() returns jsonb language sql stable security definer set search_path='' as $$
 select payload from sharp.line_catalog where singleton
$$;
select cron.alter_job(job_id:=(select jobid from cron.job where jobname='sharp_board_lines'),
 command:='select sharp.refresh_line_cards(); select sharp.build_line_catalog();');
notify pgrst,'reload schema';
