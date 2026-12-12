import test from 'node:test';
import assert from 'node:assert/strict';
import cycles from '../pauses.js';
const a={event_id:1,stage:'pre',start_ts:'2026-12-12T06:00Z',started:'2026-12-12T05:23:50Z',ended:'2026-12-12T05:25:24Z'};
test('observed duration from source timestamps, including across midnight',()=>{
 assert.equal(cycles.status(a,0),'Σε αναστολή 1′ 34″ → Άνοιξε ξανά');
 assert.equal(cycles.elapsed('2026-12-11T23:50Z',Date.parse('2026-12-12T00:07Z')),'17′');
});
test('stale or post-kickoff prematch snapshot never keeps counting',()=>{
 const x={...a,ended:null,seen:a.started,is_active:true};
 assert.equal(cycles.state(x,Date.parse(a.ended)),'active');
 assert.equal(cycles.state(x,Date.parse(a.started)+241000),'unknown');
 assert.equal(cycles.state({...x,seen:a.start_ts},Date.parse(a.start_ts)),'unknown');
});
test('single book qualifies, two companies share one fixture card',()=>{
 assert.equal(cycles.group([a]).length,1);
 assert.equal(cycles.group([a,{...a,book:'SBOBET'}])[0].length,2);
 assert.equal(cycles.group([a,{...a,event_id:2}]).length,2);
});