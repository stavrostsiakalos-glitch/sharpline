import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import leagueScope from '../league-scope.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const fixture={id:4473219,ext_key:'pl:tennis:1024705',sport:'tennis',status:'pre',
  home:'Markus Malaszszak',away:'Marat Sharipov',start_ts:'2026-12-14T08:10:00Z'};
const contract={event_id:fixture.id,book:'PINNACLE_PL',stage:'pre',period:'FT',mtype:'1X2',line:null};
const opening='2026-12-13T23:48:19.570003Z',before='2026-12-14T06:15:28.971667Z';
const flip='2026-12-14T06:45:16.070146Z',repeat='2026-12-14T06:51:16.45072Z';
const pair=(ts,home,away)=>['HOME','AWAY'].map((selection,i)=>({...contract,ts,selection,odds:i?away:home}));
const signal=(id,ts_now)=>({...contract,id,ts_now,selection:'HOME',baseline_kind:'opening',
  baseline_at:opening,odds_from:'10.300',odds_to:'1.055',pct:-89.76});

test('All moves checks archived opening repeats without a raw move or opposing signal, retaining real single-book drops',async()=>{
  // Archive pages can have only the declining side, even when the quote was repeated unchanged.
  const ticks=[...pair(repeat,1.055,10.17),...pair(flip,1.055,10.17),...pair(before,10.17,1.054),...pair(opening,10.30,1.051)];
  const logged=[signal(29331,repeat),signal(29287,flip),
    {...signal(999,flip),book:'PL_CONTROL',odds_from:10,odds_to:7.8,pct:-22}];
  const tasks=[],reads=[];
  const ctx=vm.createContext({fixture,logged,leagueScope,slText:s=>s,location:{hash:''},
    Date:class extends Date{static now(){return Date.parse('2026-12-14T07:10:00Z')}},
    document:{addEventListener(){},getElementById:()=>({})},window:{addEventListener(){}},
    localStorage:{getItem:()=>null},setTimeout:fn=>tasks.push(fn),renderDetail(){},
    renderRows:()=>ctx.boardAlerts(fixture),boardRead:fn=>fn(new AbortController().signal),
    sb:{from(table){
      const q={select:()=>q,eq:()=>q,is:()=>q,gte:()=>q,order:()=>q,limit:()=>q,
        in(field,ids){if(field==='event_id')reads.push([table,...ids]);return q},
        abortSignal:async()=>({data:ticks,error:null})};
      return q;
    }}});
  const run=code=>vm.runInContext(code,ctx);
  for(const file of ['alerts.js','fixture-phase.js','fixture-groups.js','board-history.js','global-drops.js','side-integrity.js'])run(read(file));
  run([slice('const BOOKS =','function beep'),slice('const BOOKCOLOR=','function movementName'),
    slice('function detailAlerts','function renderLeadQuote'),
    `events=[fixture];indexMatches();moveMode='any';imminent=false;F.minDrop=18;
     for(const row of logged)retainRow('logged',row);
     renderRows();`].join('\n'));
  const ids=rows=>Array.from(rows,a=>a.rawId);
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),[999],'the suspect signal never flashes during verification');
  let n=0;
  while(tasks.length){assert.ok(++n<10,'bounded verification');await tasks.shift()();}
  assert.deepEqual(reads,[['ticks',fixture.id]],'one lookup for both opening alerts');
  assert.equal(ctx.sideIntegrity.hasSwap(fixture.id),true,'the match detail can explain the exclusion');
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),[999]);
  assert.deepEqual(ids(ctx.detailAlerts(fixture)),[999]);
  run("moveMode='drops';F.dropBasis='signal';alertCache.clear()");
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),[999]);
  assert.equal(run("recordsFor('logged',fixture.id,signalsBy).length"),3,'the archive stays intact');
});
