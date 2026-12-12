-- Avoid repeated normalisation and a quadratic comparison by division.
-- The exact-name branch owns all exact matches, including Saudi fixtures.
-- Both branches still participate in the same one-to-one ambiguity check.
set local lock_timeout='1250ms';
create or replace view sharp.v_match with (security_invoker=true) as
with labels as materialized (
  select e.id,e.ext_key like 'is:%' as asian,e.sport,e.league,e.start_ts,p.side,p.name,
    sharp.norm(regexp_replace(lower(public.unaccent(coalesce(p.name,''))),
      '\m(?:under|sub|u)[[:space:]-]*(?:1[0-9]|2[0-5])\M|\m(?:women|womens|ladies|female|frauen|damen|reserve|reserves|res)\M|\([[:space:]]*w[[:space:]]*\)',
      ' ','g')) as team_key,
    lower(public.unaccent(coalesce(p.name,''))) as team_label,
    lower(public.unaccent(coalesce(e.league,''))) as league_label
  from sharp.events e
  cross join lateral (values (1,e.home),(2,e.away)) as p(side,name)
  where (e.ext_key like 'is:%' or e.ext_key like '1xbet:%') and e.start_ts is not null
), qualifiers as materialized (
  select l.*,
    substring(team_label from '(?:under|sub|u)[[:space:]-]*(1[0-9]|2[0-5])(?![0-9])') as team_age,
    substring(league_label from '(?:under|sub|u)[[:space:]-]*(1[0-9]|2[0-5])(?![0-9])') as league_age,
    (concat_ws(' ',team_label,league_label) ~ '\m(w|women|womens|female|ladies|frauen|damen|feminin[[:alpha:]]*|femenin[[:alpha:]]*)\M'
      or league_label in ('argw','ausalw','brazilw','engwsl','fraw','gerw','mexicow','scow','spawpd','wnba')) as women,
    concat_ws(' ',team_label,league_label) ~ '\m(youth|junior|juniors|primavera|academy)\M' as youth,
    case
      when team_label ~ '\m(iii|c)[[:space:]]*$' then 'third'
      when team_label ~ '\m(ii|b)[[:space:]]*$' then 'second'
      when concat_ws(' ',team_label,league_label) ~ '\m(res|reserve|reserves|jong)\M' then 'reserve'
      else '' end as reserve
  from labels l
), identities as materialized (
  select id,asian,sport,league,start_ts,array_agg(team_key order by side) as names,
    array_agg(jsonb_build_array(women,coalesce(team_age,league_age,case when youth then 'youth' else '' end),reserve)
      order by side) as divisions,
    array_agg(case team_key
      when 'al qadisiya al khubar' then 'al qadsiah'
      when 'al qadisiyah' then 'al qadsiah'
      when 'al fateh al ahsa' then 'al fateh'
      else team_key end order by side) as saudi_names
  from qualifiers
  group by id,asian,sport,league,start_ts
  having bool_and(team_key<>'' and (team_age is null or league_age is null or team_age=league_age))
    and count(distinct team_key)=2
), candidates as (
  select i.id as is_id,x.id as xbet_id
  from identities i join identities x on i.asian and not x.asian and i.sport=x.sport
    and x.start_ts between i.start_ts-interval '10 minutes' and i.start_ts+interval '10 minutes'
    and i.divisions=x.divisions
    and i.names=x.names
  union all
  select i.id as is_id,x.id as xbet_id
  from identities i join identities x on i.asian and not x.asian and i.sport=x.sport
    and x.start_ts between i.start_ts-interval '10 minutes' and i.start_ts+interval '10 minutes'
    and i.divisions=x.divisions
    and i.sport='futbol' and i.league='SaudiPL'
    and x.league='Saudi Arabia. Saudi Professional League'
    and i.saudi_names=x.saudi_names and i.names<>x.names
), unique_candidates as (
  select c.*,count(*) over(partition by is_id) as asian_matches,count(*) over(partition by xbet_id) as xbet_matches
  from candidates c
)
select is_id,xbet_id from unique_candidates where asian_matches=1 and xbet_matches=1;
