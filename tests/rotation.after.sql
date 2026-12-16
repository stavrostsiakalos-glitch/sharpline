do $$
declare
 t timestamptz:='2026-12-16 16:00+00'; x record; s text; hr int; v int;
begin
 assert not has_function_privilege('anon','sharp.stats_plan(timestamptz)','execute');
 assert not has_function_privilege('authenticated','sharp.stats_tick()','execute');
 assert not exists(select from sharp.stats_plan(t));
 perform sharp.add_pick('cricket',t-interval '2 days');
 perform sharp.add_pick('boxing',t-interval '2 days');
 perform sharp.add_pick('handball',t-interval '2 days','B365_GAME','TOT');
 perform sharp.add_pick('esports',t-interval '2 days','B365_GAME','1X2','DRAW');
 perform sharp.add_pick('ice_hockey',t-interval '61 days');
 perform sharp.add_pick('baseball',t-interval '3 hours');
 perform sharp.add_pick('darts',t+interval '2 days');
 insert into sharp.stats_picks values('not json','esports',t-interval '1 day','bad',null);
 insert into sharp.stats_picks values('[99,"pre","B365_GAME","1X2","HOME",null]','rugby_league',t-interval '1 day',null,null);
 insert into sharp.stats_picks values('[100,"pre","B365_GAME","1X2","HOME",null]','rugby_union',t-interval '1 day','100','{}');
 assert not exists(select from sharp.stats_plan(t));
 delete from sharp.stats_picks where sport='baseball';
 perform sharp.add_pick('table_tennis',t-interval '2 hours');
 select * into x from sharp.stats_plan(t);
 assert x.api_sport='table_tennis' and x.api_day='2026-12-16';
 perform sharp.add_pick('handball',t-interval '2 days');
 perform sharp.add_pick('handball',t-interval '3 days');
 perform sharp.add_pick('volleyball',t-interval '2 days','FT');
 select * into x from sharp.stats_plan(t);
 assert x.api_sport='handball' and x.api_day is null;
 insert into sharp.stats_jobs(slot,result_sport,result_day,result_ok) values(t,x.api_sport,x.api_day,false);
 assert not exists(select from sharp.stats_plan(t+interval '57 minutes'));
 select * into x from sharp.stats_plan(t+interval '4 hours');
 assert x.api_sport='volleyball' and x.api_day='2026-12-14';
 delete from sharp.stats_picks where sport not in ('handball','table_tennis');
 select * into x from sharp.stats_plan(t+interval '1 day');
 assert x.api_sport='handball' and x.api_day is not null;
 update sharp.stats_jobs set result_ok=true;
 select * into x from sharp.stats_plan(t+interval '1 day');
 assert x.api_sport='table_tennis' and x.api_day='2026-12-17';
 truncate sharp.stats_picks,sharp.stats_jobs;
 perform sharp.add_pick('ice_hockey','2026-12-15 23:30+00');
 select * into x from sharp.stats_plan(t);
 assert x.api_sport='ice_hockey' and x.api_day='2026-12-16';
 perform sharp.add_pick('ice_hockey','2026-12-14 08:00+00');
 select * into x from sharp.stats_plan(t);
 assert x.api_sport='ice_hockey' and x.api_day is not null;
 insert into sharp.stats_jobs(slot,result_sport,result_day,result_ok) values(t,x.api_sport,x.api_day,true);
 select * into x from sharp.stats_plan(t+interval '1 day');
 assert x.api_sport='ice_hockey' and x.api_day in ('2026-12-15','2026-12-14');
 raise notice 'PASS guards, dated sports, bulk fallback, retries, UTC overnight and TT fallback';
end $$;

do $$
declare
 start_day date; end_day date; at_hour timestamptz; t date; x record; hr int; s text; v int;
 sports text[]:=array['volleyball','badminton','handball','bandy','ice_hockey','baseball','american_football',
 'australian_rules','rugby_union','rugby_league','darts','mma','esports','floorball','snooker'];
