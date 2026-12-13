-- Bulk market keys from https://prop-line.com/docs#available-markets.
-- One existing call per slot. The independent request switch deliberately
-- remains separate from the parser switch to allow a baseline load test.
set local lock_timeout='1400ms';
create function sharp.gr_market_params(provider text,wide boolean)
returns jsonb language sql immutable strict set search_path='' as $params$
 select case when wide then
   jsonb_build_object('period','all','bookmakers','all','markets',
    'h2h,spreads,totals'||case
      when left(provider,7)='soccer_' then
        ',half_time_full_time,anytime_goal_scorer,first_goal_scorer,both_teams_to_score,double_chance,draw_no_bet,european_handicap,corners_european_handicap,correct_score,first_team_to_score,result_total_goals,double_chance_total_goals,result_btts,double_chance_btts,btts_total_goals,total_corners,corners_spread,team_corners,total_cards,cards_1x2,corners_1x2,team_cards,total_fouls,team_fouls,total_offsides,team_offsides,total_shots,team_shots,total_shots_on_target,team_shots_on_target,player_fouls,player_fouls_drawn,2plus_goals,player_assists,player_2plus_assists,player_cards,goal_or_assist,player_specials,player_tackles'
      when provider in ('basketball_nba','basketball_wnba') then
        ',player_points,player_rebounds,player_assists,player_threes,player_steals,player_blocks,player_blocks_steals,player_turnovers,player_fantasy_score,player_field_goals_made,player_field_goals_attempted,player_threes_attempted,player_twos_made,player_twos_attempted,player_free_throws_made,player_free_throws_attempted,player_offensive_rebounds,player_defensive_rebounds,player_points_rebounds_assists,player_double_double,player_first_basket,player_first_field_goal,team_first_basket,team_first_field_goal,team_first_basket_scorer,team_first_field_goal_scorer'||case when provider='basketball_wnba' then ',overtime' else '' end
      when provider='tennis' then ',total_games,total_sets,total_tiebreaks'
      else '' end)
   when left(provider,7)='soccer_' then
    jsonb_build_object('period','all','markets','h2h,spreads,totals,half_time_full_time','bookmakers','all')
   else jsonb_build_object('markets',case when provider in ('table_tennis','volleyball','badminton') then 'h2h'
    else 'h2h,spreads,totals' end,'bookmakers','all') end
$params$;
revoke all on function sharp.gr_market_params(text,boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION sharp.gr_tick()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j record; provider text; api text; req_id bigint; since timestamptz:=date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 nrows int; quota int; slot bigint:=floor(extract(epoch from now())/90); reason text; payload jsonb; received_count int; priced_count int;
begin
 if not pg_try_advisory_xact_lock(6263659) then return;end if;
 for j in select g.*,r.status_code,r.content,r.headers,r.created from sharp.gr_jobs g
 left join net._http_response r on r.id=g.req where g.done is null and (r.id is not null or g.sent<now()-interval '2 minutes')
 order by g.sent,g.req loop
  nrows:=null;reason:=null;received_count:=null;priced_count:=null;
  quota:=coalesce(j.headers->>'x-daily-remaining',j.headers->>'x-ratelimit-remaining')::int;
  if j.status_code=200 and j.sent>now()-interval '5 minutes' then
   begin
    payload:=j.content::jsonb;
    received_count:=jsonb_array_length(payload);
    nrows:=sharp.gr_apply(j.code,payload,j.created);
    payload:=null;
    select count(*) into priced_count from sharp.gr_fixtures f
     where f.code=j.code and f.kickoff>now() and exists(
       select from sharp.latest l where l.event_id=f.event_id and l.seen_at=j.created
        and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
     );
   exception when others then reason:=sqlstate;nrows:=null;priced_count:=null;payload:=null;end;
  else reason:=coalesce(j.status_code::text,'timeout');end if;
  update sharp.gr_jobs set done=now(),status=j.status_code,n=nrows,issue=reason,remaining=quota,
    received=received_count,priced=priced_count where req=j.req;
  update sharp.gr_leagues set last_count=nrows,retry=case when reason is not null then now()+interval '10 minutes'
    when nrows=0 then now()+case when j.code='table_tennis' then interval '20 minutes' when j.code in ('tennis','soccer_championship','soccer_germany_bundesliga2','soccer_italy_serie_b','soccer_spain_segunda_division') then interval '45 minutes' else interval '4 hours' end end where code=j.code;
 end loop;
 -- Collect outstanding HTTP responses frequently. Keep housekeeping and dispatch on the 90 s slot.
 if exists(select from sharp.gr_jobs where sent>=to_timestamp(slot*90)) then return;end if;
 delete from sharp.latest l using sharp.gr_fixtures f,sharp.events e where f.event_id=l.event_id and e.id=f.event_id
 and (left(l.book,3)='PL_' or l.book in ('STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM'))
 and (f.kickoff<=now() or e.status<>'pre' or e.start_ts<=now() or l.source_at<now()-interval '60 minutes');
 delete from sharp.gr_jobs where sent<since-interval '7 days';
 if exists(select from sharp.gr_jobs where (sent>=to_timestamp(slot*90) or done is null)
  or (sent>=since and remaining<=5) or (status in (401,403) and sent>now()-interval '1 hour') or (status=429 and sent>now()-interval '15 minutes'))
  or (select count(*) from sharp.gr_jobs where sent>=since)>=960 then return;end if;
 -- Rotate one league per slot. Prefer small leagues, the final hour and recently moving fixtures.
 with upcoming as (
  select g.code,g.polled,g.priority,min(e.start_ts) k,max(e.last_move_ts) recent
  from sharp.gr_leagues g join sharp.events e on e.sport=g.sport and (g.league is null or lower(e.league)=lower(g.league))
  where e.ext_key like 'movi:%' and e.status='pre' and e.start_ts between now()+interval '1 minute' and now()+interval '72 hours'
   and (g.retry is null or g.retry<=now()) and (g.polled is null or g.polled<=now()-interval '3 minutes')
  group by g.code
 )
 select code into provider from upcoming
 order by (code='table_tennis' and (polled is null or polled<=now()-interval '6 minutes')) desc,
 polled is null desc,(polled<now()-interval '100 minutes') desc,extract(epoch from now()-coalesce(polled,now()-interval '1 day'))*priority*
 (case when k<now()+interval '1 hour' then 7 when k<now()+interval '4 hours' then 2.5 else 1 end)*
 (case when recent>now()-interval '10 minutes' then 1.7 else 1 end) desc,code limit 1;
 if provider is null then return;end if;
 select decrypted_secret into api from vault.decrypted_secrets where name='sharpline_propline_key';
 if api is null then return;end if;
 select net.http_get(url:='https://api.prop-line.com/v1/sports/'||provider||'/odds',
  params:=sharp.gr_market_params(provider,sharp.market_feed_enabled('PropLine')
   and sharp.market_feed_enabled('PropLineRequests')
   and not exists(select from sharp.gr_jobs where code=provider and sent>now()-interval '1 day'
     and (issue is not null or status<>200))),
  headers:=jsonb_build_object('X-API-Key',api,'Accept','application/json'),timeout_milliseconds:=40000) into req_id;
 insert into sharp.gr_jobs(req,code) values(req_id,provider);
 update sharp.gr_leagues set polled=now() where code=provider;
end $function$;
