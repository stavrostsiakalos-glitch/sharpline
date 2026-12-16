begin;
set local timezone='America/Los_Angeles';
create schema sharp;
create schema net;
create role anon;
create role authenticated;
create table sharp.stats_jobs(slot timestamptz primary key,request bigint,processed boolean default false);
alter table sharp.stats_jobs enable row level security;
create table sharp.stats_picks(k text primary key,sport text,kickoff timestamptz,provider text,result jsonb);
create table net._http_response(id bigint,status_code int,created timestamptz,content text);
create table sharp.applied(sport text);
create table sharp.captures(ts timestamptz default now());
create table sharp.outgoing(id bigserial primary key,params jsonb);
create function sharp.stats_capture() returns void language sql as $$ insert into sharp.captures default values $$;
create function sharp.stats_apply(payload jsonb) returns void language sql as $$ insert into sharp.applied values(payload->>'sport') $$;
create function sharp.feed_secret(text) returns text language sql as $$ select 'dummy'::text $$;
create function net.http_get(url text,params jsonb,headers jsonb,timeout_milliseconds integer)
returns bigint language plpgsql as $$
declare q bigint;
begin
 assert url='https://moviodds.com/results' and headers->>'X-API-Key'='dummy' and timeout_milliseconds=25000;
 assert params->>'sport' not in ('all','cricket') and (params->>'sport' not in ('soccer','basketball','tennis','table_tennis','ice_hockey','volleyball') or params->>'date' is not null);
 insert into sharp.outgoing(params) values($2) returning id into q;
 return q;
end $$;
create function sharp.stats_tick() returns void language plpgsql as $$begin end$$;
create function sharp.add_pick(s text,stamp timestamptz,pr text default 'B365_GAME',market text default '1X2',side text default 'HOME')
returns void language sql as $$
 insert into sharp.stats_picks(k,sport,kickoff,provider)
 select jsonb_build_array(q.id,'pre',pr,market,side,null)::text,s,stamp,q.id::text from (select count(*)+1 id from sharp.stats_picks) q;
$$;
