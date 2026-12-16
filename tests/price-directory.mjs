// Output SQL only for an isolated, empty PostgreSQL instance.
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/20261216112812_sharpline_market_directory.sql',import.meta.url),'utf8');
console.log(`begin;
create role anon;
create role authenticated;
create schema sharp;
create table sharp.market_sources (
 id bigint primary key,feed text,scope text,provider_id text,sport text,league text,home text,away text,
 stage text,starts_at timestamptz,seen_at timestamptz,expires_at timestamptz,event_id bigint);
create table sharp.market_contracts(source_id bigint,book text,odds numeric,seen_at timestamptz);
create index on sharp.market_contracts(source_id,book);
create function sharp.world_fixtures() returns jsonb language sql stable as $$
 select '[{"id":99,"sport":"futbol","league":"Cup","status":"pre","books":{"STOIXIMAN":"t"}}]'::jsonb
$$;
insert into sharp.market_sources
 select i, 'PropLine', 'local', i::text,
 case when i=2 then 'basket' else 'futbol' end,
 case when i=2 then 'First' else 'Cup' end,
 'Home '||i,'Visitors '||i,case when i=2 then 'live' else 'pre' end,
 case when i=2 then null when i=6 then now()-interval '10 sec' else now()+interval '1 day' end,
 case when i=7 then now()+interval '5 min' else now()-interval '20 sec' end,
 case when i=3 then now()-interval '1 second' else now()+interval '10 min' end,
 case when i=1 then 99 when i=10 then 101 end
 from generate_series(1,10) i;
insert into sharp.market_contracts
 select id,'STOIXIMAN',
  case when id=5 then 'Infinity'::numeric when id=8 then 1 else 2 end,
  case when id=4 then seen_at-interval '60 seconds' else seen_at end
 from sharp.market_sources where id<>9;
insert into sharp.market_contracts values
 (1,'NOVIBET',2.2,now()-interval '20 sec'),(1,'NOVIBET',2.5,now()-interval '20 sec');
${sql}
do $$
begin
 if (select array_agg(source_key) from sharp.market_directory())<>array['10','2','1']
   or (select count(*) from sharp.market_directory())<>3
   or (select cardinality(books) from sharp.market_directory(2))<>2 then
  raise exception 'admission, expiry, order or identity failure';
 end if;
 if has_table_privilege('anon','sharp.market_contracts','select') then
  raise exception 'raw table exposure';
 end if;
end $$;
insert into sharp.market_sources
 select i,'PropLine','c',i::text, 'futbol','Cup','H','A','pre',now()+interval '1 day',
  now()-interval '5 sec',now()+interval '60 min',null
 from generate_series(9007199254740991::bigint,9007199254741491::bigint) i;
insert into sharp.market_contracts select id,'B',1.8,seen_at from sharp.market_sources where id>100;
do $$
declare cursor_id bigint;
begin
 select min(source_key::bigint) into cursor_id from sharp.market_directory();
 if (select count(*) from sharp.market_directory())<>500
   or (select count(*) from sharp.market_directory(cursor_id))<>4 then
  raise exception 'page boundary failure';
 end if;
end $$;
rollback;
`);
