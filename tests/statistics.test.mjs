import test from 'node:test';
import assert from 'node:assert/strict';
import stats from '../statistics.js';
const pick=(m,b,l,score='1-1')=>({s:'futbol',c:[1,'pre','FT',m,b,l],r:{score},o:2.2});
test('Asian quarters, away line and totals',()=>{
 assert.equal(stats.settle(pick('HDP','AWAY',0.25)).w,0.5);
 assert.equal(stats.settle(pick('HDP','HOME',-0.25)).net,-0.5);
 assert.equal(stats.settle(pick('TOT','UNDER',2.25)).w,0.5);
 assert.equal(stats.settle(pick('TOT','OVER',2)).net,0);
});
test('unknowns and pushes',()=>{
 const s=stats.summary([pick('TOT','OVER',2),pick('1X2','HOME',null),{...pick('1X2','HOME',null),r:null}]);
 assert.equal(s.pending,1);assert.equal(s.n,2);assert.equal(s.roi,'-50,0%');assert.equal(s.rate,'0,0%');
});
test('first half independent of final score',()=>{
 const x=pick('1X2','AWAY',null);x.c[2]='1H';
 assert.equal(stats.settle(x).net,undefined);
 x.r.periods=[{name:'1st Half',score:'0-1'}];assert.equal(stats.settle(x).w,1);
});
test('sets, not total points',()=>{
 const x=pick('1X2','HOME',null,'11-9,11-9,1-11,11-9');x.s='table_tennis';
 assert.deepEqual(stats.settle(x).points,[3,1]);
});

test('The Athens date and raw sport isolate every report even when two leagues have the same name',()=>{
 const x={...pick('1X2','HOME',null,'2-1'),at:'2026-12-11 23:59',league:'Cup',pace:{kind:'sudden'}};
 const a=[x,{...x,at:'2026-12-12 00:01'},{...x,s:'table_tennis',r:{score:'9-11,4-11,9-11'}}];
 const groups=stats.sportGroups(a,'2026-12-11');
 assert.deepEqual(groups.map(g=>[g.key,g.s.n,g.s.rate]),[['futbol',1,'100,0%'],['table_tennis',1,'0,0%']]);
 assert.equal(stats.groupResults(groups[1].list,'pace')[0].s.net,-1);
 assert.equal(stats.sportGroups(a,'2026-12-10').length,0);
 assert.equal(stats.sportGroups(a)[0].s.n,2);
});
test('Pace keeps sparse reads separate and counts pending results without inventing a loss',()=>{
 const x=pick('1X2','HOME',null,'2-1');
 const rows=[x,{...x,pace:null},{...x,pace:{kind:'unrecognized'}},{...x,pace:{kind:'gradual'},r:null},{...x,pace:{kind:'sudden'}}];
 const groups=stats.groupResults(rows,'pace');
 assert.deepEqual(groups.map(g=>[g.key,g.list.length,g.s.n,g.s.roi]),[
  ['sudden',1,1,'120,0%'],['gradual',1,0,'—'],['unknown',3,3,'120,0%']
 ]);
 assert.equal(groups.reduce((a,g)=>a+g.s.n,0),stats.summary(rows).n);
 assert.equal(stats.groupResults(rows,'pace',2)[0].key,'unknown');
 assert.equal(stats.groupResults([x],'pace')[0].s.roi,'—');
 assert.equal(stats.groupResults([x],'pace',0,'unknown').length,1);
 assert.deepEqual(stats.groupResults([],'pace'),[]);
});

test('Only pre-match contracts count, once across bookmakers, before filtering by source',()=>{
 const x={...pick('1X2','HOME',null,'2-1'),at:'2026-12-15 17:59',t:'2026-12-15 18:00',origin:'board',lead:1,b:'A',d:13};
 const rows=stats.prematchRows([
  {...x,b:'C',at:'2026-12-15 18:00',lead:0,d:24},x,{...x,b:'B',d:16},
  {...x,c:[2,'live','FT','1X2','HOME',null]},
  {...x,c:[3,null,'FT','1X2','HOME',null]},
  {...x,c:[4,'pre','FT','1X2','HOME',null],lead:-1},
  {...x,c:[5,'pre','FT','1X2','HOME',null],at:'2026-12-15 18:01',lead:null},
  {...x,c:[6,'pre','FT','1X2','HOME',null],lead:null,origin:undefined,b:'Old'},
  {...x,c:[7,'pre','FT','1X2','HOME',null],at:'2026-12-15 18:00',lead:0,b:'Exact'}
 ]);
 assert.deepEqual(rows.map(x=>x.b),['Exact','B','Old']);
 assert.equal(stats.sportGroups(rows,null,'board')[0].s.n,2);
 assert.equal(stats.sportGroups(rows,null,'legacy')[0].s.n,1);
 assert.equal(stats.sportGroups(rows)[0].s.n,3);
 assert.equal(stats.sportGroups([{...x,c:[1,'live','FT','1X2','HOME',null]}]).length,0);
});

