// The global view follows all leagues, while the personal scanner keeps its saved settings.
let worldwide=true;
try{worldwide=localStorage.getItem('sl-global-drops')!=='off'}catch{}
function worldOn(){return moveMode==='drops'&&worldwide}
let headState={key:'',until:0,timer:null,revision:0,waiting:false,error:false};
let dropLimit=90,lastDropQuery='';
function expandedDropHistory(){
  const state=archiveScope();
  return !!state.jump||state.primary.desired>1;
}
function selectWorldMode(enabled){
  worldwide=enabled;
  try{localStorage.setItem('sl-global-drops',enabled?'on':'off')}catch{}
  if(enabled){
    document.getElementById('fpanel').hidden=true;
    document.getElementById('filt').classList.remove('on');
  }
  alertCache.clear();applyBoardPrefs();
}
function syncDropMode(){
  const global=worldOn();
  document.getElementById('includeLines').setAttribute('aria-pressed',String(includeLineOnly));
  document.getElementById('dropViews').hidden=moveMode!=='drops';
  document.getElementById('worldDrops').setAttribute('aria-pressed',String(global));
  document.getElementById('customDrops').setAttribute('aria-pressed',String(!global));
  document.querySelector('.board-tools').classList.toggle('global-on',global);
  if(global)document.getElementById('fpanel').hidden=true;
}
function countDropLeagues(list){
  if(!worldOn())return;
  const n=new Set(list.map(e=>leagueKey(boardAlerts(e)[0]?.fixtureSnapshot||e))).size;
  document.getElementById('worldTotal').textContent=headState.error?slText('Μερική φόρτωση'):headState.waiting?'…':n+' '+(n===1?slText('διοργάνωση'):slText('διοργανώσεις'));
}
// The ordering is independent of the thresholds and only runs on cards
// which already passed all board filters. Preserve time order on ties.
function byCardDrop(list){
  const ranked=list.map(e=>{
    const lead=boardAlerts(e)[0];
    const canRank=lead&&!lead.lineChanged&&!lead.incident&&lead.type!=='reversal'&&lead.of>lead.ot&&lead.ot>1;
    const change=canRank?(pricePaths.get(lead)?.total??lead.pct??100*(lead.ot/lead.of-1)):null;
    return {e,pin:Number(pinnedMatch(e)),value:Number.isFinite(change)?Number(change.toFixed(1)):Infinity};
  });
  return ranked.sort((a,b)=>b.pin-a.pin||a.value-b.value).map(r=>r.e);
}
function largestDropsFirst(){
  return moveMode==='drops'&&document.getElementById('drop-order')?.value==='largest';
}
function listPage(list){
  if(largestDropsFirst())list=byCardDrop(list);
  if(!worldOn())return list;
  const signature=JSON.stringify([filter,searchText,sportFilter,F.minDrop,includeLineOnly,nextHourActive()]);
  if(signature!==lastDropQuery){lastDropQuery=signature;dropLimit=90;}
  return list.slice(0,dropLimit);
}
function connectDropPages(el){
  const button=el.querySelector('#showMoreDrops');
  if(button)button.onclick=()=>{dropLimit+=90;renderRows(false,true)};
}
function fetchDropHeads(){
  if(!worldOn()||!archiveSnapshotReady)return;
  const key=String(F.minDrop);
  if(headState.key===key&&(headState.waiting||Date.now()<headState.until))return;
  clearTimeout(headState.timer);
  const version=++headState.revision;
  Object.assign(headState,{key,waiting:true,error:false});
  headState.timer=setTimeout(async()=>{
    try{
      const {data,error}=await sb.rpc('world_drop_heads',{p_min_drop:Number(key)});
      if(headState.revision!==version)return;
      if(error||!Array.isArray(data?.rows)||!Array.isArray(data.revisions))throw Error();
      // Share original source IDs with the streaming window and the paged archive.
      unpackArchive({...data,events:data.revisions});
      refreshEventIndex();
      alertCache.clear();
      headState.until=Date.now()+5*60000;
    }catch{
      if(headState.revision!==version)return;
      headState.error=true;headState.until=Date.now()+60000;
    }
    headState.waiting=false;
    if(worldOn()){renderRows(false,true);renderDetail()}
  },300);
}
document.getElementById('worldDrops').onclick=()=>selectWorldMode(true);
document.getElementById('customDrops').onclick=()=>selectWorldMode(false);

