// Retained observations are indexed by their original source row IDs. Context
// can explain a shown move, but never creates a stand-alone card by itself.
const retained = {
  move:new Map(), logged:new Map(), incident:new Map(), fixture:new Map(),
  events:new Map(), pairs:new Map()
};
const archiveRequests=new Map();
let archiveSnapshotReady=false, archiveRefreshTimer=null, activeArchiveKey='';
let archiveSettings;
try{archiveSettings=JSON.parse(localStorage.getItem('sl-history-pages')||'{}')||{};}catch{archiveSettings={};}
function rememberArchive(){
  try{localStorage.setItem('sl-history-pages',JSON.stringify(archiveSettings));}catch{}
}
function retainRow(kind,row,context=false){
  if(row?.id==null || row.event_id==null || !retained[kind])return;
  let records=retained[kind].get(row.event_id);
  if(!records){records=new Map();retained[kind].set(row.event_id,records);}
  const prior=records.get(row.id);
  if(prior && !prior.archiveContext && context)return;
  records.set(row.id,{...prior,...row,kickoffAt:row.kickoffAt??prior?.kickoffAt,archived:true,archiveContext:context});
}
function recordsFor(kind,id,hot){
  const archive=retained[kind].get(id);
  if(!archive?.size)return hot[id]||[];
  const result=new Map(archive);
  for(const row of hot[id]||[]){
    const prior=result.get(row.id);
    result.set(row.id,prior?{...row,stage:row.stage||prior.stage,stageBasis:prior.stageBasis,fixtureSnapshot:prior.fixtureSnapshot,kickoffAt:prior.kickoffAt,archiveContext:false}:row);
  }
  return [...result.values()];
}
const sessionSignals=new Map();
let sessionFilterSignature='';
function rememberEvent(event,snapshot=false){
  const old=retained.events.get(event.id);
  if(old && !old.snapshotOnly && snapshot)return;
  if(!old || (old.snapshotOnly&&!snapshot) || (Date.parse(event.updated_at)||0)>=(Date.parse(old.updated_at)||0)){
    retained.events.set(event.id,snapshot?{...event,snapshotOnly:true}:event);
  }
}
// Archive revisions are evidence of a past price, not proof of a current
// kickoff or live match. Resolve only IDs missing from the regular event feed.
const statusQueue=new Set();
let statusTimer=null,readingStatus=false;
function queueCurrentStatus(){
  if(statusTimer!==null || readingStatus || !statusQueue.size || document.hidden)return;
  statusTimer=setTimeout(readCurrentStatus,100);
}
async function readCurrentStatus(){
  statusTimer=null;
  if(document.hidden)return;
  readingStatus=true;
  let changed=false,failed=false;
  try{
    const ids=[...statusQueue];
    for(let i=0;i<ids.length;i+=160){
      const batch=ids.slice(i,i+160);
      const missing=batch.filter(id=>!hotEvents.has(id)&&retained.events.get(id)?.snapshotOnly);
      if(missing.length){
        const {data,error}=await sb.from('events').select('id,status,start_ts,updated_at').in('id',missing);
        if(error||!Array.isArray(data))throw error||Error('Fixture states unavailable');
        for(const row of data){
          const previous=retained.events.get(row.id);
          if(!previous?.snapshotOnly||hotEvents.has(row.id))continue;
          const {snapshotOnly,...fixture}=previous;
          rememberEvent({...fixture,...row});changed=true;
        }
      }
      for(const id of batch)statusQueue.delete(id);
    }
  }catch{failed=true}
  finally{
    readingStatus=false;
    if(failed)statusTimer=setTimeout(readCurrentStatus,60000);
    else queueCurrentStatus();
    if(changed){refreshEventIndex();alertCache.clear();renderRows(false,true);renderDetail()}
  }
}
document.addEventListener('visibilitychange',queueCurrentStatus);
// League visibility is applied after building alerts. Keep expired cards on toggle.
function shelfSignature(){
  const {lowerLeagues,...prices}=F;
  return JSON.stringify([worldOn(),totalDropMode(),prices]);
}
function shelfAlerts(e){
  if(sessionFilterSignature!==shelfSignature())return [];
  return sourcesFor(e).flatMap(source=>[...(sessionSignals.get(source.id)?.values()||[])].flat());
}
function retainExpired(hot,kind,cutoff){
  const min=Date.parse(cutoff),signature=shelfSignature();
  if(sessionFilterSignature!==signature){sessionSignals.clear();sessionFilterSignature=signature;}
  const affected=new Set();
  for(const [id,rows] of Object.entries(hot))if(rows.some(r=>Date.parse(kind==='logged'?r.ts_now:r.ts)<min))affected.add(canonicalIds.get(Number(id))??Number(id));
  for(const id of affected){
    const fixture=eventById.get(id);
    if(!fixture)continue;
    const sourceIds=new Set(sourcesFor(fixture).map(e=>e.id));
    const expired=new Set();
    for(const sourceId of sourceIds)for(const r of hot[sourceId]||[])if(Date.parse(kind==='logged'?r.ts_now:r.ts)<min)expired.add(r.id);
    for(const a of buildAlerts(fixture)){
      if(a.archived)continue;
      const used=kind==='move'?a.evidence.some(r=>expired.has(r.rawId)):kind==='incident'?a.incident && expired.has(a.rawId):a.type==='logged' && expired.has(a.rawId);
      if(!used)continue;
      const source=eventById.get(a.sourceId);
      if(!source)continue;
      rememberEvent(fixture);rememberEvent(source);
      if(!sessionSignals.has(source.id))sessionSignals.set(source.id,new Map());
      const groups=sessionSignals.get(source.id), bucket=[a.stage,a.type,a.lineChanged,a.patterns.includes('large-drop')].join('|');
      const list=groups.get(bucket)||[];
      if(list.some(x=>x.id===a.id))continue;
      // Preserve current cards across the hot-window edge. Earlier evidence for
      // any fixture is paged from the permanent archive when its log is opened.
      const evidence=a.type==='reversal'?a.evidence:a.evidence.filter((r,i,rows)=>rows.findIndex(o=>o.book===r.book)===i);
      list.push({...a,archived:true,evidence});list.sort((l,r)=>Date.parse(r.ts)-Date.parse(l.ts));
      list.length=Math.min(4,list.length);groups.set(bucket,list);
    }
    alertCache.delete(id);
  }
}
function unpackArchive(page){
  const snapshots=new Map((page.revisions||[]).map(r=>[r.revision,r]));
  for(const event of page.events||[]){
    const current=hotEvents.get(event.id);
    rememberEvent(current||event,!current);
    if(retained.events.get(event.id)?.snapshotOnly)statusQueue.add(event.id);
  }
  queueCurrentStatus();
  for(const pair of page.pairs||[])retained.pairs.set(JSON.stringify([pair.is_id,pair.xbet_id]),pair);
  function put(w,context){
    const data=w.data;
    if(!data || !['move','logged','incident','fixture'].includes(w.kind))return;
    const row={...data,id:data.id??w.id,event_id:w.event_id,stage:w.stage,kickoffAt:w.kickoff_at,
      stageBasis:w.stage_basis,fixtureSnapshot:snapshots.get(w.revision),ts:data.ts||w.ts};
    if(w.kind==='fixture'){row.id=w.id;row.ts=w.ts;}
    if(w.kind==='logged')row.ts_now=data.ts_now||w.ts;
    if(w.kind==='move')row.source_at=data.source_at||w.ts;
    retainRow(w.kind,row,context);
  }
  for(const row of page.context||[])put(row,true);
  for(const row of page.rows)put(row,false);
}
function historicFixture(e,phase){
  let mostRecent=null;
  for(const source of sourcesFor(e))for(const row of retained.fixture.get(source.id)?.values()||[]){
    if(!withinSelection(row.fixtureSnapshot||e))continue;
    if(phase && row.stage!==phase)continue;
    if(phase==='pre' && !withinPrematchWindow(row.ts,row.kickoffAt,imminent))continue;
    if(!mostRecent || Date.parse(row.ts)>Date.parse(mostRecent.ts))mostRecent=row;
  }
  return mostRecent;
}
function archiveScope(e=null){
  // Live matches carry pre-match moves forward. History keeps both stages too.
  const stage=filter==='pre'?'pre':null;
  const ids=e?sourcesFor(e).map(source=>source.id).sort((a,b)=>a-b):null;
  const params={p_event_ids:ids,p_stage:stage,p_sport:e?.sport||sportFilter||null,
    p_include_quiet:!worldOn() && !e && includeQuiet && !requireBooks() && filter!=='signals',p_mode:moveMode==='drops'&&(includeLineOnly||e)?'any':moveMode,p_min_drop:candidateFloor()};
  const key=(filter==='history'||filter==='live'?filter+'|':'')+JSON.stringify(params);
  let state=archiveRequests.get(key);
  if(!state){
    const pref=archiveSettings[key]||{};
    state={key,params,primary:{before:pref.before&&Number.isFinite(Date.parse(pref.before))?pref.before:new Date(Date.now()-RAW_WINDOW).toISOString(),next:null,loaded:0,
      desired:Math.max(1,Number(pref.pages)||1)},jump:null,busy:false,error:false,used:false};
    if(!e && pref.jump && Number.isFinite(Date.parse(pref.jump)))state.jump={before:pref.jump,next:null,loaded:0,desired:Math.max(1,Number(pref.jumpPages)||1)};
    archiveRequests.set(key,state);
  }
  return state;
}
function archiveStamp(ts){return new Date(ts).toLocaleString(slLocale,{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});}
function updateArchiveControls(){
  const state=archiveScope(), segment=state.jump||state.primary;
  const btn=document.getElementById('history-more'), note=document.getElementById('history-state');
  if(!btn||!note)return;
  document.getElementById('history-jump').disabled=state.busy;
  btn.disabled=state.busy || (!state.error && segment.loaded>0 && !segment.next);
  btn.textContent=state.error?slText('Επανάληψη φόρτωσης'):slText('Παλαιότερες καταγραφές');
  note.textContent=state.error?slText('Δεν φορτώθηκε η επόμενη σελίδα.'):state.busy?slText('Φόρτωση ιστορικού…'):
    segment.loaded && !segment.next?slText('Έφτασες στην αρχή των διαθέσιμων καταγραφών.'):
    segment.oldest?`${slText('Παλαιότερη σελίδα ·')} `+archiveStamp(segment.oldest):'';
}
function storeArchiveProgress(state){
  archiveSettings[state.key]={before:state.primary.before,pages:state.primary.desired,jump:state.jump?.before,jumpPages:state.jump?.desired};
  rememberArchive();
}
async function requestArchive(state){
  if(state.busy||!archiveSnapshotReady)return;
  state.busy=true;state.error=false;updateArchiveControls();
  try{
    for(const segment of [state.head,state.primary,state.jump].filter(Boolean)){
      while(segment.loaded<segment.desired && (!segment.loaded || segment.next)){
        const before=segment.next??{ts:segment.before,id:null};
        const {data,error}=await sb.rpc('board_signal_archive',{...state.params,p_before_ts:before.ts,p_before_id:before.id,p_limit:window.innerWidth<700?64:120});
        if(error || !data || !Array.isArray(data.rows))throw error||new Error('Unavailable archive');
        unpackArchive(data);segment.loaded++;
        segment.oldest=data.rows.at(-1)?.ts||segment.oldest;
        segment.next=data.next||null;
        if(segment.next && segment.next.id===before.id && segment.next.ts===before.ts)segment.next=null;
        refreshEventIndex();
        alertCache.clear();
        renderRows(false,true);renderDetail();
      }
    }
  }catch{state.error=true;}
  finally{state.busy=false;updateArchiveControls();updateMatchArchiveControl();}
}
function scheduleArchive(){
  if(!archiveSnapshotReady)return;
  const state=archiveScope();
  if(activeArchiveKey===state.key)return;
  activeArchiveKey=state.key;clearTimeout(archiveRefreshTimer);
  if(Date.now()-Date.parse((state.head||state.primary).before)>RAW_WINDOW*2)state.head={before:new Date(Date.now()-RAW_WINDOW).toISOString(),loaded:0,desired:1,next:null};
  updateArchiveControls();
  archiveRefreshTimer=setTimeout(()=>{if(!document.hidden){state.used=true;requestArchive(state);}},160);
}
function nextArchivePage(state){
  if(state.busy)return;
  const segment=state.jump||state.primary;
  if(segment.loaded && !segment.next && !state.error)return;
  if(!state.error && segment.loaded)segment.desired=segment.loaded+1;
  if(!state.params.p_event_ids)storeArchiveProgress(state);
  requestArchive(state);
}
function updateMatchArchiveControl(){
  const b=document.getElementById('match-history-more'),e=eventById.get(cur);
  if(!b||!e)return;
  const state=archiveScope(e);
  b.disabled=state.busy || (state.primary.loaded>0 && !state.primary.next && !state.error);
  b.textContent=state.busy?slText('Φόρτωση…'):state.error?slText('Επανάληψη φόρτωσης'):b.disabled?slText('Αρχή ιστορικού αγώνα'):slText('Παλαιότερες κινήσεις αγώνα');
  b.onclick=()=>nextArchivePage(state);
}
document.getElementById('history-more').onclick=()=>nextArchivePage(archiveScope());
document.getElementById('history-jump').onchange=event=>{
  const hours=Number(event.target.value);event.target.value='';
  if(!(hours>0))return;
  const state=archiveScope();
  if(state.busy)return;
  state.jump={before:new Date(Date.now()-hours*3600000).toISOString(),loaded:0,desired:1,next:null};
  storeArchiveProgress(state);requestArchive(state);
};
