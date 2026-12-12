// A card refers to one immutable observation. Never reconstruct a price by stitching cards together.
const pricePaths=(()=>{
 'use strict';
 function key(a){
  if(!a||a.incident||a.lineChanged||a.type==='reversal'||a.type==='synchronized'||
   !['pre','live'].includes(a.stage)||!(Number(a.of)>Number(a.ot)&&a.ot>1)||!Number.isSafeInteger(a.rawId)||a.rawId<=0)return null;
  return a.type==='logged'?-a.rawId:a.rawId;
 }
 function measure(a,r,normalize){
  if(!key(a)||!r||r.event!==a.sourceId||r.stage!==a.stage||r.period!==a.period||
     r.book!==a.book||r.market!==a.mtype||r.side!==a.selection||Number(r.end)!==Number(a.ot))return null;
  const line=normalize(r.book,r.market,r.side,r.line);
  if(line!==a.line || (a.mtype!=='1X2'&&!Number.isFinite(line)))return null;
  const first=Number(r.first),end=Number(a.ot),previous=Number(r.previous),time=Date.parse(r.firstAt);
  const cut=Date.parse(a.collectedAt||a.ts);
  if(!(first>1)||!Number.isFinite(first)||!Number.isFinite(time)||!Number.isFinite(cut)||time>=cut)return null;
  const valid=Number.isFinite(previous)&&previous>1&&previous!==end;
  return {first,end,firstAt:r.firstAt,previous:valid?previous:null,
   total:100*(end/first-1),step:valid?100*(end/previous-1):null,
   middle:valid&&previous.toFixed(2)!==first.toFixed(2)&&previous.toFixed(2)!==end.toFixed(2)};
 }
 if(typeof module!=='undefined'&&module.exports)return {key,measure};
 const cache=new Map(),queue=new Set(),pending=new Set(),tracked=new WeakSet();
 let timer=null,busy=false;
 const visible=new Set();
 const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
   for(const entry of entries){
    const node=entry.target;
    if(!node.isConnected){observer.unobserve(node);visible.delete(node);continue}
    if(entry.isIntersecting){visible.add(node);request(Number(node.dataset.pathId))}
    else visible.delete(node);
   }
 },{rootMargin:'250px 0px'});
 function request(id){
  if(!id||cache.has(id)||pending.has(id))return;
  queue.add(id);
  if(!timer&&!busy)timer=setTimeout(fetchBatch,80);
 }
 function watch(root){
  for(const node of visible)if(!node.isConnected){visible.delete(node);observer?.unobserve(node)}
  for(const node of root.querySelectorAll('[data-path-id]')){
   if(!observer){request(Number(node.dataset.pathId));continue}
   if(!tracked.has(node)){tracked.add(node);observer.observe(node)}
  }
 }
 async function fetchBatch(){
  timer=null;
  if(busy||!queue.size)return;
  busy=true;
  const ids=[...queue].slice(0,32);
  for(const id of ids){queue.delete(id);pending.add(id)}
  let success=false;
  try{
   const {data,error}=await sb.rpc('price_paths',{p_ids:ids});
   if(error||!data)throw error||Error();
   for(const id of ids)cache.set(id,data[String(id)]??null);
   while(cache.size>2400)cache.delete(cache.keys().next().value);
   success=true;
  }catch{
   // Keep the drop visible at its original values and retry visible cards only.
   setTimeout(()=>{
    for(const node of visible)if(node.isConnected)request(Number(node.dataset.pathId));
    const selected=eventById.get(cur);
    if(selected)request(key(detailAlerts(selected)[0]));
   },20000);
  }finally{
   for(const id of ids)pending.delete(id);
   busy=false;
   if(queue.size&&!timer)timer=setTimeout(fetchBatch,100);
  }
  if(success&&!document.hidden){
   renderRows(false,true);
   const fixture=eventById.get(cur),lead=document.getElementById('lead-move');
   if(fixture&&lead){
    const alert=detailAlerts(fixture)[0];
    if(ids.includes(key(alert))){lead.innerHTML=leadMove(alert,fixture);renderLeadQuote(fixture,alert)}
   }
  }
 }
 function get(a,now=false){
  const k=key(a);
  if(!k)return null;
  if(!cache.has(k)){if(now)request(k);return null}
  const ext=eventById.get(a.sourceId)?.ext_key;
  return measure(a,cache.get(k),(b,m,s,l)=>selectionLine(b,m,s,l,ext));
 }
 const signed=p=>(p>0?'+':'')+p.toFixed(1)+'%';
 function title(p){
  return slText('Πρώτη καταγραφή')+' '+archiveStamp(p.firstAt)+' · '+num(p.first)+
   (p.previous==null?'':' · '+slText('Προηγούμενη τιμή')+' '+num(p.previous))+
   ' · '+slText('Στο σήμα')+' '+num(p.end)+' · '+slText('Συνολικά')+' '+signed(p.total)+
   (p.step==null?'':' · '+slText('Τελευταίο βήμα')+' '+signed(p.step));
 }
 function compact(a,original){
  // Live prices often move with time and score. Keep the triggering move on the card.
  if(a.stage==='live')return original;
  const k=key(a);
  if(!k)return original;
  if(!cache.has(k))return '<span data-path-id="'+k+'">'+original+'</span>';
  const p=get(a);
  if(!p)return original;
  let html;
  if(p.total>=0||(-p.total+1e-8<F.minDrop&&-a.pct>=F.minDrop)){
   // A local drop can still leave the price above its first observation.
   html=original+' <span class="path-note">'+slText('Πρώτη')+' '+num(p.first)+' ('+signed(p.total)+')</span>';
  }else{
   html='<span class="path-first">'+num(p.first)+'</span> → '+
    (p.middle?'<span class="path-prev">'+num(p.previous)+'</span> → ':'')+
    '<b>'+num(p.end)+'</b> <span class="apct d">'+signed(p.total)+' '+slText('σύνολο')+'</span>';
  }
  const label=escapeText(title(p));
  return '<span class="path-prices" title="'+label+'" aria-label="'+label+'">'+html+'</span>';
 }
 function detail(p,overall){
  if(!p)return '';
  const label=slText('Πρώτη καταγραφή')+' '+num(p.first)+' · '+archiveStamp(p.firstAt)+' · '+slText('Ώρα Ελλάδας');
  const previous=p.previous==null?'':slText('Τελευταίο βήμα')+' '+num(p.previous)+' → '+num(p.end)+' ('+signed(p.step)+')';
  return '<div class="path-caption"><span>'+escapeText(label)+'</span>'+
    (previous?'<span>'+escapeText(previous)+'</span>':'')+
    (!overall?'<span>'+slText('Συνολικά')+' '+signed(p.total)+'</span>':'')+'</div>';
 }
 return {get,watch,compact,detail,signed};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=pricePaths;

