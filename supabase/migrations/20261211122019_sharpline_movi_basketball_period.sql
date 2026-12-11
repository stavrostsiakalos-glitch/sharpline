-- Bet365's basketball Game prices have their own settlement scope. Keeping a
-- separate period prevents grouping them with another feed's regulation line.
alter table sharp.ticks
  drop constraint ticks_period_check,
  add constraint ticks_period_check check (period in ('FT','1H','2H','B365_GAME')) not valid;
alter table sharp.ticks validate constraint ticks_period_check;
