import test from 'node:test';
import assert from 'node:assert/strict';
import batches from '../pause-comparisons.js';
import pauses from '../pauses.js';

const row={event_id:7,stage:'pre',period:'1H',book:'SBOBET',mtype:'HDP',line:-.25,archive_fixture_id:31,
 started:'2026-12-14T00:01:00.123456Z',suspended_at:'2026-12-14T00:01:03Z',ended:'2026-12-14T00:31:00Z',
 ts:'2026-12-14T00:31:04Z',prices:{HOME:1.8,AWAY:2.05}};
const movement={event_id:7,stage:'pre',period:'1H',book:'SBOBET',mtype:'HDP',line_from:-.25,line_to:-.25,
 selection:'HOME',archive_fixture_id:31,baseline_stage:'pre',baseline_at:'2026-12-14T00:00:03Z',odds_from:2.3,
 odds_to:1.8,observed_at:row.ts,quote_at:row.ended,ts:row.ts};
const page=Array.from({length:40},(_,i)=>({...row,event_id:i+1}));
function setup(read){
 const calls=[];
 const sb={from(table){
  return {table,select(s){this.fields=s;return this},in(k,list){this[k]=list;return this},
   gte(k,v){this.since=v;return this},lte(k,v){this.until=v;return this},
   or(v){this.clause=v;return this},limit(n){this.cap=n;return this}};
 }};
 const api=batches.create({sb,evidence:pauses.evidence,read:q=>{calls.push(q);return read(q)}});
 const results=[];
 const show=async rows=>{
  results.length=0;
  await api.load(rows,(r,result)=>results.push({r,result}));
  return results.map(d=>d.result);
 };
 return {api,calls,show};
}
test('40 recent markets use four scoped GETs; later filters only render cached results',async()=>{
 const {api,calls,show}=setup(q=>q.event_id.map(event_id=>({...movement,event_id})));
 const result=await show(page);
 assert.equal(calls.length,4);
 assert.deepEqual(calls.map(q=>q.event_id.length),[12,12,12,4]);
 assert.equal(result.length,40);
 assert.ok(result.every((x,i)=>x.quotes.length===1&&x.quotes[0].event_id===i+1));
 for(const q of calls){
  assert.equal(q.table,'line_moves');
  assert.equal(q.cap,251);
  assert.match(q.clause,/book.eq.SBOBET,period.eq.1H,mtype.eq.HDP,line_from.eq.-0.25/);
  assert.match(q.clause,/baseline_at.gte.2026-12-13T23:01:00.123Z,baseline_at.lt.2026-12-14T00:01:00.124Z/);
  assert.match(q.clause,/observed_at.gte.2026-12-14T00:01:03.000Z,observed_at.lt.2026-12-14T00:31:04.001Z/);
  assert.ok(encodeURIComponent(q.clause).length<=5200);
 }
 await show(page.slice(3,32).reverse());
 await show(page);assert.equal(calls.length,4);
 api.clear();
 await show(page.slice(0,1));assert.equal(calls.length,5);
});
test('identical cycles share evidence, changed reopening quote or source does not',async()=>{
 const {calls,show}=setup(()=>[movement]);
 const [first,copy]=await show([row,{...row,id:111}]);
 assert.equal(calls[0].clause.split('and(').length,2);
 assert.deepEqual(first.quotes,[movement]);assert.deepEqual(first,copy);
 for(const changed of [{prices:{HOME:1.81}},{archive_fixture_id:41},{ts:'2026-12-14T00:31:10Z'},
  {book:'Pinnacle'},{line:.25},{stage:'live'},{period:'FT'}]){
  const [changedResult]=await show([{...row,...changed}]);
  assert.deepEqual(changedResult,{quotes:[],shifts:[]});
 }
 assert.equal(calls.length,8);
});
test('returns without confirmed source times and inactive markets never trigger reads',async()=>{
 const {calls,show}=setup(()=>[]);
 const result=await show([{...row,observedOnly:true},{...row,started:null},{...row,ended:null},
  {...row,event_id:'1,another.eq.5'},{...row,period:'1H,test'},{...row,line:NaN}]);
 assert.equal(calls.length,0);
 assert.equal(result.length,6);
 assert.ok(result.every(i=>!i.quotes.length&&!i.shifts.length));
});
test('main-line evidence can be shown while still closed, independent of prices',async()=>{
 const shift={...movement,line_to:.25,observed_at:'2026-12-14T00:22:00Z'};
 const {show}=setup(()=>[shift]);
 const [a,b]=await show([row,{...row,ended:null,ts:null,is_active:true,seen:'2026-12-14T00:25:00Z',prices:null}]);
 assert.deepEqual(a,{quotes:[],shifts:[shift]});
 assert.deepEqual(b,a);
});
test('null-line 1X2 and quoted bookmaker names stay scoped to the exact source',async()=>{
 const book='Local "Book", (Region)',r={...row,mtype:'1X2',line:null,book,ts:null};
 const move={...movement,book,line_from:null,line_to:null,mtype:'1X2'};
 const {show,calls}=setup(()=>[move]);
 assert.deepEqual((await show([r]))[0].quotes,[move]);
 assert.match(calls[0].clause,/line_from.is.null/);
 assert.ok(calls[0].clause.includes('book.eq.'+JSON.stringify(book)+',period.'));
});
test('failure retries on the next load and incomplete batches cannot report a unique change',async()=>{
 let n=0;
 const {show}=setup(()=>{
  if(++n===1)throw Error('read timeout');
  return [movement,...Array(250).fill({...movement,book:'other'})];
 });
 assert.deepEqual((await show([row]))[0],{quotes:[],shifts:[],failed:true});
 assert.deepEqual((await show([row]))[0],{quotes:[],shifts:[],partial:true});
});
test('rapid filter changes replace pending callbacks and reuse in-flight results',async()=>{
 let resolve;
 const promise=new Promise(done=>{resolve=done});
 const {api,calls}=setup(()=>promise);
 const seen=[];
 const first=api.load(page,()=>seen.push('old'));
 await Promise.resolve();
 assert.equal(calls.length,1);
 const second=api.load([{...row,id:'new'}],(r,value)=>seen.push([r.id,value.quotes.length]));
 resolve([movement]);
 await Promise.all([first,second]);
 assert.deepEqual(seen,[['new',1]]);
 assert.equal(calls.length,1);
});
test('dismissal stops the queue and a late response cannot overwrite a newer refresh',async()=>{
 let resolve;
 const promise=new Promise(done=>{resolve=done});
 let n=0;
 const {api,show,calls}=setup(()=>++n===1?promise:[]);
 const old=api.load(page,()=>assert.fail('late callback'));
 await Promise.resolve();
 api.cancel();
 assert.deepEqual(await show([row]),[{quotes:[],shifts:[]}]);
 resolve([movement]);await old;
 assert.deepEqual(await show([row]),[{quotes:[],shifts:[]}]);
 assert.equal(calls.length,2);
});
