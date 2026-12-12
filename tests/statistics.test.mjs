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
