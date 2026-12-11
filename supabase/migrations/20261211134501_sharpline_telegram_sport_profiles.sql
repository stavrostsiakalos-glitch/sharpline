-- Defaults are evaluated for every observed sport, including newly ingested sports.
create function sharp.telegram_profile_default(p_sport text) returns jsonb
language sql immutable strict set search_path='' as $$
  select jsonb_build_object('sport',p_sport,'min_books',2,'multi_pct',10,
    'single_pre_pct',case p_sport when 'table_tennis' then 10 else 15 end,
    'single_live_pct',case p_sport when 'table_tennis' then 10 else 20 end,
    'odds_min',1.60,'odds_max',3.00)
$$;
create table sharp.telegram_profile_overrides (
  sport text primary key, settings jsonb not null, update_id bigint not null check(update_id>=0),
  changed_at timestamptz not null default now(), check(jsonb_typeof(settings)='object')
);
alter table sharp.telegram_profile_overrides enable row level security;
revoke all on sharp.telegram_profile_overrides from public,anon,authenticated,service_role;
revoke all on function sharp.telegram_profile_default(text) from public,anon,authenticated;
grant execute on function sharp.telegram_profile_default(text) to service_role;

-- The price worker evaluates a profile only for sports that survived its recent-move scan.
create function sharp.telegram_effective_profile(p_sport text) returns jsonb
language sql stable security definer set search_path='' as $$
  select sharp.telegram_profile_default(p_sport)||coalesce(
    (select o.settings from sharp.telegram_profile_overrides o where o.sport=p_sport),'{}'::jsonb)
$$;
revoke all on function sharp.telegram_effective_profile(text) from public,anon,authenticated;
grant execute on function sharp.telegram_effective_profile(text) to service_role;

create function sharp.telegram_profiles(p_chat bigint) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when exists(select 1 from sharp.telegram_runtime where singleton and owner_chat=p_chat) then
    (select jsonb_agg(sharp.telegram_effective_profile(s.sport) order by s.sport) from
      (select distinct e.sport from sharp.events e where e.sport is not null
       union values ('futbol'),('basket'),('tennis'),('table_tennis')
       union select o.sport from sharp.telegram_profile_overrides o) s) end
$$;

