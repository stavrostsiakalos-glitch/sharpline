// Generate two rollback-only tests for a disposable PostgreSQL database.
// node tests/oddslink-scale.mjs | psql -X -v ON_ERROR_STOP=1
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const fixture = read('./oddslink-independent.sql')
const migration = [
  read('../supabase/migrations/20261213182959_oddslink_independent.sql'),
  read('../supabase/migrations/20261217101721_oddslink_bounded_fixture_joins.sql'),
].join('\n').replaceAll('sharp.', 'pg_temp.')
  .replaceAll('security definer', 'security invoker')
  .replace("notify pgrst,'reload schema';", '')

const marker = '/*MIGRATION*/'
const start = 'insert into pg_temp.events(ext_key,sport,league,home,away,start_ts)'
if (!fixture.includes(marker) || fixture.indexOf(start) <= fixture.indexOf(marker)
    || /\b(?:notify|security\s+definer)\b|\bsharp\s*\./i.test(migration)) {
  throw new Error('Review the isolated OddsLink fixture before running')
}
const prepare = sql => sql.replace(marker, () => migration)
console.log(prepare(fixture))
console.log(prepare(fixture.slice(0, fixture.indexOf(start))))
console.log(`
set local statement_timeout = '8s';
set local enable_nestloop = on;
create index on pg_temp.tick_samples(ts);
create index on pg_temp.tick_samples(event_id, book, period, mtype, selection, ts desc);

-- Only 120 fixtures should match the existing board.
insert into pg_temp.events(ext_key, sport, league, home, away, start_ts)
select 'movi:'||n, 'futbol', 'England Premier League', 'Example Town '||n, 'Visitors '||n, now()+interval '2 days'
from generate_series(-1260,120) n;
insert into pg_temp.oddslink_runs(req, claimed, result) values (1,now(),'reading'), (2,now(),'reading');
create temp table timing (poll int, elapsed_ms int);
create temp table batch as
with providers as (
  select case when j=1 then 'PINNACLE_OL' else 'OL_EX'||j end as book
  from generate_series(1,28) j
), offers as (
  select jsonb_agg(book) books,
         jsonb_agg(jsonb_build_object('book',book, 'source_at',now()-interval '2 minutes',
                                       'h',2.55, 'd',3.3, 'a',2.66)) prices
  from providers
)
select jsonb_build_object('books',books,'fixtures',(
  select jsonb_agg(jsonb_build_object('id','soccer_game:example_league:kickoff:'||i, 'league','epl',
    'home','Example Town '||i, 'away','Visitors '||i, 'ko',now()+interval '2 days', 'prices',prices))
  from generate_series(1,583) i
)) payload from offers;

create function pg_temp.check_poll(run_id integer, expected_moves integer) returns void language plpgsql as $test$
declare started timestamptz; n int; data jsonb;
begin
  select payload into data from pg_temp.batch;
  started:=clock_timestamp();
  n:=pg_temp.oddslink_finish(run_id,'ok',583,data,100-run_id,0);
  insert into pg_temp.timing values(run_id,round(1000*extract(epoch from clock_timestamp()-started)));
  if current_setting('enable_nestloop') <> 'on' then raise exception 'planner setting leaked'; end if;
  if n<>583 or not exists(select from pg_temp.oddslink_runs
      where req=run_id and matched_quotes=16324 and matched_books=28 and standalone=463)
      or (select count(*) from pg_temp.latest)<>48972
      or (select count(*) from pg_temp.tick_samples)<>48972+expected_moves
      or (select count(*) from pg_temp.line_moves)<>expected_moves
      or exists(select from pg_temp.line_moves where book<>'PINNACLE_OL' or selection<>'HOME'
             or odds_from<>3.25 or odds_to<>2.55)
  then raise exception 'incorrect coverage or continuity on poll %',run_id; end if;
end $test$;

select pg_temp.check_poll(1,0);
-- Only one price per fixture should move on the next poll.
update pg_temp.oddslink_prices set seen_at=now()-interval '60 minutes', source_at=now()-interval '62 minutes';
update pg_temp.latest set seen_at=now()-interval '60 minutes', source_at=now()-interval '62 minutes',
  odds=case when selection='HOME' and book='PINNACLE_OL' then 3.25 else odds end;
analyze pg_temp.oddslink_prices;
analyze pg_temp.latest;
select pg_temp.check_poll(2,583);
select * from pg_temp.timing order by poll;
rollback;
`)