test('Time to kickoff has strict boundaries and markets keep half and full time separate',()=>{
 const minutes=[0,14,15,59,60,179,180,719,720,1440,null,undefined];
 const rows=minutes.map(m=>({leadBand:stats.leadBand(m),grade:{}}));
 const groups=stats.groupResults(rows.reverse(),'leadBand');
 assert.deepEqual(groups.map(g=>g.list.length),[2,2,2,2,2,2]);
 assert.equal(groups[0].key,stats.leadBand(0));
 assert.equal(groups.at(-1).key,stats.leadBand(null));
 const x=pick('TOT','OVER',2);
 assert.notEqual(stats.marketOf(x),stats.marketOf({...x,c:[1,'pre','1H','TOT','OVER',2]}));
 assert.notEqual(stats.marketOf(x),stats.marketOf(pick('HDP','AWAY',2)));
});

test('Win and loss lists include Asian halves without changing ROI, coverage or hit-rate weights',()=>{
 const rows=[pick('1X2','HOME',null,'2-1'),pick('TOT','UNDER',2.25),pick('1X2','HOME',null),
  pick('HDP','HOME',-.25),pick('TOT','OVER',2),{...pick('1X2','AWAY',null),r:null},pick('COR','OVER',2)];
 const grades=rows.map(stats.settle);
 assert.deepEqual(grades.map(stats.outcomeOf),['win','halfWin','loss','halfLoss','push','pending','ungraded']);
 for(const [filter,n] of Object.entries({wins:2,losses:2,push:1,pending:1,ungraded:1,'':7}))
  assert.equal(grades.filter(g=>stats.matchesOutcome(g,filter)).length,n);
 const s=stats.summary(rows);
 assert.deepEqual([s.wins,s.losses,s.pushes,s.pending,s.ungraded],[2,2,1,1,1]);
 assert.deepEqual([s.n,s.coverage,s.rate,s.roi],[5,'71,4%','50,0%','6,0%']);
});

test('No fallback grade for unsafe scores, mismatched overtime rules or unusable odds',()=>{
 const x=pick('TOT','OVER',2);
 for(const record of [
  {...x,s:'basket'}, {...x,s:'basket',c:[1,'pre','GR_GAME','TOT','OVER',2]},
  {...x,r:{score:'3-1',ot:true}}, {...x,r:{score:'2-1',periods:{}}},
  {...x,r:{score:'unfinished'}},{...x,o:null},{...x,o:1},
  {...x,c:[1,'pre','1H','TOT','OVER',2]}, {...x,c:[1,'pre','FT','HDP','AWAY',.1]}
 ]){
  assert.equal(stats.outcomeOf(stats.settle(record)),'ungraded');
  assert.equal(stats.summary([record]).roi,'—');
 }
});

test('Unmatched fixtures are ungraded, pending requires a link when the status is available',()=>{
 const x={...pick('1X2','HOME',null),r:null};
 assert.equal(stats.outcomeOf(stats.settle(x)),'pending');
 assert.equal(stats.outcomeOf(stats.settle({...x,linked:true})),'pending');
 assert.equal(stats.outcomeOf(stats.settle({...x,linked:false})),'ungraded');
});

test('Exact cross-feed fixtures keep the first price even within the same minute',()=>{
 const x={...pick('1X2','DRAW',null),origin:'board',linked:true,lead:12,l:'League',h:'H',a:'A',
  at:'2026-12-15 17:47',sentAt:'2026-12-15T15:47:01.100001+00:00',kickoffAt:'2026-12-15T16:00:00+00:00',b:'MOVI',d:9};
 const y={...x,c:[2,...x.c.slice(1)],b:'5D',d:20,sentAt:'2026-12-15T15:47:01.100002+00:00'};
 for(const list of [[x,y],[y,x]])assert.deepEqual(stats.prematchRows(list),[x]);
 assert.deepEqual(stats.prematchRows([{...y,sentAt:x.sentAt},x]).map(a=>a.b),['5D']);
 for(const patch of [{h:'Other'},{a:'B'},{l:'League 2'},{s:'tennis'},{kickoffAt:'2026-12-15T16:01:00+00:00'},
    {c:[2,'pre','FT','1X2','HOME',null]},{c:[2,'pre','1H','1X2','DRAW',null]},{origin:'legacy'}]){
  assert.equal(stats.prematchRows([x,{...y,...patch}]).length,2);
 }
});
