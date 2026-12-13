import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import cat from '../market-catalogue.js';
const sport='futbol';
test('Verified groups are exact and sport-specific, including both sides of each 1xBet group',()=>{
 const groups={
  G15:['HOME_GOALS','T11','OVER','T12','UNDER'],G62:['AWAY_GOALS','T13','OVER','T14','UNDER'],
  G19:['BTTS','T180','YES','T181','NO'],G2854:['HDP','T3829','HOME','T3830','AWAY'],
  G99:['ASIAN_GOALS','T3827','OVER','T3828','UNDER'],G8:['double_chance','T4','1X','T5','12','T6','X2']
 };
 for(const [code,[market,...picks]] of Object.entries(groups)){
  assert.equal(cat.key(code,sport),market);
  assert.equal(cat.key(code,'tennis'),code);
  assert.equal(cat.key(market,sport),market);
  for(let i=0;i<picks.length;i+=2){
   const [raw,side]=picks.slice(i,i+2);
   assert.equal(cat.pick(raw,code,sport),side);
   assert.equal(cat.pick(raw,code,'tennis'),raw);
   const request=cat.filters({market,selection:side,period:'UNSPECIFIED',line:-0.75},sport);
   assert.ok(request.markets.includes(code)&&request.selections.includes(raw));
   assert.equal(request.period,'UNSPECIFIED');
   assert.equal(request.line,-0.75);
  }
 }
 assert.equal(cat.pick('T13','G15',sport),'T13');
 assert.equal(cat.unknown('G999',sport),true);
 assert.equal(cat.unknown('group 130107',sport),true);
 assert.equal(cat.key('group 130107','tennis'),'TOTAL_GAMES');
 assert.equal(cat.key('group 130104','tennis'),'GAME_HANDICAP');
 assert.equal(cat.key('group 130104','table_tennis'),'group 130104');
});
test('Different markets for match, home, away and combined result, shared price filter for aliases only',()=>{
 const request=cat.filters({market:'HOME_GOALS',selection:'OVER',line:1.5},sport);
 assert.ok(request.markets.includes('prop_home_total')&&request.markets.includes('G15'));
 for(const code of ['G62','prop_away_total','TOT','group 981'])assert.ok(!request.markets.includes(code));
 assert.ok(!request.selections.includes('T13'));
 assert.equal(cat.key('prop_home_total','basket'),'HOME_POINTS');
 assert.equal(cat.key('prop_away_total','basket'),'AWAY_POINTS');
 assert.equal(cat.key('prop_away_total',sport),'AWAY_GOALS');
 const btts=cat.filters({market:'both_teams_to_score',selection:'Yes'},sport);
 assert.ok(btts.markets.includes('BTTS')&&btts.markets.includes('group 10150'));
 assert.ok(btts.selections.includes('T180')&&!btts.selections.includes('T181'));
 for(const code of ['MoviOdds 50404','MoviOdds 50461','result_btts','btts_total_goals'])
  assert.ok(!btts.markets.includes(code));
 assert.equal(cat.key('MoviOdds 50461',sport),'result_btts');
 assert.equal(cat.key('MoviOdds 10143',sport),'ASIAN_GOALS');
});
test('Opening score, result and a named period are distinct, the menu has one entry per family',()=>{
 const raw=['12|0-0','12|2-1','group 938','G2854','HDP','15|0-0','15|2-1','G99','BTTS','G19','both_teams_to_score','correct_score'];
 const keys=cat.groups(raw,sport).flatMap(g=>g.codes);
 assert.deepEqual(keys.sort(),['ASIAN_GOALS','BTTS','HDP','correct_score']);
 for(const code of ['12|malformed','12|0:1','12|0-0 extra','115|0-0','15|1-1\n'])assert.equal(cat.key(code,sport),code);
 assert.equal(cat.key('12|0-0','basket'),'12|0-0');
 assert.equal(cat.periodLabel('1-0'),'Σκορ στο άνοιγμα 1-0');
 assert.equal(cat.periodLabel('UNSPECIFIED'),'Άγνωστη περίοδος');
 assert.equal(cat.periodLabel('H1'),cat.periodLabel('1H'));
 assert.deepEqual(cat.filters({quick:'OVER15'},sport),{quick:'OVER15'});
});
test('Details keep the team, player, split line and settlement rules, without extra heading or identifier',()=>{
 assert.equal(cat.detail({feed:'PropLine',market:'both_teams_to_score',variant:'Both Teams to Score'}),'');
 assert.equal(cat.detail({feed:'PropLine',market:'prop_home_total',subject:'Team Chelsea'}),'Chelsea');
 assert.equal(cat.detail({feed:'MoviOdds',market:'MoviOdds 50404',variant:'["50404","",["line","Santos"]]'}),'Santos');
 assert.equal(cat.detail({feed:'MoviOdds',market:'15|1-1',variant:'["15","15|1-1",["line","3.5,4.0"]]'}),'3.5,4.0');
 assert.equal(cat.detail({feed:'PropLine',market:'anytime_goal_scorer',selection:'Yes',subject:'Player espn:247',variant:'Diaz'}),'Diaz');
 assert.equal(cat.detail({feed:'PropLine',market:'player_cards',variant:'Cards - Incl. Substitute'}),'Cards - Incl. Substitute');
});
test('English and Greek use the same identities, with distinct sport and score labels',()=>{
 const env=vm.createContext({slEnglish:true});
 vm.runInContext(readFileSync(new URL('../market-catalogue.js',import.meta.url),'utf8'),env);
 const en=env.marketCatalogue;
 assert.equal(en.label('G15',sport),'Home team goals');
 assert.equal(en.label('group 130107','tennis'),'Total games');
 assert.equal(en.label('G19',sport),'Both teams to score');
 assert.equal(cat.label('G19',sport),'Να σκοράρουν και οι δύο');
 assert.equal(en.label('12|1-1',sport),'Asian handicap');
 assert.equal(en.label('15|0-0',sport),'Asian goal line');
 assert.notEqual(en.label('15|0-0',sport),en.label('TOT',sport));
 assert.equal(en.pickLabel('HOME','tennis'),'Player 1');
 assert.equal(en.periodLabel('1-0'),'Opening score 1-0');
 assert.equal(en.label('prop_home_total','basket'),'Home team points');
});
