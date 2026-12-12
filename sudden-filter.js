// Site-only preference. The scanner, notification rules and match history
// keep all observations. Test the same primary movement that the card shows.
(()=>{
 'use strict';
 const toggle=document.getElementById('sudden-only');
 const status=document.getElementById('pace-status');
 const baseVisible=visible,baseControls=syncBoardControls;
 const setting=()=> 'sl-sudden-only:'+sportFilter;
 const preferences=new Map();
 function restore(){
  const key=setting();
  let active=preferences.get(key);
  if(active===undefined)try{active=localStorage.getItem(key)==='1'}catch{active=false}
  toggle.checked=active;
 }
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
  const fixtures=baseVisible();
  if(!toggle.checked){
   pricePaths.suddenCards([]);
   display();
   return fixtures;
  }
  const {matches,waiting,failed}=pricePaths.suddenCards(fixtures,e=>boardAlerts(e)[0]);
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
