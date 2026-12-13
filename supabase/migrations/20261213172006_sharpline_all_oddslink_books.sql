-- Expand the existing private, hourly comparison snapshot. No new cron jobs,
-- public tables, or movement/Telegram sources. Preserve all old Pinnacle rows.
set local lock_timeout='1400ms';
alter table sharp.oddslink_prices
  add column book text not null default 'PINNACLE_OL',
  drop constraint oddslink_prices_pkey,
  add primary key(event_id,book),
  add constraint oddslink_safe_book check (book='PINNACLE_OL' or
    (book ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$' and book<>'OL_PINNACLE'));
alter table sharp.oddslink_prices alter column book drop default;
alter table sharp.oddslink_runs
  add column received_books text[],
  add column valid_books int,
  add column matched_books int,
  add column matched_quotes int;

create or replace function sharp.oddslink_finish(p_id bigint,p_result text,p_count int,p_rows jsonb,
  p_remaining int,p_retry int) returns integer language plpgsql set search_path='' as $$
declare stamp timestamptz:=now(); linked int:=0; extra int:=0;
  fixtures jsonb; received text[]; usable int:=0; valid_n int:=0; saved_n int:=0; triples int:=0;
begin
  perform 1 from sharp.oddslink_runs where req=p_id and claimed>stamp-interval '2 minutes'
    and finished is null and result='reading' for update;
  if not found then return -1; end if;
  -- The old worker may still be in flight during a rollout.
  if jsonb_typeof(p_rows)='array' then
    fixtures:=p_rows;
    received:=case when jsonb_array_length(fixtures)>0 then array['PINNACLE_OL'] else '{}'::text[] end;
  else
    fixtures:=p_rows->'fixtures';
    select coalesce(array_agg(distinct code order by code),'{}'::text[]) into received
    from jsonb_array_elements_text(p_rows->'books') codes(code)
    where code='PINNACLE_OL' or (code ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$' and code<>'OL_PINNACLE');
  end if;
  if p_result='empty' and p_count=0 then
    delete from sharp.oddslink_prices where seen_at<stamp;
  end if;
  if p_result='ok' and jsonb_typeof(fixtures)='array' and jsonb_array_length(fixtures) between 1 and 10000 then
    -- Match each fixture only once, regardless of how many vendors quoted it.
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
      select x.id,x.league,x.ko,sharp.oddslink_name(x.home) hm,sharp.oddslink_name(x.away) aw,
             coalesce(x.prices,jsonb_build_array(jsonb_build_object('book','PINNACLE_OL',
               'source_at',x.source_at,'h',x.h,'d',x.d,'a',x.a))) prices
      from jsonb_to_recordset(fixtures) x(id text,home text,away text,league text,ko timestamptz,
                                       prices jsonb,source_at timestamptz,h numeric,d numeric,a numeric)
      where x.ko>stamp and x.id<>''
    ), offers as materialized (
      select x.id,q.*,count(*) over(partition by x.id,q.book) copies
      from incoming x cross join lateral jsonb_to_recordset(x.prices)
        q(book text,source_at timestamptz,h numeric,d numeric,a numeric)
      where (q.book='PINNACLE_OL' or (q.book ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$' and q.book<>'OL_PINNACLE'))
        and q.source_at>stamp-interval '75 minutes' and q.source_at<=stamp+interval '5 seconds'
        and q.source_at<x.ko and least(q.h,q.d,q.a)>1 and greatest(q.h,q.d,q.a)<1000
        and 1/nullif(q.h,0)+1/nullif(q.d,0)+1/nullif(q.a,0) between 0.90 and 1.35
    ), board as materialized (
      select e.id,e.home,e.away,e.league,e.start_ts,l.ol,
             sharp.oddslink_name(e.home) hm,sharp.oddslink_name(e.away) aw
      from sharp.events e join leagues l on e.league=l.sl
      where e.sport='futbol' and e.ext_key like 'movi:%' and e.status='pre' and e.start_ts>stamp
    ), pairs as (
      select b.*,x.id provider_id,x.ko,
             count(*) over (partition by x.id) np,count(*) over (partition by b.id) ne
      from incoming x join board b on x.league=b.ol and b.hm=x.hm and b.aw=x.aw
      where x.hm<>x.aw and x.hm<>'' and x.aw<>'' and abs(extract(epoch from b.start_ts-x.ko))<=240
    ), saved as (
      insert into sharp.oddslink_prices as old(event_id,book,home,away,league,kickoff,source_at,seen_at,h,d,a)
      select p.id,q.book,p.home,p.away,p.league,least(p.start_ts,p.ko),q.source_at,stamp,q.h,q.d,q.a
      from pairs p join offers q on p.provider_id=q.id
      where p.np=1 and p.ne=1 and q.copies=1 and q.source_at<p.start_ts
      on conflict (event_id,book) do update set
        home=excluded.home, away=excluded.away, league=excluded.league, kickoff=excluded.kickoff,
        source_at=excluded.source_at,seen_at=excluded.seen_at,h=excluded.h,d=excluded.d,a=excluded.a
      where old.seen_at<excluded.seen_at and old.source_at<=excluded.source_at
      returning event_id,book
    )
    select count(distinct s.event_id),count(*) filter(where s.book='PINNACLE_OL' and not exists(
      select from sharp.latest l where l.event_id=s.event_id and l.book in ('PINNACLE_PL','PINNACLE')
      and l.stage='pre' and l.period='FT' and l.mtype='1X2' and l.seen_at>stamp-interval '1 hour'
      group by l.book having count(distinct l.selection)=3
    )),count(distinct s.book),count(*),
      (select count(distinct id) from offers where copies=1),
      (select count(distinct book) from offers where copies=1)
    into linked,extra,saved_n,triples,usable,valid_n from saved s;
    -- The complete source snapshot supersedes only older observations that were not refreshed.
    delete from sharp.oddslink_prices where seen_at<stamp;
  end if;
  update sharp.oddslink_runs set result=p_result,fetched=p_count,valid=usable,
    matched=linked,additional=extra,finished=stamp,remaining=p_remaining,
    received_books=received,valid_books=valid_n,matched_books=saved_n,matched_quotes=triples,
    retry_at=greatest(case when p_retry>0 then stamp+make_interval(secs=>p_retry) end,
      case when p_remaining=0 then stamp+interval '24 hours' end)
    where req=p_id;
  return linked;
end $$;

-- Existing access grants and verified event restrictions are unchanged.
create or replace function sharp.oddslink_compare(p_events bigint[])
returns table(event_id bigint,book text,period text,mtype text,selection text,line numeric,
              odds numeric,ts timestamptz,seen_at timestamptz,source_at timestamptz,stage text,quote_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select p.event_id,p.book,'FT'::text,'1X2'::text,q.sel,null::numeric,q.price,
        p.seen_at,p.seen_at,p.source_at,'pre'::text,p.source_at,p.kickoff
 from sharp.oddslink_prices p join sharp.events e on e.id=p.event_id
 cross join lateral (values('HOME',p.h),('DRAW',p.d),('AWAY',p.a)) q(sel,price)
 where cardinality(p_events) between 1 and 2 and p.event_id=any(p_events)
   and e.status='pre' and e.sport='futbol' and e.ext_key like 'movi:%'
   and (e.home,e.away,e.league)=(p.home,p.away,p.league)
   and e.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
$$;

create or replace function sharp.oddslink_stamp() returns table(book text, stamp timestamptz,kind text)
language sql stable security definer set search_path='' as $$
 select p.book,max(p.source_at),'quote'::text from sharp.oddslink_prices p group by p.book
$$;
notify pgrst,'reload schema';
