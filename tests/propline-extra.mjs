import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const candidate=read('../supabase/migrations/20261216112810_sharpline_extra_competitions.sql');
const schema=read('./collector-request-identity.sql').split('insert into pg_temp.gr_leagues')[0];
let sql=`
${schema}
create temp table clk(t timestamptz);
insert into clk values('2026-12-16 00:00:00+00');
create function pg_temp.lab_now() returns timestamptz language sql stable as $$ select t from pg_temp.clk $$;
alter table pg_temp.gr_jobs alter column sent set default pg_temp.lab_now();
alter table pg_temp.gr_jobs add column net_epoch uuid default '11111111-2222-3333-4444-555555555555',
 add column net_received timestamptz,add column market_staged boolean;
create function pg_temp.collector_epoch() returns uuid language sql as $$select '11111111-2222-3333-4444-555555555555'::uuid$$;
create temp table staging(code text,wide boolean);
create function pg_temp.gr_stage_response(bigint,timestamptz,text,timestamptz,boolean,boolean)
 returns table(received integer,applied integer) language sql as $$
 insert into pg_temp.staging values ($3,$6); select 1,3;$$;
insert into pg_temp.decrypted_secrets values('sharpline_propline_key','test-only');
insert into pg_temp.gr_leagues(code,sport,league) values ('basketball_eurocup','basket','Eurocup'),('table_tennis','tt',null),('tennis','tennis',null),('ordinary','futbol','Current');
${candidate}
insert into pg_temp.events(id,ext_key,sport,league,start_ts,status)
 select row_number() over(),'movi:'||code,sport,league,pg_temp.lab_now()+interval '30 hours','pre' from pg_temp.gr_leagues;
create function pg_temp.mock_response(available int) returns void language sql as $$
 insert into pg_temp._http_response select req,200,pg_temp.lab_now(),'[]',jsonb_build_object('x-daily-remaining',available)
 from pg_temp.gr_jobs where done is null $$;
create index roll on pg_temp.gr_jobs(sent);
do $$
declare ts timestamptz:='2026-12-16 00:00:00+00'; x int; y int; available int:=1000;
begin
 for i in 0..959 loop
  update pg_temp.clk set t=ts+i*interval '90 seconds'+interval '1 second';
  perform pg_temp.gr_tick();
  if (select count(*) from pg_temp.gr_jobs where done is null and code in ('ordinary','table_tennis','tennis'))<>1
    then raise exception 'Lost regular slot %',i;end if;
  update pg_temp.clk set t=t+interval '15 seconds';
  available:=available-1;
  perform pg_temp.mock_response(available);
  perform pg_temp.gr_tick();
  perform pg_temp.gr_tick();
  if (select count(*) from pg_temp.gr_jobs where done is null)>1 then raise exception 'Double dispatch';end if;
  if exists(select from pg_temp.gr_jobs where done is null) then
    update pg_temp.clk set t=t+interval '15 seconds';available:=available-1;
    perform pg_temp.mock_response(available);
    perform pg_temp.gr_tick();
  end if;
 end loop;
 select count(*) filter(where wide),count(*) filter(where not wide) into x,y from pg_temp.staging;
 if x<>960 or y<>32 or available<>8 or exists(select from pg_temp.gr_jobs j where
  (j.code in ('ordinary','table_tennis','tennis')) is distinct from j.market_staged)
  then raise exception 'Unexpected totals: regular %, extra %, left %',x,y,available;end if;
 raise notice 'Daily simulation: % regular calls, % extra calls, % remaining',x,y,available;
end;$$;
truncate pg_temp.gr_jobs,pg_temp._http_response,pg_temp.staging;
update pg_temp.gr_leagues set polled=null;
do $$declare ts timestamptz:='2026-12-16 00:00:00+00';begin
 update pg_temp.clk set t=ts+interval '15 seconds';
 insert into pg_temp.gr_jobs(req,code,sent,done,status,remaining) values(1,'ordinary',ts,ts,200,967);
 perform pg_temp.gr_tick();
 if exists(select from pg_temp.gr_jobs where done is null) then raise exception 'Quota guard';end if;
 update pg_temp.gr_jobs set remaining=null;
 perform pg_temp.gr_tick();
 if exists(select from pg_temp.gr_jobs where done is null) then raise exception 'Missing quota';end if;
 update pg_temp.gr_jobs set remaining=999;
 update pg_temp.clk set t=ts+interval '36 seconds';
 perform pg_temp.gr_tick();
 if exists(select from pg_temp.gr_jobs where done is null) then raise exception 'Unsafe time';end if;
 update pg_temp.clk set t=ts+interval '20 seconds';
 perform pg_temp.gr_tick();
 if not exists(select from pg_temp.gr_jobs where done is null) then raise exception 'Expected extra';end if;
 update pg_temp.clk set t=ts+interval '91 seconds';
 perform pg_temp.gr_tick();
 if not exists(select from pg_temp.gr_jobs where done is null and code in ('ordinary','table_tennis','tennis'))
   then raise exception 'Stuck supplemental request blocked regular slot';end if;
 raise notice 'Reserve, missing quota, late-slot and stuck-request safeguards passed';
end;$$;
rollback;`;
sql=sql.replace(/\b(sharp|net|vault)\./gi,'pg_temp.').replace(/\bnow\(\)/g,'pg_temp.lab_now()')
 .replace(/pg_try_advisory_xact_lock\(6263659\)/g,'true')
 .replace(/https:\/\/api\.prop-line\.com/g,'http://mock.invalid');
sql=sql.replace(/default pg_temp.lab_now\(\)/g,'default now()').replace('alter column sent set default now()','alter column sent set default pg_temp.lab_now()');
if(/\b(sharp|net|vault|cron)\.|\bcommit;|api\.prop-line/i.test(sql))throw Error('Not isolated');
process.stdout.write(sql);
