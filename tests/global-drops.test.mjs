import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import leagueScope from '../league-scope.js';
import fixturePhase from '../fixture-phase.js';
const source=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const app=source('app.js');
function check(){
 const env={document:{getElementById:()=>({})},localStorage:{getItem:()=>null},F:{minDrop:3,hoursMin:0,hoursMax:72},
   moveMode:'drops',sportFilter:'',filter:'pre',searchText:'',imminent:true,sportTabs:{},
   favoritesOnly:true,favorites:new Set(),confirmedOnly:true,leagueScope,fixturePhase,leagueKey:e=>e.league,observationKey:a=>a.id,
   archiveScope:()=>({primary:{desired:1}}),bookmakerCount:()=>1,buildAlerts:e=>e.alerts};
 env.sportAllowed=s=>!env.sportFilter||env.sportFilter===s;
 env.sportScope=()=>env.sportFilter;
 vm.runInNewContext(source('global-drops.js')+'\n'+app.slice(app.indexOf('function boardAlerts'),app.indexOf('function historicalPre')),env);
 return env;
}
const a={stage:'pre',book:'STOIXIMAN',books:['STOIXIMAN'],type:'price',ot:1.75,of:2,ts:new Date().toISOString()};
const e={sport:'futbol',league:'New Division',start_ts:new Date(Date.now()+90*3600000).toISOString(),
 status:'pre',alerts:[a,{...a,stage:'live'},{...a,lineChanged:true},{...a,type:'reversal'},{...a,ot:2.05}]};
test('Worldwide drops include unfamiliar leagues, later kickoffs and single sources without changing personal filters',()=>{
 const ctx=check();
 assert.equal(ctx.boardAlerts(e).length,1);
 assert.equal(ctx.imminent,true);
 ctx.filter='live';assert.equal(ctx.boardAlerts(e).length,0);
 assert.equal(ctx.boardAlerts({...e,status:'live',updated_at:a.ts}).length,2);
 ctx.filter='pre';vm.runInNewContext('worldwide=false;',ctx);
 assert.equal(ctx.boardAlerts(e).length,0);
});
test('Worldwide drops respect active sport and search, independent of how many items are drawn',()=>{
 const ctx=check();
 ctx.searchText='new division';assert.equal(ctx.boardAlerts(e).length,1);
 ctx.searchText='other';assert.equal(ctx.boardAlerts(e).length,0);
 ctx.searchText='';ctx.sportFilter='basket';assert.equal(ctx.boardAlerts(e).length,0);
 ctx.sportFilter='';
 assert.equal(ctx.listPage(Array(2000).fill(e)).length,90);
});
test('The 24h view keeps older results available through deliberate history paging',()=>{
 const ctx=check(),past={...e,alerts:[{...a,ts:new Date(Date.now()-90000000).toISOString()}]};
 assert.equal(ctx.boardAlerts(past).length,0);
 ctx.archiveScope=()=>({primary:{desired:2}});
 assert.equal(ctx.boardAlerts(past).length,1);
});

const lead={...a,mtype:'HDP',selection:'HOME',period:'FT',book:'CROWN',eventId:8};
const shift={...lead,lineChanged:true,lf:0,lt:-.25,type:'line',stage:'pre',baselineStage:'pre',
 ts:new Date(Date.parse(a.ts)-5000).toISOString()};
