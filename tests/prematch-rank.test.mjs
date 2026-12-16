import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ranking from '../prematch-rank.js';
import stats from '../statistics.js';

const {rank,band,bands}=ranking;
const {summary,settle}=stats;
let id=0;
function signal(l,o=2,score='2-1',extra={}){
  const record={s:'futbol',l,o,r:score==null?null:{score},c:[++id,'pre','FT','1X2','HOME',null],
    sport:'Display sport',league:'Display league',...extra};
  return {...record,grade:settle(record)};
}
const table=(rows,opts)=>rank(rows,summary,opts);
const names=(rows,opts)=>table(rows,opts).map(g=>g.league);

test('Greek price bands match report boundaries, excluding unusable prices',()=>{
  assert.deepEqual(bands,['<1,60','1,60 – <1,70','1,70 – <2,00','2,00 – <2,50','2,50 – 3,00','>3,00']);
  const prices=[[1.001,1.599],[1.6,1.699],[1.7,1.999],[2,2.499],[2.5,3],[3.001,12]];
  prices.forEach((list,i)=>list.forEach(o=>assert.equal(band(o),bands[i])));
  for(const price of [0,null,undefined,1,'2.1',NaN,Infinity,-2])assert.equal(band(price),'');
});

test('League, overall price and paired views use raw sport and league identities and never mutate the report',()=>{
  const rows=[signal('Cup',2),signal('Cup',1.8),signal('Cup',2,'6-4,6-4',{s:'tennis'}),
    signal('Open',2),signal(null,2),signal('  ',2),signal('Open',null)];
  const prior=structuredClone(rows);
  const league=table(rows);
  assert.equal(league.length,3);
  assert.deepEqual(league.filter(g=>g.league==='Cup').map(g=>[g.sport,g.s.n]),[['futbol',2],['tennis',1]]);
  assert.equal(league.find(g=>g.league==='Open').list.length,1);
  assert.ok(league.every(g=>!g.band));
  const pair=table(rows,{by:'pair'});
  assert.equal(pair.length,4);
  assert.equal(new Set(pair.map(g=>g.key)).size,4);
  assert.ok(pair.every(g=>g.sport&&g.league.trim()&&g.band));
  const overall=table(rows,{by:'band'});
  assert.deepEqual(overall.map(g=>[g.band,g.s.n]),[[bands[3],5],[bands[2],1]]);
  assert.ok(overall.every(g=>!g.league&&!g.sport));
  for(const g of [...league,...pair,...overall])assert.deepEqual(g.s,summary(g.list));
  assert.deepEqual(rows,prior);
});

test('All filters apply before a group merges the remaining dimensions',()=>{
  const rows=[signal('Cup',1.9),signal('Cup',2),signal('Cup',2,'6-2,6-1',{s:'tennis'}),signal('Open',2)];
  const filters={sport:'futbol',league:'Cup',band:bands[3]};
  for(const by of ['league','band','pair']){
    const groups=table(rows,{by,...filters});
    assert.equal(groups.length,1);
    assert.deepEqual(groups[0].list,[rows[1]]);
  }
  assert.equal(table(rows,{by:'band',league:'Cup',band:bands[3]})[0].s.n,2);
  assert.deepEqual(table(rows,{sport:'unknown'}),[]);
});

test('Prematch status, sub-minute lead, time ordering and result coverage are independent checks',()=>{
  const t='2026-12-16 12:00',at='2026-12-16T10:00:00Z';
  const rows=[signal('Live',2,'2-1',{c:[50,'live','FT','1X2','HOME',null]}),
    signal('No stage',2,'2-1',{c:null}),signal('Bad lead',2,'2-1',{lead:-1}),
    signal('Late',2,'2-1',{sentAt:at,kickoffAt:at}),signal('Archive',2,'2-1',{t,at:t}),
    signal('Valid',2,'2-1',{t,at:t,lead:0}),signal('Valid',2,null),signal('Valid',2,'invalid'),
    signal('Unknown',2,'invalid'),signal('Waiting',2,null)];
  const groups=table(rows);
  assert.equal(groups.length,1);
  const {s,list,league}=groups[0];
  assert.equal(league,'Valid');
  assert.deepEqual([list.length,s.n,s.pending,s.ungraded],[3,1,1,1]);
  assert.deepEqual(table(rows,{min:2}),[]);
});

test('Minimum and positive controls use settled units including Asian half settlements and pushes',()=>{
  const asian=(league,line,odds)=>signal(league,odds,'1-1',{c:[++id,'pre','FT','HDP','HOME',line]});
  const rows=[asian('Positive',.25,2.5),asian('Positive',-.25,1.8),asian('Positive',0,2),
    asian('Push',0,2),signal('Loss',2,'0-1'),signal('Even',1.1),signal('Even',1.1),
    signal('Even',1.8),signal('Even',2,'0-1')];
  const groups=table(rows,{positive:true});
  assert.equal(groups.length,1);
  assert.equal(groups[0].league,'Positive');
  const s=groups[0].s;
  assert.deepEqual([s.w,s.l,s.pushes,s.n,s.net],[.5,.5,1,3,.25]);
  assert.deepEqual(names(rows,{min:3}),['Positive','Even']);
  assert.deepEqual(names(rows,{min:4,positive:true}),[]);
  assert.ok(names(rows).includes('Push'));
});

test('Net, unrounded ROI and sample order follow independent rules with deterministic ties',()=>{
  const rows=[signal('Bravo',3),signal('Alpha',3),signal('Zulu',2),signal('Zulu',2),
    signal('Large',2),signal('Large',2),signal('Large',2,'0-1')];
  assert.deepEqual(names(rows),['Zulu','Alpha','Bravo','Large']);
  assert.deepEqual(names([...rows].reverse()),names(rows));
  assert.deepEqual(names(rows,{sort:'n'}),['Large','Zulu','Alpha','Bravo']);
  assert.deepEqual(names(rows,{sort:'roi'}),['Alpha','Bravo','Zulu','Large']);
  const close=[signal('Alpha',2),signal('Bravo',2.0001)];
  const sorted=table(close,{sort:'roi'});
  assert.equal(sorted[0].s.roi,sorted[1].s.roi);
  assert.equal(sorted[0].league,'Bravo');
});

test('Client preview can load the same helper without Node.js',()=>{
  const ctx={window:{}};
  vm.runInNewContext(readFileSync(new URL('../prematch-rank.js',import.meta.url),'utf8'),ctx);
  const helper=ctx.window.prematchRank;
  assert.equal(helper.band(1.7),bands[2]);
  assert.equal(helper.rank([signal('Cup')],summary)[0].league,'Cup');
});
