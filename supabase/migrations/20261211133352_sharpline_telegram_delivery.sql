-- A dedicated private bot has one owner. Only a possession challenge can bind it.
create table sharp.telegram_runtime (
  singleton boolean primary key default true check(singleton), owner_chat bigint check(owner_chat>0), muted boolean not null default false,
  pair_digest bytea,armed_at timestamptz,pair_until timestamptz,
  next_update bigint not null default 0,last_update_at timestamptz, retry_at timestamptz
);
insert into sharp.telegram_runtime default values;
create table sharp.telegram_dispatch (
  mode text primary key check(mode in ('pair','alerts')), last_dispatch timestamptz not null default '-infinity', digest bytea, expires timestamptz
);
insert into sharp.telegram_dispatch(mode) values ('pair'),('alerts');
create table sharp.telegram_deliveries (
  signal_id text primary key,contract_key text not null,attempt_id uuid not null,attempted_at timestamptz not null,
  state text not null check(state in ('reserved','sent','unknown','rejected'))
);
create index telegram_delivery_cooldown on sharp.telegram_deliveries(contract_key,attempted_at desc);
alter table sharp.telegram_runtime enable row level security;
alter table sharp.telegram_dispatch enable row level security;
alter table sharp.telegram_deliveries enable row level security;
revoke all on sharp.telegram_runtime,sharp.telegram_dispatch,sharp.telegram_deliveries from public,anon,authenticated;

create function sharp.arm_telegram_pairing(p_sha256 text) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare until_at timestamptz;
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'Expected SHA-256 digest'; end if;
  update sharp.telegram_runtime set pair_digest=decode(p_sha256,'hex'),armed_at=clock_timestamp(),
    pair_until=clock_timestamp()+interval '72 hours',next_update=0,last_update_at=null
  where singleton and owner_chat is null returning pair_until into until_at;
  if until_at is null then raise exception 'The bot already has an owner'; end if;
  return until_at;
end; $$;

-- Only an expiring one-use capability travels through pg_net. The Telegram bot
-- token stays in Vault until the Edge worker consumes the capability.
create function sharp.queue_telegram(p_mode text) returns bigint
language plpgsql security definer set search_path='' as $$
declare ticket text; request_id bigint;
begin
  if p_mode not in ('pair','alerts') or not exists(select 1 from sharp.telegram_runtime s where s.singleton
    and (s.retry_at is null or s.retry_at<=now()) and ((p_mode='pair' and s.owner_chat is null and s.pair_until>now())
      or (p_mode='alerts' and s.owner_chat is not null))) then return null; end if;
  if not exists(select 1 from vault.secrets where name='sharpline_telegram_bot_token') then return null; end if;
  ticket:=encode(extensions.gen_random_bytes(32),'hex');
  update sharp.telegram_dispatch set last_dispatch=clock_timestamp(),digest=extensions.digest(ticket,'sha256'),expires=clock_timestamp()+interval '90 seconds'
    where mode=p_mode and last_dispatch<clock_timestamp()-interval '65 seconds';
  if not found then return null; end if;
  select net.http_post(url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/sharpline-telegram',
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),body:=jsonb_build_object('mode',p_mode),timeout_milliseconds:=60000) into request_id;
  return request_id;
end; $$;

