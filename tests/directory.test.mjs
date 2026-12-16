import test from 'node:test';
import assert from 'node:assert/strict';
import directory from '../directory.js';
const {fixture,collect,active,same}=directory;
const row={source_key:'9007199254740996',sport:'futbol',league:'Cup',home:'A',away:'B',feed:'PropLine',
 provider_id:'A',scope:'cup',stage:'pre',starts_at:new Date(Date.now()+3600000).toISOString(),
 seen_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+300000).toISOString(),
 books:['BETMGM','PL_ABC']};
test('Admit a first price but reject stale snapshots, invalid identities, or kickoff',()=>{
 assert.ok(active(row));assert.ok(active({...row,starts_at:null,stage:'live'}));
 assert.ok(!active({...row,stage:'ended'}));
 for(const k of ['starts_at','seen_at','expires_at','books','feed','provider_id','scope'])assert.ok(!active({...row,[k]:null}),k);
 assert.ok(!active(row,Date.parse(row.expires_at)));
 assert.ok(!active({...row,starts_at:row.seen_at}));
});
test('Drilling into an offer never uses board ID, rejected if scope or fixture changed',()=>{
 const item=fixture(row,'PL_ABC');
 assert.equal(item.initialBook,'PL_ABC');assert.equal(item.id,undefined);
 assert.ok(same(row,item));assert.ok(!fixture(row,'NOVIBET'));
 for(const k of ['league','sport','stage','home','away','starts_at','feed','provider_id','scope'])assert.ok(!same({...row,[k]:'changed'},item));
});
test('Paging handles large PostgreSQL identities, cancellation and repeated/invalid cursors',async()=>{
 const signal=new AbortController().signal;
 const page=Array.from({length:500},(_,i)=>({...row,source_key:String(BigInt(row.source_key)-BigInt(i))}));
 const next=[{...row,source_key:'77'}];
 const result=await collect(async before=>({data:before==null?page:next}),signal);
 assert.equal(result.length,501);
 await assert.rejects(collect(async()=>({data:page}),signal),/cursor/);
 await assert.rejects(collect(async()=>({data:[{...row,source_key:'NONE'}]}),signal),/cursor/);
 await assert.rejects(collect(async()=>({data:null,error:true}),signal),/page/);
 await assert.rejects(collect(async()=>({data:page}),AbortSignal.abort()),/aborted/);
});
test('Group identical fixtures across provider IDs and omit placeholder names without dropping offers',()=>{
 const next={...row,feed:'MoviOdds',books:['BET365_MOVI'],provider_id:'beta',league:' Futbol '};
 const more={...row,feed:'5Dollar',books:['BET365_5D'],league:'Cup',provider_id:'gamma',scope:'detail'};
 const groups=directory.group([next,row,more]);
 assert.equal(groups.length,1);
 assert.deepEqual([...groups[0].leagues],['Cup']);
 assert.equal(groups[0].sources.length,3);
 assert.deepEqual([...groups[0].books],['BET365_MOVI','BETMGM','PL_ABC','BET365_5D']);
 assert.equal(directory.leagueName({sport:'Table_tennis',league:' TABLE TENNIS '}),'');
 assert.equal(directory.leagueName({...row,league:null}),'');
 assert.equal(directory.group([next])[0].leagues.size,0);
});
test('Reject accidental joins across different sport, time, stage, names or missing kickoffs',()=>{
 const other={...row,provider_id:'different'};
 for(const patch of [{stage:'live'},{sport:'tennis'},{home:'B',away:'A'},{home:'a'},{away:'B2'},
  {starts_at:new Date(Date.parse(row.starts_at)+1).toISOString()},
  {starts_at:row.starts_at.replace('Z','123Z')}]){
  assert.equal(directory.group([row,{...other,...patch}]).length,2,JSON.stringify(patch));
 }
 assert.equal(directory.group([row,{...other,starts_at:row.starts_at.replace('Z','+00:00')}]).length,1);
 const live={...row,stage:'live',starts_at:null};
 assert.equal(directory.group([live,{...live,feed:'MoviOdds'}]).length,2);
});
test('Freshness and quote identity survive group expiry, even for identical source metadata',()=>{
 const other={...row,provider_id:'new',scope:'detail',books:['X'],expires_at:new Date(Date.now()+60000).toISOString()};
 assert.equal(directory.group([row,other])[0].sources.length,2);
 const remaining=directory.group([row,other],Date.parse(other.expires_at));
 assert.equal(remaining[0].sources.length,1);
 assert.equal(remaining[0].books.has('X'),false);
 assert.equal(fixture(other,'X',Date.parse(other.expires_at)),null);
});
test('Supplemental primary coverage includes unexpired books outside expanded markets only',()=>{
 const now=Date.now(),ago=minutes=>new Date(now-minutes*60000).toISOString();
 const e={id:66,sport:'futbol',status:'pre',league:'Cup',home:'A',away:'B',start_ts:row.starts_at,
  books:{BETMGM:ago(2),SEPARATE:ago(25),OTHER:ago(45),EXPIRED:ago(63),FUTURE:ago(-5)}};
 const added=directory.supplementary([e],[row],()=> 'PropLine',now);
 assert.equal(added.length,1);assert.deepEqual(added[0].books,['SEPARATE','OTHER']);
 assert.equal(directory.matching(e,added[0]),true);
 assert.equal(directory.matching({...e,home:'Other'},added[0]),false);
 assert.deepEqual([...directory.group(added,now+16*60000)[0].books],['SEPARATE']);
 assert.equal(directory.group(added,now+36*60000).length,0);
 const p={event_id:66,stage:'pre',book:'OTHER',odds:2.1,source_at:ago(2)};
 assert.equal(directory.present(p,added[0],'OTHER',now),true);
 for(const patch of [{stage:'live'},{odds:1},{source_at:ago(65)},{event_id:63},{book:'SEPARATE'}])
  assert.equal(directory.present({...p,...patch},added[0],'OTHER',now),false);
});
