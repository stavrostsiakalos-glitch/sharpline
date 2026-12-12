// The schedule, old cards and personal lists all use the same sport + competition keys.
const leagueManager=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const win=$('world'),list=$('lmList'),sport=$('lmSport'),query=$('lmQuery');
  const controls=[...$('lmGroups').querySelectorAll('[data-list]')];
  const lists=leagueScope.lists, selected=new Set(), catalog=new Map();
  const chunk=80;
  let section='all',filtered=[],limit=chunk,request=0,loadedAt=0,loading=false,failed=false;
  const visible=()=>win.open&&!$('leagueManager').hidden;
  const fav=e=>lists.favorites.has(lists.key(e));
  const manual=e=>lists.override(e)!=='auto';
  const rank=new Intl.Collator(slLocale,{numeric:true,sensitivity:'base'});
  const put=e=>{if(leagueScope.named(e))catalog.set(lists.key(e),{sport:e.sport,league:e.league});};
  function populate(){
    for(const [sport,league] of lists.snapshot())put({sport,league});
    const previous=sport.value;
    const types=[...new Set([...catalog.values()].map(e=>e.sport))];
    types.sort((a,b)=>rank.compare(sportNames[a]||a,sportNames[b]||b));
    sport.replaceChildren(new Option(sportOptionLabel(''),''),...types.map(s=>new Option(sportOptionLabel(s),s)));
    sport.value=types.includes(previous)?previous:'';
  }
  function status(message=''){
    $('lmState').textContent=!lists.persisted?slText('Οι αλλαγές ισχύουν μόνο μέχρι να κλείσεις τη σελίδα.'):
      failed?slText('Μερικός κατάλογος. Άνοιξε ξανά για ανανέωση.'):
      loading?(catalog.size?slText('Ενημέρωση καταλόγου…'):slText('Φόρτωση…')):message||slText('Οι αλλαγές αποθηκεύονται σε αυτή τη συσκευή.');
    $('lmUndo').disabled=!lists.undoable;
  }
  function selection(){
    $('lmAll').checked=!!filtered.length&&selected.size===filtered.length;
    $('lmAll').indeterminate=selected.size>0&&selected.size<filtered.length;
    $('lmAll').disabled=!filtered.length;
    $('lmBatch').hidden=!selected.size;
    $('lmPicked').textContent=String(selected.size);
    $('lmApply').disabled=!selected.size||!$('lmAction').value;
  }
  function clearSelection(){
    selected.clear();$('lmAction').value='';
  }
  function button(text,title,className,onClick,pressed){
    const b=document.createElement('button');
    b.type='button';b.className=className;b.textContent=text;
    b.title=title;b.setAttribute('aria-label',title);
    if(pressed!==undefined)b.setAttribute('aria-pressed',String(pressed));
    b.onclick=onClick;return b;
  }
  function row(e){
    const k=lists.key(e),included=lists.lower(e),custom=manual(e),starred=fav(e);
    const line=document.createElement('div'), label=document.createElement('label');
    const check=document.createElement('input'),copy=document.createElement('span');
    const title=document.createElement('b'),sub=document.createElement('small');
    line.className='lmRow';line.dataset.key=k;
    check.type='checkbox';check.checked=selected.has(k);
    check.onchange=()=>{
      if(check.checked)selected.add(k);else selected.delete(k);
      selection();
    };
    title.textContent=e.league;
    sub.textContent=sportOptionLabel(e.sport)+' · '+(custom?
      (included?slText('Προστέθηκε από εσένα'):slText('Αφαιρέθηκε από εσένα')):slText('Αυτόματο'));
    sub.classList.toggle('lmCustom',custom);
    copy.append(title,sub);label.append(check,copy);line.append(label);
    const desc=' · '+e.league+' · '+(sportNames[e.sport]||e.sport);
    if(custom)line.append(button('↺',slText('Αυτόματη κατάταξη')+desc,'lmAuto',()=>edit([e],'lower','auto')));
    line.append(button(included?'✓ Lower':'+ Lower',(included?slText('Αφαίρεση από τις μικρές λίγκες'):slText('Προσθήκη στις μικρές λίγκες'))+desc,
      'lmLower',()=>edit([e],'lower',included?'out':'in'),included));
    line.append(button(starred?'★':'☆',(starred?slText('Αφαίρεση από τα αγαπημένα'):slText('Προσθήκη στα αγαπημένα'))+desc,
      'lmStar',()=>edit([e],'favorite',!starred),starred));
    return line;
  }
  function appendRows(start){
    const fragment=document.createDocumentFragment();
    for(const e of filtered.slice(start,limit))fragment.append(row(e));
    if(limit<filtered.length)fragment.append(button(slText('Περισσότερες διοργανώσεις')+' · '+(filtered.length-limit),
      slText('Περισσότερες διοργανώσεις'),'lmMore',()=>{
        const start=limit;limit+=chunk;list.lastElementChild.remove();appendRows(start);
        list.children[start]?.querySelector('input')?.focus({preventScroll:true});
      }));
    list.append(fragment);
  }
  function draw(reset=true,message=''){
    if(!visible())return;
    if(reset){clearSelection();limit=chunk;}
    const scrolled=reset?0:list.scrollTop;
    const active=document.activeElement,focused=active?.closest('.lmRow');
    const pos=focused?Array.prototype.indexOf.call(list.children,focused):-1;
    const matches=[...catalog.values()].filter(e=>(!sport.value||e.sport===sport.value)&&leagueScope.search(e,query.value.trim()));
    const buckets={all:matches,lower:matches.filter(lists.lower),favorite:matches.filter(fav),manual:matches.filter(manual)};
    for(const btn of controls){
      const k=btn.dataset.list;
      btn.querySelector('span').textContent=buckets[k].length;
      btn.setAttribute('aria-pressed',String(section===k));
    }
    filtered=buckets[section].sort((a,b)=>rank.compare(a.league,b.league)||rank.compare(a.sport,b.sport));
    const valid=new Set(filtered.map(lists.key));
    for(const k of selected)if(!valid.has(k))selected.delete(k);
    list.replaceChildren();appendRows(0);
    if(!filtered.length){
      const empty=document.createElement('div');empty.className='lmEmpty';
      empty.textContent=loading?slText('Φόρτωση…'):slText('Καμία διοργάνωση. Δοκίμασε την καρτέλα «Όλες» ή άλλαξε την αναζήτηση.');
      list.append(empty);
    }
    list.scrollTop=scrolled;
    if(pos>=0&&!reset){
      const next=[...list.children].find(r=>r.dataset.key===focused.dataset.key)||list.children[Math.min(pos,list.children.length-1)];
      const target=next?.querySelector(active.classList.contains('lmStar')?'.lmStar':'.lmLower')||list;
      target.focus({preventScroll:true});
    }
    selection();status(message);
  }
  function changed(message){
    if(confirmation){confirmation='';cloudInfo();}
    clearSelection();
    refreshLeagueLists();
    status(message);
  }
  function edit(entries,field,value){
    if(lists.edit(entries,field,value))changed(slText('Οι λίστες ενημερώθηκαν.'));
    else{clearSelection();draw(false,slText('Δεν χρειάστηκε αλλαγή.'));}
  }
  $('lmAll').onchange=()=>{
    clearSelection();
    if($('lmAll').checked)for(const e of filtered)selected.add(lists.key(e));
    for(const e of list.querySelectorAll('.lmRow'))e.querySelector('input').checked=selected.has(e.dataset.key);
    selection();
  };
  $('lmAction').onchange=selection;
  $('lmApply').onclick=()=>{
    const action=$('lmAction').value,items=filtered.filter(e=>selected.has(lists.key(e)));
    if(!items.length||!action)return;
    if(['star','unstar'].includes(action))edit(items,'favorite',action==='star');
    else edit(items,'lower',action);
  };
  $('lmUndo').onclick=()=>{if(lists.undo())changed(slText('Η τελευταία αλλαγή αναιρέθηκε.'));};
  for(const btn of controls)btn.onclick=()=>{section=btn.dataset.list;draw();};
  query.oninput=sport.onchange=()=>draw();
  window.addEventListener('sl-list-change',()=>{if(visible()){populate();draw(false);}});
  // The directory contains names only. Never cache prices, credentials or board results here.
  const directoryKey='sl-league-directory-v1';
  let retryTimer;
  function importNames(data){
    if(!Array.isArray(data)||!data.length)return false;
    let valid=0;
    for(const pair of data){
      if(!Array.isArray(pair))continue;
      const e={sport:pair[0],league:pair[1]};
      if(leagueScope.named(e)){put(e);valid++;}
    }
    return valid>0;
  }
  function readNames(){
    try{
      const cached=JSON.parse(localStorage.getItem(directoryKey));
      const age=Date.now()-cached?.at;
      if(age>=0&&age<7*86400000&&importNames(cached.data))loadedAt=cached.at;
    }catch{}
  }
  async function getDirectory(token,attempt){
    if(token!==request||!visible())return;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),9000);
    try{
      const {data,error}=await sb.rpc('league_directory').abortSignal(controller.signal);
      if(token!==request||!visible())return;
      if(error||!importNames(data))throw Error();
      loadedAt=Date.now();failed=false;loading=false;
      try{localStorage.setItem(directoryKey,JSON.stringify({at:loadedAt,data}));}catch{}
    }catch{
      if(token!==request||!visible())return;
      for(const e of events)put(e);
      loading=attempt<2;failed=!loading;
      if(loading)retryTimer=setTimeout(()=>getDirectory(token,attempt+1),attempt?6500:2000);
    }finally{
      clearTimeout(timeout);
      if(token===request&&visible()){populate();draw(false);}
    }
  }
  function open(next,fixture,schedule){
    clearTimeout(retryTimer);
    const token=++request;
    section=next;query.value=fixture?.league||'';
    if(!loadedAt)readNames();
    for(const e of [...schedule,...events])put(e);
    for(const entries of Object.values(retained))if(entries instanceof Map){
      for(const rows of entries.values())if(rows instanceof Map)for(const r of rows.values())put(r.fixtureSnapshot);
    }
    if(fixture)put(fixture);
    populate();sport.value=fixture?.sport||'';
    failed=false;loading=!loadedAt||Date.now()-loadedAt>300000;
    draw();
    if(loading)getDirectory(token,0);
  }

  // Optional private backup. Local edits never upload in the background. The key stays in this dialog only.
  let owner='',cloud=null,seq=0,confirmation='',busy=false;
  const cloudText=t=>{$('lmCloudState').textContent=t;};
  function cloudInfo(){
    if(!cloud)return;
    const saved=cloud.saved_at?new Date(cloud.saved_at).toLocaleString(slLocale,{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Athens'}):'';
    cloudText(cloud.revision?slText('Αντίγραφο')+' · '+cloud.choices.length+' · '+saved+' · '+slText('Ώρα Ελλάδας'):
      slText('Δεν υπάρχει ακόμα αντίγραφο. Αποθήκευσε τις λίστες αυτής της συσκευής.'));
  }
  function lock(){
    seq++;owner='';cloud=null;confirmation='';busy=false;
    $('lmPass').value='';$('lmLogin').hidden=false;$('lmAccount').hidden=true;
    $('lmLogin').querySelector('button').disabled=false;
    cloudText(slText('Ιδιωτικό αντίγραφο λιστών για χρήση και σε δεύτερη συσκευή.'));
  }
  function close(){
    request++;clearTimeout(retryTimer);lock();$('lmCloud').hidden=true;$('lmAdmin').setAttribute('aria-expanded','false');
    clearSelection();list.replaceChildren();
  }
  $('lmAdmin').onclick=()=>{
    const show=$('lmCloud').hidden;
    $('lmCloud').hidden=!show;$('lmAdmin').setAttribute('aria-expanded',String(show));
    if(show)$('lmPass').focus();else lock();
  };
  $('lmLock').onclick=lock;
  async function sync(key,upload){
    if(busy||!key)return;
    const ticket=++seq;busy=true;confirmation='';
    cloudText(slText('Αναμονή…'));
    $('lmLogin').querySelector('button').disabled=true;
    $('lmRestore').disabled=$('lmUpload').disabled=true;
    try{
      const args={p_key:key};
      if(upload)Object.assign(args,{p_choices:lists.snapshot(),p_revision:cloud.revision});
      const {data,error}=await sb.rpc('league_profile',args);
      if(ticket!==seq)return;
      if(error||!Array.isArray(data?.choices)||!Number.isInteger(data.revision))throw error||Error();
      owner=key;cloud=data;$('lmLogin').hidden=true;$('lmAccount').hidden=false;
      cloudInfo();
    }catch(err){
      if(ticket!==seq)return;
      if(err?.message==='conflict'||err?.message==='locked'){
        lock();cloudText(err.message==='locked'?slText('Ο κωδικός δεν αναγνωρίστηκε.'):slText('Το αντίγραφο άλλαξε αλλού. Ξεκλείδωσε ξανά πριν αποθηκεύσεις.'));
      }else cloudText(slText('Αδυναμία σύνδεσης. Δοκίμασε ξανά.'));
    }finally{
      if(ticket===seq){
        busy=false;$('lmLogin').querySelector('button').disabled=false;
        $('lmUpload').disabled=false;$('lmRestore').disabled=!cloud?.revision;
      }
    }
  }
  $('lmLogin').onsubmit=e=>{
    e.preventDefault();const key=$('lmPass').value.trim();$('lmPass').value='';sync(key,false);
  };
  function confirmAction(action){
    if(busy||!cloud||!owner)return;
    if(cloud.revision&&confirmation!==action){
      confirmation=action;
      cloudText(action==='save'?slText('Πάτησε ξανά για αντικατάσταση του ιδιωτικού αντιγράφου.'):
        slText('Πάτησε ξανά για αντικατάσταση των τοπικών λιστών. Μπορείς να κάνεις αναίρεση.'));
      return;
    }
    confirmation='';
    if(action==='save')sync(owner,true);
    else if(cloud.revision&&lists.replace(cloud.choices)){changed(slText('Το αντίγραφο φορτώθηκε.'));cloudInfo();}
  }
  $('lmUpload').onclick=()=>confirmAction('save');
  $('lmRestore').onclick=()=>confirmAction('load');
  return {open,close};
})();
