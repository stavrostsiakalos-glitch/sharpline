// The original board controls keep their handlers. One drawer owns the inputs
// on both layouts, including the selectors used by the market counters.
(()=>{
 'use strict';
 const $=id=>document.getElementById(id);
 const t=(en,el)=>slEnglish?en:el,profiles=globalThis.filterProfiles;
 const drawer=document.createElement('dialog'),panel=$('fpanel'),tools=document.querySelector('.board-tools');
 drawer.id='cf-dialog';
 drawer.setAttribute('aria-labelledby','cf-title');
 const range=(id,label)=>`<div class="cf-price" id="cf-${id}">
  <div><strong>${label}</strong><button type="button" data-price="${id}">1.60 – 3.00</button></div>
  <div><input inputmode="decimal" id="cf-${id}-min" placeholder="${t('Min','Από')}" aria-label="${label} · ${t('minimum','ελάχιστη')}">
  <span>–</span><input inputmode="decimal" id="cf-${id}-max" placeholder="${t('Max','Έως')}" aria-label="${label} · ${t('maximum','μέγιστη')}"></div>
 </div>`;
 drawer.innerHTML=`
  <header><h2 id="cf-title">${t('Filters','Φίλτρα')}</h2><span id="cf-phase"></span>
   <button id="cf-close" aria-label="${t('Close','Κλείσιμο')}" autofocus>×</button></header>
  <div class="cf-body">
   <div class="cf-row cf-presets"><select id="cf-preset" aria-label="${t('Saved filters','Αποθηκευμένα φίλτρα')}"></select>
    <button id="cf-edit" aria-expanded="false" aria-controls="cf-save-form">${t('Save…','Αποθήκευση…')}</button></div>
   <form id="cf-save-form" hidden><div class="cf-row"><input placeholder="${t('Preset name','Όνομα φίλτρου')}" aria-label="${t('Preset name','Όνομα φίλτρου')}" maxlength="48" required id="cf-name">
    <button type="submit" id="cf-save"></button><button type="button" id="cf-delete">${t('Delete','Διαγραφή')}</button></div>
    <small>${t('Saved on this device, with sports, tab and search.','Αποθηκεύεται στη συσκευή μαζί με τα αθλήματα, την καρτέλα και την αναζήτηση.')}</small></form>
   <span role="status" id="cf-notice" hidden></span>
   <section id="cf-scope"></section>
   <section id="cf-drop">
    <div class="cf-bounds" id="cf-bounds"><label>≤ <input id="cf-max-drop" aria-label="${t('Maximum drop %','Μέγιστη πτώση %')}" type="number" min="0" max="100" step="any" placeholder="100" inputmode="decimal"> %</label></div>
    <div class="cf-steps">${[5,10,15,18,20].map(n=>`<button data-drop="${n}">${n}%</button>`).join('')}</div>
   </section>
   <section id="cf-prices">${range('before',t('Before drop','Πριν την πτώση'))}${range('card',t('Displayed odds','Στην κάρτα'))}
    <label class="cf-keep-odds"><input id="cf-keep-odds" type="checkbox" aria-describedby="cf-odds-mode" checked>
     <span>${t('Keep odds ranges when switching sports','Ίδια όρια αποδόσεων σε όλα τα αθλήματα')}</span></label>
    <small id="cf-odds-mode"></small>
    <span id="cf-error" role="alert" hidden></span>
    <span id="cf-storage-error" role="alert" hidden></span></section>
   <section id="cf-companies"><div id="cf-order" class="cf-row"></div></section>
   <section id="cf-flags"></section>
  </div>
  <footer><button id="cf-reset">${t('Reset','Επαναφορά')}</button><button id="cf-show"></button></footer>`;
 document.body.append(drawer);
 const summary=document.createElement('button');
 summary.id='cf-summary';summary.type='button';
 summary.innerHTML='<span></span><b aria-hidden="true">›</b>';
 const hour=$('cf-next-hour');
 hour.onclick=()=>changeHourFilter(!nextHourActive());
 const favorite=$('favorites-filter').parentElement;
 // Keep the catalogue select as an internal source for existing market
 // population code. A native details control provides tap-friendly checkboxes.
 const sportSource=$('sport-filter'),sportPicker=document.createElement('details');
 sportSource.hidden=true;
 sportPicker.id='cf-sports';
 sportPicker.className='cf-fold';
 sportPicker.innerHTML=`<summary><span id="cf-sports-label"></span></summary>
  <div class="cf-sport-list"><button id="cf-all-sports" type="button"></button>
  <div id="cf-sport-options" role="group" aria-label="${t('Select sports','Επιλογή αθλημάτων')}"></div>
  <small id="cf-sport-help"></small></div>`;
 $('cf-scope').append($('dropViews'),sportSource,sportPicker,$('drop-market-filter'));
 let sportOptionsKey='';
 function syncSports(){
  const known=[...new Set([...sportSource.options].map(o=>o.value).filter(Boolean).concat(selectedSports))]
    .sort((a,b)=>(sportNames[a]||a).localeCompare(sportNames[b]||b,slLocale)||a.localeCompare(b));
  const key=JSON.stringify(known);
  if(key!==sportOptionsKey){
   const list=$('cf-sport-options'),existing=new Map([...list.children].map(node=>[node.dataset.sport,node]));
   for(const sport of known){
    let label=existing.get(sport);
    if(!label){
     label=document.createElement('label');label.dataset.sport=sport;
     const box=document.createElement('input');box.type='checkbox';box.value=sport;
     const name=document.createElement('span');name.textContent=sportOptionLabel(sport);
     box.onchange=()=>changeSports(box.checked?[...selectedSports,sport]:selectedSports.filter(s=>s!==sport));
     label.append(box,name);
    }
    list.append(label);existing.delete(sport);
   }
   for(const label of existing.values())label.remove();
   sportOptionsKey=key;
  }
  $('cf-sports-label').textContent=sportSelectionSummary();
  $('cf-sports-label').title=sportSelectionLabel();
  $('cf-all-sports').textContent=sportOptionLabel('');
  $('cf-all-sports').setAttribute('aria-pressed',String(!selectedSports.length));
  for(const box of $('cf-sport-options').querySelectorAll('input'))box.checked=selectedSports.includes(box.value);
  $('cf-sport-help').textContent=selectedSports.length>1?
   t('Shared filters for this selection. Select one sport for its own market menu.','Κοινά φίλτρα για τον συνδυασμό. Για επιμέρους αγορές επίλεξε ένα άθλημα.'):
   t('Choose any sports, or All sports.','Επίλεξε όσα αθλήματα θέλεις ή Όλα τα αθλήματα.');
 }
 $('cf-all-sports').onclick=()=>changeSports([]);
 $('cf-bounds').prepend($('quick-drop-label'));
 $('quick-drop').inputMode='decimal';
 $('cf-order').append($('drop-books'),$('drop-order'));
 $('cf-companies').append(panel);
 $('cf-flags').append($('imminent-label'),$('lower-label'),$('sudden-label'),$('includeLines'),favorite,$('quiet-label'),$('confirmed-label'));
 tools.append(summary,$('market-retry'),$('worldTotal'));
 tools.querySelector('.board-options').remove();
 tools.querySelector('.quick-filters').remove();
 $('worldTotal').hidden=true;
 let panelState='',lastF=null,activeName='';
 const allBooks=s=>!Array.isArray(s.books)&&!s.excludedBooks?.length;
 function bookSummary(picker){
  const n=picker.querySelectorAll('.fbk:checked').length,count=picker.querySelectorAll('.fbk').length;
  $('cf-books-count').textContent=allBooks(pickerScope())?t('All','Όλες')+' · '+count:n+' / '+count;
 }
 const fmt=n=>Number(n)===Number(Number(n).toFixed(2))?Number(n).toFixed(2):String(n);
 const drafts=new Set();
 const keep=$('cf-keep-odds');
 function storageStatus(failed){
  const warning=$('cf-storage-error');
  warning.hidden=!failed;
  if(failed)warning.textContent=t('Could not save your filters on this device.','Δεν ήταν δυνατή η αποθήκευση των φίλτρων σε αυτή τη συσκευή.');
 }
 const span=(low,high)=>low&&high?fmt(low)+'–'+fmt(high):low?'≥ '+fmt(low):'≤ '+fmt(high);
 function caption(){
  const s=pickerScope(),drops=moveMode==='drops',parts=[sportSelectionSummary()];
  if(drops){
   const m=$('dm-market');
   if(!$('drop-market-filter').hidden && m.value)parts.push(m.selectedOptions[0]?.textContent?.replace(/ \([^()]+\)$/,''));
   parts.push((F.dropBasis==='signal'?t('Step ','Σήμα '):t('Total ','Σύνολο '))+
    (F.maxDrop!=null?F.minDrop+'–'+F.maxDrop:'≥'+F.minDrop)+'%');
   if(F.cardOddsMin||F.cardOddsMax)parts.push(t('Card ','Κάρτα ')+span(F.cardOddsMin,F.cardOddsMax));
  }
  if(s.oddsMin>1||s.oddsMax)parts.push(t('Before ','Πριν ')+span(s.oddsMin>1?s.oddsMin:null,s.oddsMax));
  if(drops&&minimumDropBooks()!==1)parts.push($('drop-books').selectedOptions[0]?.textContent);
  if(!allBooks(s))parts.push(Array.isArray(s.books)&&s.books.length===1?bookName(s.books[0]):t('Selected books','Επιλεγμένες εταιρείες'));
  if(nextHourActive())parts.push(t('Next hour','Επόμενη ώρα'));
  if(F.lowerLeagues)parts.push(t('Lower leagues','Μικρές λίγκες'));
  if($('sudden-only').checked)parts.push(t('Sudden','Απότομες'));
  if(!worldOn()&&favoritesOnly)parts.push('★');
  if(drops)parts.push(worldOn()?t('All leagues · 24h','Όλες οι λίγκες · 24ωρο'):t('My filters','Τα φίλτρα μου'));
  return parts.filter(Boolean).join(' · ');
 }
 function setField(id,value,force){
  const node=$(id);
  if(force||(!drafts.has(id)&&document.activeElement!==node))node.value=value??'';
 }
 function sync(force=false){
  hour.hidden=filter==='live'||filter==='history';
  hour.setAttribute('aria-pressed',String(nextHourActive()));
  const label=caption();
  summary.firstChild.textContent=label;
  summary.title=label;
  summary.setAttribute('aria-label',t('Edit filters','Αλλαγή φίλτρων')+' · '+label);
  if(!drawer.open)return;
  syncSports();
  const state=[sportScope(),filter,moveMode,worldOn()].join('|');
  const fresh=force||lastF!==F||panelState!==state;
  if(fresh){
   drafts.clear();panelState=state;lastF=F;
   panel.hidden=false;
   buildFilterPanel();
   $('cf-error').hidden=true;
  }
  const scope=pickerScope(),drops=moveMode==='drops';
  keep.checked=oddsMemory.linked;
  $('cf-odds-mode').textContent=keep.checked?
   t('Turn off to restore saved limits for each sport.','Απενεργοποίησέ το για να επαναφέρεις τα όρια ανά άθλημα.'):
   t('Turn on to use these limits across sports.','Ενεργοποίησέ το για να ισχύουν αυτά τα όρια σε όλα τα αθλήματα.');
  $('cf-phase').textContent=$('board-title').textContent;
  $('cf-show').textContent=t('Show','Προβολή')+' · '+$('board-count').textContent;
  $('cf-drop').hidden=$('cf-card').hidden=$('includeLines').hidden=$('cf-order').hidden=!drops;
  favorite.hidden=worldOn();
  $('quiet-label').hidden=worldOn()||filter==='signals';
  $('imminent-label').hidden=hour.hidden;
  setField('cf-before-min',scope.oddsMin>1?fmt(scope.oddsMin):'',fresh);
  setField('cf-before-max',scope.oddsMax?fmt(scope.oddsMax):'',fresh);
  setField('cf-card-min',F.cardOddsMin?fmt(F.cardOddsMin):'',fresh);
  setField('cf-card-max',F.cardOddsMax?fmt(F.cardOddsMax):'',fresh);
  setField('cf-max-drop',F.maxDrop,fresh);
  for(const btn of drawer.querySelectorAll('[data-drop]'))btn.setAttribute('aria-pressed',String(+btn.dataset.drop===F.minDrop));
  for(const btn of drawer.querySelectorAll('[data-price]')){
   const selected=btn.dataset.price==='card'?F.cardOddsMin===1.6&&F.cardOddsMax===3:scope.oddsMin===1.6&&scope.oddsMax===3;
   btn.setAttribute('aria-pressed',String(selected));
   btn.textContent=selected?t('Clear ×','Καθαρισμός ×'):'1.60 – 3.00';
  }
 }
 function refresh(){
  lastDropQuery='';
  document.querySelector('.board').scrollTop=0;
  applyBoardPrefs();
 }
 let refreshOnReturn=false;
 function commitBounds(leaving=false){
  const scope=pickerScope(),max=$('cf-max-drop');
  const odds=which=>profiles.range($('cf-'+which+'-min').value,$('cf-'+which+'-max').value);
  const before=odds('before'),card=odds('card'),drops=moveMode==='drops';
  const limit=max.value===''?null:max.valueAsNumber;
  const invalid=drops&&(!max.validity.valid||limit!==null&&limit<F.minDrop);
  const message=invalid?t('Maximum drop must be between the minimum and 100%.','Η μέγιστη πτώση πρέπει να είναι μεταξύ ελάχιστης και 100%.'):
   !before||drops&&!card?t('Enter odds of at least 1.00, from low to high.','Γράψε αποδόσεις από 1,00 και πάνω, πρώτα τη μικρότερη.'):'';
  $('cf-error').textContent=message;$('cf-error').hidden=!message;
  if(message)return false;
  drafts.clear();
  const low=before.min??1,high=before.max??0;
  if(scope.oddsMin===low&&scope.oddsMax===high&&(!drops||F.maxDrop===limit&&F.cardOddsMin===card.min&&F.cardOddsMax===card.max))return true;
  Object.assign(scope,{oddsMin:low,oddsMax:high});
  if(drops)Object.assign(F,{cardOddsMin:card.min,cardOddsMax:card.max,maxDrop:limit});
  if(leaving){
   saveBoardPrefs();refreshOnReturn=true;
  }else refresh();
  return true;
 }
 function beforeSportChange(){
  if(!drawer.open||!drafts.size||commitBounds())return true;
  syncSports();
  $('cf-error').scrollIntoView?.({block:'nearest'});
  return false;
 }
 keep.onchange=()=>{
  const desired=keep.checked;
  if(!commitBounds()){keep.checked=oddsMemory.linked;return}
  oddsMemory.link(desired);refresh();
 };
 // Keep intermediate decimals intact while typing. Both fields in a pair are
 // validated as a unit, and closing with the primary action commits both.
 for(const input of drawer.querySelectorAll('.cf-price input,#cf-max-drop')){
  input.oninput=()=>drafts.add(input.id);
  input.onchange=()=>{drafts.add(input.id);commitBounds()};
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(commitBounds())input.blur()}};
 }
 // Reload and the language switch can happen before the focused input blurs.
 const flush=()=>{if(drawer.open&&drafts.size)commitBounds(true)};
 const resume=()=>{
  if(!refreshOnReturn)return;
  refreshOnReturn=false;lastDropQuery='';
  syncBoardControls();renderRows(false,true);renderDetail();
 };
 globalThis.addEventListener?.('pagehide',flush);
 globalThis.addEventListener?.('pageshow',resume);
 document.addEventListener?.('visibilitychange',()=>document.hidden?flush():resume());
 for(const button of drawer.querySelectorAll('[data-price]'))button.onclick=()=>{
  const prefix='cf-'+button.dataset.price+'-',clear=button.getAttribute('aria-pressed')==='true';
  for(const end of ['min','max']){
   const field=$(prefix+end);
   field.value=clear?'':end==='min'?'1.60':'3.00';drafts.add(field.id);
  }
  commitBounds();
 };
 for(const button of drawer.querySelectorAll('[data-drop]'))button.onclick=()=>{
  $('quick-drop').value=button.dataset.drop;
  $('quick-drop').dispatchEvent(new Event('change'));
  commitBounds();
 };
 function snapshot(){
  return {phase:filter,sport:sportFilter,sports:[...selectedSports],mode:moveMode,world:worldOn(),
   rules:profiles.pick(F,worldOn()),search:searchText,favorites:favoritesOnly,
   confirmed:confirmedOnly,hour:nextHourActive(),quiet:includeQuiet,lines:includeLineOnly,
   books:minimumDropBooks(),sudden:$('sudden-only').checked,sort:$('drop-order').value};
 }
 function restore(p){
  if(!phases.includes(p.phase)||!movementModes.includes(p.mode)||p.sport.startsWith(':'))return;
  closeMatch();
  Object.assign(boardPrefs.sportProfiles,readSettings('sl-board').sportProfiles);
  filter=p.phase;setSportSelection(Array.isArray(p.sports)?p.sports:p.sport?[p.sport]:[]);restoreSportProfile();
  moveMode=p.mode;
  if(moveMode==='drops'){
   worldwide=!!p.world;
   try{localStorage.setItem('sl-global-drops',worldwide?'on':'off')}catch{}
  }
  F={...F,...profiles.pick(p.rules,worldOn())};
  searchText=p.search||'';
  if(!worldOn()){
   favoritesOnly=!!p.favorites;confirmedOnly=!!p.confirmed;includeQuiet=!!p.quiet;
  }
  if(moveMode==='drops'){includeLineOnly=!!p.lines;setDropBooks(p.books)}
  if(!worldOn()&&filter==='pre')imminent=!!p.hour;
  else sportTabs[filter]={...sportTabs[filter],[worldOn()?'nextHourWorld':'nextHour']:!!p.hour};
  globalThis.classicSortPrefs.set(p.sudden,p.sort);
  refresh();
 }
 const presets=$('cf-preset'),name=$('cf-name'),form=$('cf-save-form');
 let saved=[],confirmDelete=false;
 function note(message=''){
  $('cf-notice').textContent=message;$('cf-notice').hidden=!message;
 }
 function loadNames(selected=''){
  try{saved=profiles.list(localStorage)}catch{saved=[]}
  presets.replaceChildren(new Option(t('Saved filters','Αποθηκευμένα φίλτρα'),''),
    ...saved.map(r=>new Option(r.name,r.name)));
  activeName=saved.some(r=>r.name===selected)?selected:'';
  presets.value=activeName;
 }
 function buttons(){
  const exists=saved.some(r=>r.name===profiles.nameOf(name.value));
  $('cf-save').textContent=exists?t('Update','Ενημέρωση'):t('Save','Αποθήκευση');
  $('cf-delete').hidden=!exists;
  $('cf-delete').textContent=t('Delete','Διαγραφή');
  confirmDelete=false;
 }
 function edit(open){
  form.hidden=!open;
  $('cf-edit').setAttribute('aria-expanded',String(open));
  $('cf-edit').textContent=open?t('Cancel','Άκυρο'):t('Save…','Αποθήκευση…');
  if(open){name.value=activeName;buttons();name.focus();name.select()}
 }
 function save(remove){
  if(!profiles.nameOf(name.value)){name.focus();return}
  if(!remove&&!commitBounds())return;
  try{
   const value=remove?null:snapshot();
   const label=profiles.change(localStorage,name.value,value);
   loadNames(remove?'':label);
   edit(false);note(remove?t('Preset removed','Το φίλτρο διαγράφηκε'):t('Saved on this device','Αποθηκεύτηκε στη συσκευή'));
  }catch{note(t('Storage unavailable','Δεν ήταν δυνατή η αποθήκευση'))}
 }
 form.onsubmit=e=>{e.preventDefault();save(false)};
 $('cf-edit').onclick=()=>{note();edit(form.hidden)};
 name.oninput=buttons;
 $('cf-delete').onclick=()=>{
  if(confirmDelete)save(true);
  else{confirmDelete=true;$('cf-delete').textContent=t('Confirm','Σίγουρα;')}
 };
 presets.onchange=()=>{
  note();edit(false);
  const row=saved.find(r=>r.name===presets.value);
  if(!row)return;
  activeName=row.name;
  restore(row.value);
 };
 $('cf-reset').onclick=()=>{
  const p=snapshot();
  const defaults={...FDEF,worldRules:{books:null,excludedBooks:[],oddsMin:1,oddsMax:0}};
  restore({...p,rules:profiles.pick(defaults,worldOn()),search:'',favorites:false,confirmed:false,
   hour:false,quiet:filter==='all',lines:false,books:1,sudden:false,sort:'recent'});
  edit(false);note();loadNames();drawer.querySelector('.cf-body').scrollTop=0;
 };
 function open(){
  if(globalThis.pauseView?.active){globalThis.pauseView.toggleFilters();return}
  if(drawer.open)return;
  edit(false);note();
  sportPicker.open=false;
  const value=JSON.stringify(snapshot());
  loadNames(saved.find(r=>JSON.stringify(r.value)===value)?.name);
  if(drawer.hasAttribute('data-oe-inline'))drawer.show();else drawer.showModal();
  sync(true);
  drawer.querySelector('.cf-body').scrollTop=0;
  $('filt').setAttribute('aria-expanded','true');
 }
 drawer.onclose=()=>{
  if(drawer.open)return;
  panel.hidden=true;
  $('filt').setAttribute('aria-expanded','false');
 };
 $('cf-close').onclick=()=>{if(!drafts.size||commitBounds())drawer.close()};
 drawer.onclick=e=>{
  if(e.target===drawer && e.clientX<drawer.getBoundingClientRect().left)drawer.close();
 };
 $('cf-show').onclick=()=>{if(commitBounds())drawer.close()};
 for(const btn of [$('filt'),summary]){
  btn.onclick=open;
  if(btn===$('filt')&&globalThis.pauseView?.active)continue;
  btn.setAttribute('aria-haspopup','dialog');
  btn.setAttribute('aria-controls',drawer.id);
 }
 globalThis.classicFilters={sync,bookSummary,beforeSportChange,storageStatus};
 sync();
})();
