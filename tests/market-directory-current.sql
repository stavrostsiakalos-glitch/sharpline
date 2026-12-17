-- Run inside market-series.sql after installing the directory migration.
-- Compare the fast board filter with the uncached path in one transaction.
do $checks$
declare extra jsonb:='{"provider_id":"directory-test","event_id":100003}';
 before_rows jsonb; after_rows jsonb; max_id bigint;
begin
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":2.5},{"odds":2.0,"book":"B"}]',125,extra));
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":2.0},{"odds":1.8,"book":"B"}]',100,extra));
 select id into strict max_id from pg_temp.market_sources where provider_id='directory-test';
 if not exists(select from pg_temp.market_directory(null) where source_key=max_id::text and books=array['B','LOCAL']) then
  raise exception 'directory coverage changed';
 end if;
 if not exists(select from pg_temp.market_book_sets where source_id=max_id and max_total>=20 and max_step>=20) then
  raise exception 'upper bound lost a real move';
 end if;
 if (select count(*) from pg_temp.market_prices('{"board":true}',null,array[100003::bigint],'total',20))<>1 then
  raise exception 'lost 20 percent move';
 end if;
 create temp table comparison as select p.metric,m.min_pct,c.id,c.odds from (values('total'),('step')) p(metric)
  cross join (values(0),(5),(10),(11),(19),(19.999),(20),(20.001),(21),(22),(95)) m(min_pct)
  cross join lateral pg_temp.market_prices('{"board":true}',null,array[100003::bigint],p.metric,m.min_pct)c;
 select jsonb_agg(to_jsonb(t) order by t.metric,t.min_pct,t.id) into before_rows from comparison t;
 delete from pg_temp.market_book_sets where source_id=max_id;
 select jsonb_agg(to_jsonb(t) order by t.metric,t.min_pct,t.id) into after_rows from
  (select p.metric,m.min_pct,c.id,c.odds from (values('total'),('step')) p(metric)
   cross join (values(0),(5),(10),(11),(19),(19.999),(20),(20.001),(21),(22),(95)) m(min_pct)
   cross join lateral pg_temp.market_prices('{"board":true}',null,array[100003::bigint],p.metric,m.min_pct)c) t;
 if before_rows is null or before_rows is distinct from after_rows then raise exception 'board changed';end if;
 perform pg_temp.record_market_batch('PropLine',pg_temp.sample_market('[{"odds":2.0,"suspended":true}]',60,extra));
 if exists(select from pg_temp.market_directory(null) where source_key=max_id::text) then
  raise exception 'withdrawn offer still displayed';
 end if;
end $checks$;