// Line changes and drops use the same event scope. A line change never receives a price percentage.
let includeLineOnly=false;
const lineEntry=a=>a.lineChanged && ['HDP','TOT'].includes(a.mtype) &&
 ['pre','live'].includes(a.stage) && a.period && Number.isFinite(a.lf) && Number.isFinite(a.lt) && a.lf!==a.lt &&
 (!a.baselineStage||a.baselineStage===a.stage);

function lineForDrop(drop,candidates){
 if(!drop||drop.lineChanged||drop.incident||!drop.period)return null;
 const at=Date.parse(drop.ts);
 let best=null,rank=-1;
 for(const r of candidates){
  if(!lineEntry(r)||r.stage!==drop.stage||r.period!==drop.period)continue;
  if(r.eventId!=null&&drop.eventId!=null&&r.eventId!==drop.eventId)continue;
  const old=drop.fixtureSnapshot,next=r.fixtureSnapshot;
  if(old&&next&&old.id===next.id&&['sport','home','away'].some(k=>old[k]!==next[k]))continue;
  const distance=Math.abs(Date.parse(r.ts)-at);
  if(!Number.isFinite(distance)||distance>86400000)continue;
  // Within the same period prefer the same market, then the same book and selection.
  const score=8*Number(r.mtype===drop.mtype)+4*Number(r.book===drop.book)+
   2*Number(r.mtype===drop.mtype&&r.selection===drop.selection)+Number(['HOME','OVER'].includes(r.selection));
  if(score>rank||(score===rank&&Date.parse(r.ts)>Date.parse(best.ts))){rank=score;best=r}
 }
 return best;
}
function lineNumber(mtype,v){return mtype==='HDP'&&v>0?'+'+v:String(v)}
function cardData(e,alerts){
 const drop=alerts[0];
 const line=moveMode==='drops'&&drop&&!drop.lineChanged?lineForDrop(drop,boardAlerts(e,true)):null;
 // A separate line source is displayed, but must never confirm the price signal.
 const books=alerts.flatMap(a=>a.books);
 if(line)books.push(line.book);
 return {line,books:bookmakerCount(books),moves:alerts.length+Number(!!line&&!alerts.includes(line))};
}
function lineSummary(e,r){
 if(!r)return '';
 const label=r.mtype==='HDP'?(footballSports.has(e.sport)?'AH':slText('Χάντικαπ'))+' · '+selectionLabel(r.selection,e):'O/U';
 const company=bookName(r.book).split(' · ')[0],from=lineNumber(r.mtype,r.lf),to=lineNumber(r.mtype,r.lt);
 return '<div class="line-summary"><span class="line-kind">'+escapeText(label)+'</span>'+
  '<b class="mono">'+escapeText(from)+' → '+escapeText(to)+'</b>'+
  '<span class="line-source"><i class="dot2" style="background:'+bookColor(r.book)+'"></i>'+escapeText(company)+' · '+
  '<time datetime="'+escapeText(r.ts)+'">'+escapeText(athens.today(r.ts)?hhmm(r.ts):archiveStamp(r.ts))+'</time></span></div>';
}
let lineRequest=false,lineRefresh=0,lineFailure=false;
async function loadLineHeads(){
 if(moveMode!=='drops'||lineRequest||!archiveSnapshotReady||Date.now()<lineRefresh)return;
 lineRequest=true;
 try{
  const {data,error}=await sb.rpc('world_line_heads');
  if(error||!Array.isArray(data?.rows)||!Array.isArray(data.revisions))throw error||Error();
  unpackArchive({...data,events:data.revisions});
  refreshEventIndex();alertCache.clear();lineFailure=false;
  // Streaming updates already provide new moves. Refresh only to backfill after inactivity.
  lineRefresh=Date.now()+15*60000;
 }catch{lineFailure=true;lineRefresh=Date.now()+60000}
 finally{lineRequest=false}
 document.getElementById('lineHealth').hidden=!lineFailure;
 if(moveMode==='drops'){renderRows(false,true);renderDetail()}
}
document.getElementById('includeLines').onclick=()=>{
 includeLineOnly=!includeLineOnly;
 applyBoardPrefs();
};

