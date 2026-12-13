-- The directory is independent of the alert board's time window and filters.
-- A future primary fixture can outlive one provider when another still prices it.
set local lock_timeout='1400ms';

CREATE OR REPLACE FUNCTION sharp.world_fixtures()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with candidates as materialized (
 select e.id,e.sport,e.league,e.home,e.away,e.start_ts,e.status,
   case when split_part(e.ext_key,':',1) in ('movi','pl','five','ol','is','1xbet')
        then split_part(e.ext_key,':',1) end source_prefix,
   (e.status='live' or e.updated_at>now()-interval '6 hours')
    and (e.ext_key not like 'movi:%' or exists(
      select 1 from sharp.movi_bindings b cross join sharp.movi_poll_state s
      where b.event_id=e.id and b.last_slot>=coalesce(s.completed_slot,0))) listed
 from sharp.events e
 where (e.status='pre' and e.start_ts>now())
    or (e.status='live' and e.updated_at>now()-interval '15 minutes')
), prices as (
 select c.id,l.book,max(coalesce(l.source_at,l.seen_at)) seen
 from candidates c join sharp.latest l on c.id=l.event_id and c.status=l.stage
 where l.odds>1 and coalesce(l.source_at,l.seen_at) is not null
   and left(l.book,3)<>'OL_' and l.book<>'PINNACLE_OL'
   and case when left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') or l.book='BET365_5D'
     then coalesce(l.source_at,l.seen_at)>now()-interval '60 minutes'
     else c.listed end
 group by c.id,l.book
 union all
 -- The hourly projection and match desk apply identical expiry and identity checks.
 select c.id,p.book,p.source_at
 from sharp.oddslink_prices p join candidates c on c.id=p.event_id
 join sharp.events e on e.id=p.event_id
 where c.status='pre' and c.sport='futbol'
   and (c.source_prefix in ('movi','pl','five') or e.ext_key='ol:'||p.provider_id)
   and (c.home,c.away,c.league)=(p.home,p.away,p.league)
   and c.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
), summary as (
 select id,jsonb_object_agg(book,seen) books from prices group by id
)
select coalesce(jsonb_agg((to_jsonb(c)-'listed')||jsonb_build_object('books',coalesce(s.books,'{}'::jsonb))
 order by c.start_ts,c.id),'[]'::jsonb)
from candidates c left join summary s using(id)
where s.id is not null or (c.listed and coalesce(c.source_prefix,'') not in ('pl','five','ol'))
$function$;

CREATE OR REPLACE FUNCTION sharp.feed_book_list()
 RETURNS TABLE(book text, label text, feed text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with ol as (
   select distinct u.code from sharp.oddslink_runs r
   cross join lateral unnest(r.received_books) u(code)
   union select p.book from sharp.oddslink_prices p
   union select b.code from sharp.books b where left(b.code,3)='OL_' or b.code='PINNACLE_OL'
 )
 select b.code,b.name,
   case when left(b.code,3)='PL_' or b.code in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') then 'PropLine'
        when b.code='BET365_5D' then '5DollarFootballAPI'
        when b.code='BET365_MOVI' then 'MoviOdds'
        when b.code in ('1XBET','22BET') then '1xBet'
        when b.code='PINNACLE' then 'PinnFeed'
        else 'InferSports' end
 from sharp.books b where left(b.code,3)<>'OL_' and b.code<>'PINNACLE_OL'
   and b.code ~ '^[A-Z0-9][A-Z0-9_-]*$'
 union all
 select ol.code,case when ol.code='PINNACLE_OL' then 'Pinnacle'
         else initcap(replace(substr(ol.code,4),'_',' ')) end,'OddsLink'
 from ol where ol.code='PINNACLE_OL' or ol.code ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$'
 order by 3,2,1
$function$;

notify pgrst,'reload schema';
