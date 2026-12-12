// Extend the board's two HTML renderers. The underlying movement and its
// evidence keep their original price, timestamp, identity and filter inputs.
(()=>{
 'use strict';
 const baseRow=alertLine,baseLead=leadMove;
 const isDrop=a=>a&&!a.incident&&!a.lineChanged&&a.type!=='reversal'&&Number(a.of)>Number(a.ot)&&a.ot>1;
 const withBadge=(html,badge)=>{
  if(!badge)return html;
  const tags='<div class="pattern-tags">';
  return html.includes(tags)?html.replace(tags,tags+badge):
   html.replace(/<\/div>\s*<\/div>\s*$/,tags+badge+'</div></div></div>');
 };
 alertLine=function(a,compact=false,fixture){
  if(!pricePaths.key(a)){
   const html=baseRow(a,compact,fixture);
   if(!isDrop(a))return html;
   const primary=pricePaths.primary(a),id=pricePaths.key(primary);
   return withBadge(html,pricePaths.paceTag(pricePaths.get(primary,false,true),bookName(a.book),false,id));
  }
  // A grouped move can contain a bigger drop at a different bookmaker.
  const row={...a,patterns:a.patterns.filter(tag=>tag!=='large-drop')};
  const path=pricePaths.get(a,false,!compact);
  let html=baseRow(row,compact,fixture);
  if(!compact){
   // An individual history row ends exactly at the time of this signal.
   html=html.replace(/(<span class="amove mono">)([\s\S]*?)(<\/span><\/div>\s*<div class="amkt">)/,
    (_,before,price,after)=>before+pricePaths.compact(a,price,path,true)+after);
  }
  return withBadge(html,pricePaths.badge(path)+pricePaths.paceTag(path,bookName(a.book)));
 };
 leadMove=function(a,fixture){
  const html=baseLead(a,fixture);
  const p=pricePaths.get(a,true);
  if(!p){
   if(!isDrop(a))return html;
   const frozen=pricePaths.get(pricePaths.primary(a),true,true);
   const tag=pricePaths.paceTag(frozen,bookName(a.book),true);
   return html.replace('<div class="lead-meta">','<div class="pattern-tags">'+tag+'</div><div class="lead-meta">');
  }
  const template=document.createElement('template');
  template.innerHTML=html;
  const root=template.content,amounts=root.querySelector('.lead-numbers');
  if(!amounts)return html;
  const arrow='<span class="lead-arrow" aria-hidden="true">→</span>';
  root.querySelector('.lead-label').textContent=p.total<0?slText('Πτώση από την πρώτη καταγραφή'):slText('Μεταβολή από την πρώτη καταγραφή');
  amounts.innerHTML='<span class="lead-from">'+num(p.first)+'</span>'+arrow+
   (p.middle?'<span class="lead-low">'+num(p.previous)+'</span>'+arrow:'')+
   '<strong class="lead-to">'+num(p.end)+'</strong><span class="lead-change">'+pricePaths.signed(p.total)+'</span>';
  const badge=pricePaths.badge(p)+pricePaths.paceTag(p,bookName(a.book),true);
  if(badge)amounts.insertAdjacentHTML('afterend','<div class="pattern-tags">'+badge+'</div>');
  return template.innerHTML;
 };
 document.addEventListener('toggle',event=>{
  if(event.target.matches?.('details.move-log[open]'))pricePaths.watch(event.target);
 },true);
 const logRoot=document.getElementById('dpad');
 if(logRoot)new MutationObserver(()=>{
  const log=logRoot.querySelector('details.move-log[open] #match-alerts');
  if(log)pricePaths.watch(log);
 }).observe(logRoot,{childList:true,subtree:true});
})();
