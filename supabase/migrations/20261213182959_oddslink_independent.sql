-- Use the same claimed hourly response for verified board links and for
-- independent soccer fixtures. Never borrow another vendor's starting quote.
set local lock_timeout='1400ms';
alter table sharp.oddslink_prices add column provider_id text, add column baseline_at timestamptz;
alter table sharp.oddslink_runs add column standalone int;

create or replace function sharp.oddslink_finish(p_id bigint,p_result text,p_count int,p_rows jsonb,
  p_remaining int,p_retry int) returns integer language plpgsql set search_path='' as $$
declare stamp timestamptz:=now(); linked int:=0; extra int:=0;
  own_n int:=0; complete boolean:=false;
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
    complete:=true;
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
      select x.id,x.home,x.away,x.league,x.ko,count(*) over(partition by x.id) duplicates,
             sharp.oddslink_name(x.home) hm,sharp.oddslink_name(x.away) aw,
             coalesce(x.prices,jsonb_build_array(jsonb_build_object('book','PINNACLE_OL',
               'source_at',x.source_at,'h',x.h,'d',x.d,'a',x.a))) prices
      from jsonb_to_recordset(fixtures) x(id text,home text,away text,league text,ko timestamptz,
                                       prices jsonb,source_at timestamptz,h numeric,d numeric,a numeric)
      where x.ko>stamp and isfinite(x.ko) and length(trim(x.id)) between 1 and 512
        and length(trim(x.home)) between 1 and 512 and length(trim(x.away)) between 1 and 512
        and length(trim(x.league)) between 1 and 512 and lower(x.home)<>lower(x.away)
    ), offers as materialized (
      select x.id,q.*,count(*) over(partition by x.id,q.book) copies
      from incoming x cross join lateral jsonb_to_recordset(x.prices)
        q(book text,source_at timestamptz,h numeric,d numeric,a numeric)
      where x.duplicates=1 and (q.book='PINNACLE_OL' or (q.book ~ '^OL_[A-Z0-9][A-Z0-9_-]{0,63}$' and q.book<>'OL_PINNACLE'))
        and q.source_at>stamp-interval '75 minutes' and q.source_at<=stamp+interval '5 seconds'
        and q.source_at<x.ko and least(q.h,q.d,q.a)>1 and greatest(q.h,q.d,q.a)<1000
        and 1/nullif(q.h,0)+1/nullif(q.d,0)+1/nullif(q.a,0) between 0.90 and 1.35
    ), priced as materialized (
      select x.id,x.home,x.away,x.hm,x.aw,x.league,x.ko,
             coalesce(c.label,initcap(replace(x.league,'_',' '))) label
      from incoming x left join (select ol,min(sl) label from leagues group by ol having count(*)=1) c
        on c.ol=x.league
      where exists(select from offers q where q.id=x.id and q.copies=1)
    ), board as materialized (
      select e.id,e.home,e.away,e.league,e.start_ts,l.ol,
             sharp.oddslink_name(e.home) hm,sharp.oddslink_name(e.away) aw,
             case when e.ext_key like 'movi:%' then 1 else 2 end priority
      from sharp.events e left join leagues l on lower(e.league)=lower(l.sl)
      where e.sport='futbol' and e.status='pre' and e.start_ts>stamp
        and (e.ext_key like 'movi:%' or e.ext_key like 'pl:%' or e.ext_key like 'five:%')
    ), previous as (
      select provider_id,min(event_id) event_id from sharp.oddslink_prices
      where provider_id is not null group by provider_id having min(event_id)=max(event_id)
    ), candidates as (
      -- A previous attachment keeps priority only after re-verifying all
      -- names, the competition, kickoff and pre-match phase on this poll.
      select b.*,x.id provider_id,x.ko,case when b.id=p.event_id then 0 else b.priority end score
      from priced x left join previous p on p.provider_id=x.id
      join board b on b.hm=x.hm and b.aw=x.aw
        and (x.league=b.ol or (b.ol is null and lower(b.league)=lower(x.label)))
        and b.start_ts between x.ko-interval '4 minutes' and x.ko+interval '4 minutes'
      where x.hm<>x.aw and x.hm<>'' and x.aw<>''
        and not exists(select from sharp.events own where own.ext_key='ol:'||x.id)
    ), pairs as (
      -- Otherwise prefer one verified Movi match, then a single verified
      -- alternative across both feeds. Ambiguous games remain independent.
      select c.*,min(score) over(partition by provider_id) best,
             count(*) over(partition by provider_id,score) np,count(*) over(partition by id) ne
      from candidates c
    ), attached as materialized (
      select id,provider_id,home,away,league,least(start_ts,ko) kickoff
      from pairs where score=best and np=1 and ne=1
    ), independent as (
      insert into sharp.events as old(ext_key,sport,league,home,away,start_ts,status,updated_at)
      select 'ol:'||x.id,'futbol',x.label,x.home,x.away,x.ko,'pre',stamp from priced x
      where not exists(select from attached a where a.provider_id=x.id)
      order by x.id
      on conflict(ext_key) do update set start_ts=excluded.start_ts,updated_at=stamp
      where old.sport='futbol' and old.status='pre' and old.start_ts>stamp
        and (old.home,old.away,old.league)=(excluded.home,excluded.away,excluded.league)
      returning id,substr(ext_key,4) provider_id,home,away,league,start_ts as kickoff
    ), targets as (
      select * from attached union all select * from independent
    ), saved as (
      insert into sharp.oddslink_prices as old(event_id,provider_id,book,home,away,league,kickoff,source_at,seen_at,h,d,a)
      select p.id,p.provider_id,q.book,p.home,p.away,p.league,p.kickoff,q.source_at,stamp,q.h,q.d,q.a
      from targets p join offers q on p.provider_id=q.id
      where q.copies=1 and q.source_at<p.kickoff
      on conflict (event_id,book) do update set
        provider_id=excluded.provider_id,
        baseline_at=case when old.provider_id=excluded.provider_id
          and (old.home,old.away,old.league)=(excluded.home,excluded.away,excluded.league)
          and abs(extract(epoch from old.kickoff-excluded.kickoff))<=240
          and old.seen_at>=stamp-interval '90 minutes' and old.source_at<excluded.source_at
          and old.source_at>=excluded.source_at-interval '90 minutes' then old.source_at end,
        home=excluded.home,away=excluded.away,league=excluded.league,kickoff=excluded.kickoff,
        source_at=excluded.source_at,seen_at=stamp,h=excluded.h,d=excluded.d,a=excluded.a
      where old.seen_at<stamp and (old.source_at<excluded.source_at or
        (old.source_at=excluded.source_at and (old.h,old.d,old.a)=(excluded.h,excluded.d,excluded.a)))
      returning event_id,book
    )
    select count(distinct s.event_id),count(*) filter(where s.book='PINNACLE_OL' and not exists(
      select from sharp.latest l where l.event_id=s.event_id and l.book in ('PINNACLE_PL','PINNACLE')
      and l.stage='pre' and l.period='FT' and l.mtype='1X2' and l.seen_at>stamp-interval '1 hour'
      group by l.book having count(distinct l.selection)=3
    )),count(distinct s.book),count(*),
      (select count(distinct id) from offers where copies=1),
      (select count(distinct book) from offers where copies=1),
      (select count(distinct i.id) from independent i join saved v on v.event_id=i.id)
    into linked,extra,saved_n,triples,usable,valid_n,own_n from saved s;
    complete:=true;
    -- Resolve foreign keys before writing the permanent samples. Registration
    -- is based on the accepted quotes, not on a bookmaker allowlist.
    insert into sharp.books(code,name,kind)
    select book,case when book='PINNACLE_OL' then 'Pinnacle' else initcap(replace(substr(book,4),'_',' ')) end,
      case when book='PINNACLE_OL' then 'sharp' else 'soft' end
    from (select distinct book from sharp.oddslink_prices where seen_at=stamp) b
    order by book on conflict(code) do nothing;

    with readings as materialized (
      select p.event_id,p.book,q.sel,q.od,p.source_at,p.baseline_at,l.odds as prior,
             l.source_at as prior_at,l.seen_at as last_seen
      from sharp.oddslink_prices p
      cross join lateral (values('HOME',p.h),('DRAW',p.d),('AWAY',p.a)) q(sel,od)
      left join sharp.latest l on (l.event_id,l.book,l.period,l.mtype,l.selection)=
        (p.event_id,p.book,'FT','1X2',q.sel) and l.stage='pre' and l.line is null
      where p.seen_at=stamp and p.kickoff>stamp
    ), samples as (
      insert into sharp.tick_samples(event_id,book,period,mtype,selection,line,odds,stage)
      select event_id,book,'FT','1X2',sel,null,od,'pre' from readings
      where prior is distinct from od
    ), moves as (
      insert into sharp.line_moves(event_id,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,
        pct,stage,baseline_stage,baseline_at,source_at,quote_at,observed_at)
      select event_id,book,'FT','1X2',sel,null,null,prior,od,round(100*(od-prior)/prior,2),
        'pre','pre',baseline_at,source_at,source_at,stamp
      from readings where prior>1 and prior<>od and prior_at=baseline_at
        and last_seen between stamp-interval '90 minutes' and stamp
      returning event_id
    ), touched as (
      update sharp.events set last_move_ts=stamp where id in(select event_id from moves)
    )
    insert into sharp.latest as old(event_id,book,period,mtype,selection,line,odds,stage,seen_at,source_at,quote_at)
    select event_id,book,'FT','1X2',sel,null,od,'pre',stamp,source_at,source_at from readings
    on conflict(event_id,book,period,mtype,selection) do update set
      ts=case when old.odds<>excluded.odds or old.stage is distinct from 'pre' then stamp else old.ts end,
      odds=excluded.odds,line=null,stage='pre',seen_at=stamp,source_at=excluded.source_at,quote_at=excluded.quote_at;
  end if;
  -- Only a complete snapshot ends continuity. Errors and retries cannot erase
  -- a previous poll. A missing book never generates a move or a suspension.
  if complete then
    delete from sharp.latest l where (left(l.book,3)='OL_' or l.book='PINNACLE_OL')
      and l.stage='pre' and l.period='FT' and l.mtype='1X2' and l.seen_at<stamp;
    delete from sharp.oddslink_prices where seen_at<stamp;
  end if;
  update sharp.oddslink_runs set result=p_result,fetched=p_count,valid=usable,
    matched=linked,standalone=own_n,additional=extra,finished=stamp,remaining=p_remaining,
    received_books=received,valid_books=valid_n,matched_books=saved_n,matched_quotes=triples,
    retry_at=greatest(case when p_retry>0 then stamp+make_interval(secs=>p_retry) end,
      case when p_remaining=0 then stamp+interval '24 hours' end)
    where req=p_id;
  return linked;
