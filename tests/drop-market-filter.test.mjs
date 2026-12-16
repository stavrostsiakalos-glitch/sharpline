import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import leagueScope from '../league-scope.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),part=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const now=Date.now(),kick=new Date(now+1200000).toISOString();
const fixture={id:5,home:'A',away:'B',sport:'futbol',league:'Cup',start_ts:kick,status:'pre'};
const standalone={...fixture,id:700,sport:'new_sport',wideOnly:true};
const drop={stage:'pre',type:'price',period:'1H',mtype:'TOT',selection:'OVER',line:1.5,of:2.5,ot:1.9,
  ts:new Date(now-60000).toISOString(),book:'CROWN',books:['CROWN'],patterns:[]};
function scanner(store=new Map()){
  class Field{
    dataset={};options=[];value='';classList={toggle(){}};
    replaceChildren(...opts){this.options=opts}
    add(option){this.options.push(option)}
    setAttribute(k,v){this[k]=v}
    reportValidity(){return true}
  }
  const fields={},el=id=>fields[id]??=new Field();
  const panel=el('drop-market-filter'),buttons=['','1X2','OVER15'].map(key=>{
    const button=new Field();button.dataset.quick=key;return button;
  });
  panel.querySelector=()=>el('summary');panel.querySelectorAll=()=>buttons;
  el('fpanel').hidden=true;
  const ctx=vm.createContext({
    fixture,standalone,drop,slText:s=>s,location:{hash:''},slEnglish:false,leagueScope,window:{addEventListener(){}},
    localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
    document:{getElementById:el,querySelector:()=>el('board')},
    Option:class{constructor(text,value){Object.assign(this,{text,value})}},
    world:true,worldOn:()=>ctx.world,includeLineOnly:false,lastDropQuery:'',renderRows(){},renderDetail(){},
    syncBoardControls:()=>ctx.dropMarketFilter.sync(),buildAlerts:e=>e===fixture?[drop]:[],
    wideDropRows:{
      facets:()=>({sport:['new_sport'],market:['winner_maps'],period:['map_9'],selection:['pick']}),
      index:map=>map.set(standalone.id,standalone),
      withExtras:events=>[...events,standalone],
      forEvent:e=>e===standalone?[{...drop,mtype:'winner_maps',period:'map_9',selection:'pick',wide:true,line:null}]:
        [{...drop,mtype:'1X2',period:'H1',selection:'HOME',wide:true,line:null}],
      description:r=>r.subject+' · '+r.variant
    }
  });
  const run=s=>vm.runInContext(s,ctx);
  run([read('fixture-phase.js'),read('fixture-groups.js'),read('market-catalogue.js'),read('drop-market-filter.js'),
    part('const BOOKS =','function beep'),part('function boardScope(','// Only race reads'),
    app.slice(app.indexOf('function changeSports(values)')),
    'events=[fixture];indexMatches();F.dropBasis="signal";saveBoardPrefs();movesBy={5:[{period:"set3",mtype:"aces",selection:"any"}]};'
  ].join('\n'));
  const api=ctx.dropMarketFilter;
  api.sync();
  const open=()=>{if(el('dm-extras').hidden)el('dm-toggle').onclick();else api.sync()};
  const choose=key=>buttons.find(button=>button.dataset.quick===key).onclick();
  const change=(field,value)=>{const control=el('dm-'+field);control.value=value;control.onchange({target:control})};
  const sport=value=>el('sport-filter').onchange({target:{value}});
  return {api,run,choose,ctx,el,open,change,sport,buttons,ids:()=>Array.from(ctx.visible(),e=>e.id)};
}

