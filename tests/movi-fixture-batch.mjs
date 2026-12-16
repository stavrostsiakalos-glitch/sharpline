// Generate a rollback-only PostgreSQL test. Use a disposable local database.
// node tests/movi-fixture-batch.mjs | psql -v ON_ERROR_STOP=1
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
const gate=read('20261216104633_movi_fixture_batch');
const sql=`
begin;
create temp table events(id bigint primary key,ext_key text,sport text,league text,home text,away text,
  start_ts timestamptz,status text,updated_at timestamptz,score_home integer,score_away integer,score_as_of timestamptz,clock text);
create temp table movi_poll_state(last_slot bigint,completed_slot bigint);
create temp table movi_bindings(provider_id text,event_id bigint,last_slot bigint);
create temp table latest(event_id bigint,book text);
create temp table pinnfeed_fixture_links(provider_event bigint primary key);
create temp table windows(lo timestamptz,hi timestamptz);
create temp sequence name_checks;
-- Count normalization work without depending on wall time or extensions.
create function pg_temp.unaccent(text) returns text language plpgsql stable as $$
begin perform nextval('pg_temp.name_checks'); return $1; end;$$;
create function pg_temp.bind_pinnfeed_fixtures(timestamptz,timestamptz) returns void language sql as $$
  insert into pg_temp.windows values ($1,$2)$$;
${part(history,'create table sharp.board_fixture_history','alter table sharp.board_fixture_history')}
${part(metadata,'create table sharp.pinnfeed_events','alter table sharp.pinnfeed_events')}
${part(verified,'create function sharp.pinnfeed_name','-- Audited aliases')}
${part(movi,'create function sharp.finish_movi_poll','revoke all on function sharp.reserve_movi_poll')}
${gate}
${part(verified,'create trigger bind_new_fixture_history','create trigger bind_new_fixture_pairs')}
insert into pg_temp.pinnfeed_events(provider_event,sport,home,away,starts_at,units,special,league)
  select i,'soccer','Home '||i,'Away '||i,now()+i*interval '1 minute','Regular',false,'Cup'
  from generate_series(1,2000) i;
insert into pg_temp.pinnfeed_fixture_links select generate_series(1,200);
analyze pg_temp.pinnfeed_events;
analyze pg_temp.pinnfeed_fixture_links;
insert into pg_temp.movi_poll_state values (42,41);
insert into pg_temp.events(id,ext_key,sport,league,home,away,start_ts,status)
  select i,case when i=659 then 'is:659' else 'movi:'||i end,'football','Cup','H '||i,'A '||i,
    case when i=660 then now()+interval '1 day' else now()-interval '2 hours' end,'pre'
  from generate_series(1,661) i;
insert into pg_temp.movi_bindings select id::text,id,case when id=661 then 42 else 41 end from pg_temp.events;
insert into pg_temp.latest select id,'BET365_MOVI' from pg_temp.events;
insert into pg_temp.latest values (1,'OTHER');
${part(history,'create function sharp.capture_fixture_history','revoke all on function sharp.capture_fixture_history')}
${part(history,'create trigger record_changed_fixture',';\n\n')};
do $test$
begin
  perform pg_temp.finish_movi_poll(42);
  perform pg_temp.finish_movi_poll(42);
  if (select completed_slot from pg_temp.movi_poll_state) is distinct from 42
    or (select count(*) from pg_temp.board_fixture_history where status='ended' and stage_entry)<>658
    or exists(select from pg_temp.events where (status='ended')<>(id<=658))
    or (select count(*) from pg_temp.latest)<>2
    or not exists(select from pg_temp.latest where book='BET365_MOVI' and event_id=661)
    or not exists(select from pg_temp.latest where book='OTHER' and event_id=1)
    then raise exception 'Incorrect poll completion, cleanup or fixture history'; end if;
  if exists(select from pg_temp.windows) or (select is_called from pg_temp.name_checks)
    then raise exception 'Out-of-window rows caused matching or name normalization'; end if;
end;$test$;

-- A multi-row history insert must reconcile exactly once, with only the
-- eligible boundary matches determining the range. Single inserts work too.
update pg_temp.pinnfeed_events set special=true where provider_event=300;
update pg_temp.pinnfeed_events set units='Corners' where provider_event=400;
insert into pg_temp.board_fixture_history(event_id,ts,ext_key,sport,home,away,start_ts)
select 1,now(),'movi:1',sport,home,away,now()+mins*interval '1 minute' from (values
  ('football','Home 100','Away 100',100), ('football','Home 300','Away 300',300),
  ('football','Home 400','Away 400',400), ('basket','Home 450','Away 450',450),
  ('football','  HOME  500 ','away 500',490), ('soccer','Home 600','Away 600',610),
  ('soccer','Home 700','Away 700',711), ('soccer','Away 800','Home 800',800),
  ('soccer','Home 900','Away 901',900), ('soccer','Home 999','Away 1000',1000)
) v(sport,home,away,mins);
do $test$
begin
  if (select count(*) from pg_temp.windows)<>1 or not exists(select from pg_temp.windows
    where lo=now()+interval '490 minutes' and hi=now()+interval '610 minutes')
    then raise exception 'Wrong batch match range'; end if;
  update pg_temp.events set home='Home 1200',away='Away 1200',start_ts=now()+interval '1200 minutes' where id=661;
  if (select count(*) from pg_temp.windows)<>2 or not exists(select from pg_temp.windows
    where lo=now()+interval '1200 minutes' and hi=lo)
    then raise exception 'Missing single-row match'; end if;
end;$test$;
-- Equal observation timestamps use the sequence ID as a deterministic
-- tiebreaker. In a mixed insert only changed identities should set the range.
truncate pg_temp.windows;
insert into pg_temp.board_fixture_history(event_id,ts,ext_key,sport,league,home,away,start_ts,status)
  select i,now()+interval '1 second','movi:'||i,'football',null,'Home '||(1200+i),'Away '||(1200+i),
    now()+(1200+i)*interval '1 minute','pre' from generate_series(1,9) i;
truncate pg_temp.windows;
insert into pg_temp.board_fixture_history(event_id,ts,ext_key,sport,league,home,away,start_ts,status)
  select i,now()+interval '1 second','movi:'||i,'football',case when i in (4,6) then 'Updated' end,
    'Home '||(1200+i),'Away '||(1200+i),now()+(1200+i)*interval '1 minute','ended'
    from generate_series(1,9) i;
do $test$
begin
 if (select count(*) from pg_temp.windows)<>1 or not exists(select from pg_temp.windows
    where lo=now()+interval '1204 minutes' and hi=now()+interval '1206 minutes')
   then raise exception 'Incorrect mixed batch with same-timestamp history and null league';end if;
end;$test$;
-- A status transition with only a kickoff revision must still be considered.
truncate pg_temp.windows;
insert into pg_temp.board_fixture_history(event_id,ts,ext_key,sport,league,home,away,start_ts,status)
  values(1,now()+interval '2 seconds','movi:1','football',null,'Home 1201','Away 1201',
    now()+interval '1203 minutes','ended');
do $test$begin
 if not exists(select from pg_temp.windows where lo=now()+interval '1203 minutes' and hi=lo)
   then raise exception 'Suppressed changed kickoff';end if;
end;$test$;
rollback;
`.replace(/\bsharp\./g,'pg_temp.').replace(/create table pg_temp\./g,'create temp table pg_temp.')
 .replace(/public\.unaccent/g,'pg_temp.unaccent');
if(/\b(sharp|net|vault|cron|public)\.|\bcommit;/i.test(sql)) throw Error('Not isolated');
process.stdout.write(sql);
