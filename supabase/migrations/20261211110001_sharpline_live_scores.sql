alter table sharp.events add column score_as_of timestamptz, add column score_requested_at timestamptz;
alter table sharp.collector_state add column score_day date, add column score_calls integer not null default 0;
create function sharp.reserve_score_read(p_id bigint) returns text
language plpgsql set search_path='' as $$
declare src text; stamp timestamptz=clock_timestamp(); today date=(stamp at time zone 'UTC')::date;
begin
  perform 1 from sharp.collector_state where source='infersports' and (retry_at is null or retry_at<=stamp) and (score_day is distinct from today or score_calls<500) for update;
  if not found then return null; end if;
  update sharp.events set score_requested_at=stamp where id=p_id and status='live' and ext_key like 'is:evt_%' and start_ts between stamp-interval '6 hours' and stamp+interval '15 minutes'
    and (score_requested_at is null or score_requested_at<stamp-interval '60 seconds') returning ext_key into src;
  if not found then return null; end if;
  update sharp.collector_state set score_calls=case when score_day=today then score_calls+1 else 1 end, score_day=today where source='infersports';
  return substr(src,4);
end;$$;
revoke all on function sharp.reserve_score_read(bigint) from public,anon,authenticated;
grant execute on function sharp.reserve_score_read(bigint) to service_role;