test('Both drop views apply first-half shortcuts before rendering, without quiet games or unrelated selections',()=>{
  const t=scanner();
  assert.deepEqual(t.ids(),[5,700]);
  t.sport('futbol');
  t.run('F.dropBasis="signal"');
  const unfiltered=t.run('boardScope()');
  t.choose('OVER15');
  assert.notEqual(t.run('boardScope()'),unfiltered);
  assert.deepEqual(t.ids(),[5]);
  assert.equal(t.run('boardAlerts(fixture).length'),1);
  assert.equal(t.api.matches({...drop,period:'H1'}),true);
  assert.equal(t.api.matches({...drop,feed:'5Dollar',variant:'fixed'}),true);
  for(const override of [{subject:'Team home'},{variant:'fixed'},{selection:'UNDER'},{line:2.5},{period:'FT'},{mtype:'COR'}])
    assert.equal(t.api.matches({...drop,...override}),false);
  t.ctx.world=false;t.run('includeQuiet=true');
  assert.deepEqual(t.ids(),[5]);
  t.choose('1X2');
  assert.equal(t.run('boardAlerts(fixture)[0].wide'),true);
  t.choose('');
  assert.equal(t.api.active(),false);
  assert.equal(t.api.matches({...drop,variant:'fixed'}),true);
  assert.deepEqual(t.ids(),[5]);
  t.sport('');
  assert.deepEqual(t.ids(),[5,700]);
});

test('Available markets follow the sport, period and selection lists follow the market, and search only narrows choices',()=>{
  const t=scanner();
  t.run('signalsBy={700:[{mtype:"ace_count",period:"set2",selection:"seven"}],5:[{mtype:"cards",period:"ET",selection:"red"}]}');
  t.ctx.wideDropRows.facets=()=>({market:['TOT',...Array.from({length:12},(_,i)=>'x'+i)],
    selection:t.api.criteria().market==='TOT'?['OVER','UNDER']:[]});
  t.sport('new_sport');t.open();
  const choices=field=>t.el('dm-'+field).options.map(o=>o.value);
  assert.ok(choices('market').includes('ace_count'));
  t.sport('futbol');t.open();
  assert.ok(!choices('market').includes('ace_count'));
  assert.ok(choices('market').includes('cards'));
  const search=t.el('dm-search');
  assert.equal(search.hidden,false);
  search.value='car';search.oninput();
  assert.deepEqual(choices('market'),['','cards']);
  assert.equal(t.api.active(),false);
  t.change('market','cards');
  assert.ok(choices('period').includes('ET'));
  assert.ok(!choices('period').includes('set3'));
  assert.deepEqual(choices('selection'),['','red']);
  t.change('selection','red');t.change('period','ET');t.change('market','TOT');
  assert.equal(t.api.criteria().period,'');
  assert.equal(t.api.criteria().selection,'');
  assert.deepEqual(choices('selection'),['','OVER','UNDER']);
  assert.ok(!choices('period').includes('ET'));
});

test('Custom controls merge both catalogues and preserve exact signed lines and provider-only fixtures',()=>{
  const t=scanner();t.sport('new_sport');
  t.run('movesBy={700:[{period:"set3",mtype:"aces",selection:"any"},{period:"FT",mtype:"1X2",selection:"HOME"}]}');
  t.open();
  const values=key=>t.el(key).options.map(o=>o.value);
  for(const name of ['aces','winner_maps','1X2'])assert.ok(values('dm-market').includes(name));
  assert.ok(values('dm-period').includes('set3'));
  assert.ok(values('sport-filter').includes('new_sport'));
  t.change('market','winner_maps');t.change('period','map_9');t.change('selection','pick');
  assert.deepEqual(t.ids(),[700]);
  assert.equal(t.run('eventById.get(700).wideOnly'),true);
  t.change('line','0');
  assert.deepEqual(t.ids(),[]);
  assert.equal(t.api.matches({mtype:'winner_maps',period:'map_9',selection:'pick',line:0}),true);
  t.change('line','-0.25');
  assert.equal(t.api.criteria().line,-.25);
  t.run('moveMode="any"');
  assert.equal(t.api.active(),false);
  assert.deepEqual(t.ids(),[]);
});

test('Sport profiles keep threshold and contract independent after switching and reloading',()=>{
  const store=new Map(),t=scanner(store);
  t.sport('futbol');t.run('F.minDrop=20');t.choose('OVER15');
  t.sport('new_sport');assert.equal(t.api.active(),false);
  t.run('F.minDrop=7');t.open();t.change('market','winner_maps');
  t.sport('futbol');
  assert.equal(t.api.criteria().quick,'OVER15');
  assert.equal(t.run('F.minDrop'),20);
  const reopened=scanner(store);
  assert.equal(reopened.api.criteria().line,1.5);
  reopened.sport('new_sport');
  assert.equal(reopened.api.criteria().market,'winner_maps');
  assert.equal(reopened.run('F.minDrop'),7);
});

