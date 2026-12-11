-- Server-only credentials and rate-limited dispatch for the two optional feeds.
-- Only a private cron authenticator is transmitted to the project's Edge Functions.
do $setup$
begin
  if not exists (select 1 from vault.secrets where name='sharpline_cron_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'sharpline_cron_key','SharpLine external feed scheduler');
  end if;
end;
$setup$;

create function sharp.feed_secret(p_name text) returns text
language sql stable security definer set search_path='' as $fn$
  select decrypted_secret from vault.decrypted_secrets
  where p_name in ('pinnfeed','moviodds','cron') and name='sharpline_'||p_name||'_key'
$fn$;
revoke all on function sharp.feed_secret(text) from public,anon,authenticated;
grant execute on function sharp.feed_secret(text) to service_role;

create table sharp.external_feed_dispatch (
  source text primary key check(source in ('pinnfeed','moviodds')),
  last_dispatch timestamptz not null default '-infinity'
);
alter table sharp.external_feed_dispatch enable row level security;
revoke all on table sharp.external_feed_dispatch from public,anon,authenticated;
insert into sharp.external_feed_dispatch(source) values('pinnfeed'),('moviodds');

create function sharp.queue_feed(p_source text) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare
  private_header text;
  spacing interval;
  request_id bigint;
begin
  spacing := case p_source when 'pinnfeed' then interval '110 seconds' when 'moviodds' then interval '570 seconds' end;
  if spacing is null or not exists(select 1 from vault.secrets where name='sharpline_'||p_source||'_key') then return null; end if;
  private_header := sharp.feed_secret('cron');
  if private_header is null then return null; end if;
  update sharp.external_feed_dispatch set last_dispatch=clock_timestamp()
    where source=p_source and last_dispatch<clock_timestamp()-spacing;
  if not found then return null; end if;
  select net.http_post(
    url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/poll-'||p_source,
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',private_header),
    body:='{}'::jsonb,timeout_milliseconds:=60000
  ) into request_id;
  return request_id;
end;
$fn$;
revoke all on function sharp.queue_feed(text) from public,anon,authenticated;
grant execute on function sharp.queue_feed(text) to service_role;
