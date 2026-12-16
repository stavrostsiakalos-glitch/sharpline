import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBoard,marketFixture} from '../supabase/functions/poll-moviodds/normalize.ts';

const now=Date.parse('2026-12-16T11:00:00Z');
const iso=(ms=0)=>new Date(now+ms).toISOString();
const cases=[
  ['field_hockey','840000','','To Win Match',3,'B365_GAME',false],
  ['futsal','830125','To Win','To Win',2,'B365_GAME',false],
  ['floorball','900000','To Win','To Win',3,'FT',false],
  ['rugby_league','190053','Result','Game 3-Way',3,'FT',false],
  ['esports','1510501','To Win','Match Lines',2,'B365_GAME',true],
  ['tennis','67','Match','To Win',2,'FT',true]
];
function fixture([sport,group_id,line,group_name,ways,,live]){
  const sides=ways===3?['Home club','Away club','Draw']:['Home club','Away club'];
  return {id:'811',sport,home:sides[0],away:sides[1],league:'Championship',in_play:live,
    kickoff_utc:iso(live?-60000:60000),group_status:{[group_id]:{polled_at:iso(-500)}},
    quotes:sides.map((side,i)=>({side,fixture_id:'811',group_id,group_name,line,phase:live?'inplay':'prematch',
      odds_dec:2+i/10,ts:iso(-1200)}))};
}
const run=m=>normalizeBoard({matches:[m],match_count:1,server_time:iso()},now)[0];
const wide=m=>marketFixture(m,run(m)).quotes;

