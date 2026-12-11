create or replace function sharp.queue_feed(p_source text) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare
  spacing interval;
  ticket text;
  request_id bigint;
begin
  spacing := case p_source when 'pinnfeed' then interval '110 seconds' when 'moviodds' then interval '570 seconds' end;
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

-- Retire the shared scheduler credential. Only provider keys are needed now.
create or replace function sharp.feed_secret(p_name text) returns text
language sql stable security definer set search_path='' as $fn$
  select decrypted_secret from vault.decrypted_secrets
  where p_name in ('pinnfeed','moviodds') and name='sharpline_'||p_name||'_key'
$fn$;
