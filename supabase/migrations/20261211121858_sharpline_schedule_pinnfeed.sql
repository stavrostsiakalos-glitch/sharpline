-- One aggregated request every two minutes. The worker enforces a UTC-day limit.
select cron.schedule('sharpline_pinnfeed_2m', '*/2 * * * *',
  $job$select sharp.queue_feed('pinnfeed')$job$);
