// Device-local pre-match selections. Store only the clicked contract and its
// displayed price. Confirmed scores and closing quotes stay in the private report.
(()=>{
 'use strict';
 const matchWinners=new Set(['volleyball','badminton','handball','bandy','ice_hockey','baseball','american_football','australian_rules','rugby_union','rugby_league','darts','mma','esports','floorball','snooker']);
 const storageKey='sl-my-picks-v1';
 const id=x=>Number.isSafeInteger(x)&&x>0;
 const name=x=>typeof x==='string'&&x.trim()!==''&&x.length<=512;
 const odds=x=>Number.isFinite(x)&&x>1;
 const time=x=>typeof x==='string'?Date.parse(x):NaN;
 const iso=ms=>new Date(ms).toISOString();
 const key=x=>JSON.stringify([x.c,x.b,x.kickoffAt,x.s,x.l,x.h,x.a]);
 const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',
   month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 function supported(s,c){
  if(!Array.isArray(c)||c.length!==6)return false;
  const [event,stage,period,market,side,line]=c;
  if(!id(event)||stage!=='pre')return false;
  if(!(s==='futbol'&&['1H','FT'].includes(period)||s==='basket'&&period==='B365_GAME'||
    market==='1X2'&&(period==='FT'&&['tennis','table_tennis','volleyball'].includes(s)||period==='B365_GAME'&&matchWinners.has(s))))return false;
  if(market==='1X2')return line===null&&(['HOME','AWAY'].includes(side)||['futbol','handball','bandy'].includes(s)&&side==='DRAW');
  return Number.isFinite(line)&&Number.isInteger(4*line)&&(
   market==='TOT'&&['OVER','UNDER'].includes(side)||market==='HDP'&&['HOME','AWAY'].includes(side));
 }
 // Never trust a previously cached grade, credentials or arbitrary feed fields.
 function clean(x){
  if(!x||!supported(x.s,x.c)||![x.b,x.h,x.a].every(name)||typeof x.l!=='string'||x.l.length>512||
     !odds(x.o)||!Number.isFinite(x.d)||!(x.d>0&&x.d<100)||
     !(time(x.quoteAt)<=time(x.sentAt)&&time(x.sentAt)<time(x.kickoffAt)))return null;
  const {c,s,l,h,a,b,o,d,sentAt,kickoffAt,quoteAt}=x;
  const pace=['sudden','gradual'].includes(x.pace?.kind)?{kind:x.pace.kind}:null;
  return {c,s,l,h,a,b,o,d,sentAt,kickoffAt,quoteAt,pace};
 }
 function snapshot(e,source,row,path,now,ttl){
  const start=time(e?.start_ts),stamp=time(row.ts),seen=path?.latestAt;
  // pricePaths performs the same-book, same-line and suspension checks.
  // A signal without a recent follow-up quote has no selectable current price.
  if(e?.status!=='pre'||e.snapshotOnly||source?.status!=='pre'||source.snapshotOnly||
     source.id!==row.sourceId||source.sport!==e.sport||time(source.start_ts)!==start||
     !(start>now)||row.kickoffAt!=null&&time(row.kickoffAt)!==start||
     !(time(row.collectedAt??row.ts)<=now&&time(row.observedAt??row.ts)<=now)||
     row.fixtureSnapshot&&['home','away','sport'].some(k=>row.fixtureSnapshot[k]!==source[k])||
     row.stage!=='pre'||row.archived||row.archiveContext||row.lineChanged||row.incident||row.wide||
     !id(row.rawId)||!['price','logged'].includes(row.type)||row.baselineStage&&row.baselineStage!=='pre'||
     row.type==='price'&&(row.lf!==row.lt||row.lt!==row.line)||
     !Number.isFinite(seen)||!odds(row.of)||!odds(row.ot)||row.of<=row.ot||!odds(path?.first)||!odds(path.end)||
     path.end>=path.first||path.recovery||!(stamp<=seen&&seen<=now&&now-seen<=ttl))return null;
  // row.line already belongs to this selection, including away handicaps.
  return clean({c:[source.id,'pre',row.period,row.mtype,row.selection,row.line],
    s:source.sport,l:source.league??'',h:source.home,a:source.away,b:row.book,
    d:100*(path.first-path.end)/path.first,o:path.end,quoteAt:iso(seen),
    pace:path.paceAtSignal?null:path.pace,sentAt:iso(now),kickoffAt:iso(start)});
 }
 function join(saved,report,{today,days=90}={}){
  if(!saved.length)return [];
  const last=Date.parse(today),first=last-(days-1)*86400000;
  const requested=new Set(saved.map(p=>JSON.stringify(p.c)));
  const contracts=new Map();
  for(const x of report){
   if(x.origin!=='board'||!Array.isArray(x.c)||x.c[1]!=='pre')continue;
   const k=JSON.stringify(x.c);
   if(!requested.has(k))continue;
   // Each contract has one canonical signal. Do not select among conflicting rows.
   contracts.set(k,contracts.has(k)?null:x);
  }
  const output=[];
  for(const p of saved){
   const sent=time(p.sentAt),start=time(p.kickoffAt),at=local.format(sent),day=Date.parse(at.slice(0,10));
   if(day<first||day>last)continue;
   const x=contracts.get(JSON.stringify(p.c));
   const matched=x&&time(x.kickoffAt)===start&&x.s===p.s&&x.h===p.h&&x.a===p.a&&(x.l??'')===p.l;
   // A final result is independent of the book. A closing price is not.
   const linked=!!(matched&&x.linked);
   const close=matched&&x.b===p.b&&odds(x.close)&&time(x.closeAt)>sent&&time(x.closeAt)<start;
   output.push({...p,origin:'mine',at,t:local.format(start),lead:Math.floor((start-sent)/60000),
    linked,r:linked?x.r:null,gradedAt:linked?x.gradedAt:null,
    close:close?x.close:null,closeAt:close?x.closeAt:null});
  }
  return output.sort((a,b)=>time(b.sentAt)-time(a.sentAt));
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={clean,snapshot,join,key};return}
 const root=document.getElementById('rows');
 if(!root)return;
 const t=(el,en)=>slEnglish?en:el;
 const records=new Map();
 function read(){
  try{
   const stored=JSON.parse(localStorage.getItem(storageKey)??'[]');
   if(!Array.isArray(stored))return false;
   const valid=stored.map(clean);
   if(valid.includes(null))return false;
   records.clear();
   for(const p of valid)records.set(key(p),p);
   return true;
  }catch{return false}
 }
 read();
 function current(e,row){
  if(snapshotFailures||filter==='history'||moveMode!=='drops'||row.stage!=='pre'||row.wide||
    !pricePaths.trackPrice(row,0,e.id))return null;
  return snapshot(e,eventById.get(row.sourceId),row,pricePaths.get(row),Date.now(),quoteFreshMs(row.book));
 }
 function button(e,row,withMarket){
  const p=current(e,row);
  if(!p)return '';
  const k=key(p),prior=records.get(k);
  const value=(prior||p).o;
  const price=(Number(value.toFixed(2))===value?value.toFixed(2):String(value)).replace('.',slEnglish?'.':',');
  const title=t('Η επιλογή μου','My pick'),market=marketText(row,e),book=bookName(row.book);
  const label=title+' · '+market+' · '+book+' '+price;
  const action=prior?t('Αφαίρεση επιλογής','Remove pick'):t('Αποθήκευση σε αυτό το πρόγραμμα περιήγησης','Save in this browser');
  return '<button type="button" class="my-pick" data-pick-id="'+escapeText(k)+'" data-pick-price="'+p.o+
   '" aria-pressed="'+!!prior+'" aria-label="'+escapeText(label)+'" title="'+escapeText(action+' · '+label)+'">'+
   '<span aria-hidden="true">'+(prior?'✓':'+')+'</span> '+escapeText(withMarket?label:title+' · '+book+' '+price)+'</button>';
 }
 function buttons(e,rows,withMarket=false){
  const visible=rows.map(row=>button(e,row,withMarket)).join('');
  return visible?'<div class="my-picks">'+visible+'</div>':'';
 }
 function message(text){
  let node=document.getElementById('my-pick-status');
  if(!node){
   node=document.createElement('div');node.id='my-pick-status';node.setAttribute('role','status');
   document.body.append(node);
  }
  node.textContent=text;
  clearTimeout(message.timer);
  message.timer=setTimeout(()=>node.remove(),3500);
 }
 function change(btn){
  const e=eventById.get(Number(btn.closest('.match-row')?.querySelector('.mcard')?.dataset.id));
  const k=btn.dataset.pickId,pressed=btn.getAttribute('aria-pressed')==='true';
  const unavailable=t('Η επιλογή δεν αποθηκεύτηκε. Έλεγξε τον χώρο του προγράμματος περιήγησης.',
    'Could not save your pick. Check browser storage.');
  if(!read()){message(unavailable);return}
  // Recheck against the current board at click time. A stale DOM node must
  // never select a newly changed price or turn into a live entry.
  let found;
  if(e&&moveMode==='drops'&&e.status==='pre'&&records.has(k)===pressed){
   const groups=marketDrops(e,boardAlerts(e));
   for(const group of groups){
    for(const row of group.rows.concat(group.earlier)){
     const pick=current(e,row);
     if(pick&&key(pick)===k&&pick.o===Number(btn.dataset.pickPrice)){found=pick;break}
    }
    if(found)break;
   }
  }
  if(!found){
   message(t('Η κάρτα άλλαξε. Έλεγξε ξανά την τιμή.','Card updated. Please check the price again.'));
   renderRows(false,true);
   return;
  }
  const next=new Map(records);
  if(pressed)next.delete(k);else next.set(k,found);
  try{localStorage.setItem(storageKey,JSON.stringify([...next.values()]))}
  catch{message(unavailable);return}
  if(pressed)records.delete(k);else records.set(k,found);
  renderRows(false,true);
 }
 root.addEventListener('click',event=>{
  const btn=event.target.closest('button.my-pick');
  if(btn)change(btn);
 });
 window.addEventListener('storage',e=>{
  if((e.key===storageKey||e.key===null)&&read())renderRows(false,true);
 });
 window.myPicks={buttons,rows:(report,scope)=>join([...records.values()],report,scope)};
})();
