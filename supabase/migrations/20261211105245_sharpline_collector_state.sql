create table sharp.collector_state (
  source text primary key,
  fixtures jsonb not null default '[]'::jsonb,
  fetched_at timestamptz,
  retry_at timestamptz
);
alter table sharp.collector_state enable row level security;
revoke all on sharp.collector_state from public, anon, authenticated;
grant select,insert,update on sharp.collector_state to service_role;
