-- Poll only on an exact league in the same sport. No fallback from a second division to the first.
insert into sharp.gr_leagues(code,sport,league,priority) values
 ('soccer_argentina_primera','futbol','Argentina Liga Profesional',2.4),
 ('soccer_liga_mx','futbol','Mexico Liga MX',2.4),
 ('soccer_brasileirao','futbol','Brazil Serie A',2.4),
 ('soccer_copa_libertadores','futbol','Copa Libertadores',2.4),
 ('soccer_copa_sudamericana','futbol','Copa Sudamericana',2.4),
 ('soccer_saudi_pro','futbol','Saudi Arabia Pro League',1.5),
 ('soccer_japan_j_league','futbol','Japan J-League',1.7),
 ('soccer_eliteserien','futbol','Norway Eliteserien',1.7),
 ('soccer_sweden_allsvenskan','futbol','Sweden Allsvenskan',1.7),
 ('soccer_mls','futbol','USA MLS',1);

create or replace function sharp.gr_name(code text,t text) returns text language plpgsql stable set search_path='' as $$
declare s text:=trim(regexp_replace(sharp.movi_name(t),'[^[:alnum:]]+',' ','g'));
begin
 if code in ('tennis','table_tennis') then return s;end if;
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
end $$;