begin
 foreach start_day in array array['2026-12-01'::date,'2027-02-01'::date,'2028-02-01'::date,'2027-04-01'::date] loop
   end_day:=(start_day+interval '1 month')::date;
   truncate sharp.stats_jobs,sharp.stats_picks;
   insert into sharp.stats_jobs(slot,processed) values((start_day::timestamp at time zone 'UTC')-interval '1 minute',true);
   for t in select d::date from generate_series((start_day-1)::timestamp,(end_day-1)::timestamp,interval '1 day') d loop
     foreach s in array sports||array['basket','futbol','tennis','table_tennis'] loop
       perform sharp.add_pick(s,(t::timestamp at time zone 'UTC')+interval '6 hours');
     end loop;
   end loop;
   for at_hour in select generate_series((start_day::timestamp at time zone 'UTC'),(end_day::timestamp at time zone 'UTC')-interval '1 hour',interval '1 hour') loop
     hr:=extract(hour from at_hour at time zone 'UTC');
     select * into x from sharp.stats_plan(at_hour);
     if hr in (1,2,3,4,10,19,22) then
       assert x.api_sport=case hr when 2 then 'soccer' when 3 then 'basketball' when 4 then 'tennis' when 19 then 'soccer' else 'table_tennis' end,format('missing core slot %s',at_hour);
       assert x.api_day=(at_hour at time zone 'UTC')::date-case when hr<=4 then 1 else 0 end;
     elsif x.api_sport is not null then
       assert x.api_sport=any(sports);
       assert x.api_sport not in ('ice_hockey','volleyball') or x.api_day is not null;
     end if;
     if x.api_sport is not null then
       insert into sharp.stats_jobs(slot,result_sport,result_day,result_ok) values(at_hour,x.api_sport,x.api_day,true);
     end if;
   end loop;
   select count(*) into v from sharp.stats_jobs where result_sport is not null;
   assert v=248,format('expected 248, got %s',v);
   assert (select count(distinct result_sport) from sharp.stats_jobs)=19;
   assert (select count(*) from sharp.stats_jobs where result_sport in ('soccer','basketball','tennis','table_tennis'))=(end_day-start_day)*7;
   raise notice 'PASS % UTC days, slots %, 19 sports, all core slots',end_day-start_day,v;
 end loop;
end $$;

do $$
declare t timestamptz:='2026-12-31 16:00+00'; x record;
begin
 truncate sharp.stats_jobs,sharp.stats_picks;
 perform sharp.add_pick('futbol',t-interval '2 hours');
 perform sharp.add_pick('table_tennis',t-interval '2 hours');
 perform sharp.add_pick('volleyball',t-interval '24 hours');
 insert into sharp.stats_jobs(slot,processed) select t-i*interval '1 minute',true from generate_series(1,246) i;
 assert not exists(select from sharp.stats_plan(t));
 select * into x from sharp.stats_plan(t+interval '3 hours');
 assert x.api_sport='soccer';
 insert into sharp.stats_jobs(slot) values(t+interval '3 hours');
 select * into x from sharp.stats_plan(t+interval '6 hours');
 assert x.api_sport='table_tennis';
 insert into sharp.stats_jobs(slot) values(t+interval '6 hours');
 assert not exists(select from sharp.stats_plan(t+interval '7 hours'));
 assert not exists(select from sharp.stats_plan(t-interval '6 hours'));
 select * into x from sharp.stats_plan(t+interval '9 hours');
 assert x.api_sport='table_tennis' and x.api_day='2026-12-31';
 raise notice 'PASS manual jobs, hard cap, reserve and UTC month rollover';
end $$;

do $$
declare t timestamptz:='2026-12-16 16:00+00'; x record;
begin
 truncate sharp.stats_jobs,sharp.stats_picks;
 insert into sharp.stats_jobs(slot,request,result_sport,result_day)
 select t-i*interval '1 minute',10+i,'volleyball',date '2026-12-15' from generate_series(1,6) i;
 insert into net._http_response values
 (11,200,t,'{"sport":"volleyball","date":"2026-12-15","results":[]}'),
 (12,200,t,'{"sport":"soccer","date":"2026-12-15","results":[]}'),
 (13,200,t,'{"sport":"volleyball","date":"2026-12-14","results":[]}'),
 (14,200,t,'not the payload'),
 (15,429,t,'{}'),(16,200,t-interval '4 days','{"sport":"volleyball","date":"2026-12-15","results":[]}');
 insert into sharp.stats_jobs(slot,request) values(t-interval '1 hour',17);
 insert into net._http_response values(17,200,t,'{"sport":"tennis","results":[]}');
 perform sharp.stats_tick();
 assert (select count(*) from sharp.captures)=1;
 assert (select count(*) from sharp.applied)=2;
 assert (select count(*) from sharp.stats_jobs where result_ok)=2;
 assert (select count(*) from sharp.stats_jobs where processed)=6;
 assert (select count(*) from sharp.outgoing)=0;
 -- Test-only clock override in this disposable database.
 execute replace(pg_get_functiondef('sharp.stats_tick()'::regprocedure),'now()',
   $f$(current_setting('test.clock')::timestamptz)$f$);
 perform set_config('test.clock',t::text,true);
 perform sharp.add_pick('handball',t-interval '2 days');
 perform sharp.add_pick('handball',t-interval '3 days');
 perform sharp.stats_tick();
 perform sharp.stats_tick();
 assert (select count(*) from sharp.outgoing)=1;
 assert (select params='{"sport":"handball"}'::jsonb from sharp.outgoing);
 insert into net._http_response values(1,200,t,'{"sport":"handball","results":[]}');
 perform sharp.stats_tick();
 assert (select count(*) from sharp.applied where sport='handball')=1;
 perform set_config('test.clock',(t+interval '3 hours')::text,true);
 perform sharp.add_pick('futbol',t-interval '2 hours');
 perform sharp.stats_tick();
 assert (select params='{"sport":"soccer","date":"2026-12-16"}'::jsonb from sharp.outgoing where id=2);
 assert (select count(*) from sharp.captures)=5;
 raise notice 'PASS collector mock, apply identity checks, duplicates, private call shape';
end $$;

rollback;
