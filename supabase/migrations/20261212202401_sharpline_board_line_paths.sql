-- Fetch immutable paths for visible lines only. Both the hot and packed tick
-- stores participate. A signal can never inherit a later change or another phase.
create function sharp.board_line_paths(p_ids bigint[]) returns jsonb
language sql stable security invoker set search_path='' as $fn$
with requested as materialized (
 select distinct k from unnest(p_ids[1:24]) k where k between 1 and 9007199254740991
), moves as materialized (
 select m.id,m.event_id,m.book,m.stage,m.period,m.mtype,m.selection,m.line_from,m.line_to,m.ts,
        h.ext_key,h.sport,h.home,h.away
 from requested r cross join lateral sharp.historical_move(r.k) m
 join sharp.board_fixture_history h on h.id=coalesce(m.archive_fixture_id,-m.event_id) and h.event_id=m.event_id
 where m.stage in ('pre','live') and m.stage=m.baseline_stage and m.line_from<>m.line_to
  and m.mtype in ('HDP','TOT') and m.odds_from>1 and m.odds_to>1
), paths as (
 select m.*,p.points from moves m
 left join lateral (
  select max(prev.ts) since from sharp.board_fixture_history prev where prev.event_id=m.event_id and prev.ts<=m.ts
   and (prev.sport,prev.home,prev.away) is distinct from (m.sport,m.home,m.away)
 ) boundary on true
 left join lateral (
   select jsonb_agg(q.line order by q.ts,q.id) points from (
    select t.id,t.ts,t.line,lag(t.line) over(order by t.ts,t.id) prior from sharp.ticks t
    where t.event_id=m.event_id and t.stage=m.stage and t.period=m.period and t.book=m.book
     and t.mtype=m.mtype and t.selection=m.selection and t.line is not null and t.odds>1
     and t.ts>coalesce(boundary.since,'-infinity') and t.ts<m.ts
   ) q where q.line is distinct from q.prior
 ) p on true
)
select coalesce(jsonb_object_agg(id::text,jsonb_build_object('event',event_id,'stage',stage,'period',period,
 'book',book,'market',mtype,'side',selection,'source',ext_key,'previous',line_from,'end',line_to,
 'history',coalesce(points,'[]'::jsonb))),'{}'::jsonb) from paths
$fn$;
revoke all on function sharp.board_line_paths(bigint[]) from public;
grant execute on function sharp.board_line_paths(bigint[]) to anon,authenticated,service_role;
notify pgrst,'reload schema';
