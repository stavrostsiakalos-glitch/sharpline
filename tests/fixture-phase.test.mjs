import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import fixturePhase from '../fixture-phase.js';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const app=read('app.js');
const base=Date.parse('2026-12-12T13:00:00+02:00');
const at=offset=>new Date(base+offset).toISOString();
const pre={id:1,status:'pre',start_ts:at(30000),updated_at:at(-30000)};
const playing={...pre,status:'live',updated_at:at(30000)};
const finished={...playing,status:'ended',updated_at:at(45000)};
test('Time alone closes Pre-match but never invents live coverage or a result',()=>{
 assert.equal(fixturePhase.phase(pre,base+29999),'pre');
 assert.equal(fixturePhase.phase(pre,base+30000),'history');
 assert.equal(fixturePhase.ended(pre),false);
 assert.equal(fixturePhase.phase({...pre,start_ts:null},base),'history');
 assert.equal(fixturePhase.phase({...pre,start_ts:'unknown'},base),'history');
 assert.equal(fixturePhase.phase({...pre,start_ts:at(3600000)},base+60000),'pre');
 assert.equal(fixturePhase.phase({...pre,snapshotOnly:true},base),'history');
 assert.equal(fixturePhase.phase({...playing,snapshotOnly:true},base+40000),'history');
});
test('A confirmed early start, stale clock, renewed coverage and final status are disjoint',()=>{
 assert.equal(fixturePhase.phase({...playing,updated_at:at(0)},base),'live');
 assert.equal(fixturePhase.phase(playing,base+929999),'live');
 assert.equal(fixturePhase.phase(playing,base+930000),'history');
 assert.equal(fixturePhase.phase({...playing,updated_at:at(931000)},base+931000),'live');
 assert.equal(fixturePhase.phase(finished,base+45000),'history');
 assert.equal(fixturePhase.phase({...finished,start_ts:at(999999)},base),'history');
});
test('The local clock also refreshes boundaries without new prices',()=>{
 assert.equal(fixturePhase.boundary([pre],base),base+30000);
 assert.equal(fixturePhase.boundary([pre],base+30000),Infinity);
 assert.equal(fixturePhase.boundary([playing],base+31000),base+930000);
 assert.equal(fixturePhase.boundary([{...pre,start_ts:at(3605000)}],base),base+5000);
});
function board(){
 const env={Date:class extends Date{static now(){return env.now}},now:base,
   filter:'pre',F:{hoursMin:0,hoursMax:72},imminent:false,moveMode:'drops',sportTabs:{},
   includeLineOnly:false,confirmedOnly:false,includeQuiet:false,withinSelection:()=>true,
   sportFilter:'',favoritesOnly:false,leagueScope:{search:()=>true},searchText:'',
   worldOn:()=>env.world,world:true,buildAlerts:e=>e.alerts,hotEvents:new Map(),
   historicFixture:()=>({stage:'pre'}),boardMatches:[]};
 env.sportAllowed=s=>!env.sportFilter||env.sportFilter===s;
 vm.runInNewContext(read('fixture-phase.js')+'\n'+app.slice(app.indexOf('function boardAlerts'),app.indexOf('function beep')),env);
 return env;
}
test('The same drop follows its fixture and keeps its pre-match label in both views',()=>{
 const alert={id:'drop',stage:'pre',ot:1.55,of:2,ts:at(-60000),fixtureSnapshot:pre};
 const other={...alert,id:'live',stage:'live',ts:at(33000)};
 for(const world of [true,false]){
   const ctx=board();ctx.world=world;
   for(const [fixture,t,phase,alerts] of [[pre,0,'pre',[alert]],[playing,31000,'live',[alert]],
     [playing,34000,'live',[other,alert]],[finished,45000,'history',[other,alert]]]){
     ctx.now=base+t;ctx.boardMatches=[{...fixture,alerts}];
     for(const tab of ['pre','live','history']){
       ctx.filter=tab;
       assert.equal(ctx.visible().length,Number(tab===phase));
       assert.deepEqual(Array.from(ctx.boardAlerts(ctx.boardMatches[0])),tab===phase?alerts:[]);
     }
   }
   assert.equal(alert.stage,'pre');
 }
});
test('Pins, quiet records and a saved next-hour filter cannot resurrect a finished match',()=>{
 const ctx=board();ctx.world=false;ctx.includeQuiet=true;ctx.imminent=true;
 ctx.boardMatches=[{...finished,alerts:[],pinned:true}];
 ctx.now=base+90000;
 for(const tab of ['pre','live','history']){
   ctx.filter=tab;
   assert.equal(ctx.visible().length,Number(tab==='history'));
 }
 assert.equal(ctx.nextHourActive(),false);
});
test('A late archive response cannot replace a current status, even on a revised kickoff',async()=>{
 const env={document:{getElementById:()=>({}),addEventListener(){}},localStorage:{getItem:()=>null},
   hotEvents:new Map(),setTimeout:()=>123,refreshEventIndex(){},alertCache:new Map(),renderRows(){},renderDetail(){},
   sb:{from:()=>({select:()=>({in:async()=>({data:[finished]})})})}};
 vm.runInNewContext(read('board-history.js')+'\nthis.store=retained',env);
 env.unpackArchive({events:[pre],rows:[]});
 await env.readCurrentStatus();
 assert.equal(env.store.events.get(1).status,'ended');
 env.unpackArchive({events:[{...pre,updated_at:at(90000)}],rows:[]});
 assert.equal(env.store.events.get(1).status,'ended');
});
