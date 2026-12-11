-- Check the data already collected by SharpLine at the cadence of its fastest collector.
-- The same owner and per-market reservation guards cover every sport, including after a retry.
create or replace function sharp.queue_telegram(p_mode text) returns bigint
language plpgsql security definer set search_path='' as $$
declare
  ticket text;
  request_id bigint;
  is_muted boolean;
  spacing interval;
begin
  if p_mode is null or p_mode not in ('pair','alerts') then return null; end if;
  select muted into is_muted from sharp.telegram_runtime s where s.singleton
    and (s.retry_at is null or s.retry_at<=now())
    and ((p_mode='pair' and s.owner_chat is null and s.pair_until>now())
      or (p_mode='alerts' and s.owner_chat is not null));
  if not found then return null; end if;
  spacing:=case when p_mode='pair' or is_muted then interval '110 seconds' else interval '24 seconds' end;
  if not exists(select 1 from vault.secrets where name='sharpline_telegram_bot_token') then return null; end if;
  ticket:=encode(extensions.gen_random_bytes(32),'hex');
  update sharp.telegram_dispatch set last_dispatch=clock_timestamp(),digest=extensions.digest(ticket,'sha256'),expires=clock_timestamp()+interval '90 seconds'
    where mode=p_mode and last_dispatch<clock_timestamp()-spacing and (digest is null or expires<=clock_timestamp());
  if not found then return null; end if;
  select net.http_post(url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/sharpline-telegram',
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),body:=jsonb_build_object('mode',p_mode),timeout_milliseconds:=60000) into request_id;
  return request_id;
end; $$;
revoke all on function sharp.queue_telegram(text) from public,anon,authenticated;
grant execute on function sharp.queue_telegram(text) to service_role;

select cron.unschedule(jobid) from cron.job where jobname='sharpline_telegram_pair';
select cron.schedule('sharpline_telegram_alerts','30 seconds',$job$
  select sharp.queue_telegram(case when owner_chat is null then 'pair' else 'alerts' end)
  from sharp.telegram_runtime where singleton
$job$);
