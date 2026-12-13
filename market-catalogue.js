// A display and search catalogue. A filter may span several exact provider
// spellings. Price storage and multi-book evidence always retain the original
// market, period, score context, line, side, subject, variant and source.
(()=>{
 'use strict';
 const en=()=>typeof slEnglish!=='undefined'&&slEnglish;
 const t=(el,english)=>en()?english:el;
 const soccer=s=>['futbol','football','soccer'].includes(s);
 const players=s=>['table_tennis','tennis','tenis','snooker','darts','badminton','squash','mma','boxing'].includes(s);
 const basket=s=>s==='basket'||s==='basketball';
 const own=(obj,k)=>Object.hasOwn(obj,k);
 const names={
  '1X2':['Αποτέλεσμα (1Χ2)','Match result (1X2)'],
  HALF_WINNER:['Νικητής ημιχρόνου','Half Time Winner'],
  HDP:['Ασιατικό χάντικαπ','Asian handicap'],TOT:['Σύνολο γκολ','Total goals'],
  COR:['Σύνολο κόρνερ','Total corners'],CRD:['Σύνολο καρτών','Total cards'],
  COR_HDP:['Ασιατικό χάντικαπ κόρνερ','Asian corner handicap'],
  CRD_HDP:['Ασιατικό χάντικαπ καρτών','Asian card handicap'],
  HTFT:['Ημίχρονο / Τελικό','Half-time / full-time'],
  BTTS:['Να σκοράρουν και οι δύο','Both teams to score'],
  double_chance:['Διπλή ευκαιρία','Double chance'],
  draw_no_bet:['Επιστροφή στην ισοπαλία','Draw no bet'],
  correct_score:['Ακριβές σκορ','Correct score'],
  european_handicap:['Ευρωπαϊκό χάντικαπ (3 επιλογές)','European handicap (3-way)'],
  first_team_to_score:['Πρώτη ομάδα που θα σκοράρει','First team to score'],
  goal_or_assist:['Γκολ ή ασίστ','Goal or assist'],
  anytime_goal_scorer:['Σκόρερ οποιαδήποτε στιγμή','Anytime goalscorer'],
  first_goal_scorer:['Πρώτος σκόρερ','First goalscorer'],
  '2plus_goals':['Παίκτης με 2+ γκολ','Player to score 2+ goals'],
  player_assists:['Ασίστ παίκτη','Player assists'],
  player_2plus_assists:['Παίκτης με 2+ ασίστ','Player with 2+ assists'],
  player_cards:['Κάρτες παίκτη','Player cards'],
  player_fouls:['Φάουλ παίκτη','Player fouls committed'],
  player_fouls_drawn:['Κερδισμένα φάουλ παίκτη','Player fouls drawn'],
  player_specials:['Ειδικά παικτών','Player specials'],
  player_tackles:['Τάκλιν παίκτη','Player tackles'],
  cards_1x2:['Περισσότερες κάρτες (1Χ2)','Most cards (1X2)'],
  corners_1x2:['Περισσότερα κόρνερ (1Χ2)','Most corners (1X2)'],
  corners_european_handicap:['Ευρωπαϊκό χάντικαπ κόρνερ','European corner handicap'],
  corners_spread:['Χάντικαπ κόρνερ','Corner spread'],
  team_corners:['Κόρνερ ομάδας','Team corners'],team_cards:['Κάρτες ομάδας','Team cards'],
  total_fouls:['Σύνολο φάουλ','Total fouls'],team_fouls:['Φάουλ ομάδας','Team fouls'],
  total_offsides:['Σύνολο οφσάιντ','Total offsides'],team_offsides:['Οφσάιντ ομάδας','Team offsides'],
  total_shots:['Σύνολο σουτ','Total shots'],total_shots_on_target:['Σουτ στον στόχο','Total shots on target'],
  team_shots:['Σουτ ομάδας','Team shots'],team_shots_on_target:['Σουτ ομάδας στον στόχο','Team shots on target'],
  result_btts:['Αποτέλεσμα και γκολ και των δύο','Result & both teams to score'],
  result_total_goals:['Αποτέλεσμα και σύνολο γκολ','Result & total goals'],
  double_chance_btts:['Διπλή ευκαιρία και γκολ και των δύο','Double chance & both teams to score'],
  double_chance_total_goals:['Διπλή ευκαιρία και σύνολο γκολ','Double chance & total goals'],
  btts_total_goals:['Γκολ και των δύο και σύνολο γκολ','Both teams to score & total goals'],
  prop_home_total:['Σύνολο γηπεδούχου','Home team total'],
  prop_away_total:['Σύνολο φιλοξενούμενης','Away team total'],
  prop_team_total:['Σύνολο ομάδας','Team total'],
  HOME_POINTS:['Πόντοι γηπεδούχου','Home team points'],
  AWAY_POINTS:['Πόντοι φιλοξενούμενης','Away team points'],
  HOME_GOALS:['Γκολ γηπεδούχου','Home team goals'],
  AWAY_GOALS:['Γκολ φιλοξενούμενης','Away team goals'],
  ASIAN_GOALS:['Ασιατικό σύνολο γκολ','Asian goal line'],
  'Total Maps':['Σύνολο χαρτών','Total maps'],
  'To Win':['Νικητής','To win'],'To Win (3-Way)':['Νικητής (3 επιλογές)','To win (3-way)'],
  'Line':['Γραμμή','Line'],'Handicap':['Χάντικαπ','Handicap'],
  'Result':['Αποτέλεσμα','Result'],'Run Line':['Χάντικαπ runs','Run line'],
  'Line (Incl. Tie)':['Γραμμή με ισοπαλία','Line including tie'],
  'Result (Incl. Tie)':['Αποτέλεσμα με ισοπαλία','Result including tie']
 };
 // G/T pairings cross-checked against the published event.game-730321837
 // example. A group does not identify a half or prove a match period.
 const xb={
   G15:['HOME_GOALS',{T11:'OVER',T12:'UNDER'}],
   G62:['AWAY_GOALS',{T13:'OVER',T14:'UNDER'}],
   G8:['double_chance',{T4:'1X',T5:'12',T6:'X2'}],
   G19:['BTTS',{T180:'YES',T181:'NO'}],
   G2854:['HDP',{T3829:'HOME',T3830:'AWAY'}],
   G99:['ASIAN_GOALS',{T3827:'OVER',T3828:'UNDER'}]
 };
 const football={
   prop_home_total:'HOME_GOALS',prop_away_total:'AWAY_GOALS',
   both_teams_to_score:'BTTS',btts:'BTTS',total_corners:'COR',total_cards:'CRD',
   ...Object.fromEntries(Object.entries(xb).map(([m,[k]])=>[m,k]))
 };
 const sideNames={
   HOME:['Γηπεδούχος','Home'],AWAY:['Φιλοξενούμενη','Away'],DRAW:['Ισοπαλία','Draw'],
   YES:['Ναι','Yes'],NO:['Όχι','No'],OVER:['Over','Over'],UNDER:['Under','Under']
 };
 const sideAliases={DRAW:['Draw'],OVER:['Over','over'],UNDER:['Under','under'],YES:['Yes','yes'],NO:['No','no']};
 const scoreMarket=/^(12|15)\|([0-9]{1,2}-[0-9]{1,2})$/;
 const score=/^[0-9]{1,2}-[0-9]{1,2}$/;
 // Provider group names verified on the existing MoviOdds poll. Group 12/15
 // suffixes are the score at which the line opens, never a correct-score bet.
 const scoreKeys={'12':'HDP','15':'ASIAN_GOALS'};
 Object.assign(football,{
  'group 10114':'double_chance','group 10115':'double_chance',
  'group 10150':'BTTS','group 10565':'BTTS',
  'group 10143':'ASIAN_GOALS','MoviOdds 10143':'ASIAN_GOALS',
  'group 938':'HDP','group 981':'TOT','group 421':'TOT',
  'group 190957':'HANDICAP_TWO_WAY','group 178002':'HANDICAP_TWO_WAY',
  'group 50404':'result_btts','group 50461':'result_btts',
  'MoviOdds 50404':'result_btts','MoviOdds 50461':'result_btts'
 });
 const perSport={
  tennis:{'group 130104':'GAME_HANDICAP','group 130107':'TOTAL_GAMES'},
  basket:{'group 640':'BOTH_SCORE_POINTS',prop_home_total:'HOME_POINTS',prop_away_total:'AWAY_POINTS'},
  basketball:{prop_home_total:'HOME_POINTS',prop_away_total:'AWAY_POINTS'},
  cricket:{'group 30069':'double_chance'},
  handball:{'group 780003':'double_chance','group 780118':'double_chance'},
  ice_hockey:{'group 170038':'double_chance','group 170095':'double_chance'},
  volleyball:{'group 910202':'Line','group 910213':'TOT','group 232':'MATCH_LINES'},
  darts:{'group 150116':'Line','group 150117':'TOTAL_LEGS'},
  gaelic_sports:{'group 750030':'Line'},rugby_league:{'group 190002':'Line'},
  field_hockey:{'group 840000':'1X2'},futsal:{'group 830020':'1X2'},
  snooker:{'group 952':'1X2'}
 };
 Object.assign(names,{
  HANDICAP_TWO_WAY:['Χάντικαπ (2 επιλογές)','Handicap (2-way)'],
  GAME_HANDICAP:['Χάντικαπ σε games','Games handicap'],
  TOTAL_GAMES:['Σύνολο games','Total games'],
  TOTAL_LEGS:['Σύνολο legs','Total legs'],
  MATCH_LINES:['Γραμμές αγώνα','Match lines'],
  BOTH_SCORE_POINTS:['Πόντοι και των δύο ομάδων','Both teams to score points']
 });
 function aliases(sport){
  return soccer(sport)?football:(own(perSport,sport)?perSport[sport]:{});
 }
 function key(raw,sport){
  if(typeof raw!=='string'||!raw)return '';
  const map=aliases(sport);
  if(own(map,raw))return map[raw];
  const scoreMatch=soccer(sport)&&scoreMarket.exec(raw);
  if(scoreMatch&&scoreKeys[scoreMatch[1]])return scoreKeys[scoreMatch[1]];
  return raw;
 }
 function family(raw,p,sport){
  const code=key(raw,sport);
  return soccer(sport)&&code==='1X2'&&(p==='1H'||p==='H1')?'HALF_WINNER':code;
 }
 const handballSpread=(k,sport)=>sport==='handball'&&/^([+-]\d+) \(3-Way\)$/.exec(k);
 function unknown(raw,sport){
  const k=key(raw,sport);
  return !!k&&!own(names,k)&&!handballSpread(k,sport)&&/^(?:G\d+$|(?:group|MoviOdds)\s+\d+$|\d+\||[+\-]?\d+(?:\.\d+)?(?:,|\s|$))/i.test(k);
 }
 function label(code,sport){
  const k=key(code,sport);
  if(!k)return '';
  const spread=handballSpread(k,sport);
  if(spread)return t('Χάντικαπ (3 επιλογές)','Handicap (3-way)')+' '+spread[1];
  if(unknown(k,sport))return t('Χωρίς επιβεβαιωμένο όνομα','Unverified market')+' · '+k;
  if(!soccer(sport)){
   if(k==='1X2')return players(sport)||['esports','volleyball','mma'].includes(sport)?
     t('Νικητής αγώνα','Match winner'):t('Αποτέλεσμα αγώνα','Match result');
   if(k==='HDP')return sport==='tennis'?t('Χάντικαπ αγώνα','Match handicap'):t('Χάντικαπ','Handicap');
   if(k==='TOT')return basket(sport)?t('Σύνολο πόντων','Total points'):t('Σύνολο αγώνα','Match total');
  }
  if(own(names,k))return t(...names[k]);
  return /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(k)?k[0].toUpperCase()+k.slice(1).replaceAll('_',' '):k;
 }
 function periodLabel(p){
  if(!p)return '';
  if(p==='UNSPECIFIED')return t('Άγνωστη περίοδος','Period unspecified');
  if(score.test(p))return t('Σκορ στο άνοιγμα','Opening score')+' '+p;
  const labels={FT:['Αγώνας','Match'],'1H':['1ο ημίχρονο','1st half'],'2H':['2ο ημίχρονο','2nd half'],
    B365_GAME:['Αγώνας · bet365','Match · bet365'],GR_GAME:['Αγώνας · PropLine','Match · PropLine']};
  const k=p==='H1'?'1H':p==='H2'?'2H':p;
  return own(labels,k)?t(...labels[k]):p;
 }
 function pick(raw,market,sport){
  if(!raw||typeof raw!=='string')return '';
  if(soccer(sport)&&own(xb,market)&&own(xb[market][1],raw))return xb[market][1][raw];
  for(const [k,aliases] of Object.entries(sideAliases))if(aliases.includes(raw))return k;
  return raw;
 }
 function pickLabel(value,sport){
  if(players(sport)&&value==='HOME')return t('Παίκτης 1','Player 1');
  if(players(sport)&&value==='AWAY')return t('Παίκτης 2','Player 2');
  if(sport==='esports'&&value==='HOME')return t('Ομάδα 1','Team 1');
  if(sport==='esports'&&value==='AWAY')return t('Ομάδα 2','Team 2');
  return own(sideNames,value)?t(...sideNames[value]):value;
 }
 function filters(input,sport){
  const f={...input};
  if(f.quick)return f;
  const k=key(f.market,sport);
  const sel=pick(f.selection,f.market,sport);
  if(k){
   const markets=new Set([k]);
   for(const [raw,group] of Object.entries(aliases(sport)))if(group===k)markets.add(raw);
   if(soccer(sport)){
    for(const [id,m] of Object.entries(scoreKeys))if(k===m)f.score_group=id;
   }
   if(markets.size>1||f.score_group){delete f.market;f.markets=[...markets]}
   else f.market=k;
  }
  if(sel){
   const selections=new Set([sel,...(own(sideAliases,sel)?sideAliases[sel]:[])]);
   if(soccer(sport))for(const [group,types] of Object.values(xb)){
    if(k&&k!==group)continue;
    for(const [raw,value] of Object.entries(types))if(value===sel)selections.add(raw);
   }
   if(selections.size>1){delete f.selection;f.selections=[...selections]}
   else f.selection=sel;
  }
  return f;
 }
 const categories=[
  [['Αποτέλεσμα','Result'],['1X2','HALF_WINNER','double_chance','draw_no_bet','HTFT','correct_score','BTTS','To Win','Result','To Win (3-Way)','Result (Incl. Tie)']],
  [['Σύνολα και χάντικαπ','Totals & handicaps'],['TOT','HDP','ASIAN_GOALS','HOME_GOALS','AWAY_GOALS','HOME_POINTS','AWAY_POINTS','prop_home_total','prop_away_total','prop_team_total','european_handicap','Handicap','Line','Run Line','Line (Incl. Tie)','HANDICAP_TWO_WAY','GAME_HANDICAP','TOTAL_GAMES','TOTAL_LEGS','MATCH_LINES','BOTH_SCORE_POINTS','Total Maps']],
  [['Γκολ','Goals'],['first_team_to_score']],
  [['Κόρνερ','Corners'],['COR','team_corners','COR_HDP','corners_spread','corners_1x2','corners_european_handicap']],
  [['Κάρτες','Cards'],['CRD','team_cards','CRD_HDP','cards_1x2']],
  [['Παίκτες','Players'],['anytime_goal_scorer','first_goal_scorer','2plus_goals','goal_or_assist','player_assists','player_2plus_assists','player_cards','player_fouls','player_fouls_drawn','player_tackles','player_specials']],
  [['Στατιστικά','Statistics'],['total_shots','total_shots_on_target','team_shots','team_shots_on_target','total_fouls','team_fouls','total_offsides','team_offsides']],
  [['Συνδυασμοί','Combinations'],['result_btts','result_total_goals','double_chance_btts','double_chance_total_goals','btts_total_goals']]
 ];
 function groups(markets,sport){
  const remaining=new Set(markets.map(k=>key(k,sport)).filter(Boolean));
  const result=[];
  for(const [name,keys] of categories){
   const codes=keys.filter(k=>remaining.delete(k));
   if(codes.length)result.push({title:t(...name),codes});
  }
  if(remaining.size)result.push({title:t('Άλλες αγορές','Other markets'),
    codes:[...remaining].sort((a,b)=>label(a,sport).localeCompare(label(b,sport)))});
  return result;
 }
 // Keep team names, player names, settlement rules and split lines. Technical
 // identifiers (and exact repeats of the heading) are still in Quote details.
 function detail(row){
  const raw=row.mtype??row.market;
  let subject=row.subject||'',variant=row.variant||'';
  if(row.feed==='5Dollar'&&variant==='fixed')variant='';
  if(row.feed==='PropLine'){
   const simplify=value=>value.toLowerCase().replace(/[_\s]+/g,' ').trim();
   if(/^Player espn:\d+$/.test(subject)||subject==='Player '+row.selection)subject='';
   if(/^prop_(?:home|away|team)_total$/.test(raw))subject=subject.replace(/^Team /,'');
   variant=variant.replace(/^milestone · /,'');
   const title=simplify(raw||'');
   const plain=simplify(variant);
   if(plain===title||row.line!=null&&plain===title+' '+row.line)variant='';
  }
  function tags(value,group){
   if(!value.startsWith('['))return value;
   try{
    const list=JSON.parse(value);
    const fields=group?list.slice(2):list;
    return fields.flatMap(tag=>{
     if(!Array.isArray(tag))return [tag];
     const [kind,value]=tag;
     if(['group_id','market_key'].includes(kind))return [];
     if(['line','label'].includes(kind))return value===raw?[]:[value];
     return [tag.join(' ').replaceAll('_',' ')];
    }).filter(Boolean).join(' · ');
   }catch{return group?'':value}
  }
  return [tags(subject,false),tags(variant,row.feed==='MoviOdds')].filter(Boolean).join(' · ');
 }
 const catalogue={key,family,pick,label,pickLabel,periodLabel,unknown,filters,groups,detail};
 globalThis.marketCatalogue=catalogue;
 if(typeof module!=='undefined'&&module.exports)module.exports=catalogue;
})();
