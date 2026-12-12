-- Read only names already visible on the public schedule. Load on demand, not on each board poll.
create function sharp.league_directory() returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_array(sport,league) order by sport,league),'[]'::jsonb)
 from (select distinct sport,league from sharp.events
       where length(trim(sport))>0 and length(trim(league))>0) d
$$;
revoke all on function sharp.league_directory() from public,anon,authenticated;
grant execute on function sharp.league_directory() to anon,authenticated;

-- SharpLine is a single-owner app. Store only explicitly saved preferences, never credentials.
create schema sl_league_private;
revoke all on schema sl_league_private from public,anon,authenticated;
create table sl_league_private.profile(
 singleton boolean primary key default true check(singleton),
 revision int not null default 0,
 saved_at timestamptz,
 choices jsonb not null default '[]'::jsonb
);
alter table sl_league_private.profile enable row level security;
revoke all on table sl_league_private.profile from public,anon,authenticated;
insert into sl_league_private.profile(singleton) values(true);

-- Only the owner-checked function below may call this internal routine.
create function sl_league_private.apply_choices(expected int, items jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v sl_league_private.profile%rowtype;
begin
 if items is not null then
  if expected is null or jsonb_typeof(items)<>'array' or octet_length(items::text)>524288
    or jsonb_array_length(items)>5000 then raise exception 'invalid';end if;
  if exists(select from jsonb_array_elements(items) i where jsonb_typeof(i)<>'array'
    or jsonb_array_length(i)<>4 or jsonb_typeof(i->0)<>'string' or jsonb_typeof(i->1)<>'string'
    or jsonb_typeof(i->2)<>'boolean' or jsonb_typeof(i->3)<>'string'
    or length(trim(i->>0))=0 or length(i->>0)>80 or length(trim(i->>1))=0 or length(i->>1)>256
    or (i->>3) not in ('in','out','auto') or ((i->>3)='auto' and (i->>2)='false'))
   or exists(select from jsonb_array_elements(items) i group by i->>0,i->>1 having count(*)>1)
  then raise exception 'invalid';end if;
  update sl_league_private.profile set choices=items,revision=revision+1,saved_at=now()
    where singleton and revision=expected returning * into v;
  if not found then raise exception 'conflict';end if;
 else
  select * into strict v from sl_league_private.profile where singleton;
 end if;
 return jsonb_build_object('revision',v.revision,'saved_at',v.saved_at,'choices',v.choices);
end $$;
revoke all on function sl_league_private.apply_choices(int,jsonb) from public,anon,authenticated;

-- Verify the same private owner code used by stats_read. No permission to read keys or access other tables.
create function sl_league_private.owner_choices(p_key text,p_revision int,p_choices jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if p_key is null or length(p_key) not between 1 and 512 or not exists(
  select 1 from sharp.stats_keys k where k.digest=extensions.digest(p_key,'sha256')
 ) then raise exception 'locked';end if;
 return sl_league_private.apply_choices(p_revision,p_choices);
end $$;
revoke all on function sl_league_private.owner_choices(text,int,jsonb) from public,anon,authenticated;
grant usage on schema sl_league_private to anon;
grant execute on function sl_league_private.owner_choices(text,int,jsonb) to anon;

create function sharp.league_profile(p_key text,p_revision int default null,p_choices jsonb default null) returns jsonb
language sql security invoker set search_path='' as $$
 select sl_league_private.owner_choices(p_key,p_revision,p_choices)
$$;
revoke all on function sharp.league_profile(text,int,jsonb) from public,anon,authenticated;
grant execute on function sharp.league_profile(text,int,jsonb) to anon;
-- Exercise a save, read, bad payload and concurrent save in a rolled-back subtransaction.
do $test$
declare a jsonb := '[["futbol","Example",true,"in"]]'; p jsonb;
begin
 begin
  p:=sl_league_private.apply_choices(0,a);
  if p->>'revision'<>'1' or sl_league_private.apply_choices(null,null)->'choices'<>a then raise exception 'roundtrip';end if;
  begin
   perform sl_league_private.apply_choices(0,a);
   raise exception 'lost update';
  exception when others then if sqlerrm<>'conflict' then raise;end if;end;
  begin
   perform sl_league_private.apply_choices(1,a||a);
   raise exception 'duplicate';
  exception when others then if sqlerrm<>'invalid' then raise;end if;end;
  raise exception 'revert sample';
 exception when others then if sqlerrm<>'revert sample' then raise;end if;end;
 if exists(select from sl_league_private.profile where revision<>0) then raise exception 'unexpected data'; end if;
end $test$;
notify pgrst,'reload schema';
