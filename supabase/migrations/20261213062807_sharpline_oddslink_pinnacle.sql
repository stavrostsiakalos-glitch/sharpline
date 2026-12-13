-- Comparison-only. Keep snapshots out of trading/alert, movement and archival tables.
-- Raw provider responses are never saved. The key lives only in the Edge secret store.
set local lock_timeout='1400ms';

create table sharp.oddslink_runs (
  req bigint primary key, queued timestamptz not null default now(),
  ticket_hash bytea, claimed timestamptz, finished timestamptz,
  result text not null default 'queued', retry_at timestamptz,
  fetched int, valid int, matched int, additional int, remaining int
);
create table sharp.oddslink_prices (
  event_id bigint primary key references sharp.events(id) on delete cascade,
  home text not null, away text not null, league text not null,
  kickoff timestamptz not null, source_at timestamptz not null, seen_at timestamptz not null,
  h numeric not null check(h>1 and h<1000), d numeric not null check(d>1 and d<1000),
  a numeric not null check(a>1 and a<1000)
);
alter table sharp.oddslink_runs enable row level security;
alter table sharp.oddslink_prices enable row level security;
revoke all on sharp.oddslink_runs,sharp.oddslink_prices from public,anon,authenticated,service_role;
grant select,update on sharp.oddslink_runs to service_role;
grant select,insert,delete on sharp.oddslink_prices to service_role;

-- At most one ticket per hour, including failed attempts. 744 requests in 31 days.
-- One-time 90-second ticket avoids ever putting a provider or service key into pg_net.
create function sharp.oddslink_queue() returns bigint language plpgsql set search_path='' as $$
declare ticket text; rid bigint;
begin
  if not pg_try_advisory_xact_lock(781035432) then return null; end if;
  update sharp.oddslink_runs set result='expired',ticket_hash=null,finished=now()
    where finished is null and queued<now()-interval '3 minutes';
  if exists(select from sharp.oddslink_runs
      where date_trunc('minute',queued)>date_trunc('minute',now())-interval '60 minutes'
         or retry_at>now())
     or (select count(*) from sharp.oddslink_runs where queued>now()-interval '31 days')>=750
  then return null; end if;
  delete from sharp.oddslink_runs where queued<now()-interval '62 days';
  delete from sharp.oddslink_prices where least(seen_at,source_at)<=now()-interval '75 minutes' or kickoff<=now();
  ticket:=encode(extensions.gen_random_bytes(32),'hex');
  select net.http_post(
    url:='https://ezuuuypfwlsrywgrbfqf.supabase.co/functions/v1/poll-oddslink',
    headers:=jsonb_build_object('Content-Type','application/json','X-SharpLine-Cron',ticket),
    body:='{}'::jsonb,timeout_milliseconds:=55000
  ) into rid;
  insert into sharp.oddslink_runs(req,ticket_hash) values(rid,extensions.digest(ticket,'sha256'));
  return rid;
end $$;
revoke all on function sharp.oddslink_queue() from public,anon,authenticated,service_role;

create function sharp.oddslink_claim(p_ticket text) returns bigint language plpgsql set search_path='' as $$
declare rid bigint;
begin
  if p_ticket is null or p_ticket !~ '^[a-f0-9]{64}$' then return null; end if;
  update sharp.oddslink_runs set ticket_hash=null,claimed=now(),result='reading'
    where queued>now()-interval '90 seconds' and ticket_hash=extensions.digest(p_ticket,'sha256')
      and claimed is null and finished is null returning req into rid;
  return rid;
end $$;
revoke all on function sharp.oddslink_claim(text) from public,anon,authenticated;
grant execute on function sharp.oddslink_claim(text) to service_role;

-- Only remove club designators. Preserve age, gender, reserve and B-team identifiers.
create function sharp.oddslink_name(t text) returns text language sql stable set search_path='' as $$
  select case s
   when 'olympiacos piraeus' then 'olympiacos' when 'aek athens' then 'aek'
   when 'volos nps' then 'volos' when 'volos nfc' then 'volos'
   when 'lazio rome' then 'lazio' when 'inter milano' then 'inter milan'
   when 'sporting lisbon ii' then 'sporting b' when 'heart of midlothian' then 'hearts'
   when 'lucerne' then 'luzern' when 'heidenheim' then '1 heidenheim'
   when 'sporting de gijon' then 'sporting gijon' when 'feyenoord rotterdam' then 'feyenoord'
   when 'dinamo bucharest' then 'dinamo bucuresti' when 'nec nijmegen' then 'nec'
   when 'fenerbahce istanbul' then 'fenerbahce' when 'goztepe izmir' then 'goztepe'
   when 'willem ii tilburg' then 'willem ii' when 'atalanta bergamo' then 'atalanta'
   else s end
  from (select trim(regexp_replace(trim(regexp_replace(sharp.movi_name(t),'[^[:alnum:]]+',' ','g')),
    '^(fc|vfl|cd|ud|sc|ac|rc|afc|acf|as|fk|hnk|fsv|tsg) | (fc|cf|sk|as|afc|calcio|bk|il|sad|ac)$','','g')) s) f
