-- Appended to the disposable market-series transaction by market-sql.mjs.
-- Leave older rows in place to exercise the source validity check.
update pg_temp.market_sources set expires_at=seen_at;
insert into pg_temp.market_sources
 (feed,scope,provider_id,event_id,sport,home,away,league,starts_at,stage,seen_at,expires_at)
select feed,'prices-fast',pid,eid,sport,'Aa','Bb','Cup',now()+interval '1 hour',stage,
       now()+seen*interval '1 second',now()+expires*interval '1 second'
from (values
 ('PropLine','pre',901,'futbol','pre',-10,300),
 ('MoviOdds','live',902,'futbol','live',-10,300),
 ('MoviOdds','other',null,'tennis','live',-10,300),
 ('PropLine','expired',903,'futbol','pre',-10,0),
 ('PropLine','withdrawn',904,'futbol','pre',1,1),
 ('PropLine','pages',905,'futbol','pre',-10,300)
) f(feed,pid,eid,sport,stage,seen,expires);

insert into pg_temp.market_contracts
 (source_id,book,period,market,selection,line,subject,variant,opening,previous,odds,
  source_at,seen_at,changed_at,primary_quote)
select s.id,c.book,c.period,c.market,c.selection,c.line,c.subject,'',c.opening,c.previous,1.5,
 s.seen_at,s.seen_at-(case when c.book='MISSED' then interval '1 second' else interval '0' end),
 now()-c.age*interval '1 second',true
from pg_temp.market_sources s join (values
 ('pre','EDGE','H1','TOT','OVER',1.5,'Team Aa',3,2,86400),
 ('pre','STEP','H1','TOT','OVER',1.5,'',1.4,2,120),
 ('pre','REBOUND','FT','TOT','OVER',1.5,'',3,1.4,120),
 ('pre','STALE','FT','TOT','OVER',1.5,'',3,2,86401),
 ('pre','MISSED','FT','TOT','OVER',1.5,'',3,2,120),
 ('pre','FIRST','FT','TOT','OVER',1.5,'',1.5,null,null),
 ('live','SCORE','H2','12|1-1','Yes',null,'',3,2,120),
 ('live','SCORE','H2','15|1-2','Yes',null,'',3,2,120),
 ('other','SCORE','H2','12|1-1','Yes',null,'',3,2,120),
 ('expired','CLOSED','FT','TOT','OVER',1.5,'',3,2,120),
 ('withdrawn','CLOSED','FT','TOT','OVER',1.5,'',3,2,120)
) c(pid,book,period,market,selection,line,subject,opening,previous,age)
 on s.scope='prices-fast' and s.provider_id=c.pid;

do $test$
declare board jsonb:='{"board":true}';
 pre jsonb:='{"board":true,"stage":"pre"}';
 live jsonb:='{"board":true,"stage":"live"}';
