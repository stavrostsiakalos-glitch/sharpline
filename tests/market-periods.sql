begin;
set local statement_timeout='5s';
/*PERIODS*/
do $test$
declare p text; params jsonb; keys text[];
begin
 if pg_temp.gr_market_params('volleyball',false)<> '{"markets":"h2h","bookmakers":"all"}'::jsonb or
    pg_temp.gr_market_params('basketball_nba',false)<> '{"markets":"h2h,spreads,totals","bookmakers":"all"}'::jsonb or
    pg_temp.gr_market_params('soccer_epl',false)<> '{"period":"all","markets":"h2h,spreads,totals,half_time_full_time","bookmakers":"all"}'::jsonb
 then raise exception 'baseline params';end if;
 foreach p in array array['soccer_epl','basketball_nba','tennis','volleyball','table_tennis','badminton','new_sport'] loop
  params:=pg_temp.gr_market_params(p,true);
  keys:=string_to_array(params->>'markets',',');
  if params->>'bookmakers'<>'all' or params->>'period'<>'all' or
     not (keys@>array['h2h','totals','spreads']) or
     (p='soccer_epl' and not keys@>array['half_time_full_time','double_chance','total_cards','both_teams_to_score','total_corners']) or
     (p='basketball_nba' and not keys@>array['player_points','player_rebounds']) or
     (p='tennis' and not keys@>array['total_games','total_sets'])
  then raise exception 'missing request keys for %',p;end if;
 end loop;
end $test$;
select true as tested;
rollback;