test('Personal all-market defaults welcome new codes while narrowed profiles and book exclusions remain effective',()=>{
  const t=scanner();t.ctx.world=false;
  const allowed=()=>t.run("passMarket({wide:true,book:'CROWN',mtype:'winner_maps',odds_from:2},'new_sport')");
  assert.equal(allowed(),true);
  t.run('F.markets=["1X2"]');assert.equal(allowed(),false);
  t.run('F.otherMarkets=true');assert.equal(allowed(),true);
  t.run('F.excludedBooks=["CROWN"]');assert.equal(allowed(),false);
  t.ctx.world=true;assert.equal(allowed(),true);
  assert.match(t.run("marketText({...drop,wide:true,subject:'Player A',variant:'Goals'},fixture)"),/Player A · Goals/);
});

test('The player search can reach every result without listing thousands of players across all sports',()=>{
  const t=scanner();
  const picks=Array.from({length:1550},(_,i)=>'Player '+i).concat('José María');
  t.sport('futbol');
  t.ctx.wideDropRows.facets=()=>({market:['first_goal_scorer'],selection:picks});
  t.open();
  const choices=()=>t.el('dm-selection').options.map(o=>o.value);
  const search=t.el('dm-pick-search');
  assert.ok(choices().length<10);
  search.value='jose';search.oninput();
  assert.deepEqual(choices(),['','José María']);
  assert.equal(t.api.active(),false);
  t.change('market','first_goal_scorer');
  assert.equal(choices().length,picks.length+1);
  search.value='Player 1549';search.oninput();
  assert.deepEqual(choices(),['','Player 1549']);
  t.change('selection','Player 1549');
  assert.equal(t.api.criteria().selection,'Player 1549');
});

test('All sports hides the picker and ignores an old saved market on load, switching and reload',()=>{
  const store=new Map([['sl-board',JSON.stringify({sport:'',sportProfiles:{
    'sport:':{filters:{dropBasis:'signal',minDrop:18,dropMarket:{quick:'OVER15'}}}
  }})]]);
  const t=scanner(store);
  assert.equal(t.el('drop-market-filter').hidden,true);
  assert.equal(t.api.active(),false);
  assert.equal(t.run('F.dropMarket'),null);
  assert.equal(t.run('F.minDrop'),18);
  assert.deepEqual(t.ids(),[5,700]);
  assert.ok(t.el('sport-filter').options.some(o=>o.value==='new_sport'));
  t.sport('futbol');t.open();t.choose('OVER15');t.open();
  assert.equal(t.api.active(),true);
  t.sport('');
  assert.equal(t.el('dm-extras').hidden,true);
  assert.equal(t.el('drop-market-filter').hidden,true);
  t.change('market','TOT');t.choose('1X2');
  assert.equal(t.api.active(),false);
  assert.deepEqual(t.ids(),[5,700]);
  const again=scanner(store);
  assert.equal(again.api.active(),false);
  again.sport('futbol');
  assert.equal(again.api.criteria().quick,'OVER15');
});

test('Tennis and football use different native lists, with only observed periods and outcomes',()=>{
  const t=scanner();
  t.run(`events.push({...fixture,id:22,sport:'tennis'});indexMatches();
    movesBy={5:[{mtype:'1X2',period:'1H',selection:'DRAW'},{mtype:'COR',period:'FT',selection:'UNDER'}],
    22:[{mtype:'1X2',period:'FT',selection:'HOME'},{mtype:'1X2',period:'FT',selection:'AWAY'},
        {mtype:'HDP',period:'set1',selection:'AWAY'}]}`);
  t.ctx.wideDropRows.facets=()=>({});
  const choices=id=>t.el('dm-'+id).options.map(o=>o.value);
  t.sport('futbol');
  assert.deepEqual(choices('market'),['','1X2','HALF_WINNER','COR']);
  assert.ok(t.buttons.every(button=>!button.hidden));
  t.choose('1X2');t.open();
  t.sport('tennis');
  assert.equal(t.el('dm-extras').hidden,true);
  assert.equal(t.api.active(),false);
  assert.deepEqual(choices('market'),['','1X2','HDP']);
  assert.equal(t.el('dm-market').options[1].text,'Νικητής αγώνα');
  assert.ok(t.buttons.slice(1).every(button=>button.hidden));
  t.change('market','1X2');t.open();
  assert.deepEqual(choices('period'),['','FT']);
  assert.deepEqual(choices('selection'),['','HOME','AWAY']);
  assert.equal(t.el('dm-selection').options[1].text,'Παίκτης 1');
  t.change('selection','HOME');
  t.change('market','');
  assert.equal(t.api.active(),false);
  t.sport('futbol');
  assert.equal(t.api.criteria().quick,'1X2');
  t.run('moveMode="patterns"');t.api.sync();
  assert.equal(t.el('drop-market-filter').hidden,true);
  assert.equal(t.api.active(),false);
});

