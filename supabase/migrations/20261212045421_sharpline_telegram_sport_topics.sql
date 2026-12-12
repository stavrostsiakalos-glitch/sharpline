alter table sharp.telegram_runtime
  add column topic_owner bigint,
  add column sport_topics jsonb not null default '{}'::jsonb
  check (jsonb_typeof(sport_topics) = 'object');

CREATE OR REPLACE FUNCTION sharp.telegram_context(p_mode text, p_ticket text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg jsonb;
begin
  if p_ticket is null or octet_length(p_ticket)<>64 or p_ticket !~ '^[0-9a-f]{64}$' then return null; end if;
  update sharp.telegram_dispatch set digest=null,expires=null where mode=p_mode and expires>clock_timestamp() and digest=extensions.digest(p_ticket,'sha256');
  if not found then return null; end if;
  select jsonb_build_object('token',v.decrypted_secret,'chat',s.owner_chat,'muted',s.muted,
    'topics',case when s.topic_owner=s.owner_chat then s.sport_topics else '{}'::jsonb end,
    'offset',case when s.last_update_at<now()-interval '5 days' then 0 else s.next_update end) into cfg
  from sharp.telegram_runtime s join vault.decrypted_secrets v on v.name='sharpline_telegram_bot_token'
  where s.singleton and ((p_mode='pair' and s.owner_chat is null and s.pair_until>now()) or (p_mode='alerts' and s.owner_chat is not null));
  return coalesce(cfg,'{}'::jsonb);
end; $function$
