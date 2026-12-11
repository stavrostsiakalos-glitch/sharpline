-- Telegram uses the time a score change was actually observed, including VAR
-- corrections. This is separate from the provider's scoreboard timestamp.
create table sharp.telegram_football_score_changes (
  event_id bigint primary key references sharp.events(id) on delete cascade,
  score_as_of timestamptz not null,
  observed_at timestamptz not null
);
alter table sharp.telegram_football_score_changes enable row level security;
revoke all on sharp.telegram_football_score_changes from public,anon,authenticated,service_role;
grant select on sharp.telegram_football_score_changes to service_role;

create function sharp.record_telegram_football_score_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp();
begin
  -- A delayed but genuinely newer reading can still reveal a score change.
  -- Start the quiet period at receipt. Never use a future-dated observation.
  if new.score_as_of<=stamp and isfinite(new.score_as_of) and isfinite(old.score_as_of) then
    insert into sharp.telegram_football_score_changes(event_id,score_as_of,observed_at)
      values(new.id,new.score_as_of,stamp)
      on conflict(event_id) do update set score_as_of=excluded.score_as_of,observed_at=excluded.observed_at
      where sharp.telegram_football_score_changes.score_as_of<excluded.score_as_of;
  end if;
  return null;
end; $$;
revoke all on function sharp.record_telegram_football_score_change() from public,anon,authenticated,service_role;
create trigger telegram_track_football_score_change after update of score_home,score_away on sharp.events
for each row when (
  new.sport in ('futbol','football','soccer') and left(new.ext_key,7)='is:evt_'
  and old.status='live' and new.status='live' and new.score_as_of>old.score_as_of
  and old.score_home>=0 and old.score_away>=0 and new.score_home>=0 and new.score_away>=0
  and (old.score_home,old.score_away) is distinct from (new.score_home,new.score_away))
execute function sharp.record_telegram_football_score_change();