test('The main market menu folds native keys, keeps unverified codes accessible and restores old profiles',()=>{
 const t=scanner();
 t.ctx.wideDropRows.facets=()=>({market:['G19','BTTS','both_teams_to_score','12|0-0','12|1-1','G888','G15','prop_home_total']});
 t.sport('futbol');t.open();
 const choices=id=>t.el('dm-'+id).options.map(o=>o.value);
 assert.deepEqual(choices('market'),['','BTTS','HDP','HOME_GOALS','aces']);
 assert.deepEqual(choices('raw'),['','G888']);
 t.change('raw','G888');
 assert.equal(t.api.matches({mtype:'G888'}),true);
 assert.equal(t.api.matches({mtype:'G19'}),false);
 assert.ok(!t.el('dm-market').options.some(o=>o.text.includes('G888')));
 t.change('market','');
 assert.equal(t.api.active(),false);
 t.run('F.dropMarket={market:"G15",selection:"T11",line:1.5}');
 t.api.sync();
 assert.equal(t.api.matches({...drop,mtype:'prop_home_total'}),true);
 assert.equal(t.api.matches({...drop,mtype:'G15',selection:'T12'}),false);
 assert.equal(t.api.matches({...drop,mtype:'G62',selection:'T13'}),false);
 assert.equal(t.api.matches({...drop,mtype:'TOT'}),false);
 t.run('F.dropMarket={market:"12|2-1",selection:"HOME"}');
 t.api.sync();
 assert.equal(t.api.criteria().market,'HDP');
 assert.equal(t.api.criteria().period,'2-1');
 assert.equal(t.api.matches({...drop,mtype:'12|1-1',period:'1-1',selection:'HOME'}),false);
 assert.equal(t.api.matches({...drop,mtype:'12|2-1',period:'2-1',selection:'HOME'}),true);
 assert.equal(t.run("marketText({mtype:'G2854',period:'UNSPECIFIED',selection:'T3830',line:0.75},fixture)"),
   'Ασιατικό χάντικαπ · Φιλοξενούμενη +0.75');
});

test('Missing periods have no prefix or extra separator in market captions, while real periods stay distinct',()=>{
 const t=scanner();
 const caption=period=>t.run(`marketText({mtype:'both_teams_to_score',selection:'NO',period:${JSON.stringify(period)}},fixture)`);
 assert.equal(caption('UNSPECIFIED'),'Να σκοράρουν και οι δύο · Όχι');
 t.ctx.slEnglish=true;
 for(const period of ['UNSPECIFIED',null,undefined,''])assert.equal(caption(period),'Both teams to score · No');
 assert.equal(caption('FT'),'Match · Both teams to score · No');
 assert.equal(caption('1H'),'1st half · Both teams to score · No');
 assert.equal(caption('2H'),'2nd half · Both teams to score · No');
 t.ctx.slEnglish=false;
 t.run(part("function incidentMarket(","function reportedPrices("));
 assert.equal(t.run("incidentMarket({mtype:'TOT',period:'UNSPECIFIED',line:2.5},fixture)"),'Σύνολο γκολ · 2.5');
});

