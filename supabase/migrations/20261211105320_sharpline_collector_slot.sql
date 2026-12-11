alter table sharp.collector_state add column next_poll_at timestamptz not null default '-infinity';
insert into sharp.collector_state(source) values('infersports') on conflict do nothing;
