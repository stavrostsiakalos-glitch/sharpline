-- Paired feeds use these aliases at identical kickoffs with the same opponent.
-- Use a competition-specific key and leave the one-to-one pairing checks intact.
CREATE OR REPLACE FUNCTION sharp.gr_name(code text, t text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s text:=trim(regexp_replace(sharp.movi_name(t),'[^[:alnum:]]+',' ','g'));
begin
 if code in ('tennis','table_tennis','volleyball','badminton') then return s;end if;
 if code='soccer_belgium_pro_league' and s='kaa gent' then return 'gent';end if;
 if code='soccer_england_league2' and s='colchester united' then return 'colchester';end if;
 if code='soccer_turkey_super_lig' and s='besiktas istanbul' then return 'besiktas';end if;
 if code='soccer_serie_a' and s='ac monza' then return 'monza';end if;
 if code='soccer_serie_a' and s='ac milan' then return 'milan';end if;
 if code='soccer_primeira_liga' and s='estrela da amadora' then return 'estrela amadora';end if;
 if code='soccer_argentina_primera' and s='ca rosario central' then return 'rosario central';end if;
 if code='soccer_liga_mx' then
  return case s when 'cd guadalajara' then 'chivas guadalajara' when 'cf cruz azul' then 'cruz azul' else s end;
 end if;
 -- Preserve age, gender and reserve indicators. These aliases apply only within a single competition.
 if code='basketball_nba' then
  return coalesce(substring(s from '(trail blazers|76ers|grizzlies|bucks|wizards|hornets|magic|cavaliers|warriors|heat|knicks|suns|timberwolves|jazz|nuggets|hawks|nets|pistons|thunder|bulls|celtics|pacers|raptors|lakers|clippers|kings|pelicans|rockets|spurs|mavericks)$'),s);
 end if;
 if code='basketball_france_lnb' then
  return case s when 'bourg en bresse' then 'bourg' when 'paris basketball' then 'paris'
   when 'boulazac basket dordogne' then 'boulazac' when 'elan chalon' then 'chalon saone'
   when 'sluc nancy basket' then 'nancy' when 'saint quentin basket ball' then 'saint quentin' else s end;
 elsif code='basketball_italy_lega_a' then
  return case s when 'aquila basket trento' then 'trento' when 'derthona basket' then 'tortona'
   when 'olimpia milano' then 'milano' when 'reggiana' then 'reggio emilia' when 'scaligera basket verona' then 'verona'
   when 'trieste 2004' then 'trieste' when 'universo treviso basket' then 'treviso' else s end;
 elsif code='basketball_turkey_bsl' then
  return case s when 'bordo bk' then 'bordo basketbol' when 'fenerbahce istanbul' then 'fenerbahce' else s end;
 elsif code='basketball_spain_acb' and s='leche rio breogan' then return 'breogan';
 end if;
 if code='basketball_greece_a1_women' then s:=regexp_replace(s,' w$',''); end if;
 s:=trim(regexp_replace(regexp_replace(s,'^(fc|vfl|cd|ud) ',''),' (fc|cf|bc)$',''));
 return case s
  when 'panetolikos' then 'panaitolikos' when 'iraklis 1908' then 'iraklis'
  when 'aris salonika' then 'aris thessaloniki' when 'paok salonika' then 'paok'
  when 'ae kifisias' then 'kifisia' when 'athens kallithea' then 'kallithea'
  when 'paok salonika b' then 'paok b' when 'pyrgos afc' then 'pas pyrgos'
  when 'olympiakos' then 'olympiacos' when 'gs iraklis' then 'iraklis'
  when 'as karditsas' then 'karditsa' when 'gs amarousiou' then 'marousi'
  when 'aek athens' then 'aek' when 'vikos falcons' then 'vikos' when 'ae doxa lefkadas' then 'doxa lefkadas'
  when 'gs sofadon' then 'sofadon' when 'gas komotinis' then 'gas komotini'
  when 'os age chalkidas' then 'age chalkida' when 'ne megaridos' then 'ne megaridas'
  when 'as anagennisi petralonon' then 'anagennisi' when 'paok thessaloniki' then 'paok'
  when 'kronos ag dimitriou' then 'kronos agiou dimitriou' when 'olympiacos piraeus' then 'olympiacos'
  when 'man utd' then 'manchester united' when 'man city' then 'manchester city'
  when 'leeds united' then 'leeds' when 'coventry city' then 'coventry'
  when 'preston north end' then 'preston' when 'stoke city' then 'stoke' when 'west bromwich' then 'west brom'
  when 'cardiff city' then 'cardiff' when 'wolves' then 'wolverhampton' when 'charlton athletic' then 'charlton'
  when 'swansea city' then 'swansea' when 'sheffield united' then 'sheff utd' when 'norwich city' then 'norwich'
  when 'virtus entella' then 'entella' when 'hellas verona' then 'verona' when 'sporting de gijon' then 'sporting gijon'
  when '1 fc heidenheim' then 'heidenheim' when 'energie cottbus' then 'cottbus'
  when 'hertha bsc' then 'hertha berlin' when 'sv darmstadt 98' then 'darmstadt'
  else s end;
end $function$;

-- Put the two false empty responses back into normal rotation. No dispatch,
-- request budget, error backoff or polling schedule changes.
update sharp.gr_leagues g set retry=null
where g.code in ('soccer_turkey_super_lig','soccer_england_league2')
 and g.retry>now() and g.last_count=0 and exists (
   select from sharp.gr_jobs j where j.code=g.code and j.sent=g.polled
     and j.done is not null and j.status=200 and j.n=0 and j.issue is null
 );