end $$;

-- Keep the existing one/two-event projection, clock and identity checks.
create or replace function sharp.oddslink_compare(p_events bigint[])
returns table(event_id bigint,book text,period text,mtype text,selection text,line numeric,
              odds numeric,ts timestamptz,seen_at timestamptz,source_at timestamptz,stage text,quote_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select p.event_id,p.book,'FT'::text,'1X2'::text,q.sel,null::numeric,q.price,
        p.seen_at,p.seen_at,p.source_at,'pre'::text,p.source_at,p.kickoff
 from sharp.oddslink_prices p join sharp.events e on e.id=p.event_id
 cross join lateral (values('HOME',p.h),('DRAW',p.d),('AWAY',p.a)) q(sel,price)
 where cardinality(p_events) between 1 and 2 and p.event_id=any(p_events)
   and e.status='pre' and e.sport='futbol' and
     (e.ext_key like 'movi:%' or e.ext_key like 'pl:%' or e.ext_key like 'five:%' or e.ext_key='ol:'||p.provider_id)
   and (e.home,e.away,e.league)=(p.home,p.away,p.league)
   and e.start_ts between p.kickoff and p.kickoff+interval '4 minutes' and p.kickoff>now()
   and least(p.source_at,p.seen_at)>now()-interval '75 minutes'
$$;

notify pgrst,'reload schema';
