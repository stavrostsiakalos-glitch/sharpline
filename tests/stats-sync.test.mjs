import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStatsSync} from '../stats-sync.js';

const stamp='2026-12-16T10:14:20.123456+00:00';
const later='2026-12-16T10:14:40.876543+00:00';
const row=(id,changes={})=>({c:[id,'pre','FT','1X2','HOME',null],origin:'board',
  at:'2026-12-16 12:00',r:{score:'2-1'},...changes});
const page=(rows,next=null,changes={})=>({data:{today:'2026-12-16',first:'2026-12-11',
  checked:stamp,asOf:stamp,rows,next,...changes},error:null});
const edge={sent:'2026-12-16T10:00:00.234567+00:00',k:'[3, "pre"]'};
function sequence(...responses) {
  const sent=[];
  const sync=createStatsSync(async args=>{
    sent.push(args);
    assert.ok(responses.length,'Unexpected request');
    return responses.shift();
  });
  return {...sync,sent};
}

test('sync keeps first asOf and exact keyset timestamps, reuses fresh rows and prunes by Athens date',async()=>{
  const next={sent:'2026-12-16T10:00:00.234566+00:00',k:'[9, "pre"]'};
  const a=row(1,{at:'2026-09-18 00:01'}),b=row(2),c=row(3),updated=row(2,{r:{score:'1-1'}});
  const sync=sequence(page([c],edge),page([b],next,{asOf:later}),
    page([a,row(4,{at:'2026-09-17 23:59'})]),page([updated],null,{today:'2026-12-17',asOf:later}));
  const first=await sync.load('secret');
  assert.deepEqual(first.rows,[c,b,a]);
  assert.equal(first.asOf,stamp);
  assert.equal(await sync.load('secret',{graded:true}),first);
  assert.deepEqual(sync.sent[1],{p_key:'secret',p_sent:edge.sent,p_k:edge.k,p_since:null,p_graded:false});
  assert.equal(sync.sent[2].p_sent,next.sent);
  const second=await sync.load('secret',{force:true});
  assert.deepEqual(sync.sent[3],{p_key:'secret',p_sent:null,p_k:null,p_since:stamp,p_graded:false});
  assert.deepEqual(second.rows,[c,updated]);
  assert.deepEqual(first.rows,[c,b,a]);
});

test('one-minute cache expires and forced refresh bypasses it',async t=>{
  t.mock.timers.enable({apis:['Date'],now:10});
  const sync=sequence(page([row(1)]),page([]),page([]));
  await sync.load('owner');
  t.mock.timers.tick(59999);
  await sync.load('owner');
  assert.equal(sync.sent.length,1);
  t.mock.timers.tick(1);
  await sync.load('owner');
  await sync.load('owner',{force:true});
  assert.equal(sync.sent.length,3);
});

test('graded delta removes withdrawn results; full upgrade starts over and remains full',async()=>{
  const a=row(1),pending=row(1,{r:null}),old=row(2,{origin:'legacy'});
  const sync=sequence(page([a,old]),page([pending]),page([pending,old]),page([a]));
  assert.deepEqual((await sync.load('key',{graded:true})).rows,[a]);
  assert.deepEqual((await sync.load('key',{graded:true,force:true})).rows,[]);
  assert.deepEqual((await sync.load('key')).rows,[pending,old]);
  assert.deepEqual((await sync.load('key',{graded:true,force:true})).rows,[a,old]);
  assert.deepEqual(sync.sent.map(q=>[q.p_graded,q.p_since]),[[true,null],[true,stamp],[false,null],[false,stamp]]);
});

test('later page error, repeated cursor or malformed response never publish partial changes',async()=>{
  for(const [failed,pattern] of [[{error:{message:'unavailable'}},/unavailable/],[page([row(5)],edge),/cursor/],
    [page([row(5)],{...edge,k:'[4, "pre"]'}),/cursor/],[{data:{rows:[]}},/page/]]){
    const sync=sequence(page([row(1)]),page([row(3)],edge,{asOf:later}),failed,page([row(2)]));
    await sync.load('owner');
    await assert.rejects(sync.load('owner',{force:true}),pattern);
    assert.deepEqual((await sync.load('owner')).rows,[row(1)]);
    assert.deepEqual((await sync.load('owner',{force:true})).rows,[row(1),row(2)]);
    assert.equal(sync.sent[3].p_since,stamp);
  }
});

test('locked discards all pages and private data; key change starts clean',async()=>{
  const sync=sequence(page([row(1)]),page([row(2)],edge),{error:{message:'locked'}},page([row(3)]),page([]));
  await sync.load('one');
  await assert.rejects(sync.load('one',{force:true}),{message:'locked'});
  assert.deepEqual((await sync.load('one')).rows,[row(3)]);
  assert.deepEqual((await sync.load('two')).rows,[]);
  assert.equal(sync.sent[3].p_since,null);
  assert.equal(sync.sent[4].p_since,null);
});

test('shared loads, key changes, clear and foreground upgrade cannot race or leak results',async()=>{
  for(const action of ['upgrade','clear','key']){
    let finish;
    const gate=new Promise(resolve=>{finish=resolve;});
    const sync=sequence(gate,page([row(2)]));
    const a=sync.load('one',{graded:true});
    assert.equal(a,sync.load('one',{graded:true,force:true}));
    if(action==='clear')sync.clear();
    const key=action==='key'?'two':'one';
    const b=sync.load(key);
    assert.equal(b,sync.load(key,{graded:true}));
    const full=await b;
    finish(action==='key'?{error:{message:'locked'}}:page([row(1)],edge));
    await assert.rejects(a,{name:'AbortError'});
    assert.equal(await sync.load(key),full);
    assert.deepEqual(full.rows,[row(2)]);
    assert.equal(sync.sent.length,2);
  }
});
