-- Operator use only. No public RPC. Inspect the last completed response per
-- PropLine sport, the latest 5Dollar listing window (one row per page) and
-- the latest hourly OddsLink result. A failure is never a successful zero.
-- received includes unpriced and ineligible rows. These are separate units:
-- PL fresh writes do not count unchanged provider timestamps. 5Dollar targets
-- can have line hints only and no bet365 prices yet. Distinct directory event
-- IDs are counted before UI grouping and the user's display filters.
with pl as (
 select distinct on(code) * from sharp.gr_jobs where done is not null
 order by code,sent desc,req desc
), lists as (
 select distinct on(pg) * from sharp.five_jobs where pid is null and done is not null
 and win=(select win from sharp.five_jobs where pid is null and done is not null order by sent desc,req desc limit 1)
 order by pg,sent desc,req desc
), ol as (
 select * from sharp.oddslink_runs where finished is not null order by finished desc limit 1
), results as (
 select 'PropLine' feed,code scope,done completed_at,issue,received,priced fresh_price_writes,
   null::int linked_targets,null::int hourly_priced,null::int standalone,null::bool more_pages from pl
 union all
 select '5DollarFootballAPI','page '||pg,done,issue,received,null,n,null,null,more from lists
 union all
 select 'OddsLink','FT 1X2',finished,case when result not in ('ok','empty') then result end,
   fetched,null,null,matched,standalone,null from ol
)
select * from results order by completed_at desc,feed,scope;

with directory as (
 select * from jsonb_to_recordset(sharp.world_fixtures()) e(id bigint,books jsonb)
), catalog as (select book,feed from sharp.feed_book_list())
select coalesce(c.feed,'Unclassified') feed,count(distinct d.id) as directory_event_ids,
       count(distinct b.book) as quoted_sources
from directory d cross join lateral jsonb_object_keys(d.books) b(book)
left join catalog c on c.book=b.book
group by 1 order by 1;
