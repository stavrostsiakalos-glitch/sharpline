-- Keep the source movement separate from the send time. Legacy reservations
-- that predate source timestamps use their attempt time as a conservative bound.
alter table sharp.telegram_deliveries
  add column movement_at timestamptz,
  add column large_drop_at timestamptz;

create or replace function sharp.telegram_reserve(p_chat bigint,p_attempt uuid,p_items jsonb) returns text[]
language plpgsql security definer set search_path='' as $$
declare
  item jsonb;
  reserved_ids text[] := '{}';
  signal_key text;
  contract text;
  movement_time timestamptz;
  drop_time timestamptz;
  stamp timestamptz;
begin
  perform 1 from sharp.telegram_runtime where singleton and owner_chat=p_chat and not muted
    and (retry_at is null or retry_at<=clock_timestamp()) for update;
  if not found or p_attempt is null or jsonb_typeof(p_items) is distinct from 'array' then return reserved_ids; end if;
  stamp := clock_timestamp();
  delete from sharp.telegram_deliveries where attempted_at<stamp-interval '14 days';
  for item in select value from jsonb_array_elements(p_items) limit 20 loop
    exit when cardinality(reserved_ids)>=3;
    signal_key:=item->>'signal_id';
    contract:=item->>'key';
    if signal_key is null or contract is null or length(signal_key) not between 1 and 700 or length(contract) not between 1 and 500 then continue; end if;
    begin
      movement_time:=(item->>'moved_at')::timestamptz;
      drop_time:=(item->>'large_drop_at')::timestamptz;
    exception when invalid_datetime_format or datetime_field_overflow or invalid_time_zone_displacement_value then
      continue;
    end;
    if movement_time is not null and (not isfinite(movement_time) or movement_time>stamp) then continue; end if;
    if drop_time is not null and (not isfinite(drop_time) or movement_time is null or drop_time>movement_time) then continue; end if;

    -- An already delivered, ordinary notification may be followed once by a
    -- genuinely later 20% fall. The per-book fall time, not the cluster's most
    -- recent member, must be newer than the earlier notification's movement.
    if exists(select from sharp.telegram_deliveries d
      where d.contract_key=contract and d.state<>'rejected' and d.attempted_at>stamp-interval '60 minutes'
        and (drop_time is null or d.large_drop_at is not null or d.state<>'sent'
          or drop_time<=coalesce(d.movement_at,d.attempted_at))) then continue; end if;

    insert into sharp.telegram_deliveries(signal_id,contract_key,attempt_id,attempted_at,state,movement_at,large_drop_at)
      values(signal_key,contract,p_attempt,stamp,'reserved',movement_time,drop_time)
      on conflict(signal_id) do update set attempt_id=excluded.attempt_id,attempted_at=excluded.attempted_at,
        state='reserved',movement_at=excluded.movement_at,large_drop_at=excluded.large_drop_at
      where sharp.telegram_deliveries.state='rejected' and sharp.telegram_deliveries.attempted_at<stamp-interval '60 seconds';
    if found then reserved_ids:=array_append(reserved_ids,signal_key); end if;
  end loop;
  return reserved_ids;
end; $$;
