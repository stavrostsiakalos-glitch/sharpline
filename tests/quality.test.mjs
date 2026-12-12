import test from 'node:test';
import assert from 'node:assert/strict';
import stats from '../statistics.js';
import timeline from '../quality.js';
test('Coverage uses settled picks, including pushes, out of all matching signals',()=>{
 assert.equal(stats.summary([]).coverage,'—');
 assert.equal(stats.summary([{grade:{w:0,l:0,net:0}},{grade:{}}]).coverage,'50,0%');
});
test('Suspensions require the same match, stage, period, book and raw line',()=>{
 const offer={period:'FT',mtype:'HDP',rawLine:0.25};
 const sources=new Map([[2,new Map([['CROWN',offer]])]]);
 const event={event_id:2,book:'CROWN',stage:'pre',period:'FT',mtype:'HDP',line:0.25,ts:'2026-12-12T03:30:02Z',kind:'suspended'};
 const changes=timeline.relatedEvents([event,...[{line:-.25},{stage:'live'},{line:null},{event_id:5},{book:'HKJC'},{period:'1H'}].map(e=>({...event,...e}))],sources,'Pre-match');
 assert.equal(changes.length,1);
 const first={tick:{event_id:2,book:'CROWN'},time:Date.parse(event.ts)-4000};
 assert.equal(timeline.interrupted(changes,first,{time:first.time+5000}),true);
 assert.equal(timeline.interrupted(changes,first,{time:first.time+2000}),false);
});