create function sharp.telegram_context(p_mode text,p_ticket text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare cfg jsonb;
begin
  if p_ticket is null or octet_length(p_ticket)<>64 or p_ticket !~ '^[0-9a-f]{64}$' then return null; end if;
  update sharp.telegram_dispatch set digest=null,expires=null where mode=p_mode and expires>clock_timestamp() and digest=extensions.digest(p_ticket,'sha256');
  if not found then return null; end if;
  select jsonb_build_object('token',v.decrypted_secret,'chat',s.owner_chat,'muted',s.muted,
    'offset',case when s.last_update_at<now()-interval '5 days' then 0 else s.next_update end) into cfg
  from sharp.telegram_runtime s join vault.decrypted_secrets v on v.name='sharpline_telegram_bot_token'
  where s.singleton and ((p_mode='pair' and s.owner_chat is null and s.pair_until>now()) or (p_mode='alerts' and s.owner_chat is not null));
  return coalesce(cfg,'{}'::jsonb);
end; $$;

-- The Edge accepts commands only from a human in a positive private chat whose
-- chat id equals the sender id. This RPC sees digests, never plaintext codes.
create function sharp.telegram_updates(p_offset bigint,p_next bigint,p_commands jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s sharp.telegram_runtime%rowtype; c jsonb; paired boolean:=false; old_offset bigint; c_chat bigint; c_date timestamptz;
begin
  select * into strict s from sharp.telegram_runtime where singleton for update;
  old_offset:=case when s.last_update_at<now()-interval '5 days' then 0 else s.next_update end;
  if p_offset is null or p_offset<>old_offset or p_next is null or p_next<=p_offset or jsonb_typeof(p_commands) is distinct from 'array' or jsonb_array_length(p_commands)>100 then
    return jsonb_build_object('conflict',true);
  end if;
  for c in select value from jsonb_array_elements(p_commands) order by (value->>'id')::bigint loop
    c_chat:=(c->>'chat')::bigint; c_date:=(c->>'date')::timestamptz;
    if c_chat is null or c_chat<=0 or (c->>'id')::bigint not between p_offset and p_next-1 then continue; end if;
    if s.owner_chat is null then
      if c->>'cmd'='pair' and c->>'hash' ~ '^[0-9a-f]{64}$' and s.pair_until>=clock_timestamp()
        and c_date between date_trunc('second',s.armed_at) and least(s.pair_until,clock_timestamp()+interval '30 seconds')
        and decode(c->>'hash','hex')=s.pair_digest then
        s.owner_chat:=c_chat; s.muted:=false; s.pair_digest:=null; s.armed_at:=null; s.pair_until:=null; paired:=true;
      end if;
    elsif c_chat=s.owner_chat and c->>'cmd' in ('stop','resume') then s.muted:=c->>'cmd'='stop'; end if;
  end loop;
  update sharp.telegram_runtime set owner_chat=s.owner_chat,muted=s.muted,pair_digest=s.pair_digest,armed_at=s.armed_at,pair_until=s.pair_until,
    next_update=p_next,last_update_at=clock_timestamp() where singleton;
  return jsonb_build_object('paired',paired,'chat',s.owner_chat,'muted',s.muted);
end; $$;

-- Claim before sending. A process killed after a send leaves a reservation so
-- a retry cannot duplicate a message whose receipt was lost. Explicit provider
-- rejections are the only retryable results, and eligibility is rechecked.
create function sharp.telegram_reserve(p_chat bigint,p_attempt uuid,p_items jsonb) returns text[]
language plpgsql security definer set search_path='' as $$
declare c jsonb; keys text[]:='{}'; sk text; ck text;
begin
  perform 1 from sharp.telegram_runtime where singleton and owner_chat=p_chat and not muted and (retry_at is null or retry_at<=clock_timestamp()) for update;
  if not found or p_attempt is null or jsonb_typeof(p_items) is distinct from 'array' then return keys; end if;
  delete from sharp.telegram_deliveries where attempted_at<clock_timestamp()-interval '14 days';
  for c in select value from jsonb_array_elements(p_items) limit 20 loop
    exit when cardinality(keys)>=3;
    sk:=c->>'signal_id'; ck:=c->>'key'; if sk is null or ck is null or length(sk) not between 1 and 700 or length(ck) not between 1 and 500 then continue; end if;
    if exists(select from sharp.telegram_deliveries d where d.contract_key=ck and d.state<>'rejected' and d.attempted_at>clock_timestamp()-interval '60 minutes') then continue; end if;
    insert into sharp.telegram_deliveries(signal_id,contract_key,attempt_id,attempted_at,state)
      values(sk,ck,p_attempt,clock_timestamp(),'reserved') on conflict(signal_id) do update
      set attempt_id=excluded.attempt_id,attempted_at=excluded.attempted_at,state='reserved'
      where sharp.telegram_deliveries.state='rejected' and sharp.telegram_deliveries.attempted_at<clock_timestamp()-interval '60 seconds';
    if found then keys:=array_append(keys,sk); end if;
  end loop;
  return keys;
end; $$;

create function sharp.telegram_finish(p_attempt uuid,p_outcome text,p_blocked boolean default false,p_retry_seconds integer default 0) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_outcome not in ('sent','unknown','rejected') then return; end if;
  if p_attempt is not null then update sharp.telegram_deliveries set state=p_outcome where attempt_id=p_attempt and state='reserved'; end if;
  if p_blocked or p_retry_seconds>0 then update sharp.telegram_runtime set muted=muted or p_blocked,
    retry_at=greatest(retry_at,clock_timestamp()+make_interval(secs=>least(greatest(coalesce(p_retry_seconds,0),0),86400))) where singleton; end if;
end; $$;

revoke all on function sharp.arm_telegram_pairing(text),sharp.queue_telegram(text),sharp.telegram_context(text,text),
  sharp.telegram_updates(bigint,bigint,jsonb),sharp.telegram_reserve(bigint,uuid,jsonb),sharp.telegram_finish(uuid,text,boolean,integer) from public,anon,authenticated;
grant execute on function sharp.arm_telegram_pairing(text),sharp.queue_telegram(text),sharp.telegram_context(text,text),
  sharp.telegram_updates(bigint,bigint,jsonb),sharp.telegram_reserve(bigint,uuid,jsonb),sharp.telegram_finish(uuid,text,boolean,integer) to service_role;

select cron.schedule('sharpline_telegram_pair','*/2 * * * *',$job$select sharp.queue_telegram('pair')$job$);
select cron.schedule('sharpline_telegram_alerts','0,30 * * * *',$job$select sharp.queue_telegram('alerts')$job$);
