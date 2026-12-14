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
const opening='2026-12-13T23:48:19.570003Z';
const flip='2026-12-14T06:45:16.070146Z',repeat='2026-12-14T06:51:16.45072Z';
const signal=(id,ts_now)=>({...contract,id,ts_now,selection:'HOME',baseline_kind:'opening',
  baseline_at:opening,odds_from:'10.300',odds_to:'1.055',pct:-89.76});

test('Archived Pinnacle tennis prices use the regular drop and bookmaker filters',()=>{
  const logged=[signal(29331,repeat),signal(29287,flip),
    {...signal(999,flip),book:'PL_CONTROL',odds_from:10,odds_to:7.8,pct:-22}];
  const ctx=vm.createContext({fixture,logged,leagueScope,slText:s=>s,location:{hash:''},
    Date:class extends Date{static now(){return Date.parse('2026-12-14T07:10:00Z')}},
    document:{addEventListener(){},getElementById:()=>({})},window:{addEventListener(){}},
    localStorage:{getItem:()=>null},renderDetail(){},renderRows:()=>ctx.boardAlerts(fixture)});
  const run=code=>vm.runInContext(code,ctx);
  for(const file of ['alerts.js','fixture-phase.js','fixture-groups.js','board-history.js','global-drops.js'])run(read(file));
  run([slice('const BOOKS =','function beep'),slice('const BOOKCOLOR=','function movementName'),
    slice('function detailAlerts','function renderLeadQuote'),
    `events=[fixture];indexMatches();moveMode='any';imminent=false;F.minDrop=18;
     for(const row of logged)retainRow('logged',row);
     renderRows();`].join('\n'));
  const ids=rows=>Array.from(rows,a=>a.rawId);
  const expected=[29331,29287,999];
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),expected);
  assert.deepEqual(ids(ctx.detailAlerts(fixture)),expected);
  run("moveMode='drops';F.dropBasis='signal';alertCache.clear()");
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),expected);
  const first=ctx.boardAlerts(fixture)[0];
  assert.deepEqual([first.book,first.selection,first.of,first.ot],['PINNACLE_PL','HOME',10.30,1.055]);
  run("pickerScope().oddsMin=1.60;pickerScope().oddsMax=3;alertCache.clear()");
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),[],'the pre-drop odds range still applies');
  run("pickerScope().oddsMax=0;pickerScope().excludedBooks=['PINNACLE_PL'];alertCache.clear()");
  assert.deepEqual(ids(ctx.boardAlerts(fixture)),[999]);
  assert.equal(run("recordsFor('logged',fixture.id,signalsBy).length"),3,'the archive stays intact');
});
