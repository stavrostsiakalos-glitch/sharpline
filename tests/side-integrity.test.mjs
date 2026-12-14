import test from 'node:test';
import assert from 'node:assert/strict';
import guard from '../side-integrity.js';
import paths from '../price-path.js';

const at=n=>new Date(Date.parse('2026-12-14T06:45:16Z')+n*1000).toISOString();
const market={book:'PINNACLE_PL',mtype:'1X2',period:'FT',stage:'pre',line:null};
const move={...market,sourceId:1,ts:at(-364),collectedAt:at(0),baselineAt:at(-424),baselineStage:'pre'};
const home={...move,selection:'HOME',of:'10.170',ot:'1.055'};
const away={...move,selection:'AWAY',of:'1.054',ot:'10.170'};
const tick=(ts,odds,selection='HOME',event_id=1)=>({...market,event_id,selection,ts,odds});

test('a mirrored pair is identified immediately before grouping, including the reverse direction',()=>{
  const g=guard.create(assert.fail,assert.fail);
  const ordinary={...home,of:2.6,ot:1.98,collectedAt:at(-600),ts:at(-650),baselineAt:at(-780)};
  assert.deepEqual(g.inspect([home,away,ordinary],'tennis'),[ordinary]);
  assert.equal(g.suspectQuote(tick(at(0),1.055)),true);
  assert.equal(g.suspectQuote(tick(at(0),10.17,'AWAY')),true);
  assert.equal(g.suspectQuote(tick(at(1),1.055)),false);
  assert.equal(g.suspectQuote(tick(at(0),1.055,'HOME',2)),false);
  assert.equal(g.suspectQuote(tick(at(0),1.055,'AWAY')),false);
  assert.equal(g.blocks({...home,wide:true,collectedAt:at(-64)},'tennis'),true);
  assert.equal(g.blocks({...home,wide:true,subject:'Player A'},'tennis'),false);
  const reverse=r=>({...r,ts:at(100),collectedAt:at(180),of:r.ot,ot:r.of});
  assert.deepEqual(g.inspect([reverse(home),reverse(away)],'tennis'),[]);
});

test('only the exact pre-match tennis winner contract triggers verification',()=>{
  const g=guard.create(assert.fail,assert.fail);
  for(const patch of [{book:'PINNACLE'},{stage:'live'},{line:0},{lf:1},{mtype:'TOT'},
    {period:'1H'},{incident:true},{variant:'set'},{selection:'DRAW'},{sourceId:2**52}]){
    assert.equal(g.blocks({...home,...patch},'tennis'),false);
  }
  assert.deepEqual(g.inspect([home,away],'table_tennis'),[home,away]);
  assert.equal(g.blocks({...home,of:10.17,ot:3},'tennis'),false);
});

test('a large single-book drop survives missing, conflicting, asynchronous or non-mirrored evidence',async()=>{
  let done;
  const flushed=new Promise(resolve=>done=resolve);
  const data=[tick(at(-420),10.17),tick(at(-420),1.054,'AWAY'),tick(at(0),1.055),tick(at(0),7.5,'AWAY'),
    tick(at(0),10.17,'AWAY',2),tick(at(1),10.17,'AWAY'),{...tick(at(0),10.17,'AWAY'),period:'1H'}];
  const g=guard.create(async()=>data,done);
  for(const patch of [{sourceId:2},{collectedAt:at(1)},{baselineAt:at(-425)},{ot:7.5}]){
    g.inspect([home,{...away,...patch}],'tennis');
    assert.equal(g.hasSwap(1),false);
  }
  g.inspect([home,away,{...away,ot:7.5}],'tennis');
  await flushed;
  assert.equal(g.hasSwap(1),false);
  assert.equal(g.blocks(home,'tennis'),false);
  assert.equal(g.blocks({...away,sourceId:2},'tennis'),false);
});

test('a failed lookup releases single-book moves and does not cause a render/retry loop',async()=>{
  let done,reads=0;
  const flushed=new Promise(resolve=>done=resolve);
  const g=guard.create(async()=>{reads++;throw Error('timeout')},done);
  assert.equal(g.blocks(home,'tennis'),true);
  await flushed;
  assert.equal(g.blocks(home,'tennis'),false);
  assert.equal(reads,1);
});

test('a later mirrored quote cannot turn a previous real step into a much larger total',t=>{
  const g=guard.create(assert.fail,assert.fail);
  g.inspect([home,away],'tennis');
  globalThis.sideIntegrity=g;
  t.after(()=>delete globalThis.sideIntegrity);
  const a={...home,ts:at(-500),collectedAt:at(-480),of:14,ot:10.17};
  const record={...market,event:1,market:'1X2',side:'HOME'};
  const source={id:1,sport:'tennis',status:'pre',start_ts:at(4000)};
  const p={first:14,firstAt:at(-600),end:10.17};
  const follow=n=>paths.follow(p,record,a,{...tick(at(0),n),seen_at:at(0)},source,{now:Date.parse(at(1)),ttl:600000});
  assert.equal(follow(1.055),p);
  assert.equal(follow(9.75).end,9.75);
});
