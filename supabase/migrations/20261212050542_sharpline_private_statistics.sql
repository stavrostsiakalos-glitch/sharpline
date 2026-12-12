-- Owner-only analytics. No triggers on the alert or odds hot paths.
create table sharp.stats_keys (id boolean primary key default true check(id), digest bytea not null);
create table sharp.stats_picks (
 k text primary key, sent timestamptz not null, eid bigint, sport text, league text, home text, away text,
 kickoff timestamptz, provider text, book text, price numeric, fall numeric, result jsonb
);
create index stats_pending on sharp.stats_picks(provider) where result is null;
create table sharp.stats_jobs (slot timestamptz primary key, request bigint, processed boolean default false);
alter table sharp.stats_keys enable row level security;
alter table sharp.stats_picks enable row level security;
alter table sharp.stats_jobs enable row level security;
revoke all on sharp.stats_keys,sharp.stats_picks,sharp.stats_jobs from public,anon,authenticated;

create function sharp.stats_capture() returns void language plpgsql set search_path='' as $$
begin
 with d as (
  select distinct on (contract_key) contract_key k, contract_key::jsonb c, attempted_at sent,
    to_timestamp(split_part(signal_id,':',2)::double precision) moved
  from sharp.telegram_deliveries t where state='sent' and attempted_at>now()-interval '94 days'
    and not exists(select from sharp.stats_picks p where p.k=t.contract_key and p.price is not null)
  order by contract_key,attempted_at,signal_id
 )
 insert into sharp.stats_picks(k,sent,eid,sport,league,home,away,kickoff,provider,book,price,fall)
 select d.k,d.sent,e.id,e.sport,e.league,e.home,e.away,e.start_ts,b.provider_id,m.book,
  case when m.odds_to=round(m.odds_to::numeric,3) then m.odds_to else round(m.odds_to::numeric,2) end,
  100*(m.odds_from-m.odds_to)/nullif(m.odds_from,0)
 from d join sharp.events e on e.id=(d.c->>0)::bigint left join sharp.movi_bindings b on b.event_id=e.id
 left join lateral (
  select l.* from sharp.line_moves l where l.event_id=e.id and l.ts between d.sent-interval '60 minutes' and d.sent
  and coalesce(l.source_at,l.ts)=d.moved and l.stage=d.c->>1 and l.period=d.c->>2 and l.mtype=d.c->>3 and l.selection=d.c->>4
  and (case when e.ext_key like 'is:%' and l.book not in ('BET365_MOVI','1XBET') and l.mtype='HDP' and l.selection='AWAY'
   then -l.line_to else l.line_to end) is not distinct from (d.c->>5)::numeric
  order by l.odds_to/nullif(l.odds_from,0),l.id desc limit 1
 ) m on true
 on conflict(k) do update set price=excluded.price,fall=excluded.fall,book=excluded.book where excluded.price is not null;
 update sharp.stats_picks p set provider=b.provider_id from sharp.movi_bindings b where p.eid=b.event_id and p.provider is null;
end $$;

create function sharp.stats_apply(payload jsonb) returns void language sql set search_path='' as $$
 update sharp.stats_picks p set result=jsonb_build_object('score',r->>'final_score','periods',r->'periods','ot',r->'overtime')
 from jsonb_array_elements(payload->'results') r
 where p.provider=r->>'fixture_id' and r->>'status'='finished'
 and r->>'sport'=case p.sport when 'futbol' then 'soccer' when 'basket' then 'basketball' else p.sport end
 and r->>'final_score' is not null and (r->>'finished_at')::timestamptz between p.kickoff-interval '10 minutes' and p.kickoff+interval '36 hours'
$$;

-- 4 sweeps for the previous UTC day, up to 4 intraday. At most 248 calls in 31 days.
create function sharp.stats_tick() returns void language plpgsql set search_path='' as $$
declare t timestamp:=now() at time zone 'UTC'; hr int:=extract(hour from t);
 sport_key text; dt date; j record; req bigint; bucket timestamptz:=date_trunc('hour',t) at time zone 'UTC';
begin
 if not pg_try_advisory_xact_lock(361920147) then return; end if;
 perform sharp.stats_capture();
 for j in select a.slot,b.status_code,b.content from sharp.stats_jobs a join net._http_response b on b.id=a.request where not a.processed loop
  if j.status_code=200 then perform sharp.stats_apply(j.content::jsonb); end if;
  update sharp.stats_jobs set processed=true where slot=j.slot;
 end loop;
 if hr not in (1,2,3,4,10,16,19,22) or exists(select from sharp.stats_jobs where slot=bucket) then return; end if;
 sport_key:=case hr when 1 then 'table_tennis' when 2 then 'soccer' when 3 then 'basketball' when 4 then 'tennis' when 19 then 'soccer' else 'table_tennis' end;
 dt:=t::date-case when hr<=4 then 1 else 0 end;
 if not exists(select from sharp.stats_picks where result is null and provider is not null
 and sport=case sport_key when 'soccer' then 'futbol' when 'basketball' then 'basket' else sport_key end
 and kickoff between (dt::timestamp at time zone 'UTC')-interval '24 hours' and now()) then return; end if;
 select net.http_get(url:='https://moviodds.com/results',params:=jsonb_build_object('sport',sport_key,'date',dt),
 headers:=jsonb_build_object('X-API-Key',sharp.feed_secret('moviodds'),'Accept','application/json'),timeout_milliseconds:=25000) into req;
 insert into sharp.stats_jobs(slot,request) values(bucket,req);
end $$;

create function sharp.stats_read(p_key text,p_days int) returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Europe/Athens')::date;
begin
 if not exists(select from sharp.stats_keys where digest=extensions.digest(p_key,'sha256')) then raise exception 'locked'; end if;
 return jsonb_build_object('today',today,'first',(select min(sent at time zone 'Europe/Athens')::date from sharp.stats_picks),
 'checked',(select max(slot) from sharp.stats_jobs where processed),
 'rows',(select coalesce(jsonb_agg(jsonb_build_object('s',sport,'l',league,'h',home,'a',away,'b',book,'o',price,'d',fall,
 't',to_char(kickoff at time zone 'Europe/Athens','YYYY-MM-DD HH24:MI'),'at',to_char(sent at time zone 'Europe/Athens','YYYY-MM-DD HH24:MI'),
 'c',k::jsonb,'r',result) order by sent desc),'[]'::jsonb)
 from sharp.stats_picks where (sent at time zone 'Europe/Athens')::date>=today-least(greatest(p_days,2),90)+1));
end $$;
revoke all on function sharp.stats_capture(),sharp.stats_apply(jsonb),sharp.stats_tick(),sharp.stats_read(text,int) from public,anon,authenticated;
grant execute on function sharp.stats_read(text,int) to anon,authenticated;
select sharp.stats_capture();
select cron.schedule('sharp_stats_sync','2-59/5 * * * *','select sharp.stats_tick()');
notify pgrst,'reload schema';