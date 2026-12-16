import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import paths from '../price-path.js';

const now=Date.parse('2026-12-16T17:00:00Z'),at=seconds=>new Date(now+seconds*1000).toISOString();
const fixture={id:1,sport:'futbol',status:'pre',start_ts:at(18*60)};
const quick={kind:'sudden',seconds:120,steps:1};
const row=(book,other={})=>({book,stage:'pre',type:'price',period:'FT',mtype:'TOT',selection:'OVER',
  line:2.5,lf:2.5,lt:2.5,of:2,ot:1.8,ts:at(-60),rawId:1,sourceId:1,baselineStage:'pre',
  baselineAt:at(-180),...other});
const first=row('BET365_MOVI'),second=row('CROWN',{ts:at(-100),rawId:2});
const strong=row('CROWN',{ot:1.7,pace:quick});
const scripts=['alerts.js','drop-groups.js','drop-cards.js'].map(file=>
  readFileSync(new URL('../'+file,import.meta.url),'utf8')).join('\n');
const render=new vm.Script(scripts+'\nconst bookmakerCount=b=>new Set(b.map(bookmakerIdentity)).size;dropPreview(e,alerts)');

// Use the board's real price-path validation, with an in-memory follow-up quote.
function preview(alerts,{e=fixture,source=e,english=false,...flags}={}){
  const env={e,alerts,eventById:new Map([[1,source]]),slEnglish:english,slText:String,
    Date:class extends Date{static now(){return now}},moveMode:'drops',F:{dropBasis:'signal'},
    worldOn:()=>false,alertLine:r=>r.book,bookName:String,bookColor:()=>'blue',escapeText:String,
    isOddsLinkBook:()=>false,scoreAtMove:()=>'',shownTime:String,athens:{today:()=>true},hhmm:String,
    num:String,marketText:r=>r.selection,pricePaths:{signed:paths.signed,badge:()=>'',paceTag:()=>'',
      compact:(_,html)=>html,trackPrice:r=>!r.invalidated,get:(r,request)=>{
        assert.ok(!request,'evidence must not enqueue new network requests');
        if(r.missing)return null;
        const record={event:r.sourceId,stage:r.stage,book:r.book,market:r.mtype,side:r.selection,
          period:r.period,line:r.line,firstAt:at(-7200),first:2,end:r.ot,pace:r.pace};
        const q={event_id:r.sourceId,stage:r.stage,book:r.book,mtype:r.mtype,selection:r.selection,
          period:r.period,line:r.line,ts:r.ts,seen_at:at(-5),odds:r.ot,...r.quote};
        const p=paths.measure(r,record,(_b,_m,_s,l)=>l);
        return paths.follow(p,record,r,q,source,{ttl:180000,now,changes:r.changes});
      }},...flags};
  return render.runInNewContext(env);
}
const tag=card=>card?.summary.match(/<div class="prematch-evidence">(.*?)<\/div>/)?.[1]||'';

test('Only distinct brands holding their own latest price within ten minutes count for the lead',()=>{
  const rows=[first,second,row('BET365_5D',{ts:at(-90)}),row('BOVADA',{ts:at(-601),baselineAt:at(-750)})];
  const original=structuredClone(rows);
  const card=preview(rows);
  assert.match(tag(card),/2 εταιρείες κρατούν την πτώση.*Έναρξη σε 18′/);
  assert.match(tag(preview(rows,{english:true})),/2 books holding the drop.*Starts in 18′/);
  assert.equal(card.leadBooks,3);
  assert.deepEqual(rows,original);
  assert.equal(tag(preview([first,rows[2]])),'');
  assert.ok(tag(preview([first,{...second,ts:at(-600),baselineAt:at(-700)}])));
  assert.equal(tag(preview([first,{...second,ts:at(-601),baselineAt:at(-700)}])),'');
  assert.equal(tag(preview([first,{...second,ts:at(-599),baselineAt:at(-700),quote:{seen_at:at(-181)}}])),'');
  assert.equal(tag(preview([first,second,{...rows[3],ot:1.4}])),'','a stale featured book cannot carry the label');
});

test('One brand needs verified sudden pace for that signal, a full 15% step and a later quote',()=>{
  assert.match(tag(preview([strong])),/Κρατά η απότομη πτώση ≥15%/);
  assert.match(tag(preview([{...strong,type:'logged',baselineKind:'window'}],{english:true})),/Sudden drop ≥15% holding/);
  for(const diff of [{ot:1.7001},{of:1.8},{pace:null},{pace:{...quick,seconds:181}},
    {type:'logged',baselineKind:'opening',baselineAt:at(-7200)},
    {pace:{kind:'gradual',steps:2,seconds:540}},{quote:{seen_at:strong.ts}},
    {quote:{source_at:strong.ts}},{quote:{seen_at:at(1)}},{missing:true},{invalidated:true},
    {collectedAt:at(-5),quote:{ts:at(-5)}},{observedAt:at(-5)},{observedAt:'bad'},
    {quote:{ts:at(-8),odds:1.71}},{quote:{ts:at(-8),odds:1.99}},{quote:{line:3}},
    {quote:{selection:'UNDER'}},{quote:{stage:'live'}},{quote:{book:'OTHER'}}]){
    assert.equal(tag(preview([{...strong,...diff}])),'',JSON.stringify(diff));
  }
  // Still below the original drop but climbing back from a more recent low.
  const change={book:'CROWN',event_id:1,stage:'pre',baseline_stage:'pre',period:'FT',mtype:'TOT',
    selection:'OVER',line_from:2.5,line_to:2.5,odds_to:1.5,ts:at(-30)};
  assert.equal(tag(preview([{...strong,quote:{ts:at(-8),odds:1.6},changes:[change]}])),'');
});

test('Uncertain stages, changed lines, archive and other market groups never supply evidence',()=>{
  for(const diff of [{stage:'live'},{stage:'unknown'},{period:'1H'},{selection:'UNDER'},
    {line:3,lf:3,lt:3},{mtype:'COR'},{lineChanged:true},{wide:true},{archived:true},
    {baselineStage:'live'},{baselineStage:null},{baselineAt:at(-30)},{kickoffAt:at(42)},
    {invalidated:true},{rawId:undefined},{quote:{ts:at(-20),odds:1.85}}]){
    assert.equal(tag(preview([first,{...second,...diff}])),'',JSON.stringify(diff));
  }
  const next=[{...first,line:3,lf:3,lt:3,ts:at(-20)},first,second];
  const card=preview(next);
  assert.equal(tag(card),'');
  assert.doesNotMatch(card.extra,/prematch-evidence/);
  assert.equal(card.markets,2);
});

test('Evidence is confined to active prematch fixtures in the next hour and requires current board data',()=>{
  for(const diff of [{status:'live'},{status:'ended'},{snapshotOnly:true},{start_ts:at(3601)},
    {start_ts:at(0)},{start_ts:'bad'}]){
    assert.equal(tag(preview([strong],{e:{...fixture,...diff}})),'');
  }
  assert.match(tag(preview([strong],{e:{...fixture,start_ts:at(3600)}})),/60′/);
  assert.match(tag(preview([strong],{e:{...fixture,start_ts:at(1)}})),/1′/);
  assert.equal(tag(preview([strong],{snapshotFailures:1})),'');
  assert.equal(tag(preview([strong],{filter:'history'})),'');
  assert.equal(tag(preview([strong],{source:{...fixture,start_ts:at(900)}})),'');
});
