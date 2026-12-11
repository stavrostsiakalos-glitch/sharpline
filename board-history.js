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
    result.set(row.id,prior?{...row,stage:row.stage||prior.stage,kickoffAt:prior.kickoffAt,archiveContext:false}:row);
  }
  return [...result.values()];
}
function retainExpired(hot,kind,cutoff){
  const min=Date.parse(cutoff);
  for(const rows of Object.values(hot))for(const r of rows){
    if(Date.parse(kind==='logged'?r.ts_now:r.ts)>=min)continue;
    const event=eventById.get(r.event_id);
    if(!event)continue;
    retained.events.set(event.id,event);
    retainRow(kind,{...r,kickoffAt:r.kickoff_at??event.start_ts,stage:moveStage(event,r.ts_now||r.source_at||r.ts,r.stage)});
  }
}
function unpackArchive(page){
  for(const event of page.events||[])retained.events.set(event.id,event);
  for(const pair of page.pairs||[])retained.pairs.set(JSON.stringify([pair.is_id,pair.xbet_id]),pair);
  function put(w,context){
    const data=w.data;
    if(!data || !['move','logged','incident','fixture'].includes(w.kind))return;
    const row={...data,id:data.id??w.id,event_id:w.event_id,stage:w.stage,kickoffAt:w.kickoff_at,
      stageBasis:w.stage_basis,ts:data.ts||w.ts};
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
    if(phase && row.stage!==phase)continue;
    if(phase==='pre' && !withinPrematchWindow(row.ts,row.kickoffAt,imminent))continue;
    if(!mostRecent || Date.parse(row.ts)>Date.parse(mostRecent.ts))mostRecent=row;
  }
  return mostRecent;
}
function archiveScope(e=null){
  const stage=(filter==='pre'||filter==='live')?filter:null;
  const ids=e?sourcesFor(e).map(source=>source.id).sort((a,b)=>a-b):null;
  const params={p_event_ids:ids,p_stage:stage,p_sport:e?.sport||sportFilter||null,
    p_include_quiet:!e && includeQuiet && !confirmedOnly && filter!=='signals',p_mode:moveMode,p_min_drop:F.minDrop};
  const key=JSON.stringify(params);
  let state=archiveRequests.get(key);
  if(!state){
    const pref=archiveSettings[key]||{};
    state={key,params,primary:{before:new Date(Date.now()-RAW_WINDOW).toISOString(),next:null,loaded:0,
      desired:Math.max(1,Number(pref.pages)||1)},jump:null,busy:false,error:false,used:false};
    if(!e && pref.jump && Number.isFinite(Date.parse(pref.jump)))state.jump={before:pref.jump,next:null,loaded:0,desired:Math.max(1,Number(pref.jumpPages)||1)};
    archiveRequests.set(key,state);
  }
  return state;
}
function archiveStamp(ts){return new Date(ts).toLocaleString('el-GR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});}
function updateArchiveControls(){
  const state=archiveScope(), segment=state.jump||state.primary;
  const btn=document.getElementById('history-more'), note=document.getElementById('history-state');
  if(!btn||!note)return;
  document.getElementById('history-jump').disabled=state.busy;
  btn.disabled=state.busy || (!state.error && segment.loaded>0 && !segment.next);
  btn.textContent=state.error?'Επανάληψη φόρτωσης':'Παλαιότερες καταγραφές';
  note.textContent=state.error?'Δεν φορτώθηκε η επόμενη σελίδα.':state.busy?'Φόρτωση ιστορικού…':
    segment.loaded && !segment.next?'Έφτασες στην αρχή των διαθέσιμων καταγραφών.':
    segment.oldest?'Παλαιότερη σελίδα · '+archiveStamp(segment.oldest):'';
}
function storeArchiveProgress(state){
  archiveSettings[state.key]={pages:state.primary.desired,jump:state.jump?.before,jumpPages:state.jump?.desired};
  rememberArchive();
}
async function requestArchive(state){
  if(state.busy||!archiveSnapshotReady)return;
  state.busy=true;state.error=false;updateArchiveControls();
  try{
    for(const segment of [state.primary,state.jump].filter(Boolean)){
      while(segment.loaded<segment.desired && (!segment.loaded || segment.next)){
        const before=segment.next??{ts:segment.before,id:null};
        const {data,error}=await sb.rpc('board_signal_archive',{...state.params,p_before_ts:before.ts,p_before_id:before.id,p_limit:180});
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
  b.textContent=state.busy?'Φόρτωση…':state.error?'Επανάληψη φόρτωσης':b.disabled?'Αρχή ιστορικού αγώνα':'Παλαιότερες κινήσεις αγώνα';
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
