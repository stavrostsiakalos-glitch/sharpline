-- Get an immutable price path ending exactly at the selected observation.
-- Positive ids refer to moves, negative ids to stored signals. No identity joins between providers.
create function sharp.price_paths(p_ids bigint[]) returns jsonb
language sql stable security definer set search_path='' as $$
with keys as materialized (
 select distinct k from unnest(p_ids[1:48]) k where k between -9007199254740991 and 9007199254740991
), picks as materialized (
 select k.k, m.event_id, m.stage,m.book,m.period,m.mtype,m.selection,m.line_to as line,m.ts,
   m.odds_to as price,m.odds_from prior,m.baseline_at prior_at,null::numeric as initial_price,null::timestamptz as initial_at
 from keys k join sharp.line_moves m on m.id=k.k
 where k.k>0 and m.stage in ('pre','live') and m.stage=m.baseline_stage and m.line_from is not distinct from m.line_to
   and m.odds_from>m.odds_to and m.odds_to>1
 union all
 select k.k,s.event_id,s.stage,s.book,s.period,s.mtype,s.selection,s.line,s.ts,s.odds_to,
   null::numeric,null::timestamptz,
   case when s.baseline_kind='opening' then s.odds_from end,
   case when s.baseline_kind='opening' then s.baseline_at end
 from keys k join sharp.signals s on s.id=-k.k
 where k.k<0 and s.stage in ('pre','live') and s.odds_from>s.odds_to and s.odds_to>1
), paths as (
 select p.*,f.first_at,f.first_price,coalesce(p.prior,last_step.odds_from) previous,
    coalesce(p.prior_at,last_step.baseline_at) previous_at
 from picks p
 -- Exclude a reused event identifier if the teams or sport have changed.
 left join lateral (
  select max(h.ts) as since from sharp.board_fixture_history h
  where h.event_id=p.event_id and h.ts<=p.ts and (h.sport,h.home,h.away) is distinct from
   (select row(hh.sport,hh.home,hh.away) from sharp.board_fixture_history hh where hh.event_id=p.event_id and hh.ts<=p.ts order by hh.ts desc,hh.id desc limit 1)
 ) revision on true
 left join lateral (
   select first_at,first_price from (
    (select t.ts first_at,t.odds first_price from sharp.ticks t
     where (t.event_id,t.book,t.period,t.mtype,t.selection)=(p.event_id,p.book,p.period,p.mtype,p.selection)
     and t.stage=p.stage and t.line is not distinct from p.line and t.odds>1
     and t.ts<p.ts and t.ts>coalesce(revision.since,'-infinity')
     order by t.ts,t.id limit 1)
    union all
    (select coalesce(m.baseline_at,m.ts) first_at,m.odds_from first_price from sharp.line_moves m
     where (m.event_id,m.period,m.mtype,m.selection)=(p.event_id,p.period,p.mtype,p.selection)
     and m.book=p.book and m.stage=p.stage and m.baseline_stage=p.stage and m.line_from is not distinct from p.line
     and m.odds_from>1 and coalesce(m.source_at,m.ts)<=p.ts and m.ts<=p.ts
     and coalesce(m.baseline_at,m.ts)>coalesce(revision.since,'-infinity')
     order by coalesce(m.source_at,m.ts),m.id limit 1)
    union all
    select p.initial_at,p.initial_price where p.initial_price>1
   ) x where x.first_at>coalesce(revision.since,'-infinity') and x.first_at<p.ts
   order by first_at limit 1
 ) f on true
 left join lateral (
   select m.odds_from,m.baseline_at from sharp.line_moves m
   where p.k<0 and m.event_id=p.event_id and m.ts=p.ts and m.odds_to=p.price
    and (m.book,m.stage,m.baseline_stage,m.period,m.mtype,m.selection)=(p.book,p.stage,p.stage,p.period,p.mtype,p.selection)
    and m.line_from is not distinct from p.line and m.line_to is not distinct from p.line
    and m.odds_from>1 and m.odds_from<>p.price order by m.id desc limit 1
 ) last_step on true
)
select coalesce(jsonb_object_agg(k::text,jsonb_build_object('event',event_id,'stage',stage,'book',book,
 'period',period,'market',mtype,'side',selection,'line',line,'end',price,
 'first',first_price,'firstAt',first_at,'previous',previous,'previousAt',previous_at)),'{}'::jsonb) from paths where first_price>1
$$;
revoke all on function sharp.price_paths(bigint[]) from public,anon,authenticated;
grant execute on function sharp.price_paths(bigint[]) to anon,authenticated;
notify pgrst,'reload schema';