test('Drop stays primary even with a newer line, and line-only games are opt-in',()=>{
 const ctx=check(),drop={...lead,ts:new Date(Date.parse(a.ts)-10000).toISOString()};
 const match={...e,alerts:[shift,drop]};
 assert.equal(ctx.boardAlerts(match)[0],drop);
 assert.equal(ctx.boardAlerts({...e,alerts:[shift]}).length,0);
 vm.runInNewContext('includeLineOnly=true',ctx);
 assert.equal(ctx.boardAlerts(match)[0],drop);
 assert.equal(ctx.boardAlerts({...e,alerts:[shift]})[0],shift);
 assert.equal(ctx.boardAlerts({...e,alerts:[{...shift,lf:null}]}).length,0);
});
test('Related lines never cross match, stage, period, team revision, age or invalid baselines',()=>{
 const ctx=check();
 for(const attrs of [{eventId:9},{stage:'live'},{period:'1H'},{baselineStage:'live'},{lt:null},{lf:shift.lt},
  {mtype:'1X2'},{ts:'bad'},{ts:new Date(Date.now()-90000000).toISOString()}]){
  assert.equal(ctx.lineForDrop(lead,[{...shift,...attrs}]),null);
 }
 const fixtureSnapshot={id:8,sport:'futbol',home:'team',away:'away'};
 assert.equal(ctx.lineForDrop({...lead,fixtureSnapshot},[{...shift,fixtureSnapshot:{...fixtureSnapshot,away:'away U19'}}]),null);
});
test('Only one related side is displayed. Same book and side win over mirrored entries.',()=>{
 const ctx=check();
 const away={...shift,selection:'AWAY',lt:.25},another={...shift,book:'OTHER'};
 assert.equal(ctx.lineForDrop(lead,[away,another,shift]),shift);
 assert.equal(ctx.lineForDrop({...lead,selection:'AWAY'},[away,shift]),away);
 assert.equal(ctx.lineNumber('HDP',.25),'+0.25');
 assert.equal(ctx.lineNumber('HDP',0),'0');
 assert.equal(ctx.lineNumber('TOT',2.5),'2.5');
 assert.equal(ctx.lineForDrop(shift,[lead]),null);
});
test('Line tab is removed and the new toggle is stored per sport and phase',()=>{
 assert.ok(!source('index.html').includes('data-mode="lines"'));
 assert.ok(source('index.html').includes('id="includeLines"'));
 const env={sportTabs:{pre:{mode:'lines'}},filter:'pre',movementModes:['drops','patterns','any']};
 vm.runInNewContext(app.slice(app.indexOf('function restoreTabOptions'),app.indexOf('function saveBoardPrefs'))+'\nrestoreTabOptions();',env);
 assert.equal(env.moveMode,'drops');assert.equal(env.includeLineOnly,true);
 env.filter='live';env.restoreTabOptions();assert.equal(env.includeLineOnly,false);
});

test('The displayed line adds a source to the card without confirming the price',()=>{
 const ctx=check(),other={...shift,book:'OTHER',books:['OTHER']};
 const first={...lead,books:['CROWN']},match={...e,alerts:[first,other]};
 ctx.bookmakerCount=books=>new Set(books).size;
 const card=ctx.cardData(match,[first]);
 assert.equal(card.books,2);assert.equal(card.moves,2);
 assert.equal(first.books.length,1);
 assert.equal(ctx.cardData(match,[first,other]).moves,2);
 assert.equal(ctx.cardData({...e,alerts:[first]},[first]).books,1);
});

test('Next hour uses current kickoff, not an archived near-kickoff drop, including in global mode',()=>{
 const ctx=check(),now=Date.now();
 const item=(offset,attrs={})=>({...e,start_ts:new Date(now+offset).toISOString(),...attrs});
 assert.equal(ctx.startsWithinHour(item(3600000),now),true);
 assert.equal(ctx.startsWithinHour(item(3600001),now),false);
 assert.equal(ctx.startsWithinHour(item(0),now),false);
 ctx.sportTabs.pre={nextHourWorld:true};
 assert.equal(ctx.boardAlerts(item(600000)).length,1);
 for(const x of [item(-10000),item(7200000),item(600000,{status:'live'}),item(600000,{status:'finished'}),
  {...e,start_ts:null},item(600000,{alerts:[{...a,stage:'live'}]})])assert.equal(ctx.boardAlerts(x).length,0);
 ctx.sportTabs.pre.nextHourWorld=false;
 assert.equal(ctx.boardAlerts(item(-10000)).length,0);
 ctx.filter='history';assert.equal(ctx.boardAlerts(item(-10000)).length,2);
});
test('Direct Live shortcut opens pre-match without leaking started matches when unchecked',()=>{
 const ctx=check();
 Object.assign(ctx,{filter:'live',closeMatch(){},restoreTabOptions(){},applyBoardPrefs(){},favoritesOnly:false,confirmedOnly:false});
 vm.runInNewContext('worldwide=false;',ctx);
 ctx.changeHourFilter(true);
 assert.equal(ctx.filter,'pre');assert.ok(ctx.nextHourActive());
 const old={...e,start_ts:new Date(Date.now()-60000).toISOString(),status:'live',alerts:[{...a,ts:new Date(Date.now()-450000).toISOString()}]};
 assert.equal(ctx.boardAlerts(old).length,0);
 ctx.changeHourFilter(false);assert.equal(ctx.boardAlerts(old).length,0);
 ctx.filter='history';assert.equal(ctx.boardAlerts(old).length,1);
 ctx.filter='signals';ctx.changeHourFilter(true);
 assert.equal(ctx.boardAlerts({...e,start_ts:new Date(Date.now()+300000).toISOString()}).length,1);
 ctx.filter='live';assert.equal(ctx.nextHourActive(),false);
});
test('Next hour beside search uses the current view and stays in sync with the filter drawer',()=>{
 const ctx=check(),nodes=new Map();
 const element=()=>({firstChild:{},parentElement:{},append(){},prepend(){},remove(){},
  setAttribute(k,v){this[k]=v},querySelectorAll:()=>[],querySelector:()=>element()});
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)};
 ctx.document={body:element(),createElement:element,getElementById:get,querySelector:element};
 Object.assign(ctx,{slEnglish:true,sportSelectionSummary:()=>'All sports',pickerScope:()=>({}),
  applyBoardPrefs(){ctx.classicFilters.sync()},searchText:'new division'});
 vm.runInNewContext(source('classic-filters.js'),ctx);
 const button=get('cf-next-hour');
 assert.equal(button.hidden,false);
 assert.equal(button['aria-pressed'],'false');
 button.onclick();
 assert.equal(ctx.sportTabs.pre.nextHourWorld,true);
 assert.equal(button['aria-pressed'],'true');
 assert.equal(ctx.boardAlerts(e).length,0);
 ctx.changeHourFilter(false);
 assert.equal(button['aria-pressed'],'false');
 assert.equal(ctx.boardAlerts(e).length,1);
 assert.equal(ctx.searchText,'new division');
 for(const phase of ['live','history','pre']){
  ctx.filter=phase;ctx.classicFilters.sync();
  assert.equal(button.hidden,phase!=='pre');
 }
});
test('Next hour is retained per view on save and restore',()=>{
 const ctx=check();
 const {filter}=ctx;
 Object.assign(ctx,{applyBoardPrefs(){},boardPrefs:{sportProfiles:{}},selectedSports:[],activeSportKey:()=> 'sport:'+ctx.sportFilter,
   readSettings:()=>({}),includeLineOnly:false,includeQuiet:false,movementModes:['any','drops','patterns']});
 ctx.changeHourFilter(true);
 vm.runInNewContext(app.slice(app.indexOf('function restoreTabOptions'),app.indexOf('let events='))+'\nsaveBoardPrefs();',ctx);
 const profiles=JSON.parse(JSON.stringify(ctx.boardPrefs.sportProfiles));
 assert.equal(profiles['sport:'].tabs[filter].nextHourWorld,true);
 ctx.sportTabs=profiles['sport:'].tabs;
 ctx.restoreTabOptions();
 assert.equal(ctx.nextHourActive(),true);
});

