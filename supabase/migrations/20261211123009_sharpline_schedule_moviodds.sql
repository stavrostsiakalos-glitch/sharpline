-- One aggregated call per ten-minute slot across the supported sports.
select cron.schedule('sharpline_moviodds_10m', '8-59/10 * * * *',
  $job$select sharp.queue_feed('moviodds')$job$);
