create or replace function sharp.norm(t text)
returns text language sql immutable set search_path='' as $fn$
  select trim(regexp_replace(
           regexp_replace(lower(public.unaccent(coalesce(t,''))),
             '\m(fc|sc|cf|ac|afc|cd|ca|sv|if|club|u19|u20|u21|u23|women|reserves|res|the)\M','','g'),
           '[^a-z0-9]+',' ','g'))
$fn$;
