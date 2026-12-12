-- The provider uses a slug in meta and a display name such as "table tennis" on each match.
create or replace function sharp.survey_parse(body jsonb) returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb) from (
 select left(m->>'league',150) league, count(distinct m->>'id') n,
 count(distinct m->>'id') filter(where jsonb_typeof(m#>'{market_odds,home}')='number'
 and jsonb_typeof(m#>'{market_odds,away}')='number'
 and m#>'{market_odds,home}'>'1'::jsonb and m#>'{market_odds,away}'>'1'::jsonb) priced
 from jsonb_array_elements(body->'matches') m where regexp_replace(lower(m->>'sport'),'[-_ ]+','-','g')=body#>>'{meta,sport}'
 and nullif(m->>'league','') is not null and m->>'id' is not null
 group by 1
 ) g
$$;

-- Refresh incomplete samples on the usual rotating queue. Never burst-retry.
update sharp.survey_sports set sent=null where request is null and n>0 and jsonb_array_length(leagues)=0;