create function sharp.telegram_set_profile(p_chat bigint,p_sport text,p_patch jsonb,p_update_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  prior sharp.telegram_profile_overrides%rowtype;
  config jsonb;
  kv record;
begin
  perform 1 from sharp.telegram_runtime where singleton and owner_chat=p_chat for update;
  if not found then return null; end if;
  if p_sport is null or (p_sport not in ('futbol','basket','tennis','table_tennis')
    and not exists(select 1 from sharp.events e where e.sport=p_sport)
    and not exists(select 1 from sharp.telegram_profile_overrides o where o.sport=p_sport)) then
    raise exception 'Unknown sport' using errcode='22023';
  end if;
  if p_update_id is null or p_update_id<0 or jsonb_typeof(p_patch) is distinct from 'object' or p_patch='{}'::jsonb then
    raise exception 'Invalid profile command' using errcode='22023';
  end if;
  select * into prior from sharp.telegram_profile_overrides where sport=p_sport;
  if found and prior.changed_at>now()-interval '7 days' and prior.update_id>=p_update_id then
    return sharp.telegram_effective_profile(p_sport);
  end if;
  if p_patch='{"reset":true}'::jsonb then
    config:=sharp.telegram_profile_default(p_sport);
  else
    for kv in select * from jsonb_each(p_patch) loop
      if kv.key in ('single_pre_pct','single_live_pct') and kv.value='null'::jsonb then continue; end if;
      if kv.key not in ('min_books','multi_pct','single_pre_pct','single_live_pct','odds_min','odds_max')
        or jsonb_typeof(kv.value)<>'number' then raise exception 'Invalid profile field' using errcode='22023'; end if;
      if (kv.key='min_books' and (kv.value::numeric) not in (2,3))
        or (kv.key in ('multi_pct','single_pre_pct','single_live_pct') and kv.value::numeric not between 1 and 90)
        or (kv.key in ('odds_min','odds_max') and (kv.value::numeric<=1 or kv.value::numeric>100)) then
        raise exception 'Value outside profile limits' using errcode='22023';
      end if;
    end loop;
    config:=sharp.telegram_effective_profile(p_sport)||p_patch;
    if (config->>'odds_min')::numeric>(config->>'odds_max')::numeric then
      raise exception 'Minimum odds exceed maximum odds' using errcode='22023';
    end if;
  end if;
  insert into sharp.telegram_profile_overrides(sport,settings,update_id,changed_at)
    values(p_sport,config-'sport',p_update_id,now())
    on conflict(sport) do update set settings=excluded.settings,update_id=excluded.update_id,changed_at=excluded.changed_at;
  return config;
end; $$;
revoke all on function sharp.telegram_profiles(bigint),sharp.telegram_set_profile(bigint,text,jsonb,bigint) from public,anon,authenticated;
grant execute on function sharp.telegram_profiles(bigint),sharp.telegram_set_profile(bigint,text,jsonb,bigint) to service_role;

create function sharp.telegram_sport_candidates(p_sport text,p_now timestamptz default now())
returns table(payload jsonb)
language sql stable security invoker set search_path='' as $$
with pairs as materialized (
  select is_id,xbet_id from sharp.v_match
), moves as materialized (
  select m.id,m.event_id,coalesce(p.is_id,m.event_id) as fixture,m.book,e.sport,e.start_ts,
    case m.book when 'BET365_MOVI' then 'BET365' else m.book end as family,
    m.stage,m.period,m.mtype,m.selection,m.line_to as raw_line,
    case when e.ext_key like 'is:%' and m.book not in ('BET365_MOVI','1XBET')
      and m.mtype='HDP' and m.selection='AWAY' then -m.line_to else m.line_to end as line,
    m.odds_from,m.odds_to,coalesce(m.source_at,m.ts) as moved,m.ts as captured,m.baseline_at,m.quote_at,
    100*(m.odds_from-m.odds_to)/nullif(m.odds_from,0) as drop_pct,
    m.score_home,m.score_away,m.score_as_of
  from sharp.line_moves m join sharp.events e on e.id=m.event_id
  left join pairs p on p.xbet_id=m.event_id
  where m.ts between p_now-interval '30 minutes' and p_now
    and (p_sport is null or e.sport=p_sport)
    and m.stage in ('live','pre') and m.stage=m.baseline_stage and e.status=m.stage
    and (m.stage='live' or e.start_ts>p_now)
    and coalesce(m.source_at,m.ts) between
      p_now-(case when m.stage='live' then interval '3 minutes' else interval '30 minutes' end) and p_now
    and m.baseline_at between coalesce(m.source_at,m.ts)-
      (case when m.stage='live' then interval '3 minutes' else interval '15 minutes' end)
      and coalesce(m.source_at,m.ts) and m.baseline_at<coalesce(m.source_at,m.ts)
    and m.mtype in ('1X2','HDP','TOT') and m.period in ('FT','1H','B365_GAME')
    and ((m.mtype='1X2' and m.line_to is null and m.selection in ('HOME','AWAY','DRAW')) or
      (m.mtype='HDP' and m.line_to is not null and m.selection in ('HOME','AWAY')) or
      (m.mtype='TOT' and m.line_to is not null and m.selection in ('OVER','UNDER')))
    and m.line_from is not distinct from m.line_to
    and m.odds_from>1 and m.odds_to>1 and m.odds_to<=m.odds_from*0.99
), profiles as materialized (
  select p.* from (select distinct sport from moves) s
  cross join lateral jsonb_to_record(sharp.telegram_effective_profile(s.sport))
    p(sport text,min_books numeric,multi_pct numeric,single_pre_pct numeric,single_live_pct numeric,odds_min numeric,odds_max numeric)
), current_moves as (
  select m.*,p.min_books,p.multi_pct,
    case when m.stage='live' then p.single_live_pct else p.single_pre_pct end as single_pct,
    p.odds_min,p.odds_max,coalesce(l.source_at,l.seen_at) as checked,
    coalesce(l.source_at,l.seen_at)>=m.captured+interval '60 seconds'
      or (m.sport='table_tennis' and m.book='BET365_MOVI' and m.quote_at=l.quote_at and l.odds=m.odds_to
        and l.source_at>=m.quote_at+interval '60 seconds') as held,
    coalesce(m.stage='live' and m.score_home is not null and m.score_away is not null
      and (m.score_home,m.score_away)=(e.score_home,e.score_away)
      and m.score_as_of between m.moved-interval '2 minutes' and m.moved
      and e.score_as_of between greatest(m.moved,p_now-interval '2 minutes') and p_now
      and (m.score_as_of<=m.baseline_at or exists(select 1 from sharp.line_moves prev
        where prev.event_id=m.event_id and prev.stage='live'
          and prev.ts between m.baseline_at-interval '3 minutes' and m.captured
          and prev.score_as_of between m.baseline_at-interval '2 minutes' and m.baseline_at
          and (prev.score_home,prev.score_away)=(m.score_home,m.score_away))),false) as score_ok,
    (m.sport='table_tennis' and m.period='FT' and m.mtype='1X2' and m.selection in ('HOME','AWAY')
      and m.quote_at between greatest(e.start_ts,p_now-interval '90 seconds') and p_now
      and e.start_ts<=m.baseline_at and m.baseline_at<m.quote_at
      and (m.score_home is null or e.score_home is null or m.score_home=e.score_home)
      and (m.score_away is null or e.score_away is null or m.score_away=e.score_away)
) as observed_tt
  from moves m join profiles p using(sport) join sharp.latest l on
    (l.event_id,l.book,l.period,l.mtype,l.selection,l.stage)=(m.event_id,m.book,m.period,m.mtype,m.selection,m.stage)
    and l.line is not distinct from m.raw_line
  join sharp.events e on e.id=m.event_id
  where l.seen_at is not null and l.odds>1 and l.odds<=m.odds_to
    and m.drop_pct>=least(p.multi_pct,case when m.stage='live' then p.single_live_pct else p.single_pre_pct end)
    and coalesce(l.source_at,l.seen_at) between greatest(m.moved,p_now-
      case when m.stage='live' or m.book='1XBET' then interval '90 seconds'
        when m.book='BET365_MOVI' then interval '10 minutes' else interval '3 minutes' end) and p_now
    and (m.stage='pre' or not exists(select 1 from sharp.line_moves prev
      where prev.event_id=m.event_id and prev.stage='live' and prev.ts between m.baseline_at-interval '3 minutes' and p_now
        and prev.score_as_of between m.baseline_at and p_now
        and (prev.score_home<>e.score_home or prev.score_away<>e.score_away
          or prev.score_home<>m.score_home or prev.score_away<>m.score_away)))
    and not exists(select 1 from sharp.line_moves n
      where (n.event_id,n.period,n.mtype,n.selection,n.book)=(m.event_id,m.period,m.mtype,m.selection,m.book)
        and (n.ts,n.id)>(m.captured,m.id) and n.ts<=p_now
        and (n.stage is distinct from m.stage or n.line_from is distinct from m.raw_line
          or n.line_to is distinct from m.raw_line or n.odds_to>m.odds_to))
    and not exists(select 1 from sharp.market_availability a
      where (a.event_id,a.stage,a.book,a.period,a.mtype)=(m.event_id,m.stage,m.book,m.period,m.mtype)
        and a.line is not distinct from m.raw_line and a.availability='suspended')
    and not exists(select 1 from sharp.market_incidents i
      where (i.event_id,i.stage,i.book,i.period,i.mtype)=(m.event_id,m.stage,m.book,m.period,m.mtype)
        and i.line is not distinct from m.raw_line and i.ts between m.baseline_at and p_now)
), qualified as materialized (
  select c.*,jsonb_build_object('book',book,'odds_from',odds_from,'odds_to',odds_to,
    'drop_pct',round(drop_pct,2),'moved_at',moved,'quote_at',quote_at,'checked_at',checked,'captured_at',captured) as evidence
  from current_moves c where stage='pre' or score_ok or observed_tt
), anchors as (
  select distinct fixture,sport,stage,period,mtype,selection,line,moved,min_books,odds_min,odds_max
  from qualified where drop_pct>=multi_pct
), clusters as (
  select a.fixture,a.sport,a.stage,a.period,a.mtype,a.selection,a.line,a.moved,a.odds_min,a.odds_max,
    w.books,w.min_observed,w.best_drop_price,w.evidence,w.score_ok,null::text as single_family,
    null::timestamptz as held_at,case when w.books>=3 then 'three_plus' else 'two' end as tier
  from anchors a cross join lateral (
    select count(*) as books,min(b.moved) as min_observed,max(b.odds_to) as best_drop_price,
      bool_and(b.score_ok) as score_ok,jsonb_agg(b.evidence order by b.drop_pct desc,b.family) as evidence
    from (
      select distinct on (q.family) q.family,q.odds_to,q.drop_pct,q.moved,q.evidence,q.score_ok
      from qualified q where (q.fixture,q.stage,q.period,q.mtype,q.selection)=(a.fixture,a.stage,a.period,a.mtype,a.selection)
        and q.line is not distinct from a.line and q.moved between a.moved-interval '3 minutes' and a.moved
        and q.drop_pct>=q.multi_pct
      order by q.family,q.drop_pct desc,q.moved desc,q.id desc
    ) b
  ) w where w.books>=a.min_books
  union all
  select fixture,sport,stage,period,mtype,selection,line,moved,odds_min,odds_max,
    1,moved,odds_to,jsonb_build_array(evidence),score_ok,family,case when held then checked end,'single'
  from qualified where drop_pct>=single_pct and (held or sport='table_tennis')
), options as (
  select c.*,f.home,f.away,f.league,f.start_ts,f.score_home,f.score_away,f.clock,
    dest.book as target_book,dest.odds as target_odds,dest.checked as target_seen_at,
    (c.score_ok and f.score_home is not null and f.score_away is not null
      and f.score_as_of between greatest(c.moved,p_now-interval '2 minutes') and p_now
      and dest.score_ok) is true as score_verified,
    case when c.tier<>'single' then 'multi_book' when dest.family<>c.single_family and c.sport='table_tennis'
      then 'independent_quote' else 'held_quote' end as confirmation,
    case when c.tier='single' and (dest.family=c.single_family or c.sport<>'table_tennis') then c.held_at else dest.checked end as confirmation_at,
    jsonb_build_array(c.fixture,c.stage,c.period,c.mtype,c.selection,trim_scale(c.line))::text as contract_key
  from clusters c join sharp.events f on f.id=c.fixture and f.status=c.stage and f.sport=c.sport
  left join pairs p on p.is_id=f.id
  cross join lateral (
    select l.book,case l.book when 'BET365_MOVI' then 'BET365' else l.book end as family,
      l.odds,coalesce(l.source_at,l.seen_at) as checked,
      ((e.score_home,e.score_away)=(f.score_home,f.score_away)
        and e.score_as_of between greatest(c.moved,p_now-interval '2 minutes') and p_now) is true as score_ok
    from sharp.latest l join sharp.events e on e.id=l.event_id
    where l.event_id in (c.fixture,p.xbet_id) and e.status=c.stage and e.sport=c.sport and l.stage=c.stage
      and (l.period,l.mtype,l.selection)=(c.period,c.mtype,c.selection)
      and (case when e.ext_key like 'is:%' and l.book not in ('BET365_MOVI','1XBET')
        and l.mtype='HDP' and l.selection='AWAY' then -l.line else l.line end) is not distinct from c.line
      and l.odds between c.odds_min and c.odds_max and l.odds>=c.best_drop_price and l.seen_at is not null
      and coalesce(l.source_at,l.seen_at) between greatest(c.moved,p_now-
        case when c.stage='live' or l.book='1XBET' then interval '90 seconds'
          when l.book='BET365_MOVI' then interval '10 minutes' else interval '3 minutes' end) and p_now
      and (c.stage='pre' or ((e.score_home is null or f.score_home is null or e.score_home=f.score_home)
        and (e.score_away is null or f.score_away is null or e.score_away=f.score_away)))
      and not exists(select 1 from sharp.market_availability av where
        (av.event_id,av.stage,av.book,av.period,av.mtype)=(l.event_id,l.stage,l.book,l.period,l.mtype)
          and av.line is not distinct from l.line and av.availability='suspended')
      and not exists(select 1 from sharp.market_incidents i where
        (i.event_id,i.stage,i.book,i.period,i.mtype)=(l.event_id,l.stage,l.book,l.period,l.mtype)
          and i.line is not distinct from l.line and i.ts between c.min_observed and p_now)
  ) dest
  where (c.stage='live' or f.start_ts>p_now)
    and (c.tier<>'single' or c.held_at is not null or (c.sport='table_tennis' and dest.family<>c.single_family))
    and (c.stage='pre' or (
      ((f.score_home is not null and f.score_away is not null and dest.score_ok
        and f.score_as_of between greatest(c.moved,p_now-interval '2 minutes') and p_now)
        or (c.sport='table_tennis' and c.period='FT' and c.mtype='1X2' and c.selection in ('HOME','AWAY')
          and c.moved between greatest(f.start_ts,p_now-interval '90 seconds') and p_now))
      and not exists(select 1 from qualified q where q.fixture=c.fixture and q.stage=c.stage
        and q.period=c.period and q.mtype=c.mtype and q.selection=c.selection and q.line is not distinct from c.line
        and q.moved between c.moved-interval '3 minutes' and c.moved
        and (q.score_home<>f.score_home or q.score_away<>f.score_away))))
), best as (
  select distinct on (fixture) * from options
  order by fixture,books desc,moved desc,(target_book in ('1XBET','BET365','BET365_MOVI')) desc,
    target_odds desc,(confirmation='independent_quote') desc,target_seen_at desc,target_book,contract_key,
    held_at desc nulls last,evidence::text
)
select jsonb_build_object('key',contract_key,'signal_id',contract_key||':'||extract(epoch from moved)::text,
  'event_id',fixture,'sport',sport,'league',league,'home',home,'away',away,'start_ts',start_ts,'stage',stage,
  'period',period,'mtype',mtype,'selection',selection,'line',line,'tier',tier,'books',books,'moved_at',moved,
  'evidence',evidence,'target_book',target_book,'target_odds',target_odds,'target_seen_at',target_seen_at,
  'score_verified',score_verified,'score_home',case when score_verified then score_home end,
  'score_away',case when score_verified then score_away end,'clock',case when score_verified then clock end,
  'confirmation',confirmation,'confirmation_at',confirmation_at,'odds_min',odds_min,'odds_max',odds_max)
from best order by books desc,moved desc,fixture limit 20
$$;
revoke all on function sharp.telegram_sport_candidates(text,timestamptz) from public,anon,authenticated;
grant execute on function sharp.telegram_sport_candidates(text,timestamptz) to service_role;

create or replace function sharp.telegram_alert_candidates(p_now timestamptz default now())
returns table(payload jsonb)
language sql stable security invoker set search_path='' as $$
  select c.payload from sharp.telegram_sport_candidates(null,p_now) c
$$;
