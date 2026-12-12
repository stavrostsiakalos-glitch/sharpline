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