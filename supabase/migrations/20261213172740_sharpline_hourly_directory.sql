CREATE OR REPLACE FUNCTION sharp.world_fixtures()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select e.id,e.sport,e.league,e.home,e.away,e.start_ts,e.status
 from sharp.events e
 where ((e.status='pre' and e.start_ts>now() and e.updated_at>now()-interval '6 hours')
    or (e.status='live' and e.updated_at>now()-interval '15 minutes'))
 and (e.ext_key not like 'movi:%' or exists(
   select 1 from sharp.movi_bindings b cross join sharp.movi_poll_state s
   where b.event_id=e.id and b.last_slot>=coalesce(s.completed_slot,0)))
), prices as (
 select c.id,l.book,max(coalesce(l.source_at,l.seen_at)) seen
 from candidates c join sharp.latest l on c.id=l.event_id and c.status=l.stage
 where l.odds>1 and coalesce(l.source_at,l.seen_at) is not null group by c.id,l.book
 union all
 -- Hourly prices are only a coverage hint in this directory. The match desk
 -- rechecks prices and expiry. No samples or movements are created here.
 select c.id,p.book,p.source_at
 from sharp.oddslink_prices p join candidates c on c.id=p.event_id
 join sharp.events e on e.id=p.event_id
 where c.status='pre' and c.sport='futbol' and e.ext_key like 'movi:%'
   and (c.home,c.away,c.league)=(p.home,p.away,p.league)
   and c.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
), summary as (
 select id,jsonb_object_agg(book,seen) books from prices group by id
)
select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('books',coalesce(s.books,'{}'::jsonb)) order by c.start_ts,c.id),'[]'::jsonb)
from candidates c left join summary s using(id)
$function$;