for(const spec of cases){
  const [sport,group,line,name,ways,period,live]=spec;
  test(sport+' accepts a complete '+name+' on both boards with matching keys',()=>{
    const m=fixture(spec),f=run(m);
    assert.deepEqual(f.readings.map(q=>q.selection),ways===3?['HOME','AWAY','DRAW']:['HOME','AWAY']);
    assert.ok(f.readings.every(q=>q.period===period&&q.mtype==='1X2'&&q.line===null&&
      q.as_of===iso(-500)&&q.quote_at===iso(-1200)));
    const prices=wide(m);
    assert.equal(prices.length,ways);
    const variant=JSON.stringify(line?[group,'',['line',line]]:[group,'']);
    assert.deepEqual(prices,f.readings.map(({selection,odds,quote_at})=>({
      book:'BET365_MOVI',period,market:'1X2',selection,line:null,odds,source_at:quote_at,
      primary_quote:true,subject:'',variant
    })));
  });
  test(sport+' rejects incomplete, stale, suspended, ambiguous, or mixed winner books',()=>{
    const m=fixture(spec);
    const reject=copy=>assert.deepEqual(run(copy).readings,[]);
    reject({...m,quotes:m.quotes.slice(1)});
    reject({...m,quotes:[...m.quotes,m.quotes[0]]});
    reject({...m,quotes:[...m.quotes,{...m.quotes[0],side:ways===2?'Draw':'Other'}]});
    for(const bad of [{stale:true},{suspended:true},{polled_at:iso(1)}])reject({...m,group_status:{[group]:bad}});
    for(const bad of [{fixture_id:'812'},{group_id:'0'},{group_name:'Set 3'},{line:'Line'},
      {phase:live?'prematch':'inplay'},{market_key:'points'},{period:'h1'},{player_id:42},
      {point:0},{line:0},{period:0},{market_key:0},{label:0},{phase:false},{period_index:2},
      {label:'Away club'},{label:'HOME CLUB'},{odds_dec:1},{ts:iso(1)},{suspended:true},
      ...(live?[{ts:iso(-61000)}]:[])]){
      const copy=structuredClone(m);
      Object.assign(copy.quotes[0],bad);
      reject(copy);
    }
    const phase=!live;
    reject({...m,in_play:phase,kickoff_utc:iso(phase?-60000:60000),
      quotes:m.quotes.map(q=>({...q,phase:phase?'inplay':'prematch'}))});
  });
}
test('An existing two-way family blocks the alternate even if incomplete or suspended',()=>{
  for(const [sport,group] of [['floorball','900134'],['rugby_league','190006']]){
    const m=fixture(cases.find(c=>c[0]===sport));
    const old=fixture([sport,group,'To Win',sport==='floorball'?'To Win':'Game',2,'B365_GAME',false]).quotes;
    assert.deepEqual(run({...m,quotes:[...m.quotes,old[0]]}).readings,[]);
    assert.deepEqual(run({...m,group_status:{[group]:{suspended:true}}}).readings,[]);
    assert.deepEqual(run({...m,group_status:{[group]:null}}).readings,[]);
    const both={...m,quotes:[...m.quotes,...old]};
    assert.deepEqual(run(both).readings.map(q=>q.period),['B365_GAME','B365_GAME']);
    const all=wide(both);
    assert.equal(all.length,5);
    assert.deepEqual(all.map(q=>q.primary_quote),[false,false,false,true,true]);
    assert.deepEqual(all.map(q=>q.period),['FT','FT','FT','B365_GAME','B365_GAME']);
  }
});
test('Live tennis has only a match winner even when the same group includes a set',()=>{
  const m=fixture(cases.find(c=>c[0]==='tennis'));
  m.score='1-0';m.polled_at=iso(-100);
  const set=m.quotes.map(q=>({...q,line:'Set 2',odds_dec:1.55}));
  const both={...m,quotes:[...m.quotes,...set]};
  assert.deepEqual(run(both).readings,run(m).readings);
  assert.equal(run(both).score_home,null);
  assert.deepEqual(wide(both).map(q=>q.primary_quote),[true,true,false,false]);
  assert.deepEqual(run({...m,quotes:set}).readings,[]);
  assert.deepEqual(run({...m,quotes:m.quotes.map(({side,...q})=>({...q,label:side}))}).readings,run(m).readings);
});
test('A mixed market board retains pre-match tennis and esports without promoting other lines',()=>{
  const tennis=fixture(['tennis','83','','To Win Match',2,'FT',false]);
  tennis.quotes=tennis.quotes.map(({side,...q})=>({...q,label:side}));
  const esports=fixture(['esports','1510001','To Win','Match Lines',2,'B365_GAME',false]);
  for(const [m,period,variant] of [[tennis,'FT','["83",""]'],[esports,'B365_GAME','["1510001","",["line","To Win"]]']]){
    const extras=m.quotes.map((q,i)=>({...q,group_id:'99',market_key:'spreads',period:'h1',point:i?1.5:-1.5}));
    const board={...m,quotes:[...m.quotes,...extras]};
    assert.equal(run(m).readings.length,2);
    assert.deepEqual(run(board).readings,run(m).readings);
    const rows=wide(board);
    assert.ok(rows.slice(0,2).every(q=>q.primary_quote&&q.period===period&&q.variant===variant));
    assert.deepEqual(rows.slice(2).map(q=>[q.period,q.market,q.selection,q.line,q.primary_quote]),
      [['1H','HDP','HOME',-1.5,false],['1H','HDP','AWAY',1.5,false]]);
  }
});
test('Map handicap and game/set prices stay in the wide stream with distinct contracts',()=>{
  for(const sport of ['esports','tennis']){
    const m=fixture(cases.find(c=>c[0]===sport));
    const line=sport==='tennis'?'Game 6':'Handicap';
    const other=m.quotes.map((q,i)=>({...q,line,...(sport==='esports'?{label:i?'+1.5':'-1.5'}:{})}));
    const board={...m,quotes:[...m.quotes,...other]};
    assert.deepEqual(run(board).readings,run(m).readings);
    const rows=wide(board);
    assert.equal(rows.length,4);
    assert.ok(rows.slice(2).every(q=>!q.primary_quote&&q.market===line&&q.period==='UNSPECIFIED'));
    assert.ok(rows.slice(2).every(q=>q.variant!==rows[0].variant));
  }
});
test('No fallback from ambiguous handball or three-way cricket to the two-way primary',()=>{
  for(const spec of [['handball','780001','To Win','Game',2],['cricket','1246','','To Win the Match',3]]){
    const m=fixture([...spec,'B365_GAME',false]);
    assert.deepEqual(run(m).readings,[]);
    assert.ok(wide(m).every(q=>!q.primary_quote));
  }
});
test('The live provider display keeps set strings and never converts them to game totals',()=>{
 const m={...fixture(cases.at(-1)),polled_at:iso(-500),score:'6-4,2-3 (30-15)'};
 assert.equal(run(m).live_label,m.score);
 assert.equal(run(m).label_time,iso(-500));
 assert.equal(run(m).score_home,null);
 for(const patch of [{score:'<b>1-2</b>'},{score:'unknown'},{score:'2'.repeat(121)},{polled_at:iso(-920000)},{polled_at:null},
   {in_play:false,kickoff_utc:iso(90000)}]){
   assert.equal(run({...m,...patch}).live_label,undefined);
 }
});
