import test from 'node:test';
import assert from 'node:assert/strict';
import learning from '../prematch-learning.js';
import stats from '../statistics.js';

const {build,closing,clv,replay,replayFast}=learning;
const {settle}=stats;
const NOW=Date.parse('2026-12-16T10:00:00Z'),MIN=60000,DAY=1440*MIN;
const stamp=offset=>new Date(NOW+offset).toISOString();
const contract=(id,market='1X2',side='HOME',line=null,period='FT')=>[id,'pre',period,market,side,line];
function row(id,at=-DAY,more={}){
  return {origin:'board',s:'futbol',h:'Home '+id,a:'Away '+id,l:'City Cup',b:'Book A',
    c:contract(id),o:2,d:18,sentAt:stamp(at),kickoffAt:stamp(at+20*MIN),
    gradedAt:stamp(at+150*MIN),linked:true,r:{score:'2-1'},...more};
}
const sample=(n,w=n,odds=2)=>Array.from({length:n},(_,i)=>
  row(i+1,-DAY,{o:odds,r:{score:i<w?'2-1':'0-1'}}));
const target=row(999,0,{gradedAt:null,r:null});
const compare=(rows,t=target)=>build(rows,settle).compare(t);
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,`${x} != ${y}`);

test('Only results already known at signal time enter the rolling 90-day history',()=>{
  const rows=[
    row(1,-90*DAY),row(2,-90*DAY-1),
    row(3,-DAY,{gradedAt:stamp(-1)}),
    row(4,-DAY,{gradedAt:'2026-12-16T12:00:00+02:00'}),
    row(5,-DAY,{gradedAt:stamp(1)}),
    row(6,-DAY,{gradedAt:stamp(-DAY+19*MIN)}),
    row(7,-DAY,{gradedAt:null}),row(8,-DAY,{gradedAt:'2026-12-16 08:00'}),
    row(9,0),row(10,DAY),row(11,-DAY,{sentAt:'bad time'}),
    row(12,-DAY,{kickoffAt:stamp(-DAY)}),row(13,-DAY,{gradedAt:'2026-12-16T11:59:59+02:00'})
  ];
  assert.equal(compare(rows.reverse()).n,3);
  assert.equal(compare(rows,{...target,sentAt:stamp(2)}).n,4);
  assert.equal(compare(rows,{...target,sentAt:target.kickoffAt}),null);
});

test('Training never mixes personal, old, live, unlinked or ungraded rows with board outcomes',()=>{
  const foreign=[
    {origin:'mine'},{origin:'legacy'},{origin:undefined},{c:[5,'live','FT','1X2','HOME',null]},
    {linked:false},{linked:undefined},{r:null},{r:{score:'unfinished'}},{o:1},{d:0},{d:100}
  ].map((v,i)=>row(i+2,-DAY,v));
  assert.equal(compare([row(1),...foreign]).n,1);
  for(const x of foreign.slice(0,4))assert.equal(compare([row(1)],x),null);
  const totals=[row(20,-DAY,{c:contract(20,'TOT','OVER',3)}),
    row(21,-DAY,{c:contract(21,'TOT','OVER',3),r:{score:'3-2'}})];
  assert.equal(compare(totals,{...target,c:contract(999,'TOT','OVER',3)}).n,1,'no push-only evidence');
});

test('Even the broadest fallback respects sport, period, side, market, exact signed line and odds band',()=>{
  const rows=[
    row(1),row(2,-DAY,{c:contract(2,'1X2','AWAY')}),
    row(3,-DAY,{c:contract(3,'1X2','HOME',null,'1H'),r:{periods:[{name:'1st Half',score:'1-0'}]}}),
    row(4,-DAY,{c:contract(4,'HDP','HOME',-.25)}),row(5,-DAY,{c:contract(5,'HDP','HOME',.25)}),
    row(6,-DAY,{s:'tennis',r:{score:'6-2,6-4'}}),
    row(7,-DAY,{o:1.999}),row(8,-DAY,{o:2.5}),row(9,-DAY,{o:2.499,b:'Other',l:'Abroad',d:33})
  ];
  assert.equal(compare(rows).n,2);
  assert.equal(compare(rows,{...target,c:contract(999,'HDP','HOME',.25)}).n,1);
  assert.equal(compare(rows,{...target,c:contract(999,'HDP','HOME',.5)}).n,0);
});

test('Count each fixture once across duplicate feeds and exclude the target even when rescheduled',()=>{
  const first=row(1,-DAY,{r:{score:'0-1'}});
  const rows=[...sample(30).slice(1),first,
    {...first,c:contract(101),h:' HOME    1 ',a:'away 1',b:'Second',sentAt:stamp(-DAY+MIN),r:{score:'1-0'}},
    {...first,h:'Different spelling',sentAt:stamp(-DAY+2*MIN),r:{score:'1-0'}},
    row(999,-2*DAY,{h:'Rescheduled',a:'Match'})];
  const a=compare(rows.reverse());
  assert.equal(a.n,30);
  near(a.rate,29/30);
  near(a.net,28);
});