function trail(){
 const ctx=check();
 vm.runInNewContext(source('alerts.js')+'\nglobalThis.paths=linePaths;',ctx);
 return ctx.paths;
}
const sample={...shift,rawId:636365,sourceId:1437511,lf:-3,lt:-4.5,book:'BET365_MOVI',period:'B365_GAME'};
const response={previous:-3,end:-4.5,stage:'pre',event:1437511,book:'BET365_MOVI',market:'HDP',period:'B365_GAME',side:'HOME',source:'movi:7',history:[-9.5,-8,-6.5,-5,-6,-3]};
test('A reversal preserves both the first spread and the last step',()=>{
 const {format,path}=trail();
 const line=path(sample,response);
 assert.equal(format(sample,line),'-9.5 → -3 → -4.5');
 assert.equal(format(sample,line,true),'-9.5 → -8 → -6.5 → -5 → -6 → -3 → -4.5');
 assert.equal(format(sample,path(sample,{...response,history:[-9.5,-9.5,-8,-3]}),true),'-9.5 → -8 → -3 → -4.5');
 assert.equal(format(sample,path(sample,{...response,history:[]})),'-3 → -4.5');
});
test('Reject mixed sources, cross-phase claims, malformed points and later prices',()=>{
 const {path}=trail();
 for(const patch of [{stage:'live'},{book:'CROWN'},{period:'1H'},{side:'AWAY'},{market:'TOT'},
  {event:42},{previous:-9.5},{end:-1},{history:[-4,null]}])assert.equal(path(sample,{...response,...patch}),null);
});
test('Handle a zero handicap, home-relative away sign and return to origin',()=>{
 const {format,path}=trail();
 const away={...sample,book:'CROWN',selection:'AWAY',lf:.5,lt:0};
 assert.equal(format(away,path(away,{...response,side:'AWAY',source:'is:123',book:'CROWN',history:[0,-.25,-.5],previous:-.5,end:0})),'0 → +0.5 → 0');
 assert.equal(format(sample,[-1,-1.5,-1]),'-1 → -1.5 → -1');
});
test('When matching a winner, prefer its own handicap before a same-book total',()=>{
 const ctx=check(),winner={...lead,mtype:'1X2'};
 const total={...shift,mtype:'TOT',selection:'OVER',ts:new Date().toISOString()};
 assert.equal(ctx.lineForDrop(winner,[total,shift]),shift);
});
