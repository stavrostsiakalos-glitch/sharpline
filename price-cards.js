// Extend the board's two HTML renderers. The underlying movement and its
// evidence keep their original price, timestamp, identity and filter inputs.
(()=>{
 'use strict';
 const baseRow=alertLine,baseLead=leadMove;
 const withBadge=(html,badge)=>{
  if(!badge)return html;
  const tags='<div class="pattern-tags">';
  return html.includes(tags)?html.replace(tags,tags+badge):
   html.replace(/<\/div>\s*<\/div>\s*$/,tags+badge+'</div></div></div>');
 };
 alertLine=function(a,compact=false,fixture){
  if(!pricePaths.key(a))return baseRow(a,compact,fixture);
  // A grouped move can contain a bigger drop at a different bookmaker.
  const row={...a,patterns:a.patterns.filter(tag=>tag!=='large-drop')};
  const path=pricePaths.get(a,false,!compact);
  let html=baseRow(row,compact,fixture);
  if(!compact){
   // An individual history row ends exactly at the time of this signal.
   html=html.replace(/(<span class="amove mono">)([\s\S]*?)(<\/span><\/div>\s*<div class="amkt">)/,
    (_,before,price,after)=>before+pricePaths.compact(a,price,path,true)+after);
  }
  return withBadge(html,pricePaths.badge(path));
 };
 leadMove=function(a,fixture){
  const html=baseLead(a,fixture);
  const p=pricePaths.get(a,true);
  if(!p)return html;
  const template=document.createElement('template');
  template.innerHTML=html;
  const root=template.content,amounts=root.querySelector('.lead-numbers');
  if(!amounts)return html;
  const arrow='<span class="lead-arrow" aria-hidden="true">→</span>';
  root.querySelector('.lead-label').textContent=p.total<0?slText('Πτώση από την πρώτη καταγραφή'):slText('Μεταβολή από την πρώτη καταγραφή');
  amounts.innerHTML='<span class="lead-from">'+num(p.first)+'</span>'+arrow+
   (p.middle?'<span class="lead-low">'+num(p.previous)+'</span>'+arrow:'')+
   '<strong class="lead-to">'+num(p.end)+'</strong><span class="lead-change">'+pricePaths.signed(p.total)+'</span>';
  const badge=pricePaths.badge(p);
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
