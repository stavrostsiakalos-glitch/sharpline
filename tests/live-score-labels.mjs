// SQL for a disposable database only. Verify publication and expiry on a completed poll.
import {readFileSync} from 'node:fs';
const sql=readFileSync(new URL('../supabase/migrations/20261216113709_sharpline_live_score_labels.sql',import.meta.url),'utf8');
console.log(`
begin;
create role anon;
create role authenticated;
create schema sharp;
create table sharp.events (id bigint primary key, ext_key text unique,home text,away text,sport text,league text,
 status text,updated_at timestamptz,start_ts timestamptz,score_home integer,score_away integer,score_as_of timestamptz,clock text);
create table sharp.movi_bindings(provider_id text primary key,event_id bigint unique,sport text,home text,away text,last_slot bigint);
create table sharp.movi_poll_state(last_slot bigint,completed_slot bigint);
create table sharp.latest(event_id bigint,book text,stage text,period text,mtype text,selection text);
create function sharp.movi_name(text) returns text language sql as $$select $1$$;
insert into sharp.events select 1,'movi:201','One','Two','tennis','Cup','live',now(),now()-interval '30 minutes';
insert into sharp.movi_bindings values ('201',1,'tennis','One','Two',3);
insert into sharp.movi_poll_state values (4,3);
${sql}
do $$
declare m jsonb:=jsonb_build_object('id','201','home','One','away','Two','league','Cup','sport','tennis','status','live',
 'observed_at',now(),'start',now()-interval '30 minutes','readings','[]'::jsonb,
 'live_label','6-4, 2-1','label_time',now()-interval '1 minute');
begin
 perform sharp.ingest_movi_fixtures(4,jsonb_build_array(m));
 if exists(select from sharp.live_score_labels()) then raise exception 'partial poll';end if;
 update sharp.movi_poll_state set completed_slot=4;
 if (select count(*) from sharp.live_score_labels() where score_text='6-4, 2-1')<>1 then raise exception 'missing score';end if;
 if exists(select from sharp.events where score_home is not null or score_away is not null) then raise exception 'wrong score';end if;
 update sharp.movi_bindings set live_label_at=now()-interval '16 minutes';
 if exists(select from sharp.live_score_labels()) then raise exception 'stale';end if;
 update sharp.movi_poll_state set last_slot=5;
 perform sharp.ingest_movi_fixtures(5,jsonb_build_array(m-'live_label'));
 update sharp.movi_poll_state set completed_slot=5;
 if exists(select from sharp.live_score_labels()) then raise exception 'withdrawal';end if;
 if has_table_privilege('anon','sharp.movi_bindings','select') then raise exception 'private bindings';end if;
 if not has_function_privilege('anon','sharp.live_score_labels()','execute') then raise exception 'score access';end if;
end $$;
rollback;
`);
