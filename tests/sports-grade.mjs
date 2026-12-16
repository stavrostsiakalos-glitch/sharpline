import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/20261216111321_sharpline_verified_sports_results.sql',import.meta.url),'utf8');
console.log(`
begin;
create role anon;create role authenticated;
create schema sharp;
create table sharp.events(id bigint primary key,sport text,league text,home text,away text,start_ts timestamptz);
create table sharp.movi_bindings(provider_id text primary key,event_id bigint,sport text,home text,away text);
create table sharp.stats_picks(k text primary key,board_signal_id bigint,sport text,league text,home text,away text,kickoff timestamptz,provider text,result jsonb);
${sql}
insert into sharp.events select id,'volleyball','One','A','B',now()-interval '2 hours' from generate_series(1,2) id;
insert into sharp.movi_bindings select 'id'||id,id,sport,home,away from sharp.events;
insert into sharp.stats_picks values
('primary',1,'futbol','League','C','D',now()-interval '2 hours','direct',null),
('yes',2,'volleyball','One','A','B',now()-interval '2 hours','old',null),
('wrongTime',3,'volleyball','One','A','B',now()-interval '3 hours','old',null),
('wrongLeague',4,'volleyball','Else','A','B',now()-interval '2 hours',null,null),
('wrongOrder',5,'volleyball','One','B','A',now()-interval '2 hours',null,null),
('old',null,'volleyball','One','A','B',now()-interval '2 hours','old',null);
create function pg_temp.result(id text,st text) returns jsonb language sql as $f$
 select jsonb_build_object('sport','volleyball','league','One','home','A','away','B','fixture_id',id,'finished_at',now(),'status',st,'final_score','25-17,25-19,25-21')
$f$;
select sharp.stats_apply(jsonb_build_object('results',jsonb_build_array(pg_temp.result('id1','finished'),pg_temp.result('id2','finished'))));
select sharp.stats_apply(jsonb_build_object('results',jsonb_build_array(pg_temp.result('id1','unknown'))));
select sharp.stats_apply(jsonb_build_object('results',jsonb_build_array(pg_temp.result('id1','finished')||'{"finished_at":"bad"}'::jsonb)));
do $t$ begin if exists(select from sharp.stats_picks where result is not null) then raise exception 'ambiguous or unfinished'; end if; end $t$;
select sharp.stats_apply(jsonb_build_object('results',jsonb_build_array(pg_temp.result('id1','finished'),pg_temp.result('direct','finished')||'{"sport":"soccer","final_score":"1-0"}'::jsonb)));
do $t$ begin if (select count(*) from sharp.stats_picks where result is not null)<>2
 or not exists(select from sharp.stats_picks where k='yes' and provider='id1' and result->>'score'='25-17,25-19,25-21')
 or not exists(select from sharp.stats_picks where k='primary' and result->>'score'='1-0')
 or has_function_privilege('anon','sharp.stats_apply(jsonb)','EXECUTE') then raise exception 'incorrect match'; end if; end $t$;
rollback;
`);
