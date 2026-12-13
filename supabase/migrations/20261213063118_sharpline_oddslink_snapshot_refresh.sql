-- One transaction updates current games and expires missing observations.
-- Keep safe updates enabled. No change to scheduling, request budget or other sources.
set local lock_timeout='1400ms';
grant update on sharp.oddslink_prices to service_role;
create or replace function sharp.oddslink_finish(p_id bigint,p_result text,p_count int,p_rows jsonb,
  p_remaining int,p_retry int) returns integer language plpgsql set search_path='' as $$
declare stamp timestamptz:=now(); linked int:=0; extra int:=0;
begin
  perform 1 from sharp.oddslink_runs where req=p_id and claimed>stamp-interval '2 minutes'
    and finished is null and result='reading' for update;
  if not found then return -1; end if;
  if p_result='empty' and p_count=0 then
    delete from sharp.oddslink_prices where seen_at<stamp;
  end if;
  if p_result='ok' and jsonb_typeof(p_rows)='array' and jsonb_array_length(p_rows) between 1 and 10000 then
    -- Atomic replacement. A failed parse or transaction cannot expose half a match.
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
      insert into sharp.oddslink_prices as old(event_id,home,away,league,kickoff,source_at,seen_at,h,d,a)
      select id,home,away,league,least(start_ts,ko),source_at,stamp,h,d,a from pairs
      where np=1 and ne=1
      on conflict (event_id) do update set
        home=excluded.home, away=excluded.away, league=excluded.league, kickoff=excluded.kickoff,
        source_at=excluded.source_at,seen_at=excluded.seen_at,h=excluded.h,d=excluded.d,a=excluded.a
      where old.seen_at<excluded.seen_at and old.source_at<=excluded.source_at
      returning event_id
    )
    select count(*),count(*) filter(where not exists(
      select from sharp.latest l where l.event_id=s.event_id and l.book in ('PINNACLE_PL','PINNACLE')
      and l.stage='pre' and l.period='FT' and l.mtype='1X2' and l.seen_at>stamp-interval '1 hour'
      group by l.book having count(distinct l.selection)=3
    )) into linked,extra from saved s;
    -- The complete source snapshot supersedes only older observations that were not refreshed.
    delete from sharp.oddslink_prices where seen_at<stamp;
  end if;
  update sharp.oddslink_runs set result=p_result,fetched=p_count,valid=jsonb_array_length(p_rows),
    matched=linked,additional=extra,finished=stamp,remaining=p_remaining,
    retry_at=greatest(case when p_retry>0 then stamp+make_interval(secs=>p_retry) end,
      case when p_remaining=0 then stamp+interval '24 hours' end)
    where req=p_id;
  return linked;
end $$;
