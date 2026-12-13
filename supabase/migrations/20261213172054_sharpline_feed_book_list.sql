-- The filter is a catalogue of sources, not a promise of fresh prices for every event.
-- No RPC exposes fixture payloads, job status, keys or rejected listings.
create or replace function sharp.feed_book_list()
returns table(book text,label text,feed text)
language sql stable security definer set search_path='' as $$
 with ol as (
   select distinct u.code from sharp.oddslink_runs r
   cross join lateral unnest(r.received_books) u(code)
   union select p.book from sharp.oddslink_prices p
 )
 select b.code,b.name,
   case when left(b.code,3)='PL_' or b.code in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM') then 'PropLine'
        when b.code='BET365_5D' then '5DollarFootballAPI'
        when b.code='BET365_MOVI' then 'MoviOdds'
        when b.code in ('1XBET','22BET') then '1xBet'
        when b.code='PINNACLE' then 'PinnFeed'
        else 'InferSports' end
 from sharp.books b where b.code ~ '^[A-Z0-9][A-Z0-9_-]*$'
 union all
 select ol.code,case when ol.code='PINNACLE_OL' then 'Pinnacle'
         else initcap(replace(substr(ol.code,4),'_',' ')) end,'OddsLink'
 from ol where ol.code='PINNACLE_OL' or ol.code ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$'
 order by 3,2,1
$$;
revoke all on function sharp.feed_book_list() from public, anon, authenticated;
grant execute on function sharp.feed_book_list() to anon,authenticated,service_role;
notify pgrst,'reload schema';
