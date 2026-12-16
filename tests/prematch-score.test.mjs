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

const game=(sport,score,side='HOME',extra={})=>({...row(sport,score,extra),linked:true,
  c:[42,'pre','B365_GAME','1X2',side,null]});

test('Volleyball and badminton require a complete match, valid deuce and the correct deciding set',()=>{
  for(const [score,wins] of [
    ['25-16,25-19,25-18',[3,0]],['25-18,25-19,28-26',[3,0]],['20-25,18-25,23-25',[0,3]],
    ['25-22,23-25,19-25,25-12,16-14',[3,2]],['25-20,21-25,25-12,25-11',[3,1]]
  ]){
    for(const x of [row('volleyball',score),game('volleyball',score)]){
      assert.deepEqual(stats.settle(x).points,wins);
      assert.equal(stats.settle(x).w,Number(wins[0]===3));
    }
  }
  for(const score of ['25-17,25-20','25-22,25-19,25-24','25-19,22-25,15-11','25-21,25-18,25-12,10-25',
    '25-22,23-25,19-25,25-12,15-14','25-22,23-25,19-25,25-12,25-11','3-0'])ungraded(game('volleyball',score));
  for(const score of ['21-16,30-29','21-8,20-22,30-28'])assert.equal(stats.settle(game('badminton',score)).w,1);
  for(const score of ['21-19,21-20','21-19,31-29','21-17,20-22','21-12,21-15,21-17'])
    ungraded(game('badminton',score));
  ungraded(row('badminton','21-19,21-18'));
});

test('Three-way handball and bandy grade the regulation draw, never the overtime winner',()=>{
  const halves=[{name:'1st Half',score:'9-13'},{name:'2nd Half',score:'9-9'}];
  assert.equal(stats.settle(game('handball','18-22','AWAY',{periods:halves})).w,1);
  ungraded(game('handball','18-23','AWAY',{periods:halves}));
  for(const s of ['handball','bandy']){
    const score=s==='handball'?'22-22':'2-2';
    assert.equal(stats.settle(game(s,score,'DRAW')).w,1);
    assert.equal(stats.settle(game(s,score,'HOME')).l,1);
    ungraded(game(s,'3-2','HOME',{ot:true}));
    ungraded(game(s,'3-2','AWAY',{periods:[{name:'OT',score:'1-0'}]}));
    ungraded(row(s,score));
  }
  const periods=[halves[0],{...halves[1],score:'13-9'},{name:'OT',score:'2-1'}];
  assert.deepEqual(stats.settle(game('handball','24-23','DRAW',{ot:true,periods})).points,[22,22]);
  assert.equal(stats.settle(game('handball','24-23','HOME',{periods})).l,1);
});

test('Only finished unambiguous two-way game winners settle, with no side inferred from tied hockey or cricket',()=>{
  const periods=['1-0','0-1','0-0','0-1'].map((score,i)=>({name:i===3?'OT':'Period '+(i+1),score}));
  assert.equal(stats.settle(game('ice_hockey','1-2','AWAY',{ot:true,periods})).w,1);
  ungraded(game('ice_hockey','1-1','AWAY',{ot:true}));
  for(const [s,score] of [['ice_hockey','2-3'],['american_football','27-9'],['baseball','2-3'],
    ['australian_rules','86-92'],['rugby_union','12-11'],['rugby_league','24-8'],['snooker','2-4'],
    ['darts','6-4'],['mma','1-0'],['esports','0-1'],['floorball','8-6']]){
    const [home,away]=score.split('-').map(Number);
    assert.equal(stats.settle(game(s,score,'HOME',{status:'finished'})).w,Number(home>away),s);
    assert.equal(stats.settle(game(s,score,'AWAY')).w,Number(home<away),s);
    ungraded(game(s,score,'DRAW'));
    ungraded(game(s,'1-1'));
    ungraded(game(s,score,'HOME',{status:'unknown'}));
    ungraded({...game(s,score),linked:false});
    ungraded(row(s,score));
  }
  ungraded(game('mma','2-1'));
  ungraded(game('mma','1-0','HOME',{fight:{result:'no_contest'}}));
  for(const score of ['7/199,8/141','2-1'])ungraded(game('cricket',score));
});

test('Esports match maps, pending results and unsupported contracts stay distinct',()=>{
  const periods=[{name:'Map 1',score:'4-13'},{name:'Map 2',score:'10-13'}];
  assert.deepEqual(stats.settle(game('esports','0-2','AWAY',{periods})).points,[0,2]);
  ungraded(game('esports','1-0','AWAY',{periods}));
  ungraded(game('esports','0-2','AWAY',{periods:periods.slice(1)}));
  ungraded(game('esports','0-2','AWAY',{periods:[periods[0],periods[0]]}));
  const base=game('handball','19-23');
  assert.equal(stats.summary([{...base,r:null}]).pending,1);
  for(const c of [[42,'live','B365_GAME','1X2','HOME',null],[42,'pre','B365_GAME','TOT','OVER',20],
    [42,'pre','B365_GAME','HDP','HOME',0],[42,'pre','B365_GAME','1X2','HOME',0],
    [42,'pre','1H','1X2','HOME',null],[42,'pre','GR_GAME','1X2','HOME',null],[42,'pre','B365_GAME','1X2','HOME']])
    ungraded({...base,c});
  ungraded(game('unverified_sport','3-0'));
});