$$;
revoke all on function sharp.oddslink_name(text) from public,anon,authenticated;
grant execute on function sharp.oddslink_name(text) to service_role;

-- A source game can only link to one existing pre-match football fixture and vice versa.
-- Names, league and start time must all agree. Never invent an event to force a match.
create function sharp.oddslink_finish(p_id bigint,p_result text,p_count int,p_rows jsonb,
  p_remaining int,p_retry int) returns integer language plpgsql set search_path='' as $$
declare stamp timestamptz:=now(); linked int:=0; extra int:=0;
begin
  perform 1 from sharp.oddslink_runs where req=p_id and claimed>stamp-interval '2 minutes'
    and finished is null and result='reading' for update;
  if not found then return -1; end if;
  if p_result in ('empty','no_valid_prices') then delete from sharp.oddslink_prices; end if;
  if p_result='ok' and jsonb_typeof(p_rows)='array' and jsonb_array_length(p_rows) between 1 and 10000 then
    -- Atomic replacement. A failed parse or transaction cannot expose half a match.
    delete from sharp.oddslink_prices;
    with leagues(ol,sl) as (values
      ('australia_a_league','A-League'),('austria_2_liga','Austria 2. Liga'),
      ('austria_bundesliga','Austria Bundesliga'),('turkey_tff_1_lig','Türkiye 1 Lig'),
      ('super_lig','Türkiye Super Lig'),('portugal_segunda_liga','Portugal Segunda Liga'),
      ('ukraine_premier_league','Ukraine Vyscha Liga'),('poland_i_liga','Poland I Liga'),
      ('poland_ekstraklasa','Poland Ekstraklasa'),('netherlands_eredivisie','Netherlands Eredivisie'),
      ('italy_serie_a','Italy Serie A'),('italy_serie_b','Italy Serie B'),
      ('italy_serie_c','Italy Serie C Group A'),('italy_serie_c','Italy Serie C Group B'),
      ('italy_serie_c','Italy Serie C Group C'),('czechia_first_league','Czechia First League'),
      ('armenia_premier_league','Armenia Premier League'),('germany_2_bundesliga','Germany Bundesliga II'),
      ('belgium_first_div','Belgium First Division A'),('belgium_2nd_div','Belgium First Division B'),
      ('la_liga','Spain La Liga'),('spain_la_liga_2','Spain Segunda'),
      ('switzerland_superleague','Switzerland Super League'),('epl','England Premier League'),
      ('france_ligue_one','France Ligue 1'),('efl_champ','England Championship'),
      ('slovakia_superliga','Slovakia Super Liga'),('germany_bundesliga','Germany Bundesliga I'),
      ('greece_super_league','Greece Super League 1'),('spl','Scotland Premiership'),
      ('portugal_primeira_liga','Portugal Primeira Liga'),('romania_liga_i','Romania Liga I'),
      ('norway_eliteserien','Norway Eliteserien'),('croatia_hnl','Croatia HNL'),
      ('england_league1','England League 1'),('england_league2','England League 2'),
      ('scotland_championship','Scotland Championship'),('scotland_league_one','Scotland League One'),
      ('scotland_league_two','Scotland League Two'),('denmark_superliga','Denmark Superligaen'),
      ('uefa_champs_league','UEFA Champions League'),('uefa_europa_league','UEFA Europa League'),
      ('uefa_conference_league','UEFA Conference League'),('uefa_nations_league','UEFA Nations League'),
      ('saudi_professional_league','Saudi Arabia Pro League'),('france_coupe_de_france','France Cup'),
      ('england_efl_cup','England EFL Cup'),('netherlands_eerste_divisie','Netherlands Eerste Divisie'),
      ('colombia_primera_a','Colombia Primera A'),('colombia_primera_b','Colombia Primera B'),
      ('colombia_u19_championship','Colombia U19 Championship'),('brazil_serie_b','Brazil Serie B'),
      ('mexico_ligamx','Mexico Liga MX'),('argentina_primera_nacional','Argentina Nacional B'),
      ('switzerland_challenge_league','Switzerland Challenge League')
    ), incoming as materialized (
      select x.*,sharp.oddslink_name(x.home) hm,sharp.oddslink_name(x.away) aw
      from jsonb_to_recordset(p_rows) x(id text,home text,away text,league text,ko timestamptz,
                                       source_at timestamptz,h numeric,d numeric,a numeric)
      where x.ko>stamp and x.source_at>stamp-interval '75 minutes' and x.source_at<=stamp+interval '5 seconds'
        and x.source_at<x.ko and least(h,d,a)>1 and greatest(h,d,a)<1000 and x.id<>''
        and 1/nullif(h,0)+1/nullif(d,0)+1/nullif(a,0) between 0.90 and 1.35
    ), board as materialized (
      select e.id,e.home,e.away,e.league,e.start_ts,l.ol,
             sharp.oddslink_name(e.home) hm,sharp.oddslink_name(e.away) aw
      from sharp.events e join leagues l on e.league=l.sl
      where e.sport='futbol' and e.ext_key like 'movi:%' and e.status='pre' and e.start_ts>stamp
    ), pairs as (
      select b.*,x.h,x.d,x.a,x.source_at,x.ko,
             count(*) over (partition by x.id) np,count(*) over (partition by b.id) ne
      from incoming x join board b on x.league=b.ol and b.hm=x.hm and b.aw=x.aw
      where x.source_at<b.start_ts and x.hm<>x.aw and x.hm<>'' and x.aw<>'' and abs(extract(epoch from b.start_ts-x.ko))<=240
    ), saved as (
      insert into sharp.oddslink_prices(event_id,home,away,league,kickoff,source_at,seen_at,h,d,a)
      select id,home,away,league,least(start_ts,ko),source_at,stamp,h,d,a from pairs
      where np=1 and ne=1 returning event_id
    )
    select count(*),count(*) filter(where not exists(
      select from sharp.latest l where l.event_id=s.event_id and l.book in ('PINNACLE_PL','PINNACLE')
      and l.stage='pre' and l.period='FT' and l.mtype='1X2' and l.seen_at>stamp-interval '1 hour'
      group by l.book having count(distinct l.selection)=3
    )) into linked,extra from saved s;
  end if;
  update sharp.oddslink_runs set result=p_result,fetched=p_count,valid=jsonb_array_length(p_rows),
    matched=linked,additional=extra,finished=stamp,remaining=p_remaining,
    retry_at=greatest(case when p_retry>0 then stamp+make_interval(secs=>p_retry) end,
      case when p_remaining=0 then stamp+interval '24 hours' end)
    where req=p_id;
  return linked;
