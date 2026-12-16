import test from 'node:test';
import assert from 'node:assert/strict';
import stats from '../statistics.js';

const row=(s,score,extra={})=>({s,c:[42,'pre','FT','1X2','HOME',null],o:1.9,r:{score,...extra}});
function ungraded(r){
  assert.deepEqual(stats.settle(r),{ungraded:true},JSON.stringify(r));
  assert.equal(stats.summary([r]).n,0);
}

test('Unfinished sets, ambiguous match winners and retirement fragments have no outcome',()=>{
  for(const s of ['6-4,2-0','6-4,6-5','6-3,6-2,4-6','6-4,4-6','7-6,7-4','6-1,[10-5]',
    '6-4,4-6,[10-9]','6-2,6-3,ret','6-0,6-0,6-0,6-0','7-6(5),6-3(4)'])ungraded(row('tennis',s));
  for(const s of ['11-9,11-7,1-7','1-0,1-0','11-9,11-10','11-9,12-9','11-9,11-7,8-11',
    '11-9,11-9,','11-9,11-9,8-8','11-9,[11-2]'])ungraded(row('table_tennis',s));
});

test('Tennis supports straight sets, advantage games, deciding match tie-breaks and best of five',()=>{
  for(const [s,points] of [
    ['6-4, 7-6(4)',[2,0]],['6(3)-7, 5-7',[0,2]],['7-5,0-6,8-6',[2,1]],
    ['3-6,6-1,[11-13]',[1,2]],['6-3,4-6,10-4',[2,1]],['6-0,6-2,3-6,4-6,7-6',[3,2]]
  ])assert.deepEqual(stats.settle(row('tennis',s)).points,points,s);
});

test('Table tennis permits completed short matches and extended deuce games',()=>{
  for(const [s,points] of [
    ['11-9, 14-12',[2,0]],['9-11, 12-10, 4-11, 15-17',[1,3]],
    ['9-11,2-11,11-9,11-8,20-18,11-9',[4,2]]
  ])assert.deepEqual(stats.settle(row('table_tennis',s)).points,points,s);
});

test('Football rejects inconsistent regulation scores and grades extra time by the two halves only',()=>{
  const first={name:'1st Half',score:'0-1'},second={name:'2nd Half',score:'1-0'};
  const halves=[first,second];
  for(const periods of [halves,[first,first],[{...first,score:'0-3'}],[first,{...second,score:'unknown'}]]){
    ungraded(row('futbol','2-1',{periods}));
  }
  const match=row('futbol','2-1',{periods:halves,ot:true});
  assert.deepEqual(stats.settle(match).points,[1,1]);
  assert.deepEqual(stats.settle(row('futbol','1-1',{periods:halves})).points,[1,1]);
  match.c[2]='1H';
  assert.deepEqual(stats.settle(match).points,[0,1]);
  match.r.periods=[first,first];
  ungraded(match);
});

test('A malformed contract or invalid score cannot count in prematch grades',()=>{
  const r=row('futbol','2-0');
  for(const c of [null,[],[42,'live','FT','1X2','HOME',null],[42,'pre','FT','1X2','HOME',0]])ungraded({...r,c});
  for(const s of ['1-0 retired','0-','9'.repeat(400)+'-0','1.5-2'])ungraded(row('futbol',s));
});