test('Half Time Winner is directly selectable, stays on the first half for a pick, and persists',()=>{
 const store=new Map(),t=scanner(store);
 t.sport('futbol');
 t.run('movesBy={5:[{period:"H1",mtype:"1X2",selection:"HOME"},{period:"FT",mtype:"1X2",selection:"AWAY"}]}');
 t.open();
 t.change('market','HALF_WINNER');
 const win={period:'H1',mtype:'1X2',selection:'HOME'};
 assert.equal(t.api.matches(win),true);
 assert.equal(t.api.matches({...win,period:'FT'}),false);
 assert.equal(t.api.matches({...win,period:'UNSPECIFIED'}),false);
 assert.equal(t.api.matches({...win,mtype:'HTFT'}),false);
 assert.equal(t.api.matches({...win,mtype:'TOT'}),false);
 t.change('selection','HOME');
 assert.equal(t.api.matches({...win,selection:'DRAW'}),false);
 const next=scanner(store);
 assert.equal(next.el('dm-market').value,'HALF_WINNER');
 assert.equal(next.api.matches(win),true);
 assert.equal(next.api.matches({...win,selection:'AWAY'}),false);
 assert.equal(next.run("marketText({mtype:'1X2',period:'H1',selection:'HOME'},fixture)"),'Νικητής ημιχρόνου · Γηπεδούχος');
 next.open();next.change('period','FT');
 assert.equal(next.api.matches(win),false);
 assert.equal(next.api.matches({...win,period:'FT'}),true);
});
test('Count cards, not books or lines. The active option uses the exact pick and alternatives remain available',()=>{
 const t=scanner();
 t.sport('futbol');t.open();
 t.ctx.wideDropRows.facets=()=>({market:['1X2','HALF_WINNER','BTTS','TOT','HDP','CRD']});
 t.api.sync();
 const labels=()=>Object.fromEntries(t.el('dm-market').options.map(o=>[o.value,o.text.match(/\(([^()]*)\)$/)?.[1]]));
 const a={mtype:'1X2',period:'H1',selection:'AWAY'},b={mtype:'G19',period:'FT',selection:'T180'};
 const rows=[a,b,{...b,mtype:'BTTS'},{...drop},{...drop,line:2.5},{...drop,book:'OTHER'}];
 let tally=t.api.counter();
 tally.add(1,rows,rows,1);
 tally.add(1,rows,rows,1);
 tally.add(2,[a],[a],1);
 tally.publish();
 assert.deepEqual(labels(),{'':'2','1X2':'2','HALF_WINNER':'2','BTTS':'1','TOT':'1','HDP':'0','CRD':'0','aces':'0'});
 t.change('market','HALF_WINNER');t.change('selection','HOME');
 tally=t.api.counter();
 tally.add(1,rows,[],1);
 tally.publish();
 assert.equal(labels().HALF_WINNER,'0');
 assert.equal(labels()[''],'1');
 assert.equal(labels().TOT,'1');
 t.change('market','TOT');
 tally=t.api.counter(true);
 tally.add(1,rows,[drop],1);
 tally.publish(false,p=>p.marketLead.mtype==='TOT');
 assert.equal(labels().TOT,'1');
 assert.equal(labels().HALF_WINNER,'0');
 t.ctx.wideDropRows.ready=()=>false;
 tally=t.api.counter();
 tally.add(1,rows,[drop],1);
 tally.publish();
 assert.equal(labels().TOT,'≥1');
 assert.equal(labels().CRD,'…');
});

test('Multiple sports show their union, keep group profiles separate, and survive reload',()=>{
  const store=new Map(),t=scanner(store);
  t.sport('futbol');t.run('F.minDrop=20');t.choose('OVER15');
  t.run('changeSports(["futbol","new_sport","new_sport"])');
  assert.deepEqual(t.ids(),[5,700]);
  assert.equal(t.api.active(),false);
  assert.equal(t.el('drop-market-filter').hidden,true);
  assert.equal(t.run('sportFilter'),'');
  assert.equal(t.run('F.minDrop'),3);
  const groupScope=t.run('boardScope()');
  t.run('F.minDrop=11;saveBoardPrefs()');
  t.run('changeSports(["basket","futbol"])');
  assert.deepEqual(t.ids(),[5]);
  t.run('changeSports(["new_sport","futbol"])');
  assert.deepEqual(t.ids(),[5,700]);
  assert.equal(t.run('F.minDrop'),11);
  assert.notEqual(t.run('boardScope()'),groupScope);
  const reopened=scanner(store);
  assert.deepEqual(Array.from(reopened.run('selectedSports')),['futbol','new_sport']);
  assert.deepEqual(reopened.ids(),[5,700]);
  reopened.sport('futbol');
  assert.equal(reopened.run('F.minDrop'),20);
  assert.equal(reopened.api.criteria().quick,'OVER15');
  reopened.sport('');
  assert.deepEqual(reopened.ids(),[5,700]);
  assert.equal(reopened.run('F.minDrop'),3);
});