begin
 if (select count(*) from pg_temp.market_prices(board,null,null,'total',50))<>4 or
    (select count(*) from pg_temp.market_prices(pre,null,null,'total',50))<>1 or
    (select count(*) from pg_temp.market_prices(live,null,null,'total',50))<>3 or
    (select count(*) from pg_temp.market_prices(board,null,null,'step',25))<>5 or
    exists(select from pg_temp.market_prices(board,null,null,'step',25.001)) or
    exists(select from pg_temp.market_prices(board,null,null,'total',50.001))
 then raise exception 'pre/live split, exact thresholds, 24-hour boundary or inactive sources';end if;

 if (select count(*) from pg_temp.market_prices(pre,null,null,'step',0))<>2 or
    (select count(*) from pg_temp.market_prices(pre,null,null,'total',0))<>1 or
    exists(select from pg_temp.market_prices(board,null,null,'total',-1)) or
    exists(select from pg_temp.market_prices(board,null,null,'step',null)) or
    exists(select from pg_temp.market_prices(board,null,null,'other',0)) or
    exists(select from pg_temp.market_prices(board,null,null,null,0))
 then raise exception 'zero, invalid threshold or unknown metric';end if;

 if not exists(
   select from pg_temp.market_prices(pre||'{"period":"1H","markets":["prop_home_total"],"line":1.5}'::jsonb,
                                   null,array[901]::bigint[],'total',50) p
   join pg_temp.market_prices('{"book":"EDGE"}') raw using(id)
   where to_jsonb(p)=to_jsonb(raw) and p.market='prop_home_total' and p.period='H1'
     and p.total_pct=-50 and p.step_pct=-25 and p.changed_at=now()-interval '24 hours'
 ) or not exists(select from pg_temp.market_prices(pre||'{"quick":"OVER15"}'::jsonb,null,null,'step',25)
                 where book='STEP' and total_pct>0 and step_pct=-25) or
    exists(select from pg_temp.market_prices(pre||'{"line":"1.5"}'::jsonb,null,null,'total',0))
 then raise exception 'projected team totals, raw record identity, period alias or numeric line';end if;

 if (select count(*) from pg_temp.market_prices(live||'{"sport":"futbol"}'::jsonb,null,null,'step',25))<>2 or
    (select count(*) from pg_temp.market_prices(live,null,array[902]::bigint[],'total',50))<>2 or
    exists(select from pg_temp.market_prices(live,null,'{}'::bigint[],'total',50)) or
    (select count(*) from pg_temp.market_prices(live||'{"score_group":"12","period":"2H"}'::jsonb,null,null,'total',50))<>1 or
    exists(select from pg_temp.market_prices(live||'{"markets":["12|1-1",null]}'::jsonb,null,null,'total',50))
 then raise exception 'unlinked fixtures, event restriction, sport-specific groups or invalid lists';end if;

 -- The general price browser also includes first quotes, older moves and rebounds.
 if (select count(*) from pg_temp.market_prices())<>8 or
    (select count(*) from pg_temp.market_prices('{"board":false,"stage":"pre"}',null,null,'total',50))<>3 or
    exists(select from pg_temp.market_prices('{"period":"1H"}')) or
    not exists(select from pg_temp.market_prices('{"book":"FIRST"}') where step_pct is null and total_pct is null)
 then raise exception 'board restrictions leaked into the price browser';end if;
end $test$;

-- Interleave 1,003 qualifying drops with 1,003 smaller drops. Newer unrelated
-- rows must not consume any of the 500 slots or change the exclusive cursor.
-- Use precisely the multi-sport board request without event or provider filters.
update pg_temp.market_sources set expires_at=seen_at
 where scope='prices-fast' and provider_id<>'pages';
insert into pg_temp.market_contracts
 (source_id,book,period,market,selection,line,subject,variant,opening,previous,odds,
  source_at,seen_at,changed_at,primary_quote)
select s.id,'PAGE','FT','TOT','OVER',i,'','',2,2,case when i%2=1 then 1.6 else 1.99 end,
       s.seen_at,s.seen_at,s.seen_at,false
from pg_temp.market_sources s cross join generate_series(1,2006) i
where s.scope='prices-fast' and s.provider_id='pages' order by i;
do $test$
declare args jsonb:='{"board":true,"stage":"pre"}';
 expected bigint[]; actual bigint[]; part bigint[]; cursor_id bigint; metric text;
begin
 select array_agg(id order by id desc) into expected from pg_temp.market_contracts
 where book='PAGE' and odds=1.6;
 foreach metric in array array['total','step'] loop
  cursor_id:=null;
  actual:='{}';
  for page in 1..4 loop
   part:=array(select id from pg_temp.market_prices(args,cursor_id,null,metric,20) with ordinality order by ordinality);
   if cardinality(part)<>(array[500,500,3,0])[page] then
    raise exception 'unexpected % page % size %',metric,page,cardinality(part);
   end if;
   actual:=actual||part;
   cursor_id:=part[cardinality(part)];
  end loop;
  if actual is distinct from expected then raise exception 'skipped, repeated or out-of-order % drops',metric;end if;
 end loop;
 if (select count(*) from pg_temp.market_prices('{"provider_id":"pages"}',null,null,'step',20))<>51
 then raise exception 'price browser should still return 51 rows';end if;
end $test$;
