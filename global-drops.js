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
  const n=new Set(list.map(e=>leagueKey(displayFixture(boardAlerts(e)[0]?.fixtureSnapshot||e)))).size;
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
  const signature=JSON.stringify([filter,searchText,sportFilter,F.minDrop,F.dropBasis,includeLineOnly,nextHourActive()]);
  if(signature!==lastDropQuery){lastDropQuery=signature;dropLimit=90;}
  return list.slice(0,dropLimit);
}
function connectDropPages(el){
  const button=el.querySelector('#showMoreDrops');
  if(button)button.onclick=()=>{dropLimit+=90;renderRows(false,true)};
}
function fetchDropHeads(){
  if(!worldOn()||!archiveSnapshotReady)return;
  const key=String(candidateFloor());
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
 if(!drop||drop.wide===true||drop.lineChanged||drop.incident||!drop.period)return null;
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
  const score=8*Number(r.mtype===drop.mtype)+4*Number(r.book===drop.book)+2*Number(drop.mtype==='1X2'&&r.mtype==='HDP')+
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
 const company=bookName(r.book).split(' · ')[0];
 return '<div class="line-summary"><span class="line-kind">'+escapeText(label)+'</span>'+
  '<b class="mono">'+linePaths.fragment(r)+'</b>'+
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


// Line changes and odds are separate observations. Resolve immutable move IDs in small visible batches.
const linePaths=(()=>{
 const cache=new Map(), queued=new Set(), visible=new Set(),retry=new Map(),watching=new WeakSet();
 let busy=false,timer=null;
 const valid=r=>r&&lineEntry(r)&&Number.isSafeInteger(r.rawId)&&r.rawId>0&&Number.isSafeInteger(r.sourceId);
 function path(a,data){
  if(!valid(a)||!data||data.event!==a.sourceId||data.stage!==a.stage||data.book!==a.book||
     data.period!==a.period||data.market!==a.mtype||data.side!==a.selection||!Array.isArray(data.history))return null;
  const convert=x=>Number.isFinite(x)?selectionLine(a.book,a.mtype,a.selection,x,data.source):null;
  if(convert(data.end)!==a.lt||convert(data.previous)!==a.lf)return null;
  const trail=data.history.map(convert);
  if(!trail.every(Number.isFinite))return null;
  if(trail.at(-1)!==a.lf)trail.push(a.lf);
  trail.push(a.lt);
  return trail.filter((n,i)=>i===0||n!==trail[i-1]);
 }
 function format(r,trail,full=false){
  const values=full||trail.length<4?trail:[trail[0],...trail.slice(-2)];
  return values.filter((x,i)=>i===0||x!==values[i-1]).map(n=>lineNumber(r.mtype,n)).join(' → ');
 }
 function fragment(a,full=false){
  const trail=valid(a)&&path(a,cache.get(a.rawId));
  const fallback=format(a,[a.lf,a.lt]);
  if(!valid(a))return escapeText(fallback);
  const fields=[a.rawId,a.sourceId,a.stage,a.book,a.period,a.mtype,a.selection,a.lf,a.lt,full];
  return '<span class="line-path" data-line-path="'+encodeURIComponent(JSON.stringify(fields))+'" title="'+
   escapeText(trail?format(a,trail,true):slText('Τελευταία αλλαγή γραμμής'))+'">'+
   escapeText(trail?format(a,trail,full):fallback)+'</span>';
 }
 function paint(node){
  const [rawId,sourceId,stage,book,period,mtype,selection,lf,lt,full]=JSON.parse(decodeURIComponent(node.dataset.linePath));
  const a={rawId,sourceId,stage,book,period,mtype,selection,lf,lt,lineChanged:true};
  if(!cache.has(rawId)){
   if(!(retry.get(rawId)>Date.now()))queued.add(rawId);
   if(queued.size&&!busy&&!timer)timer=setTimeout(fetchBatch,90);
   return;
  }
  const trail=path(a,cache.get(rawId));
  if(!trail)return;
  node.textContent=format(a,trail,full);
  node.title=format(a,trail,true);
 }
 const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(entry.isIntersecting&&entry.target.isConnected){visible.add(entry.target);paint(entry.target)}
   else {visible.delete(entry.target);if(!entry.target.isConnected){observer.unobserve(entry.target);watching.delete(entry.target)}}
  }
 },{rootMargin:'160px'});
 function watch(root){
  for(const node of visible)if(!node.isConnected)visible.delete(node);
  for(const node of root.querySelectorAll('[data-line-path]')){
   if(!observer){visible.add(node);paint(node);continue}
   if(!watching.has(node)){observer.observe(node);watching.add(node)}
   else if(visible.has(node))paint(node);
  }
 }
 async function fetchBatch(){
  timer=null;if(busy||!queued.size)return;
  busy=true;
  const ids=[...queued].slice(0,20);
  ids.forEach(id=>queued.delete(id));
  try{
   const {data,error}=await sb.rpc('board_line_paths',{p_ids:ids});
   if(error||!data)throw Error();
   for(const id of ids){
    if(data[id]){cache.set(id,data[id]);retry.delete(id)}
    else retry.set(id,Date.now()+60000);
   }
   while(cache.size>1500)cache.delete(cache.keys().next().value);
   while(retry.size>500)retry.delete(retry.keys().next().value);
  }catch{for(const id of ids)retry.set(id,Date.now()+60000)}
  finally{
   for(const node of visible)if(!node.isConnected)visible.delete(node);else paint(node);
   busy=false;
   if(queued.size)timer=setTimeout(fetchBatch,150);
  }
 }
 function detail(e,alerts){
  const first=alerts[0],r=first?.lineChanged?first:lineForDrop(first,alerts);
  const panel=document.getElementById('line-history');
  if(!panel)return;
  panel.hidden=!valid(r);
  if(panel.hidden)return;
  const label=r.mtype==='HDP'?marketLabel('HDP',e.sport)+' · '+selectionLabel(r.selection,e):'O/U';
  panel.querySelector('summary').textContent=slText('Ιστορικό γραμμής')+' · '+label+' · '+bookName(r.book).split(' · ')[0];
  const body=panel.querySelector('div');
  body.innerHTML=fragment(r,true);
  watch(panel);
 }
 return {path,format,fragment,watch,detail};
})();