test('Sample thresholds and direction use unit returns, not win percentage',()=>{
  assert.equal(compare(sample(29)).kind,'few');
  for(const n of [30,99])assert.equal(compare(sample(n)).kind,'small');
  const balanced=compare(sample(100,50));
  assert.equal(balanced.kind,'unclear');
  near(balanced.se,1/Math.sqrt(99));
  assert.equal(compare(sample(100,56)).kind,'unclear');
  const bad=compare(sample(100,60,1.25),{...target,o:1.25});
  assert.equal(bad.kind,'negative');
  near(bad.rate,.6);near(bad.roi,-.25);
  const good=compare(sample(100,40,4),{...target,o:4});
  assert.equal(good.kind,'positive');
  near(good.rate,.4);near(good.roi,.6);
});

test('Partial Asian outcomes use the settled stake for hit rate and one original unit for ROI',()=>{
  const rows=sample(30).map((x,i)=>({...x,c:contract(i+1,'HDP','HOME',.25),
    r:{score:i<20?'1-1':'0-2'}}));
  const context=compare(rows,{...target,c:contract(999,'HDP','HOME',.25)});
  near(context.rate,.5);near(context.roi,0);
});

test('Scope narrows only with enough examples and never selects a more profitable fallback',()=>{
  const exact=sample(100,0);
  const other=sample(300).slice(100).map(x=>({...x,b:'Other book'}));
  const specific=compare([...other,...exact],{...target,l:'  CITY  Cup ',b:'book a'});
  assert.deepEqual(specific.scope,['league','book','time','drop']);
  assert.equal(specific.n,100);
  assert.equal(specific.kind,'negative');
  const broad=compare([...other,...exact.slice(1)]);
  assert.deepEqual(broad.scope,['league','time','drop']);
  assert.equal(broad.n,299);
  assert.equal(broad.kind,'positive');
});

test('CLV compares entry to a later price in the last ten minutes strictly before kickoff',()=>{
  const early={...target,o:2.2,close:2,closeAt:stamp(10*MIN)};
  const late={...early,o:1.9,closeAt:stamp(20*MIN-1)};
  near(closing(early),.1);near(closing(late),-.05);
  const rejected=[
    {closeAt:stamp(10*MIN-1)},{closeAt:target.kickoffAt},{closeAt:stamp(21*MIN)},
    {sentAt:early.closeAt},{sentAt:stamp(11*MIN)},{closeAt:null},{closeAt:'2026-12-16 10:11'},
    {o:NaN},{close:1},{close:Infinity},{c:[1,'live','FT','1X2','HOME',null]}
  ].map(v=>({...early,...v}));
  for(const r of rejected)assert.equal(closing(r),null);
  assert.deepEqual(clv(rejected),{n:0,value:null});
  const all=clv([early,late,...rejected]);
  assert.equal(all.n,2);near(all.value,.025);
  const rows=sample(30);
  Object.assign(rows[0],{close:1.6,closeAt:stamp(-DAY+17*MIN)});
  Object.assign(rows[1],{close:1.1,closeAt:stamp(-DAY+20*MIN)});
  const context=compare(rows);
  assert.equal(context.clv.n,1);near(context.clv.value,.25);
});

test('Replay reconstructs the first observation per match and never picks a later winning signal',()=>{
  const first=row(401,0,{r:{score:'0-1'},gradedAt:stamp(180*MIN)});
  const later={...first,c:contract(401,'1X2','AWAY'),sentAt:stamp(MIN)};
  const unknown=row(402,5*MIN,{r:null,gradedAt:null});
  const known={...unknown,c:contract(502,'1X2','AWAY'),sentAt:stamp(6*MIN),r:{score:'0-2'},gradedAt:stamp(150*MIN)};
  const before=row(403,60*MIN,{r:null,gradedAt:null});
  const after=row(404,181*MIN,{r:null,gradedAt:null});
  const rows=[after,later,known,before,unknown,first,row(405,0,{origin:'mine'}),row(406,0,{origin:'legacy'})];
  const original=structuredClone(rows);
  const history=sample(100);
  const result=replay(rows,build([...history,...rows],settle),settle);
  assert.deepEqual(result.map(e=>e.row.c[0]),[401,402,403,404]);
  assert.deepEqual(result.map(e=>e.n),[100,100,100,101]);
  assert.equal(result[0].grade.net,-1);
  assert.equal(result[1].grade.net,undefined);
  assert.equal(result[0].kind,'positive');
  assert.deepEqual(rows,original);
  const prior=replay([first],build(history,settle),settle);
  assert.deepEqual(prior[0],result[0]);
});
test('Unsupported periods and malformed sides cannot occupy a replay slot',()=>{
 const rows=[row(13,-DAY,{s:'basket',c:contract(13,'1X2','HOME',null,'GR_GAME')}),
  row(13,-DAY+MIN,{s:'basket',c:contract(13,'1X2','HOME',null,'B365_GAME')}),
  row(14,-DAY,{c:contract(14,'TOT','DRAW',2.5)}),row(15,-DAY,{c:contract(15,'HDP','HOME',1.33)})];
 const model=build(rows,settle);
 assert.deepEqual(replay(rows,model,settle).map(e=>e.row.c),[rows[1].c]);
});

