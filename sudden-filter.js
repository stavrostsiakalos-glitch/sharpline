// Site-only preference. The scanner, notification rules and match history
// keep all observations. Test the same primary movement that the card shows.
(()=>{
 'use strict';
 const toggle=document.getElementById('sudden-only');
 const status=document.getElementById('pace-status');
 const order=document.getElementById('drop-order');
 const orders=new Map();
 function restoreOrder(){
  if(!order)return;
  order.hidden=moveMode!=='drops';
  const key='sl-drop-order:'+sportFilter;
  let value=orders.get(key);
  if(!value)try{value=localStorage.getItem(key)}catch{}
  order.value=value==='largest'?'largest':'recent';
 }
 if(order)order.onchange=()=>{
  const key='sl-drop-order:'+sportFilter;
  orders.set(key,order.value);
  try{localStorage.setItem(key,order.value)}catch{}
  const board=document.querySelector('.board');
  if(board)board.scrollTop=0;
  refresh();
 };
 const baseVisible=visible,baseControls=syncBoardControls;
 const setting=()=> 'sl-sudden-only:'+sportFilter;
 const preferences=new Map();
 function restore(){
  restoreOrder();
  const key=setting();
  let active=preferences.get(key);
  if(active===undefined)try{active=localStorage.getItem(key)==='1'}catch{active=false}
  toggle.checked=active;
 }
 // Named board profiles change both controls in one render.
 globalThis.classicSortPrefs={set(sudden,sort){
  const key=setting(),orderKey='sl-drop-order:'+sportFilter;
  const value=sort==='largest'?'largest':'recent';
  preferences.set(key,!!sudden);orders.set(orderKey,value);
  try{
   localStorage.setItem(key,sudden?'1':'0');
   localStorage.setItem(orderKey,value);
  }catch{}
 }};
 function refresh(){
  renderRows();renderDetail();
 }
 function display(message='',failed=0){
  const token=message+'|'+failed;
  if(status.dataset.state===token)return;
  status.dataset.state=token;
  status.hidden=!message&&!failed;
  status.textContent=message;
  if(failed){
   const retry=document.createElement('button');
   retry.type='button';retry.className='fbtn';retry.textContent=slText('Νέα προσπάθεια');
   retry.onclick=()=>{pricePaths.retryScan();refresh()};
   status.append(retry);
  }
 }
 syncBoardControls=function(){
  baseControls();restore();
 };
 visible=function(){
  const tally=globalThis.dropMarketFilter?.counter?.(toggle.checked);
  if(moveMode==='drops'&&(F.dropBasis==='total'||F.cardOddsMin||F.cardOddsMax)){
   pricePaths.beginTotals(toggle.checked);
   const fixtures=baseVisible(tally);
   const {waiting,failed}=pricePaths.finishTotals();
   const sudden=lead=>{
    const path=pricePaths.get(lead);
    return path?.pace?.kind==='sudden'&&!path.paceAtSignal&&!path.recovery;
   };
   const matches=toggle.checked?fixtures.filter(e=>sudden(boardAlerts(e)[0])):fixtures;
   tally?.publish(waiting||failed,probe=>sudden(probe.marketLead));
   if(waiting)display((F.dropBasis==='total'?slText('Έλεγχος συνολικής πτώσης'):
      (typeof slEnglish!=='undefined'&&slEnglish?'Checking displayed odds':'Έλεγχος αποδόσεων'))+'… '+waiting);
   else if(failed)display(slText('Μερική ενημέρωση τιμών')+' · '+failed,failed);
   else display(!matches.length&&toggle.checked?slText('Δεν βρέθηκαν απότομες πτώσεις με αυτά τα φίλτρα.'):'');
   return matches;
  }
  const fixtures=baseVisible(tally);
  if(!toggle.checked){
   tally?.publish();
   if(order&&largestDropsFirst()){
    // Use the existing batched queue to resolve off-screen opening prices.
    // Every card stays visible while data arrives, even if a request fails.
    const {waiting,failed}=pricePaths.suddenCards(fixtures,e=>boardAlerts(e)[0]);
    if(waiting)display(slText('Ταξινόμηση πτώσεων σε εξέλιξη')+'… '+(fixtures.length-waiting)+' / '+fixtures.length);
    else if(failed)display(slText('Μερική ενημέρωση τιμών')+' · '+failed,failed);
    else display();
   }else{
    pricePaths.suddenCards([]);
    display();
   }
   return fixtures;
  }
  // Use one batched scan for both the current cards and per-market leads.
  // The price queue is a Set keyed by raw observation ID.
  const scan=tally?fixtures.concat(tally.probes):fixtures;
  const {matches:checked,waiting,failed}=pricePaths.suddenCards(scan,e=>e.marketLead??boardAlerts(e)[0]);
  const hits=new Set(checked);
  tally?.publish(waiting||failed,probe=>hits.has(probe));
  const matches=tally?fixtures.filter(e=>hits.has(e)):checked;
  if(waiting)display(slText('Έλεγχος ρυθμού')+'… '+(fixtures.length-waiting)+' / '+fixtures.length);
  else if(failed)display(slText('Μερικός έλεγχος ρυθμού')+' · '+failed,failed);
  else display(matches.length?'':slText('Δεν βρέθηκαν απότομες πτώσεις με αυτά τα φίλτρα.'));
  return matches;
 };
 toggle.onchange=()=>{
  const key=setting();
  preferences.set(key,toggle.checked);
  try{localStorage.setItem(key,toggle.checked?'1':'0')}catch{}
  if(transientMatch!=null)closeMatch();
  refresh();
 };
 restore();
})();
