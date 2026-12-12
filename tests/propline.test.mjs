import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const app=read('app.js'),desk=read('match-desk.js');
const ctx={slText:s=>s,slLocale:'en-GB'};
vm.runInNewContext([
  app.slice(app.indexOf('const BOOKS ='),app.indexOf('const phases=')),
  app.match(/const quoteFreshMs=.*;/)[0],
  desk.slice(0,desk.indexOf('function renderDeskControls')),
  'globalThis.contract=contract;',
].join('\n'),ctx);
test('Greek pre-match quotes share only the same market, selection and line',()=>{
 const row={phase:'Pre-match',period:'FT',mtype:'TOT',selection:'UNDER',line:2.5};
 const rows=['NOVIBET','STOIXIMAN','PAMESTOIXIMA','BET365_MOVI'].map(book=>({...row,book}));
 const groups=ctx.groupsForDesk([...rows,...[{phase:'Live'},{period:'1H'},{selection:'OVER'},{line:3}].map(r=>({...rows[0],...r}))]);
 assert.equal(groups.size,5);
 assert.equal(groups.get(ctx.contract(row)).size,4);
 assert.notEqual(ctx.contract({...row,period:'GR_GAME'}),ctx.contract({...row,period:'B365_GAME'}));
});
test('Observation time, not fetch time, flags old PropLine offers',()=>{
 for(const book of ['NOVIBET','STOIXIMAN','PAMESTOIXIMA']){
  const offer={book,seen_at:new Date().toISOString()};
  assert.equal(ctx.freshQuote({...offer,source_at:new Date(Date.now()-610000).toISOString()}),false);
  assert.equal(ctx.freshQuote({...offer,source_at:new Date(Date.now()-590000).toISOString()}),true);
 }
});
