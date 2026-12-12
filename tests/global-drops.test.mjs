import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import leagueScope from '../league-scope.js';
const source=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const app=source('app.js');
function check(){
 const env={document:{getElementById:()=>({})},localStorage:{getItem:()=>null},F:{minDrop:3,hoursMin:0,hoursMax:72},
   moveMode:'drops',sportFilter:'',filter:'pre',searchText:'',imminent:true,imminentExceptions:new Set(),
   favoritesOnly:true,favorites:new Set(),confirmedOnly:true,leagueScope,leagueKey:e=>e.league,observationKey:a=>a.id,
   archiveScope:()=>({primary:{desired:1}}),bookmakerCount:()=>1,buildAlerts:e=>e.alerts};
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
 ctx.filter='live';assert.equal(ctx.boardAlerts(e).length,1);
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
