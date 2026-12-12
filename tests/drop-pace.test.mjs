import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import pricePaths from '../price-path.js';
const {measure,follow}=pricePaths;
// Fictional event and source. Time is relative to the Unix epoch.
const stamp=s=>new Date(1000*s).toISOString();
const a={sourceId:1,rawId:1,stage:'pre',type:'price',book:'EXAMPLE',period:'FT',mtype:'1X2',selection:'HOME',line:null,ts:stamp(60)};
const r={event:1,stage:a.stage,book:a.book,market:a.mtype,period:a.period,side:a.selection,line:null,firstAt:stamp(0)};
const normal=(_b,_m,_s,line)=>line;
const fixture={id:r.event,status:'pre',start_ts:stamp(3600)};
const context={now:550000,ttl:60000};
const q={event_id:r.event,book:r.book,period:r.period,stage:r.stage,mtype:r.market,selection:r.side,line:null,ts:stamp(540),seen_at:stamp(545)};
const sudden={kind:'sudden',steps:1,seconds:60};
const gradual={kind:'gradual',steps:2,seconds:480};
const originalAlert={...a,of:2,ot:1.8};
const snapshot={...r,first:2,previous:2,end:1.8,pace:sudden};
const frozen=measure(originalAlert,snapshot,normal);
const laterQuote={...q,odds:1.5};
const tracking={at:laterQuote.ts,end:1.5,down:true,pace:gradual};
const tracked=(reading=tracking,quote=laterQuote)=>follow(frozen,{...snapshot,followUp:reading},originalAlert,quote,fixture,context);
test('2.00 to 1.80 to 1.50 can be one fast run or a longer run, without rewriting the first signal',()=>{
 assert.equal(tracked().pace.kind,'gradual');
 assert.equal(tracked().signalPace.kind,'sudden');
 assert.equal(tracked().total,-25);
 assert.equal(tracked({...tracking,at:stamp(120),pace:{...sudden,steps:2,seconds:120}},{...laterQuote,ts:stamp(120)}).pace.kind,'sudden');
 assert.equal(frozen.pace.kind,'sudden');
 assert.equal(frozen.end,1.8);
 assert.equal(tracked(null,{...laterQuote,ts:a.ts,odds:1.8}).pace.kind,'sudden');
});
test('Drop speed rejects ambiguous steps and never follows a mismatched tick',()=>{
 const {evidence}=pricePaths;
 assert.equal(evidence({...sudden,seconds:180}).kind,'sudden');
 for(const item of [null,{...sudden,seconds:180.1},{...sudden,seconds:0},{...gradual,seconds:180},
   {...gradual,seconds:3601},{...gradual,steps:1},{...gradual,steps:1.5},{...gradual,kind:'other'}]){
  assert.equal(evidence(item),null);
 }
 for(const change of [null,{...tracking,at:a.ts},{...tracking,end:1.51},{...tracking,pace:null},{...tracking,down:null}]){
  assert.equal(tracked(change).pace,null);
 }
 assert.equal(tracked(tracking,{...laterQuote,book:'OTHER'}),frozen);
 assert.equal(tracked(tracking,{...laterQuote,stage:'live'}),frozen);
 assert.equal(tracked(tracking,{...laterQuote,line:.5}),frozen);
 assert.equal(tracked({...tracking,down:false,end:1.98},{...laterQuote,odds:1.98}).paceAtSignal,true);
});
test('English cards show the change of pace and keep corrections explicitly tied to the signal',()=>{
 const js=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
 const lang={'Απότομη':'Sudden','Σταδιακή':'Gradual','στο σήμα':'at signal','Άγνωστος ρυθμός':'Pace unclear'};
 const env={document:{addEventListener(){}},setInterval(){},slText:t=>lang[t]||t,escapeText:s=>s};
 vm.runInNewContext(js('price-path.js')+'\nthis.paceTag=pricePaths.paceTag;',env);
 assert.match(env.paceTag(frozen,'Example',true),/>Sudden · .*1 · ≤1′<\/span>/);
 assert.match(env.paceTag(tracked(),'Example'),/>Sudden → Gradual<\/span>/);
 assert.match(env.paceTag(tracked(null),'Example'),/>Pace unclear<\/span>/);
 assert.match(env.paceTag(tracked({...tracking,down:false,end:1.98},{...laterQuote,odds:1.98}),'Example'),/>Sudden · at signal<\/span>/);
});
