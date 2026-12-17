-- The planner estimates one row after validating the JSON price array.
-- Prefer hash/merge joins for the three fixture/quote joins (typically
-- 500+ events and 13k+ quotes). Mandatory lateral loops remain available.
-- Postgres restores the caller's setting on return, including errors.
set local lock_timeout = '1400ms';
alter function sharp.oddslink_finish(bigint,text,integer,jsonb,integer,integer)
  set enable_nestloop = off;
