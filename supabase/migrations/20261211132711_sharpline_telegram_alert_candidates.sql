-- A current-price screen for the private Telegram worker, independent of browser state.
create function sharp.telegram_alert_candidates(p_now timestamptz default now())
returns table(payload jsonb)
language sql stable security invoker set search_path = '' as $$
with pairs as materialized (
  select is_id,xbet_id from sharp.v_match
), moves as materialized (
  select m.id, m.event_id, coalesce(p.is_id,m.event_id) as fixture, m.book,
    case m.book when 'BET365_MOVI' then 'BET365' else m.book end as family,
    m.stage,m.period,m.mtype,m.selection,m.line_to as raw_line,
    case when e.ext_key like 'is:%' and m.book not in ('BET365_MOVI','1XBET')
      and m.mtype='HDP' and m.selection='AWAY' then -m.line_to else m.line_to end as line,
    m.odds_from,m.odds_to,coalesce(m.source_at,m.ts) as moved,m.ts as captured,m.baseline_at,
    100*(m.odds_from-m.odds_to)/nullif(m.odds_from,0) as drop_pct,
    m.score_home,m.score_away,m.score_as_of
  from sharp.line_moves m join sharp.events e on e.id=m.event_id
  left join pairs p on p.xbet_id=m.event_id
  where m.ts between p_now-interval '30 minutes' and p_now
    and m.stage in ('live','pre') and m.stage=m.baseline_stage and e.status=m.stage
    and (m.stage='live' or e.start_ts>p_now)
    and coalesce(m.source_at,m.ts) between
      p_now-(case when m.stage='live' then interval '3 minutes' else interval '30 minutes' end) and p_now
    and m.baseline_at between coalesce(m.source_at,m.ts)-
      (case when m.stage='live' then interval '3 minutes' else interval '15 minutes' end)
      and coalesce(m.source_at,m.ts) and m.baseline_at < coalesce(m.source_at,m.ts)
    and m.mtype in ('1X2','HDP','TOT') and m.period in ('FT','1H','B365_GAME')
    and ((m.mtype='1X2' and m.line_to is null and m.selection in ('HOME','AWAY','DRAW')) or
      (m.mtype='HDP' and m.line_to is not null and m.selection in ('HOME','AWAY')) or
      (m.mtype='TOT' and m.line_to is not null and m.selection in ('OVER','UNDER')))
    and m.line_from is not distinct from m.line_to
    and m.odds_from>1 and m.odds_to>1 and m.odds_to<=m.odds_from*0.90
), qualified as materialized (
  select m.*,coalesce(l.source_at,l.seen_at) as checked
  from moves m join sharp.latest l on
    (l.event_id,l.book,l.period,l.mtype,l.selection,l.stage)=(m.event_id,m.book,m.period,m.mtype,m.selection,m.stage)
    and l.line is not distinct from m.raw_line
  join sharp.events e on e.id=m.event_id
  where l.seen_at is not null and l.odds>1 and l.odds<=m.odds_to
    and coalesce(l.source_at,l.seen_at) between greatest(m.moved,p_now-
      case when m.stage='live' or m.book='1XBET' then interval '90 seconds'
        when m.book='BET365_MOVI' then interval '10 minutes' else interval '3 minutes' end) and p_now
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
    and (m.stage='pre' or (
      m.score_home is not null and m.score_away is not null
      and (m.score_home,m.score_away)=(e.score_home,e.score_away)
      and m.score_as_of between m.moved-interval '2 minutes' and m.moved
      and e.score_as_of between greatest(m.moved,p_now-interval '2 minutes') and p_now
      -- A goal can itself explain the move. Require the same score on
      -- both sides of the price change before reporting a live signal.
      and (m.score_as_of<=m.baseline_at or exists(select 1 from sharp.line_moves prev
        where prev.event_id=m.event_id and prev.stage='live'
          and prev.ts between m.baseline_at-interval '3 minutes' and m.captured
          and prev.score_as_of between m.baseline_at-interval '2 minutes' and m.baseline_at
          and (prev.score_home,prev.score_away)=(m.score_home,m.score_away)))
    ))
), anchors as (
  select distinct fixture,stage,period,mtype,selection,line,moved from qualified
), clusters as (
  select a.*,w.books,w.min_observed,w.best_drop_price,w.evidence,
    case when w.books>=3 then 'three_plus' when w.books=2 then 'two' else 'single' end as tier
  from anchors a cross join lateral (
    select count(*) as books, min(b.moved) as min_observed, max(b.odds_to) as best_drop_price,
      bool_or(b.solo_held) as solo_held,
      jsonb_agg(jsonb_build_object('book',b.book,'odds_from',b.odds_from,'odds_to',b.odds_to,
        'drop_pct',round(b.drop_pct,2),'moved_at',b.moved) order by b.drop_pct desc,b.family) as evidence
    from (
      select distinct on (q.family) q.book,q.family,q.odds_from,q.odds_to,q.drop_pct,q.moved,
        q.odds_to<=q.odds_from*0.85 and q.checked>=q.captured+interval '60 seconds' as solo_held
      from qualified q where (q.fixture,q.stage,q.period,q.mtype,q.selection)=(a.fixture,a.stage,a.period,a.mtype,a.selection)
        and q.line is not distinct from a.line and q.moved between a.moved-interval '3 minutes' and a.moved
      order by q.family,q.drop_pct desc,q.moved desc,q.id desc
    ) b
  ) w where w.books>=2 or (a.stage='pre' and w.solo_held)
), options as (
  select c.*,f.home,f.away,f.sport,f.league,f.start_ts,f.score_home,f.score_away,f.clock,
    dest.book as target_book,dest.odds as target_odds,dest.checked as target_seen_at,
    jsonb_build_array(c.fixture,c.stage,c.period,c.mtype,c.selection,trim_scale(c.line))::text as contract_key
  from clusters c join sharp.events f on f.id=c.fixture and f.status=c.stage
  left join pairs p on p.is_id=f.id
  cross join lateral (
    select distinct l.book,l.odds,coalesce(l.source_at,l.seen_at) as checked
    from sharp.latest l join sharp.events e on e.id=l.event_id
    where l.event_id in (c.fixture,p.xbet_id) and e.status=c.stage and l.stage=c.stage
      and (l.period,l.mtype,l.selection)=(c.period,c.mtype,c.selection)
      and (case when e.ext_key like 'is:%' and l.book not in ('BET365_MOVI','1XBET')
        and l.mtype='HDP' and l.selection='AWAY' then -l.line else l.line end) is not distinct from c.line
      and l.odds between 1.60 and 3.00 and l.odds>=c.best_drop_price and l.seen_at is not null
      and coalesce(l.source_at,l.seen_at) between greatest(c.moved,p_now-
        case when c.stage='live' or l.book='1XBET' then interval '90 seconds'
          when l.book='BET365_MOVI' then interval '10 minutes' else interval '3 minutes' end) and p_now
      and (c.stage='pre' or ((e.score_home,e.score_away)=(f.score_home,f.score_away)
        and e.score_as_of between greatest(c.moved,p_now-interval '2 minutes') and p_now))
      and not exists(select 1 from sharp.market_availability av where
        (av.event_id,av.stage,av.book,av.period,av.mtype)=(l.event_id,l.stage,l.book,l.period,l.mtype)
          and av.line is not distinct from l.line and av.availability='suspended')
      and not exists(select 1 from sharp.market_incidents i where
        (i.event_id,i.stage,i.book,i.period,i.mtype)=(l.event_id,l.stage,l.book,l.period,l.mtype)
          and i.line is not distinct from l.line and i.ts between c.min_observed and p_now)
  ) dest
  where (c.stage='live' or f.start_ts>p_now)
    and (c.stage='pre' or (f.score_home is not null and f.score_away is not null
      and f.score_as_of between greatest(c.moved,p_now-interval '2 minutes') and p_now
      and not exists(select 1 from qualified q where q.fixture=c.fixture and q.stage=c.stage
        and q.period=c.period and q.mtype=c.mtype and q.selection=c.selection and q.line is not distinct from c.line
        and q.moved between c.moved-interval '3 minutes' and c.moved
        and (q.score_home,q.score_away) is distinct from (f.score_home,f.score_away))))
), best as (
  -- One entry per fixture keeps alternative lines on the same match out of a digest.
  select distinct on (fixture) * from options
  order by fixture,books desc,moved desc,
    (target_book in ('1XBET','BET365','BET365_MOVI')) desc,target_odds desc,target_seen_at desc,
    target_book,contract_key
)
select jsonb_build_object('key',contract_key,'signal_id',contract_key||':'||extract(epoch from moved)::text,
  'event_id',fixture,'sport',sport,'league',league,'home',home,'away',away,'start_ts',start_ts,'stage',stage,
  'period',period,'mtype',mtype,'selection',selection,'line',line,'tier',tier,'books',books,'moved_at',moved,
  'evidence',evidence,'target_book',target_book,'target_odds',target_odds,'target_seen_at',target_seen_at,
  'score_home',case when stage='live' then score_home end,'score_away',case when stage='live' then score_away end,
  'clock',case when stage='live' then clock end)
from best order by books desc,moved desc,fixture limit 20
$$;
revoke all on function sharp.telegram_alert_candidates(timestamptz) from public,anon,authenticated;
grant execute on function sharp.telegram_alert_candidates(timestamptz) to service_role;
