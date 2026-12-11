-- MoviOdds Free has 5,000 requests per UTC calendar month across all keys.
-- An all-sports read every 9½ minutes uses at most 4,699 slots in 31 days.
-- The reservation charges an attempt before HTTP, including failures.
create or replace function sharp.reserve_movi_poll() returns bigint language sql volatile set search_path='' as $$
  with current_slot as (
    select floor(extract(epoch from now()) / 570)::bigint as slot,
      date_trunc('month',now() at time zone 'UTC')::date as utc_month
  )
  update sharp.movi_poll_state s set month=c.utc_month,last_slot=c.slot,
    requests=case when s.month=c.utc_month then s.requests+1 else 1 end,retry_at=null
  from current_slot c
  where s.singleton and (s.last_slot is null or s.last_slot<c.slot)
    and (s.retry_at is null or s.retry_at<=now()) and (s.month<>c.utc_month or s.requests<4750)
  returning s.last_slot;
$$;

-- Cron runs on whole minutes. Two dispatches every nineteen minutes
-- alternate 10- and 9-minute gaps across hour/day boundaries. Allow a few
-- seconds of scheduler jitter on the shorter gap. The worker's epoch slot
-- independently prevents duplicate provider requests, including concurrent calls.
create or replace function sharp.queue_feed(p_source text) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare
  spacing interval;
  ticket text;
  request_id bigint;
begin
  spacing := case p_source when 'pinnfeed' then interval '110 seconds' when 'moviodds' then interval '530 seconds' end;
  if spacing is null or not exists(select 1 from vault.secrets where name='sharpline_'||p_source||'_key') then return null; end if;
  ticket := encode(extensions.gen_random_bytes(32),'hex');
  update sharp.external_feed_dispatch
    set last_dispatch=clock_timestamp(), ticket_digest=extensions.digest(ticket,'sha256'),
        ticket_expires_at=clock_timestamp()+interval '90 seconds'
    where source=p_source and last_dispatch<clock_timestamp()-spacing;
  if not found then return null; end if;
  select net.http_post(
    url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/poll-'||p_source,
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),
    body:='{}'::jsonb,timeout_milliseconds:=60000
  ) into request_id;
  return request_id;
end;
$fn$;
revoke all on function sharp.queue_feed(text) from public,anon,authenticated;
grant execute on function sharp.queue_feed(text) to service_role;


select cron.unschedule(jobid) from cron.job where jobname='sharpline_moviodds_10m';
select cron.schedule('sharpline_moviodds_9m30','* * * * *',$job$
  select sharp.queue_feed('moviodds')
  from sharp.movi_poll_state s
  where mod(floor(extract(epoch from now())/60)::bigint,19) in (0,10)
    and s.singleton and (s.retry_at is null or s.retry_at<=now())
    and (s.month<>date_trunc('month',now() at time zone 'UTC')::date or s.requests<4750)
$job$);
