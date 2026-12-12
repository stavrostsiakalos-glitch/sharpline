set local lock_timeout='1400ms';
CREATE OR REPLACE FUNCTION sharp.feed_secret(p_name text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select decrypted_secret from vault.decrypted_secrets
  where p_name in ('pinnfeed','moviodds','infersports') and name='sharpline_'||p_name||'_key'
$function$
;
revoke all on function sharp.feed_secret(text) from public,anon,authenticated;
grant execute on function sharp.feed_secret(text) to service_role;
alter table sharp.collector_state add column last_success timestamptz, add column last_fault text, add column failures integer not null default 0;
update sharp.collector_state set last_success=(select max(seen_at) from sharp.latest where book in ('CROWN','M8BET','NOVA88','SBOBET','MACAU')) where source='infersports';
notify pgrst,'reload schema';