const odds=t=>Array.from(t.run('[F.oddsMin,F.oddsMax,F.cardOddsMin,F.cardOddsMax,F.worldRules.oddsMin,F.worldRules.oddsMax]'));
const sharedLimits=[1.6,8,1.6,3,1.2,5.5];

test('The visible legacy odds follow single, combined and all sports without replacing sport filters',()=>{
  const store=new Map([['sl-board',JSON.stringify({sports:['tennis','futbol'],sportProfiles:{
    'sport:':{filters:{}},
    'sport:futbol':{filters:{oddsMin:1.3,oddsMax:6.8,cardOddsMin:1.7,cardOddsMax:2.4,minDrop:15}},
    'sports:["basket","futbol"]':{filters:{minDrop:11},tabs:{pre:{mode:'any'}}},
    'sports:["futbol","tennis"]':{filters:{oddsMin:1.6,oddsMax:8,cardOddsMin:1.6,cardOddsMax:3,
      worldRules:{oddsMin:1.2,oddsMax:5.5},minDrop:20}}
  }})]]);
  const t=scanner(store);
  assert.deepEqual(odds(t),sharedLimits);
  t.sport('futbol');
  assert.deepEqual(odds(t),sharedLimits);
  assert.equal(t.run('F.minDrop'),15);
  t.sport('');
  assert.deepEqual(odds(t),sharedLimits);
  t.run('changeSports(["futbol","basket"])');
  assert.deepEqual(odds(t),sharedLimits);
  assert.equal(t.run('F.minDrop'),11);
  assert.equal(t.run('moveMode'),'drops');
  const reopened=scanner(store);
  assert.deepEqual(odds(reopened),sharedLimits);
  reopened.run('oddsMemory.link(false);saveBoardPrefs()');
  assert.deepEqual(odds(reopened),[1,0,null,null,1,0]);
  reopened.sport('futbol');
  assert.deepEqual(odds(reopened),[1.3,6.8,1.7,2.4,1,0]);
  reopened.run('changeSports(["tennis","futbol"])');
  assert.deepEqual(odds(reopened),sharedLimits);
  assert.equal(reopened.run('F.minDrop'),20);
});

test('Switching sharing back on uses the displayed limits and retains the individual profiles',()=>{
  const store=new Map(),t=scanner(store);
  t.sport('futbol');
  t.run('oddsMemory.link(false);F.oddsMin=1.605;F.cardOddsMax=3.25;saveBoardPrefs()');
  t.run('changeSports(["futbol","basket"]);F.oddsMax=8;F.cardOddsMin=1.7;saveBoardPrefs()');
  const other=scanner(store);
  assert.equal(other.run('oddsMemory.linked'),false);
  assert.deepEqual(odds(other),[1,8,1.7,null,1,0]);
  other.sport('futbol');
  other.run('oddsMemory.link(true);saveBoardPrefs();changeSports(["basket","futbol"])');
  assert.deepEqual(odds(other),[1.605,0,null,3.25,1,0]);
  other.run('F.cardOddsMax=null;saveBoardPrefs()');
  const reload=scanner(store);
  assert.deepEqual(odds(reload),[1.605,0,null,null,1,0]);
  reload.run('oddsMemory.link(false);saveBoardPrefs()');
  assert.deepEqual(odds(reload),[1,8,1.7,null,1,0]);
  reload.sport('futbol');
  assert.deepEqual(odds(reload),[1.605,0,null,3.25,1,0]);
});

test('A stale tab cannot erase newer prices by searching or editing another range',()=>{
  for(const linked of [true,false]){
    const store=new Map(),a=scanner(store);
    if(!linked)a.run('oddsMemory.link(false);saveBoardPrefs()');
    const b=scanner(store);
    a.run('F.oddsMin=1.6;F.oddsMax=8;saveBoardPrefs()');
    b.run('searchText="cup";saveBoardPrefs()');
    assert.deepEqual(odds(b),[1.6,8,null,null,1,0]);
    a.run('F.cardOddsMin=1.6;F.cardOddsMax=3;saveBoardPrefs()');
    b.run('F.worldRules.oddsMin=1.2;F.worldRules.oddsMax=5.5;saveBoardPrefs()');
    assert.deepEqual(odds(scanner(store)),sharedLimits);
  }
});