function checkReplay(queries,history){
  const expected=replay(queries,build(history,settle),settle);
  const actual=replayFast(queries,history,settle);
  assert.deepEqual(actual,expected);
  return actual;
}

test('Fast replay handles late results and the exact 90-day boundary without seeing the future',()=>{
  const history=[row(1,-90*DAY),row(2,-DAY,{gradedAt:stamp(0)}),
    row(3,-100*DAY,{gradedAt:stamp(1)}),row(4,-DAY,{gradedAt:stamp(2)}),
    row(5,-DAY,{gradedAt:null}),row(6,-DAY,{linked:false}),row(7,-DAY,{origin:'mine'})];
  const queries=[row(24,3),row(22,1),row(23,2),row(21,0),row(20,-1),row(25,92*DAY)];
  assert.deepEqual(checkReplay(queries,history).map(e=>e.n),[1,1,1,1,2,0]);
  checkReplay(queries,[]);
  checkReplay([],history);
});

test('Fast replay tracks connected aliases across arrival, reschedule, identity exclusion and expiry',()=>{
  // Two previously separate components are connected by the last signal.
  const a=row(1,-90*DAY,{gradedAt:stamp(-100)});
  const b={...a,c:contract(2),h:' HOME    1 ',sentAt:stamp(-90*DAY+MIN),gradedAt:stamp(-300)};
  const c=row(2,-89*DAY,{gradedAt:stamp(-400)});
  const d={...c,c:contract(3),sentAt:stamp(-89*DAY+MIN),gradedAt:stamp(-200)};
  const e={...d,c:contract(1),sentAt:stamp(-89*DAY+2*MIN),gradedAt:stamp(-50)};
  const history=[c,e,b,d,a,a];
  const queries=[-401,-400,-399,-299,-199,-99,-49,0,1,MIN+1,DAY+1].map((at,i)=>row(80+i,at));
  queries.push(row(2,-49),row(1,-30),row(3,10));
  const saved=structuredClone({queries,history});
  checkReplay(queries,history);
  assert.deepEqual({queries,history},saved);
});

test('Fast replay chooses the same scope, thresholds and near-tie decision as direct comparison',()=>{
  const odds=100/(59-2*Math.sqrt(59*41/99));
  const history=sample(100,59,odds).map((x,i)=>({...x,gradedAt:stamp(-MIN*(i+1))}));
  history.push(...sample(350).slice(100).map((x,i)=>({...x,b:'Other '+i%3,l:i<120?'City Cup':'Away Cup'})));
  const queries=[row(501,0),row(502,-MIN),row(503,0,{b:''}),row(504,0,{l:'Elsewhere',b:null}),
    row(505,0,{d:32}),row(506,0,{d:17,kickoffAt:stamp(180*MIN)})];
  const result=checkReplay(queries,history);
  assert.deepEqual(result.map(e=>e.n),[219,100,220,350,350,350]);
});

test('Fast replay matches chronological reference on shuffled multi-sport data with sparse outcomes',()=>{
  let seed=7621;
  const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
  const rows=Array.from({length:1100},(_,i)=>{
    const id=i+1,at=-rand(130*24*60)*MIN;
    const x=row(id,at,{o:2+rand(400)/1000,d:15+rand(5),b:'Book '+rand(4),
      l:i%5?'Home Cup':'Other',r:{score:rand(100)<51?'1-0':'0-1'},
      gradedAt:stamp(at+(160+rand(5000))*MIN)});
    if(i%11===0)x.c=contract(id,'HDP','HOME',.25);
    if(i%17===0){x.s='tennis';x.r={score:'6-2,6-4'}}
    if(i%13===0)x.r=null;
    if(i%23===0)x.origin='legacy';
    if(i%31===0)x.linked=false;
    return x;
  });
  rows.push(...rows.slice(0,40).map((x,i)=>({...x,c:contract(4000+i),sentAt:stamp(Date.parse(x.sentAt)-NOW+MIN)})));
  checkReplay(rows,rows);
  checkReplay(rows.slice(400,750).reverse(),rows);
});