create or replace function sharp.telegram_sport_candidates(p_sport text,p_now timestamptz default now())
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
    case when m.stage='live' then p.single_live_pct
      when m.sport in ('futbol','football','soccer') and m.start_ts>p_now+interval '24 hours'
        and p.single_pre_pct is not null then greatest(15,p.single_pre_pct)
      else p.single_pre_pct end as single_pct,
    p.odds_min,p.odds_max,coalesce(l.source_at,l.seen_at) as checked,l.odds as current_odds,
    (m.odds_to<1.60 and m.odds_to<=m.odds_from*0.80) as large_drop,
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
    and (m.stage<>'live' or m.sport not in ('futbol','football','soccer') or exists(
      -- Score provenance is explicit: only InferSports /state writes a timed
      -- scoreboard on is:evt_ fixtures. A Movi fixture poll alone is insufficient.
      select 1 from sharp.events trusted left join pairs peer on peer.is_id=trusted.id
      where trusted.id=m.fixture and left(trusted.ext_key,7)='is:evt_' and trusted.status='live'
        and trusted.score_home>=0 and trusted.score_away>=0
        and (trusted.score_home,trusted.score_away)=(m.score_home,m.score_away)
        and trusted.score_as_of between greatest(m.moved+interval '30 seconds',p_now-interval '2 minutes') and p_now
        and (m.event_id=trusted.id or exists(select 1 from sharp.line_moves prior
          where prior.event_id=trusted.id and prior.stage='live'
            and prior.ts between m.baseline_at-interval '3 minutes' and p_now
            and prior.score_as_of between m.moved-interval '2 minutes' and m.baseline_at
            and (prior.score_home,prior.score_away)=(m.score_home,m.score_away)))
        and not exists(select 1 from sharp.telegram_football_score_changes sc
          where sc.event_id=trusted.id and sc.observed_at between m.baseline_at-interval '90 seconds' and p_now)
        and not exists(select 1 from sharp.events sibling
          where sibling.id=peer.xbet_id and sibling.status='live'
            and sibling.score_as_of between p_now-interval '2 minutes' and p_now
            and (sibling.score_home<>trusted.score_home or sibling.score_away<>trusted.score_away))
        -- Availability is grouped by raw contract, not side. Canonicalize
        -- the away handicap line using the price collector's same convention.
        and not exists(select 1 from sharp.market_availability av
          where av.event_id in (trusted.id,peer.xbet_id) and av.stage='live' and av.period=m.period
            and av.mtype=m.mtype and av.availability='suspended'
            and av.observed_at between m.baseline_at-interval '90 seconds' and p_now
            and (case when av.event_id=trusted.id and av.book not in ('BET365_MOVI','1XBET')
              and m.mtype='HDP' and m.selection='AWAY' then -av.line else av.line end) is not distinct from m.line)
        and not exists(select 1 from sharp.market_incidents i
          where i.event_id in (trusted.id,peer.xbet_id) and i.stage='live' and i.period=m.period and i.mtype=m.mtype
            and i.ts between m.baseline_at-interval '90 seconds' and p_now
            and (case when i.event_id=trusted.id and i.book not in ('BET365_MOVI','1XBET')
              and m.mtype='HDP' and m.selection='AWAY' then -i.line else i.line end) is not distinct from m.line)
    ))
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
    w.books,w.min_observed,w.best_drop_price,w.large_drop_at,w.large_current,w.evidence,w.score_ok,null::text as single_family,
    null::timestamptz as held_at,case when w.books>=3 then 'three_plus' else 'two' end as tier
  from anchors a cross join lateral (
    select count(*) as books,min(b.moved) as min_observed,max(b.odds_to) as best_drop_price,
      max(b.moved) filter(where b.large_drop) as large_drop_at,
      max(b.current_odds) filter(where b.large_drop) as large_current,
      bool_and(b.score_ok) as score_ok,jsonb_agg(b.evidence order by b.drop_pct desc,b.family) as evidence
    from (
      select distinct on (q.family) q.family,q.odds_to,q.drop_pct,q.moved,q.evidence,q.score_ok,q.large_drop,q.current_odds
      from qualified q where (q.fixture,q.stage,q.period,q.mtype,q.selection)=(a.fixture,a.stage,a.period,a.mtype,a.selection)
        and q.line is not distinct from a.line and q.moved between a.moved-interval '3 minutes' and a.moved
        and q.drop_pct>=q.multi_pct
      order by q.family,q.drop_pct desc,q.moved desc,q.id desc
    ) b
  ) w where w.books>=a.min_books
  union all
  select fixture,sport,stage,period,mtype,selection,line,moved,odds_min,odds_max,
    1,moved,odds_to,case when large_drop then moved end,case when large_drop then current_odds end,
    jsonb_build_array(evidence),score_ok,family,case when held then checked end,'single'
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
      and l.odds>1 and l.odds<=c.odds_max and l.seen_at is not null
      and (l.odds>=c.odds_min or (l.odds<1.60 and c.large_drop_at is not null))
      -- An actual follow-through on the exact contract can update the target.
      -- A sole unheld TT move still needs an independent quote >= its original drop price.
      and (l.odds>=c.best_drop_price or (c.large_drop_at is not null and l.odds>=c.large_current
        and (c.tier<>'single' or c.held_at is not null)))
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
), recent_deliveries as materialized (
  select d.signal_id,d.contract_key,d.state,d.attempted_at,d.movement_at,d.large_drop_at
  from sharp.telegram_deliveries d where d.attempted_at between p_now-interval '60 minutes' and p_now
), ranked as (
  -- Reserve still makes the authoritative decision under the owner lock. Rank
  -- sendable contracts first so a different market on this fixture can surface.
  select o.*,not exists(select 1 from recent_deliveries d where d.contract_key=o.contract_key
    and ((d.signal_id=o.contract_key||':'||extract(epoch from o.moved)::text
        and (d.state<>'rejected' or d.attempted_at>=p_now-interval '60 seconds'))
      or (d.state<>'rejected' and d.attempted_at>p_now-interval '60 minutes'
        and (o.large_drop_at is null or d.large_drop_at is not null or d.state<>'sent'
          or o.large_drop_at<=coalesce(d.movement_at,d.attempted_at))))) as deliverable
  from options o
), best as (
  select distinct on (fixture) * from ranked
  order by fixture,deliverable desc,(large_drop_at is not null) desc,books desc,moved desc,
    case when large_drop_at is not null then target_odds end desc nulls last,
    (target_book in ('1XBET','BET365','BET365_MOVI')) desc,
    target_odds desc,(confirmation='independent_quote') desc,target_seen_at desc,target_book,contract_key,
    held_at desc nulls last,evidence::text
)
select jsonb_build_object('key',contract_key,'signal_id',contract_key||':'||extract(epoch from moved)::text,
  'event_id',fixture,'sport',sport,'league',league,'home',home,'away',away,'start_ts',start_ts,'stage',stage,
  'period',period,'mtype',mtype,'selection',selection,'line',line,'tier',tier,'books',books,'moved_at',moved,
  'large_drop_below_160',large_drop_at is not null,'large_drop_at',large_drop_at,
  'evidence',evidence,'target_book',target_book,'target_odds',target_odds,'target_seen_at',target_seen_at,
  'score_verified',score_verified,'score_home',case when score_verified then score_home end,
  'score_away',case when score_verified then score_away end,'clock',case when score_verified then clock end,
  'confirmation',confirmation,'confirmation_at',confirmation_at,'odds_min',odds_min,'odds_max',odds_max)
from best order by deliverable desc,books desc,moved desc,fixture limit 20
$$;
