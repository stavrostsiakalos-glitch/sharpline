// A card refers to one immutable observation. Never reconstruct a price by stitching cards together.
const pricePaths=(()=>{
 'use strict';
 function key(a){
  if(!a||a.incident||a.lineChanged||a.type==='reversal'||a.type==='synchronized'||
   !['pre','live'].includes(a.stage)||!(Number(a.of)>Number(a.ot)&&a.ot>1)||!Number.isSafeInteger(a.rawId)||a.rawId<=0)return null;
  return a.type==='logged'?-a.rawId:a.rawId;
 }
 // A synchronized row shows its original lead quote, never a blended price.
 const primary=a=>a?.type==='synchronized'?{...a,type:'price'}:a;
 // Use the same bounded run as Analytics. Two printed prices alone cannot establish pace.
 function evidence(value){
  if(!Number.isInteger(value?.steps)||value.steps<1||!Number.isFinite(value.seconds)||value.seconds<=0)return null;
  if(value.kind==='sudden'&&value.seconds<=180)return value;
  if(value.kind==='gradual'&&value.steps>=2&&value.seconds>180&&value.seconds<=3600)return value;
  return null;
 }
 function sameTick(reading,q){
  return !!reading&&!!q&&Date.parse(reading.at)===Date.parse(q.ts)&&Number(reading.end)===Number(q.odds);
 }
 function measure(a,r,normalize){
  if(!key(a)||!r||r.event!==a.sourceId||r.stage!==a.stage||r.period!==a.period||
     r.book!==a.book||r.market!==a.mtype||r.side!==a.selection||Number(r.end)!==Number(a.ot))return null;
  const line=normalize(r.book,r.market,r.side,r.line);
  if(line!==a.line || (!['1X2','HTFT'].includes(a.mtype)&&!Number.isFinite(line)))return null;
  const first=Number(r.first),end=Number(a.ot),previous=Number(r.previous),time=Date.parse(r.firstAt);
  const cut=Date.parse(a.collectedAt||a.ts);
  if(!(first>1)||!Number.isFinite(first)||!Number.isFinite(time)||!Number.isFinite(cut)||time>=cut)return null;
  const valid=Number.isFinite(previous)&&previous>1&&previous!==end;
  return {first,end,firstAt:r.firstAt,previous:valid?previous:null,pace:evidence(r.pace),
   total:100*(end/first-1),step:valid?100*(end/previous-1):null,
   middle:valid&&previous.toFixed(2)!==first.toFixed(2)&&previous.toFixed(2)!==end.toFixed(2)};
 }
 // The board follows fresh quotes. The historical log always stops at the recorded signal.
 const level=pct=>!Number.isFinite(pct)?0:pct<=-20+1e-9?20:pct<=-15+1e-9?15:0;
 const signed=p=>{
  const rounded=Number(p.toFixed(1));
  // Do not round a 19.98% yellow badge into a displayed 20.0%.
  const n=level(rounded)===level(p)?p.toFixed(1):(Math.trunc(p*100)/100).toFixed(2);
  return (p>0?'+':'')+n+'%';
 };
 function matches(r,q){
  return !!q&&q.event_id===r.event&&q.book===r.book&&q.period===r.period&&q.mtype===r.market&&
    q.selection===r.side&&q.stage===r.stage&&((q.line==null&&r.line==null)||
    (q.line!=null&&r.line!=null&&Number(q.line)===Number(r.line)));
 }
 function follow(path,r,a,q,fixture,{now,ttl,changes=[],states=[]}){
  if(!path||!fixture||!matches(r,q)||fixture.id!==r.event||fixture.status!==r.stage||
    (r.stage==='pre'&&!(Date.parse(fixture.start_ts)>now))||
    (a.fixtureSnapshot&&['home','away','sport'].some(k=>a.fixtureSnapshot[k]!==fixture[k])))return path;
  const cut=Date.parse(a.collectedAt||a.ts),changed=Date.parse(q.ts),seen=Date.parse(q.source_at||q.seen_at);
  const end=Number(q.odds);
  if(!Number.isFinite(changed)||!Number.isFinite(seen)||!(end>1&&Number.isFinite(end))||
     changed<cut||changed>now+5000||seen>now+5000||now-seen>ttl||
     (changed===cut&&end!==path.end))return path;
  const state=states.filter(x=>matches(r,{...x,selection:r.side})).sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts))[0];
  if(state&&(state.kind==='suspended'||Date.parse(state.ts)>Math.max(changed,Date.parse(q.seen_at)||0)))return path;
  if(globalThis.sideIntegrity?.suspectQuote(q) ||
     globalThis.sideIntegrity?.blocks(a,fixture.sport,path.end,end,changed,a.collectedAt||a.ts) ||
     globalThis.sideIntegrity?.blocks(a,fixture.sport,path.first,end,changed,path.firstAt))return path;
  let low=path.end;
  for(const item of changes){
   const t=Date.parse(item.ts);
   if(!(t>cut&&t<=changed)||!matches(r,{...item,line:item.line_to})||item.baseline_stage!==r.stage||
      !matches(r,{...item,line:item.line_from}))continue;
   if(globalThis.sideIntegrity?.blocks(a,fixture.sport,item.odds_from,item.odds_to,t,item.baseline_at))continue;
   if(Number(item.odds_to)>1)low=Math.min(low,Number(item.odds_to));
  }
  low=Math.min(low,end);
  const loss=path.first-low;
  const recovered=loss>0?Math.max(0,Math.min(100,(end-low)*100/loss)):0;
  const recovery=loss/path.first>=.03-1e-9&&recovered>=80-1e-9?Math.round(recovered):0;
  const previous=end>low?low:(end===path.end?path.previous:path.end);
  // Only a new, exactly matched price change can update the classification.
  // On a rebound the tag describes the original signal, never the rise.
  const later=changed>cut,reading=sameTick(r.followUp,q)?r.followUp:null;
  const paceAtSignal=later&&(reading?.down===false||(!reading&&end>path.end));
  const pace=!later||paceAtSignal?path.pace:reading?.down===true?evidence(reading.pace):null;
  return {...path,pace,paceAtSignal,signalPace:path.pace,signal:path.end,signalTotal:path.total,latestAt:seen,end,total:100*(end/path.first-1),low,recovery,
    previous,middle:previous!=null&&previous.toFixed(2)!==path.first.toFixed(2)&&previous.toFixed(2)!==end.toFixed(2)};
 }
 if(typeof module!=='undefined'&&module.exports)return {key,measure,level,follow,signed,evidence};
 const cache=new Map(),prices=new Map(),pending=new Set(),queue=new Set(),visible=new Set(),tracked=new WeakSet();
 const scanIds=new Set(),backlog=new Set(),retrying=new Set();
 let timer=null,busy=false;
 const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
   for(const entry of entries){
    const node=entry.target;
    if(!node.isConnected){observer.unobserve(node);visible.delete(node);continue}
    if(entry.isIntersecting){visible.add(node);request(Number(node.dataset.pathId))}
    else visible.delete(node);
   }
 },{rootMargin:'250px 0px'});
 function request(id){
  if(!id||pending.has(id))return;
  if(cache.has(id)&&(!cache.get(id)||Date.now()-(prices.get(id)?.checked||0)<20000))return;
  queue.add(id);
  if(!timer&&!busy)timer=setTimeout(fetchBatch,90);
 }
 function watch(root){
  for(const node of visible)if(!node.isConnected){visible.delete(node);observer?.unobserve(node)}
  for(const node of root.querySelectorAll('[data-path-id]')){
   if(!observer){request(Number(node.dataset.pathId));continue}
   if(!tracked.has(node)){tracked.add(node);observer.observe(node)}
   if(visible.has(node))checkTick(Number(node.dataset.pathId));
  }
 }
 function update(){
  if(document.hidden)return;
  if((preferred.size||backlog.size)&&!timer&&!busy)timer=setTimeout(fetchBatch,80);
  for(const node of visible)if(node.isConnected)request(Number(node.dataset.pathId));
  const selected=eventById.get(cur);
  if(selected)request(key(primary(detailAlerts(selected,{summary:true})[0])));
 }
 setInterval(update,10000);
 document.addEventListener('visibilitychange',update);
 // A new tick can be below the alert threshold. Check it without creating a new signal.
 // A change elsewhere in the fixture (e.g. live totals vs a pre-match winner)
 // must not refetch all of its old prices. Index each hot array once per revision.
 const versions=new WeakMap();
 function lastFor(rows,record,incident=false){
  if(!rows?.length)return '';
  let index=versions.get(rows);
  const last=rows.at(-1).id;
  if(!index||index.last!==last){
   index={last,keys:new Map()};
   for(const r of rows){
    const base=[r.book,r.stage,r.period,r.mtype,incident?'':r.selection];
    const lines=incident?[r.line]:[r.line_from,r.line_to];
    for(const line of lines)index.keys.set([...base,line==null?'':Number(line)].join('|'),r.id);
   }
   versions.set(rows,index);
  }
  return index.keys.get([record.book,record.stage,record.period,record.market,incident?'':record.side,
    record.line==null?'':Number(record.line)].join('|'))??'';
 }
 function version(r){
  return lastFor(movesBy[r.event],r)+'|'+lastFor(incidentsBy[r.event],r,true);
 }
 function checkTick(id){
  const entry=prices.get(id),record=cache.get(id);
  if(record&&entry&&entry.version!==version(record)){
   entry.checked=0;
   request(id);
  }
 }
 // Collect all candidate prices before grouping, including off-screen books.
 // Nothing unverified, including an isolated step, can pass a total threshold.
 let collecting=false,requirePace=false;
 const waitingFixtures=new Set(),preferred=new Set(),unavailable=new Set();
 function beginTotals(sudden){
  collecting=true;requirePace=sudden;
  scanIds.clear();backlog.clear();preferred.clear();unavailable.clear();waitingFixtures.clear();
 }
 // The display range also needs paths for off-screen signals whose current
 // quote may have entered the range. Share the existing bounded batch queue.
 function trackPrice(row,minimum,fixture){
  if(row?.wide)return true;
  const id=key(row);
  if(!id)return false;
  const entry=prices.get(id),record=cache.get(id);
  if(collecting){
   scanIds.add(id);
   if(entry?.failed||(requirePace&&entry?.retryPace))unavailable.add(id);
   else if(!cache.has(id)||(record&&entry?.version!==version(record))){
    waitingFixtures.add(fixture);
    if(!pending.has(id)){
     // Resolve likely matches and the selected fixture first. This only
     // changes the queue order, never the numerical eligibility check.
     if(fixture===cur||100*(1-row.ot/row.of)>=minimum-1e-9)preferred.add(id);
     else backlog.add(id);
    }
   }
  }
  return !!record&&!!entry&&!entry.failed&&!(requirePace&&entry.retryPace)&&entry.version===version(record);
 }
 function meetsTotal(row,minimum,fixture){
  if(!trackPrice(row,minimum,fixture))return false;
  const pct=get(row)?.total;
  return Number.isFinite(pct)&&pct<0&&-pct>=minimum-1e-9;
 }
 function checkingTotal(id){
  return id==null?waitingFixtures.size>0:waitingFixtures.has(id);
 }
 function scheduleScan(){
  for(const id of retrying)if(!scanIds.has(id))retrying.delete(id);
  if((preferred.size||backlog.size)&&!busy&&!timer&&!document.hidden)timer=setTimeout(fetchBatch,80);
 }
 function finishTotals(){
  collecting=false;
  scheduleScan();
  return {waiting:waitingFixtures.size,failed:unavailable.size};
 }
 // Scan the full filtered list before pagination, including cards that have
 // never intersected the viewport. Keep visible cards first in the queue.
 function suddenCards(fixtures,lead){
  scanIds.clear();backlog.clear();preferred.clear();waitingFixtures.clear();
  const matches=[];
  let waiting=0,failed=0;
  for(const fixture of fixtures){
   const alert=lead(fixture),move=primary(alert),id=key(move);
   if(!id)continue;
   scanIds.add(id);
   const entry=prices.get(id);
   if(entry?.failed||entry?.retryPace){failed++;continue}
   const record=cache.get(id);
   if(!cache.has(id)||(record&&entry?.version!==version(record))){
    waiting++;
    if(!pending.has(id))backlog.add(id);
    continue;
   }
   const path=get(move,false,alert.type==='synchronized');
   if(path?.pace?.kind==='sudden'&&!path.paceAtSignal&&!path.recovery)matches.push(fixture);
  }
  scheduleScan();
  return {matches,waiting,failed};
 }
 function retryScan(){
  for(const id of scanIds){
   const entry=prices.get(id);
   if(entry?.failed||entry?.retryPace){cache.delete(id);prices.delete(id)}
  }
 }
 async function readPaths(ids){
  return boardRead(signal=>sb.rpc('price_paths',{p_ids:ids}).abortSignal(signal),9000);
 }
 async function fetchBatch(){
  timer=null;
  if(busy||(!queue.size&&!preferred.size&&!backlog.size))return;
  busy=true;
  const ids=retrying.size?[...retrying].slice(0,12):[...new Set([...queue,...preferred,...backlog])].slice(0,waitingFixtures.size?48:32);
  const unknown=ids.filter(id=>!cache.has(id));
  for(const id of ids){queue.delete(id);preferred.delete(id);backlog.delete(id);pending.add(id)}
  try{
   if(unknown.length){
    const {data,error}=await readPaths(unknown);
    if(error||!data)throw error||Error();
    for(const id of unknown)cache.set(id,data[String(id)]??null);
   }
   const active=ids.map(id=>cache.get(id)).filter(r=>{
    const e=eventById.get(r?.event);
    return e&&e.status===r.stage&&(r.stage==='pre'?Date.parse(e.start_ts)>Date.now():activeLive(e));
   });
   const distinct=k=>[...new Set(active.map(r=>r[k]))];
   // Record the revision before reading. A tick received while the read
   // is in flight must still cause a recheck, even for an off-screen price.
   const before=new Map(active.map(r=>[r,version(r)]));
   const rows=active.length?await boardRead(signal=>boardPages(signal,()=>sb.from('latest')
    .select('event_id,stage,book,period,mtype,selection,line,odds,ts,seen_at,source_at')
    .in('event_id',distinct('event')).in('book',distinct('book')).in('mtype',distinct('market'))
    .in('period',distinct('period')).in('selection',distinct('side'))
    .order('event_id').order('book').order('period').order('mtype').order('selection')),9000):[];
   const changed=[];
   for(const id of ids){
    const r=cache.get(id),quote=r&&rows.find(q=>matches(r,q)),prior=prices.get(id)?.quote;
    if(quote&&!unknown.includes(id)&&!sameTick(r.followUp,quote)&&
      (!prior||quote.ts!==prior.ts||Number(quote.odds)!==Number(prior.odds)||prices.get(id)?.retryPace))changed.push(id);
    prices.set(id,{checked:Date.now(),version:before.get(r)??(r&&version(r)),quote});
   }
   if(changed.length){
    // At most one extra batch when the price actually moves. A failed pace
    // lookup must leave the fresh quote and any recovery indicator visible.
    try{
     const {data,error}=await readPaths(changed);
     if(error||!data)throw error||Error();
     for(const id of changed){
      const r=cache.get(id),fresh=data[String(id)];
      if(fresh&&sameTick(fresh.followUp,prices.get(id).quote))r.followUp=fresh.followUp;
     }
    }catch{for(const id of changed)prices.get(id).retryPace=true}
   }
   const capacity=Math.max(2400,scanIds.size+128);
   if(cache.size>capacity)for(const id of cache.keys()){
    if(cache.size<=capacity)break;
    if(scanIds.has(id))continue;
    cache.delete(id);prices.delete(id);
   }
  }catch{
   // If the live lookup fails, label the immutable price as a historical signal.
   for(const id of ids)prices.set(id,{checked:Date.now(),failed:true});
  }finally{
   // A slow group should not leave an incomplete board. Retry its members
   // once in smaller batches, then let the user decide on further retries.
   let split=false;
   for(const id of ids){
    pending.delete(id);
    const entry=prices.get(id);
    if(scanIds.has(id)&&!retrying.has(id)&&(entry?.failed||entry?.retryPace)){
     retrying.add(id);backlog.add(id);cache.delete(id);prices.delete(id);split=true;
    }else retrying.delete(id);
   }
   busy=false;
   if((queue.size||(preferred.size||backlog.size)&&!document.hidden)&&!timer)timer=setTimeout(fetchBatch,split?550:100);
  }
  if(document.hidden)return;
  const previousSelection=cur;
  renderRows(false,true);
  if(previousSelection!==cur){renderDetail();return}
  const fixture=eventById.get(cur),lead=document.getElementById('lead-move');
  if(fixture&&lead){
   const alert=detailAlerts(fixture,{summary:true})[0];
   if(totalDropMode()){
    const sources=new Set(sourcesFor(fixture).map(e=>e.id));
    if(ids.some(id=>sources.has(cache.get(id)?.event))){renderDetail();return}
   }
   if(ids.includes(key(primary(alert)))){lead.innerHTML=leadMove(alert,fixture);renderLeadQuote(fixture,alert)}
   const log=document.getElementById('match-alerts');
   if(log?.closest('details')?.open&&unknown.length){
    log.innerHTML=detailAlerts(fixture).map(a=>alertLine(a,false,fixture)).join('');
    watch(log);
   }
  }
 }
 function get(a,now=false,frozen=false){
  // Supplemental quotes arrive with their own exact baseline, without a legacy raw ID.
  if(a?.wide){
   const first=+a.opening,previous=+a.of,end=+a.ot;
   if(a.stepOnly||![first,previous,end].every(Number.isFinite)||!(first>1&&previous>end&&end>1))return null;
   if(globalThis.sideIntegrity?.blocks(a,eventById.get(a.sourceId)?.sport,first,end))return null;
   const total=100*(end/first-1);
   return {first,previous,end,total,step:100*(end/previous-1),middle:first!==previous,
     latestAt:a.observedAt,signal:end,signalTotal:total,pace:null};
  }
  const k=key(a);
  if(!k)return null;
  if(now)request(k);
  const r=cache.get(k),source=eventById.get(a.sourceId);
  if(!r)return null;
  const p=measure(a,r,(b,m,s,l)=>selectionLine(b,m,s,l,source?.ext_key));
  if(p&&globalThis.sideIntegrity?.blocks(a,source?.sport,p.first,p.end,Date.parse(a.collectedAt||a.ts),p.firstAt))return null;
  if(!p||frozen)return p;
  const saved=prices.get(k);
  return follow(p,r,a,saved?.quote,source,{ttl:quoteFreshMs(a.book),now:Date.now(),
    changes:movesBy[a.sourceId]||[],states:incidentsBy[a.sourceId]||[]});
 }
 function title(p){
  return slText('Πρώτη καταγραφή')+ (p.firstAt?' '+archiveStamp(p.firstAt):'')+' · '+num(p.first)+
   (p.previous==null?'':' · '+(p.recovery?slText('Χαμηλό'):slText('Ενδιάμεση τιμή'))+' '+num(p.previous))+
   ' · '+slText('Στο σήμα')+' '+num(p.signal??p.end)+
   (p.latestAt?' · '+slText('Τελευταία τιμή')+' '+num(p.end)+' · '+clockTime(p.latestAt):'')+
   ' · '+slText('Συνολικά')+' '+signed(p.total);
 }
 function paceTag(p,book='',expanded=false,track=null){
  const names={sudden:slText('Απότομη'),gradual:slText('Σταδιακή'),unknown:slText('Άγνωστος ρυθμός')};
  const proof=evidence(p?.pace),kind=proof?.kind||'unknown';
  const prior=evidence(p?.signalPace)?.kind;
  const changed=prior&&proof&&prior!==kind;
  const name=(changed?names[prior]+' → ':'')+names[kind]+(p?.paceAtSignal?' · '+slText('στο σήμα'):'');
  const rule=kind==='sudden'?slText('Ολόκληρη η καταγεγραμμένη πτώση μέσα σε 3 λεπτά.'):
    kind==='gradual'?slText('Τουλάχιστον δύο μειώσεις με πάνω από 3 λεπτά μεταξύ της πρώτης και της τελευταίας.'):
    slText('Οι διαθέσιμες μετρήσεις δεν τεκμηριώνουν τον ρυθμό της πτώσης.');
  const seconds=proof?(kind==='sudden'?Math.ceil(proof.seconds):Math.floor(proof.seconds)):0;
  const time=(kind==='sudden'?'≤':seconds===180?'>':'≥')+(seconds>=60?Math.floor(seconds/60)+'′':'')+(seconds%60?seconds%60+'″':'');
  const timing=proof?slText('Βήματα')+' '+proof.steps+' · '+time:'';
  const detail=[book,changed?slText('Στο σήμα')+' · '+names[prior]:'',rule,
   timing,slText('Ίδια αγορά και γραμμή στην ίδια εταιρεία, στο τελευταίο 60λεπτο.')].filter(Boolean).join(' · ');
  const watchId=Number.isSafeInteger(track)?' data-path-id="'+track+'"':'';
  return '<span class="drop-pace pace-'+kind+'"'+watchId+' title="'+escapeText(detail)+'" aria-label="'+escapeText(name+' · '+detail)+'">'+escapeText(name+(expanded&&timing?' · '+timing:''))+'</span>';
 }
 function badge(p){
  if(!p)return '';
  if(p.recovery)return '<span class="recovered" title="'+escapeText(slText('Ποσοστό της πτώσης που καλύφθηκε μετά το χαμηλό'))+'">↩ '+slText('Διόρθωση')+' '+p.recovery+'%</span>';
  const n=level(p.total);
  return n?'<span class="drop-'+n+'">'+(n===20?slText('Πτώση ≥20%'):slText('Πτώση ≥15%'))+'</span>':'';
 }
 function compact(a,original,p=pricePaths.get(a),frozen=false){
  const k=key(a);
  if(a?.wide&&p)frozen=true;
  else if(!k)return original;
  if(!p)return '<span data-path-id="'+k+'">'+original+'</span>';
  const scope=p.latestAt?slText('σύνολο'):slText('στο σήμα');
  const html='<span class="path-first">'+num(p.first)+'</span> → '+
    (p.middle?'<span class="path-prev">'+num(p.previous)+'</span> → ':'')+
    '<b>'+num(p.end)+'</b> <span class="apct '+(p.total<0&&!p.recovery?'d':'path-neutral')+'">'+signed(p.total)+' '+scope+'</span>';
  const label=escapeText(title(p));
  return '<span class="path-prices" '+(frozen?'':'data-path-id="'+k+'" ')+'title="'+label+'" aria-label="'+label+'">'+html+'</span>';
 }
 function detail(p){
  if(!p)return '';
  const label=slText('Πρώτη καταγραφή')+' '+num(p.first)+(p.firstAt?' · '+archiveStamp(p.firstAt)+' · '+slText('Ώρα Ελλάδας'):'');
  const ref=p.latestAt?slText('Τελευταία τιμή')+' '+clockTime(p.latestAt)+' · '+slText('Στο σήμα')+' '+num(p.signal)+' ('+signed(p.signalTotal)+')':slText('Στο σήμα')+' · '+slText('Χωρίς πρόσφατη τιμή');
  const step=p.step==null?'':slText('Βήμα στο σήμα')+' '+signed(p.step);
  return '<div class="path-caption"><span>'+escapeText(label)+'</span><span>'+escapeText(ref)+'</span>'+
   (step?'<span>'+escapeText(step)+'</span>':'')+'</div>';
 }
 return {key,primary,get,scanKeys:()=>scanIds,watch,compact,detail,signed,badge,paceTag,suddenCards,retryScan,beginTotals,finishTotals,meetsTotal,checkingTotal,trackPrice};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=pricePaths;