end $$;
revoke all on function sharp.oddslink_finish(bigint,text,int,jsonb,int,int) from public,anon,authenticated;
grant execute on function sharp.oddslink_finish(bigint,text,int,jsonb,int,int) to service_role;

-- Return only the selected fixture (or its paired IDs), never the complete board.
-- Grant read access only through this narrow projection. Both tables remain private.
create function sharp.oddslink_compare(p_events bigint[])
returns table(event_id bigint,book text,period text,mtype text,selection text,line numeric,
              odds numeric,ts timestamptz,seen_at timestamptz,source_at timestamptz,stage text,quote_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select p.event_id,'PINNACLE_OL'::text,'FT'::text,'1X2'::text,q.sel,null::numeric,q.price,
        p.seen_at,p.seen_at,p.source_at,'pre'::text,p.source_at,p.kickoff
 from sharp.oddslink_prices p join sharp.events e on e.id=p.event_id
 cross join lateral (values('HOME',p.h),('DRAW',p.d),('AWAY',p.a)) q(sel,price)
 where cardinality(p_events) between 1 and 2 and p.event_id=any(p_events)
   and e.status='pre' and e.sport='futbol' and e.ext_key like 'movi:%'
   and (e.home,e.away,e.league)=(p.home,p.away,p.league)
   and e.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
$$;
create function sharp.oddslink_stamp() returns table(book text, stamp timestamptz,kind text)
language sql stable security definer set search_path='' as $$
 select 'PINNACLE_OL'::text,max(source_at),'quote'::text from sharp.oddslink_prices
 having count(*)>0
$$;
revoke all on function sharp.oddslink_compare(bigint[]), sharp.oddslink_stamp() from public,anon,authenticated;
grant execute on function sharp.oddslink_compare(bigint[]),sharp.oddslink_stamp() to anon,authenticated,service_role;

-- First activation follows the successful Edge deployment. Cron never carries a static credential.
select cron.schedule('sharpline_oddslink_hourly','29 * * * *','select sharp.oddslink_queue()');
notify pgrst,'reload schema';
