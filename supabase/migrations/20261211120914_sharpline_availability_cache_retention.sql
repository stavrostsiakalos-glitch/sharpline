-- A past fixture no longer needs per-contract state for detecting its next
-- transition. Its recorded incidents remain available for the match history.
select cron.schedule('sharpline_expire_availability_cache','20 4 * * *',
  $job$delete from sharp.market_availability a using sharp.events e
  where e.id=a.event_id and e.start_ts<now()-interval '48 hours'
    and a.observed_at<now()-interval '48 hours'$job$);
