-- Extend constraints on the hot sample table (sharp.ticks itself is a view).
-- Existing rows have already passed the narrower constraints. Skip a scan during intake.
set local lock_timeout='1400ms';
alter table sharp.tick_samples
 drop constraint ticks_mtype_check, drop constraint ticks_selection_check,
 add constraint ticks_mtype_check check (
   mtype in ('HDP','TOT','1X2') or (mtype='COR' and period='1H' and selection in ('OVER','UNDER') and line is not null)
   or (mtype='HTFT' and period='FT' and line is null and selection in ('1/2','2/1'))
 ) not valid,
 add constraint ticks_selection_check check (
   selection in ('HOME','AWAY','OVER','UNDER','DRAW') or (mtype='HTFT' and selection in ('1/2','2/1'))
 ) not valid;
