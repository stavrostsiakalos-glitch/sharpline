// Run only against an empty, disposable PostgreSQL 17 database with unaccent.
// Test actual binding code through a thin invocation counter. All fixtures are synthetic.
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const part=(sql,start,end)=>{
  const a=sql.indexOf(start), b=sql.indexOf(end,a);
  if(a<0 || b<0) throw Error('Missing SQL for '+start);
  return sql.slice(a,b);
};
const history=read('20261211121812_sharpline_permanent_board_history');
const verified=read('20261211123148_sharpline_pinnfeed_verified_fixture_history');
const metadata=read('20261211122831_sharpline_pinnfeed_metadata_budget');
const movi=read('20261211121734_sharpline_moviodds');
const deployed=read('20261211123312_sharpline_pinnfeed_fixture_trigger_gate');
const gate=read('20261216104633_movi_fixture_batch');
const sql=`
begin;
set local timezone='UTC';
create extension unaccent;
create role anon;
create role authenticated;
create role service_role;
create schema sharp;
create table sharp.events(id bigint primary key,ext_key text,sport text,league text,home text,away text,
  start_ts timestamptz,status text,updated_at timestamptz,score_home integer,score_away integer,score_as_of timestamptz,clock text);
create table sharp.movi_poll_state(last_slot bigint,completed_slot bigint);
create table sharp.movi_bindings(provider_id text primary key,event_id bigint unique,last_slot bigint);
create table sharp.latest(event_id bigint,book text);
create table sharp.pinnfeed_drops(provider_event bigint,moved_at timestamptz,market_id bigint,selection text,stage text);
${part(history,'create table sharp.board_fixture_history','alter table sharp.board_fixture_history')}
${part(history,'create table sharp.board_archive_pairs','alter table sharp.board_archive_pairs')}
${part(metadata,'create table sharp.pinnfeed_events','alter table sharp.pinnfeed_events')}
${part(movi,'create function sharp.finish_movi_poll','revoke all on function sharp.reserve_movi_poll')}
insert into sharp.movi_poll_state values (42,41);
insert into sharp.events(id,ext_key,sport,league,home,away,start_ts,status)
  select i,case when i=784 then 'is:784' else 'movi:'||i end,
    case when i<=16 then 'futbol' else 'Other '||(i%11) end,
    case when i%12=0 then null else 'Local cup' end,'Home '||i,'Away '||i,
    case when i=785 then now()+interval '1 day' else now()-interval '2 hours' end,
    case when i%3=0 then 'live' else 'pre' end
  from generate_series(1,786) i;
insert into sharp.movi_bindings select id::text,id,case when id=786 then 42 else 41 end from sharp.events;
insert into sharp.latest select id,'BET365_MOVI' from sharp.events;
insert into sharp.latest values(1,'OTHER');
insert into sharp.board_fixture_history(event_id,ts,ext_key,sport,league,home,away,start_ts,status)
  select id,now()-interval '1 day',ext_key,sport,league,home,away,start_ts,status from sharp.events;
-- An unrelated archive exercises the event and kickoff indexes.
insert into sharp.events(id,ext_key,sport,league,home,away,start_ts,status)
  select i,'pl:'||i,'futbol','Archive','Archive H '||i,'Archive A '||i,now()-interval '6 days','ended'
  from generate_series(10000,29999) i;
insert into sharp.board_fixture_history(event_id,ts,ext_key,sport,league,home,away,start_ts,status)
  select id,now()-interval '7 days',ext_key,sport,league,home,away,start_ts,status from sharp.events where id>=10000;
-- Sixteen matching team names have a different league. These trigger costly
-- rechecks but must not be assigned to these events until the league matches.
insert into sharp.pinnfeed_events(provider_event,sport,home,away,starts_at,units,special,league)
  select i,'soccer','Home '||i,'Away '||i,
    case when i<=16 then now()-interval '2 hours' else now()+interval '1 day'+i*interval '1 minute' end,
    'Regular',false,'Source cup' from generate_series(1,1790) i;
insert into sharp.pinnfeed_drops(provider_event,moved_at,market_id,selection,stage)
  select provider_event,now()-interval '1 day',1,'HOME','pre' from sharp.pinnfeed_events;
${part(history,'create function sharp.capture_fixture_history','alter table sharp.line_moves add column archive_fixture_id')}
${part(verified,'create table sharp.pinnfeed_fixture_groups','select sharp.bind_pinnfeed_fixtures(min(starts_at)')}
${deployed}
alter function sharp.bind_pinnfeed_fixtures(timestamptz,timestamptz) rename to real_binding;
create table sharp.lab_calls(lo timestamptz,hi timestamptz);
create function sharp.bind_pinnfeed_fixtures(p_start timestamptz,p_end timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into sharp.lab_calls values(p_start,p_end);
  perform sharp.real_binding(p_start,p_end);
end;$$;
analyze sharp.pinnfeed_events;
analyze sharp.pinnfeed_drops;
analyze sharp.board_fixture_history;
analyze sharp.events;
analyze sharp.movi_bindings;

savepoint before_cleanup;
do $$
declare stamp timestamptz:=clock_timestamp();
begin
  perform sharp.finish_movi_poll(42);
  raise notice 'Original function: % ms, % downstream calls',
     round(extract(epoch from clock_timestamp()-stamp)*1000,1),(select count(*) from sharp.lab_calls);
  if (select count(*) from sharp.lab_calls)<>16 or exists(select from sharp.pinnfeed_fixture_links)
   then raise exception 'Unexpected control cohort';end if;
end;$$;
rollback to before_cleanup;
${gate}
do $$
declare stamp timestamptz:=clock_timestamp();
begin
  perform sharp.finish_movi_poll(41);
  if (select completed_slot from sharp.movi_poll_state)<>41 or exists(select from sharp.lab_calls)
    then raise exception 'Stale poll changed state';end if;
  perform sharp.finish_movi_poll(42);
  perform sharp.finish_movi_poll(42);
  raise notice 'Candidate: % ms, % downstream calls, % closures',
     round(extract(epoch from clock_timestamp()-stamp)*1000,1),(select count(*) from sharp.lab_calls),
     (select count(*) from sharp.board_fixture_history where status='ended' and event_id<=786);
  if (select completed_slot from sharp.movi_poll_state) is distinct from 42
     or (select count(*) from sharp.board_fixture_history where status='ended' and stage_entry and event_id<=786)<>783
     or exists(select from sharp.events where id<=786 and (status='ended')<>(id<=783))
     or (select count(*) from sharp.latest)<>2
     or not exists(select from sharp.latest where event_id=786 and book='BET365_MOVI')
     or not exists(select from sharp.latest where event_id=1 and book='OTHER')
     or exists(select from sharp.lab_calls) or exists(select from sharp.pinnfeed_fixture_links)
     or has_function_privilege('anon','sharp.bind_pinnfeed_fixture_batch()','EXECUTE')
    then raise exception 'Unexpected cleanup effects';end if;
end;$$;

-- A real competition change at expiry must still run the matcher and bind.
update sharp.events set status='live' where id=1;
update sharp.events set status='ended',league='Source cup' where id=1;
do $$begin
  if (select count(*) from sharp.lab_calls)<>2 or not exists(
    select from sharp.pinnfeed_fixture_links l join sharp.board_fixture_history h on h.id=l.revision
    where l.provider_event=1 and h.event_id=1 and h.status='ended' and h.league='Source cup')
   then raise exception 'Missed changed metadata or real link';end if;
end;$$;
-- Non-Movi closures and first-ever ended rows are still considered.
truncate sharp.lab_calls;
insert into sharp.events(id,ext_key,sport,league,home,away,start_ts,status)
 values (800,'movi:800','futbol','Source cup','Home 2','Away 2',now()-interval '2 hours','ended');
update sharp.events set ext_key='is:3' where id=3;
update sharp.events set status='live' where id=3;
update sharp.events set status='ended' where id=3;
do $$begin
  if (select count(*) from sharp.lab_calls)<>4 or not exists(select from sharp.pinnfeed_fixture_links where provider_event=2)
    then raise exception 'Suppressed new or non-Movi identity';end if;
end;$$;
-- PinnFeed metadata arriving later must still bind without another Movi poll.
update sharp.pinnfeed_events set league='Local cup' where provider_event=4;
do $$begin
  if not exists(select from sharp.pinnfeed_fixture_links l join sharp.board_fixture_history h on h.id=l.revision
        where l.provider_event=4 and h.event_id=4 and h.status<>'ended')
    then raise exception 'Late metadata failed to bind to first event revision';end if;
end;$$;
-- The newest prior revision wins even when an older one has identical names.
update sharp.events set status='live',home='Changed' where id=5;
truncate sharp.lab_calls;
update sharp.events set status='ended',home='Home 5' where id=5;
do $$begin
 if (select count(*) from sharp.lab_calls)<>1 then raise exception 'Compared against stale history'; end if;
end;$$;
rollback;
`;
if(/\b(net|vault|cron)\.|\bcommit;/i.test(sql))throw Error('Not isolated');
process.stdout.write(sql);
