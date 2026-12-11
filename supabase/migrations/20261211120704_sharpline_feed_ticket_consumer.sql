-- Each queue message authorizes at most one read by its own collector.
-- The source row retains only a SHA-256 digest and a short expiry.
alter table sharp.external_feed_dispatch
  add column ticket_digest bytea,
  add column ticket_expires_at timestamptz;

create function sharp.take_feed_ticket(p_source text, p_ticket text) returns boolean
language plpgsql security definer set search_path='' as $fn$
begin
  if p_source is null or p_source not in ('pinnfeed','moviodds')
     or p_ticket is null or octet_length(p_ticket)<>64 or p_ticket !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  update sharp.external_feed_dispatch
    set ticket_digest=null, ticket_expires_at=null
    where source=p_source and ticket_digest=extensions.digest(p_ticket,'sha256')
      and ticket_expires_at>clock_timestamp();
  return found;
end;
$fn$;
revoke all on function sharp.take_feed_ticket(text,text) from public,anon,authenticated;
grant execute on function sharp.take_feed_ticket(text,text) to service_role;
