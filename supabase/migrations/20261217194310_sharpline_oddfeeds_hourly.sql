-- Hourly collection is independent of page visits. The queue and claim
-- functions enforce the rolling usage limit and honor retry intervals.
select cron.schedule('sharpline_oddfeeds_hourly','42 * * * *','select sharp.oddfeeds_queue()');
