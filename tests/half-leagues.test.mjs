import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import leagueScope from '../league-scope.js';
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=source('app.js'), alerts=source('alerts.js');
const api={slText:s=>s};
vm.runInNewContext(alerts+'\n'+app.slice(app.indexOf('const BOOKS ='),app.indexOf('const phases=')),api);
const r={book:'BOVADA',sourceId:42,eventId:42,period:'FT',mtype:'HTFT',selection:'1/2',lf:null,lt:null,
 of:26,ot:17,stage:'pre',baselineStage:'pre',ts:'2026-12-12T21:00:00Z'};

test('Two actual HT/FT combinations stay separate, including their labels',()=>{
 const rows=api.groupPriceMoves([r,{...r,selection:'2/1'}]);
 assert.equal(rows.length,2);
 assert.deepEqual(Array.from(rows,a=>api.marketText(a)).sort(),['Ημίχρονο / Τελικό · 1/2','Ημίχρονο / Τελικό · 2/1']);
 for(const patch of [{selection:'HOME'},{selection:'2/2'},{period:'1H'},{lt:0},{lf:0},{baselineStage:'live'}]){
  assert.equal(api.groupPriceMoves([{...r,...patch}]).length,0);
 }
 assert.equal(api.marketText({...r,period:'1H',mtype:'1X2',selection:'AWAY'}),'1ο ημίχρονο · 1X2 · Φιλοξενούμενη');
});
test('Two feeds from one operator do not count as a second confirmation',()=>{
 const h={...r,book:'BET365_5D',mtype:'HDP',selection:'AWAY',period:'1H',of:2,ot:1.75,lf:.25,lt:.25};
 const au={...h,book:'BET365_MOVI'};
 assert.equal(api.selectionLine(h.book,h.mtype,h.selection,h.lt,'movi:42'),.25);
 assert.equal(api.groupPriceMoves([h,au]).some(a=>a.type==='confirmed'),false);
 assert.equal(api.groupPriceMoves([h,{...h,book:'PINNACLE_PL',period:'FT'}]).length,2);
 const together=api.groupPriceMoves([h,au,{...h,book:'PINNACLE_PL'}]);
 assert.equal(together[0].type,'confirmed');
 assert.equal(together[0].books.length,2);
 assert.equal(api.groupPriceMoves([{...h,lt:.5}])[0].type,'line');
});
function board(storage){
 const env={localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},leagueScope,worldOn:()=>true};
 vm.runInNewContext(app.slice(app.indexOf('const phases='),app.indexOf('let events=[]'))+
   '\nlet includeLineOnly;\n'+app.slice(app.indexOf('const FDEF='),app.indexOf('const bookOn='))+
   '\n'+app.slice(app.indexOf('function withinSelection'),app.indexOf('function withinPrematchWindow')),env);
 return code=>vm.runInContext(code,env);
}
test('Lower Leagues is optional, local to each sport and reversible after reload',()=>{
 const storage=new Map();
 let run=board(storage);
 const match=l=>run("withinSelection({sport:'futbol',league:"+JSON.stringify(l)+"})");
 assert.ok(match('New competition'));
 run("setSportSelection(['futbol']);restoreSportProfile();F.lowerLeagues=true;F.minDrop=18;saveBoardPrefs()");
 run=board(storage);
 assert.equal(run('F.minDrop'),18);
 for(const l of ['Colombia Torneo BetPlay','Chile Primera B','Ecuador LigaPro Serie B','Thailand Division 2','Spain Tercera Group 14','England Championship']) assert.ok(match(l),l);
 for(const l of ['Ecuador LigaPro Serie A','Colombia Primera A','New competition','Croatia U19 League','UAE Reserve League']) assert.ok(!match(l),l);
 run("setSportSelection(['basket']);restoreSportProfile()");
 assert.equal(run('F.lowerLeagues'),false);
 run("setSportSelection(['futbol']);restoreSportProfile();F.lowerLeagues=false;saveBoardPrefs()");
 run=board(storage);
 assert.ok(match('New competition'));
 assert.equal(run('F.minDrop'),18);
});
test('Only old all-market profiles gain HT/FT automatically, narrower selections survive',()=>{
 const from=filters=>board(new Map([['sl-filters',JSON.stringify(filters)]]))('F.markets.includes("HTFT")');
 const markets=['HDP','TOT','1X2','COR','CRD'];
 assert.equal(from({markets}),true);
 assert.equal(from({markets,marketVersion:2}),false);
 assert.equal(from({markets:['1X2']}),false);
});
test('Saved profiles produce real sport options without stray colon labels',()=>{
 const run=board(new Map([['sl-board',JSON.stringify({sport:':futbol'})]]));
 assert.equal(run('sportFilter'),'futbol');
 assert.deepEqual(Array.from(run("savedSportNames({'sport:':{},'sport:futbol':{},'sport::futbol':{},'sport:table_tennis':{},junk:{}})")),['futbol','table_tennis']);
});
