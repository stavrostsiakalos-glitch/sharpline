set local lock_timeout='2s';
-- Some prematch and in-play fixtures have distinct IDs. An alternate result
-- requires the provider's recorded fixture AND a unique exact kickoff, league,
-- sport, home and away match. Never infer the winner from a last live quote.
create or replace function sharp.stats_apply(payload jsonb)
returns void language sql set search_path='' as $$
 with results as materialized (
  select r->>'fixture_id' fid, case r->>'sport' when 'soccer' then 'futbol' when 'basketball' then 'basket' else r->>'sport' end sport,
   r->>'league' league,r->>'home' home,r->>'away' away,
   case when pg_input_is_valid(r->>'finished_at','timestamptz') then (r->>'finished_at')::timestamptz end ended,
   jsonb_build_object('score',r->>'final_score','periods',r->'periods','ot',r->'overtime')
     || case when r->>'sport'='mma' then jsonb_build_object('fight',r->'fight') else '{}'::jsonb end as final
  from jsonb_array_elements(case when jsonb_typeof(payload->'results')='array' then payload->'results' else '[]'::jsonb end) r
  where r->>'status'='finished' and nullif(btrim(r->>'final_score'),'') is not null
   and nullif(r->>'fixture_id','') is not null and r->>'sport'<>'cricket'
 ), matched as (
  select p.k,x.fid,x.final,true direct from results x
  join sharp.stats_picks p on p.provider=x.fid and p.sport=x.sport
    and x.ended between p.kickoff-interval '10 minutes' and p.kickoff+interval '36 hours'
    and (x.sport in ('futbol','basket','tennis','table_tennis') or
       (x.home,x.away,x.league)=(p.home,p.away,p.league))
  union all
  select p.k,x.fid,x.final,false from results x
  join sharp.movi_bindings b on (b.provider_id,b.sport,b.home,b.away)=(x.fid,x.sport,x.home,x.away)
  join sharp.events e on e.id=b.event_id and (e.sport,e.league,e.home,e.away)=(x.sport,x.league,x.home,x.away)
  join sharp.stats_picks p on (p.sport,p.league,p.home,p.away,p.kickoff)=(e.sport,e.league,e.home,e.away,e.start_ts)
  where p.result is null and p.board_signal_id is not null and p.provider is distinct from x.fid
    and p.kickoff>=now()-interval '10 days' and x.ended between p.kickoff and p.kickoff+interval '12 hours'
    and btrim(x.home)<>'' and btrim(x.away)<>'' and x.home<>x.away and btrim(x.league)<>''
 ), accepted as (
  select k,min(fid) fid,(array_agg(final))[1] as final from matched group by k
  having count(distinct fid)=1 and count(distinct final)=1
 )
 update sharp.stats_picks p set result=a.final,provider=a.fid from accepted a
 where p.k=a.k and (p.result is distinct from a.final or p.provider is distinct from a.fid);
$$;
revoke all on function sharp.stats_apply(jsonb) from public,anon,authenticated;
