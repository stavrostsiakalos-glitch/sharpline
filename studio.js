// Alternate SharpLine presentation. Keep a single set of the original scanner
// controls. In particular there is one market selector and one set of counts.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = selector => document.querySelector(selector);
  const root = document.documentElement;
  const t = (en, gr) => slEnglish ? en : gr;
  const phone = matchMedia('(max-width:760px)');
  const compact = matchMedia('(max-width:1100px)');
  const board = el('.board'), tools = el('.board-tools');
  const head = el('.app>header'), tabs = $('tabs'), word = el('.wordmark');
  const modes = el('.move-modes'), shifts = $('dropViews');
  const options = $('drop-market-filter'), search = $('match-search');
  const other = el('.quick-filters'), favorites = $('favorites-filter').parentElement;
  const panel = $('fpanel'), status = $('src'), clock = $('clk').parentElement;
  const filterButton = $('filt'), lang = $('slLanguage'), audio = $('snd'), theme = $('theme');
  const searchLabel=el('label[for="match-search"]');
  const title = $('board-title'), count = $('board-count'), stats = el('.stats');
  const menuTools = [$('viewWorld'), $('viewPauses'), $('viewStats')];
  const go = $('dm-market'), sport = $('sport-filter'), order = $('drop-order');
  const quick = $('quick-drop-label'), books = $('drop-books'), timing = $('drop-timing');
  const retries = $('market-retry');
  const paths = {
    burger:'<path d="M2 5h20M2 12h20M2 19h15"/>',
    search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 6 6"/>',
    save:'<path d="M5 3.25h14v18l-7-4.9-7 4.9Z"/>',
    sun:'<circle cx="12" cy="12" r="4.3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.3 4.3l2.1 2.1m11.2 11.2 2.1 2.1m0-15.4-2.1 2.1M6.4 17.6l-2.1 2.1"/>',
    moon:'<path d="M20.9 13A9 9 0 0 1 11 3a9 9 0 1 0 9.9 10Z"/>',
    filters:'<path d="M2 7h3m6 0h11M2 17h11m6 0h3"/><circle cx="8" cy="7" r="2.8"/><circle cx="16" cy="17" r="2.8"/>',
    close:'<path d="M4 4l16 16M4 20 20 4"/>',
    grid:'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
    list:'<path d="M2 5h3m3 0h14M2 12h3m3 0h14M2 19h3m3 0h14"/>',
    down:'<path d="m5 9 7 7 7-7"/>'
  };
  const icon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[key]+'</svg>';
  const button = (id,name,key='',label=false) => '<button type="button" class="st-btn" id="'+id+'" aria-label="'+name+'" title="'+name+'">'+
    (key?icon(key):'')+(label?'<span>'+name+'</span>':'')+'</button>';
  const put = (id,...nodes) => $(id).append(...nodes);
  const text = (node,value) => {if(node.textContent!==value)node.textContent=value};
  const field = (id,label) => '<div class="st-field" id="'+id+'"><div class="st-label">'+label+'</div></div>';
  const sheet = (id,name,body) => {
    const d=document.createElement('dialog');
    d.id=id; d.className='st-sheet'; d.setAttribute('aria-labelledby',id+'-heading');
    // All interpolated labels here are UI constants. Data stays in text nodes.
    d.innerHTML='<div class="st-heading"><h2 id="'+id+'-heading">'+name+'</h2>'+
      button(id+'-close',t('Close','Κλείσιμο'),'close')+'</div><div class="st-body">'+body+'</div>';
    document.body.append(d);
    $(id+'-close').onclick=()=>d.close();
    d.addEventListener('click',e=>{
      if(e.target!==d)return;
      const r=d.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY>r.bottom||e.clientY<r.top)d.close();
    });
    return d;
  };
  const menu=sheet('st-menu','SharpLine',
    '<div id="st-mobile-tabs"></div><div id="st-tools"></div><div id="st-settings"></div>'+
    '<div id="st-connection"></div><div class="st-small">'+
    t('Preview · Local preferences. Team colours are illustrative.','Προεπισκόπηση · Οι επιλογές αποθηκεύονται στη συσκευή. Τα χρώματα των ομάδων είναι ενδεικτικά.')+'</div>');
  const oddsTitle=t('Displayed odds','Απόδοση στην κάρτα');
  const oddsInput=(id,label)=>'<label for="'+id+'"><span>'+label+'</span>'+
    '<input type="text" inputmode="decimal" id="'+id+'" autocomplete="off" placeholder="—" '+
    'aria-describedby="st-odds-note st-odds-error"></label>';
  const drawer=sheet('st-drawer',t('Filters','Φίλτρα'),
    '<div id="st-modes"></div><div id="st-scope"></div><p id="st-hint" class="st-small"></p>'+
    '<div id="st-picks">'+field('st-sport',t('Sport','Άθλημα'))+field('st-market',t('Market','Αγορά'))+'</div>'+
    '<div id="st-more-market"></div>'+
    field('st-drop',t('Minimum drop','Ελάχιστη πτώση'))+
    '<div id="st-odds" role="group" aria-labelledby="st-odds-title">'+
    '<div class="st-odds-head"><span class="st-label" id="st-odds-title">'+oddsTitle+'</span>'+
    '<button id="st-odds-preset" type="button">1.60 – 3.00</button>'+
    '<button id="st-odds-any" type="button">'+t('Any odds','Όλες')+'</button></div>'+
    '<div class="st-odds-fields">'+oddsInput('st-odds-from',t('Min','Από'))+oddsInput('st-odds-to',t('Max','Έως'))+'</div>'+
    '<div id="st-odds-error" role="alert" hidden></div>'+
    '<div id="st-odds-note">'+t('Uses the bold price on the card. Leave a field blank for no limit.',
      'Μετράει η έντονη τιμή της κάρτας. Κενό πεδίο σημαίνει χωρίς όριο.')+'</div></div>'+
    '<div id="st-sort">'+field('st-books',t('Bookmakers','Εταιρείες'))+field('st-order',t('Sort by','Ταξινόμηση'))+'</div>'+
    '<div id="st-flags"></div><details id="st-advanced"><summary>'+t('Bookmakers, odds & lines','Εταιρείες, αποδόσεις & γραμμές')+'</summary></details>');
  drawer.insertAdjacentHTML('beforeend','<div class="st-actions">'+button('st-clear',t('Reset','Επαναφορά'),'',true)+'<button id="st-done" type="button"></button></div>');
  const modeNamesUI={drops:t('Drops','Πτώσεις'),patterns:t('Unusual','Ασυνήθιστα'),any:t('All moves','Όλες οι κινήσεις')};
  const clockLabel=t('Change theme','Αλλαγή θέματος');
  head.innerHTML='<div class="st-left">'+button('st-nav',t('Menu','Μενού'),'burger')+'</div><div id="st-logo"></div>'+
    '<div class="st-right">'+button('st-search',t('Search','Αναζήτηση'),'search')+
    button('st-pins',t('Pinned matches only','Μόνο καρφιτσωμένοι αγώνες'),'save')+'</div>';
  put('st-logo',word);
  const section=document.createElement('button');
  section.type='button';section.id='st-section';
  section.setAttribute('aria-haspopup','dialog');
  section.setAttribute('aria-controls',menu.id);
  section.onclick=()=>menu.showModal();
  $('st-nav').after(section);
  el('.st-right').append(theme);
  theme.innerHTML='<span class="st-light">'+icon('sun')+'</span><span class="st-dark">'+icon('moon')+'</span>';
  theme.setAttribute('aria-label',clockLabel);
  put('st-settings',lang,audio);
  put('st-tools',...menuTools);
  put('st-connection',status,clock,stats);
  const navLayout=()=>{(compact.matches?$('st-mobile-tabs'):el('.st-left')).append(tabs)};
  navLayout();compact.addEventListener('change',navLayout);
  $('st-nav').onclick=()=>menu.showModal();
  tabs.addEventListener('click',e=>{if(e.target.closest('[data-f]'))menu.close()});
  for(const node of [...menuTools,status])node.addEventListener('click',()=>menu.close(),true);
  const layoutLabel=t('Layout','Διάταξη');
  const slot = id=>'<div class="st-choice" id="'+id+'"><span></span>'+icon('down')+'</div>';
  tools.innerHTML='<div class="st-title">'+
    '<div class="st-name"><h1 id="st-mode"></h1><span id="st-total"></span></div>'+
    '<div id="st-phase"></div><div id="st-views" role="group" aria-label="'+layoutLabel+'">'+
    button('st-grid',t('Collection','Συλλογή'),'grid')+button('st-list',t('List','Λίστα'),'list')+'</div></div>'+
    '<div id="st-find" hidden>'+icon('search')+button('st-hide',t('Clear search','Καθαρισμός αναζήτησης'),'close')+'</div>'+
    '<div class="st-bar">'+slot('st-sports')+slot('st-markets')+
    '<button type="button" id="st-min"><span></span>'+icon('down')+'</button>'+
    '<button type="button" id="st-price" aria-haspopup="dialog" aria-controls="st-drawer"><span></span>'+icon('down')+'</button>'+
    slot('st-orders')+'<div id="st-filter"></div></div>'+
    '<div class="st-applied" id="st-applied" hidden></div>';
  const marketCount=document.createElement('small');
  marketCount.setAttribute('aria-hidden','true');
  $('st-markets').firstElementChild.after(marketCount);
  put('st-phase',title);
  put('st-total',count);
  $('st-hide').before(searchLabel,search);
  put('st-filter',filterButton);
  filterButton.innerHTML=icon('filters')+'<span>'+t('Filters','Φίλτρα')+'</span><small></small>';
  filterButton.setAttribute('aria-label',t('Filters','Φίλτρα'));
  filterButton.setAttribute('aria-haspopup','dialog');
  filterButton.setAttribute('aria-controls',drawer.id);
  $('st-mode').innerHTML='<button type="button"><span></span>'+icon('down')+'</button>';
  tools.after(retries);
  put('st-modes',modes);
  put('st-scope',shifts);
  put('st-more-market',options);
  put('st-drop',quick);
  const presets=document.createElement('div');
  presets.id='st-presets';
  for(const n of [5,10,15,18,20]){
    const b=document.createElement('button');b.type='button';b.textContent=n+'%';
    b.onclick=()=>{
      const input=$('quick-drop');input.value=n;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    presets.append(b);
  }
  $('st-drop').append(presets);
  put('st-books',books);
  put('st-flags',timing,favorites,other);
  other.open=true;
  put('st-advanced',panel);
  // Place the original native selects in the toolbar or the open drawer.
  // Never clone them or rebuild the option list during a refresh.
  function dock(open){
    for(const [node,inside,outside] of [[sport,'st-sport','st-sports'],[go,'st-market','st-markets'],[order,'st-order','st-orders']]){
      put(open?inside:outside,node);
    }
  }
  dock(false);
  let pinsOnly=false;
  const layoutKey=()=>phone.matches?'sl-studio-phone':'sl-studio-pc';
  function layout(requested){
    let view=requested;
    try{if(requested)localStorage.setItem(layoutKey(),requested);else view=localStorage.getItem(layoutKey())}catch{}
    if(!['list','catalogue'].includes(view))view=phone.matches?'list':'catalogue';
    root.dataset.view=view;
    $('st-grid').setAttribute('aria-pressed',String(view==='catalogue'));
    $('st-list').setAttribute('aria-pressed',String(view==='list'));
  }
  $('st-grid').onclick=()=>layout('catalogue');
  $('st-list').onclick=()=>layout('list');
  phone.addEventListener('change',()=>{layout();sync()});
  compact.addEventListener('change',sync);
  function ensurePanel(){
    if(!worldOn()&&$('st-advanced').open&&panel.hidden){
      buildFilterPanel();panel.hidden=false;
    }
  }
  $('st-advanced').ontoggle=()=>{
    if($('st-advanced').open)ensurePanel();
    else panel.hidden=true;
  };
  const low=$('st-odds-from'),high=$('st-odds-to'),error=$('st-odds-error');
  const priceLabel=t('Odds','Αποδόσεις');
  const formatOdds=n=>n==null?'':n.toFixed(2);
  const rangeLabel=()=>F.cardOddsMin&&F.cardOddsMax?formatOdds(F.cardOddsMin)+'–'+formatOdds(F.cardOddsMax):
    F.cardOddsMin?'≥ '+formatOdds(F.cardOddsMin):F.cardOddsMax?'≤ '+formatOdds(F.cardOddsMax):'';
  let oddsProfile;
  function oddsError(message=''){
    error.hidden=!message;text(error,message);
    for(const input of [low,high])input.setAttribute('aria-invalid',String(!!message));
    $('st-done').disabled=!!message;
  }
  function loadRange(){
    oddsProfile=F;
    low.value=formatOdds(F.cardOddsMin);
    high.value=formatOdds(F.cardOddsMax);
    oddsError();
  }
  function parseOdds(input){
    const raw=input.value.trim().replace(',','.');
    if(!raw)return null;
    const n=Number(raw);
    return /^\d+(?:\.\d{0,2})?$/.test(raw)&&Number.isFinite(n)&&n>=1?n:NaN;
  }
  function applyRange(){
    const from=parseOdds(low),to=parseOdds(high);
    if(Number.isNaN(from)||Number.isNaN(to)){
      oddsError(t('Use odds of 1.00 or more, with up to two decimals.','Βάλε απόδοση από 1,00 με έως δύο δεκαδικά.'));
      return;
    }
    if(from&&to&&from>to){
      oddsError(t('Min cannot be higher than Max.','Το «Από» πρέπει να είναι μικρότερο ή ίσο με το «Έως».'));
      return;
    }
    oddsError();
    if(from===(F.cardOddsMin??null)&&to===(F.cardOddsMax??null))return;
    F.cardOddsMin=from;F.cardOddsMax=to;
    board.scrollTop=0;lastDropQuery='';
    if(transientMatch!=null)closeMatch();
    saveBoardPrefs();renderRows();renderDetail();
  }
  for(const input of [low,high]){
    input.addEventListener('input',applyRange);
    input.addEventListener('blur',()=>{
      const n=parseOdds(input);
      if(Number.isFinite(n))input.value=formatOdds(n);
    });
    input.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();if(input===low)high.focus();else if(error.hidden)drawer.close()}
    });
  }
  $('st-odds-preset').onclick=()=>{low.value='1.60';high.value='3.00';applyRange()};
  $('st-odds-any').onclick=()=>{low.value='';high.value='';applyRange()};
  function openFilters(where){
    dock(true);loadRange();sync();drawer.showModal();drawer.querySelector('.st-body').scrollTop=0;
    if(where==='odds'){
      $('st-odds').scrollIntoView({block:'center'});
      if(!phone.matches){low.focus({preventScroll:true});low.select()}
    }
    if(where==='threshold'){
      $('st-drop').scrollIntoView({block:'center'});
      // A software keyboard would hide the presets and the live result count.
      if(!phone.matches){$('quick-drop').focus({preventScroll:true});$('quick-drop').select()}
    }
  }
  filterButton.onclick=()=>openFilters();
  el('#st-mode button').onclick=()=>openFilters();
  $('st-min').onclick=()=>openFilters('threshold');
  $('st-price').onclick=()=>openFilters('odds');
  $('st-done').onclick=()=>drawer.close();
  drawer.addEventListener('close',()=>{
    if(drawer.open)return;
    $('st-advanced').open=false;panel.hidden=true;
    if(!$('dm-extras').hidden)$('dm-toggle').click();
    dock(false);sync();
  });
  const showSearch=on=>{
    $('st-find').hidden=!on;
    $('st-search').setAttribute('aria-expanded',String(on));
    if(on)search.focus();
  };
  $('st-search').onclick=()=>showSearch($('st-find').hidden||!!search.value);
  const clearSearch=()=>{
    if(search.value){search.value='';search.dispatchEvent(new Event('input',{bubbles:true}))}
    showSearch(false);$('st-search').focus();
  };
  $('st-hide').onclick=clearSearch;
  search.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();clearSearch()}});
  const togglePins=()=>{
    pinsOnly=!pinsOnly;closeMatch();board.scrollTop=0;
    renderRows();renderDetail();
  };
  $('st-pins').onclick=togglePins;
  $('rows').addEventListener('click',e=>{if(e.target.closest('.st-all-pins'))togglePins()});
  const emptyPins=()=>'<div class="empty"><strong>'+t('No pinned matches match these filters.','Δεν υπάρχουν καρφιτσωμένοι αγώνες με αυτά τα φίλτρα.')+'</strong><p><button class="fbtn st-all-pins">'+t('Show all matches','Όλοι οι αγώνες')+'</button></p></div>';
  function showChoice(id,node){
    const value=node.selectedOptions[0]?.textContent||'';
    const short=node===sport?value.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u,''):value;
    if(node!==go){text($(id).firstElementChild,short);return}
    // Clip only the name. Keep the fixture count (including a partial count)
    // readable even if the native option has a long translated label.
    const suffix=value.match(/ (\((?:≥?\d+|…)\))$/u)?.[1]||'';
    const name=suffix?value.slice(0,-suffix.length-1):value;
    text(marketCount,suffix);
    text($(id).firstElementChild,phone.matches&&!go.value&&suffix?t('All','Όλες'):name);
    $(id).title=value;
  }
  function tags(){
    const items=[];
    if(phone.matches&&cardOddsActive())items.push(priceLabel+' '+rangeLabel());
    if(pinsOnly)items.push(t('Pinned','Καρφιτσωμένα'));
    if(nextHourActive())items.push(t('Next hour','Επόμενη ώρα'));
    if(F.lowerLeagues)items.push(t('Lower leagues','Μικρές λίγκες'));
    if($('sudden-only').checked)items.push(t('Sudden only','Απότομες'));
    if(minimumDropBooks()!==1)items.push(books.selectedOptions[0].textContent);
    if(moveMode==='drops'&&includeLineOnly&&!cardOddsActive())items.push(t('Line shifts','Αλλαγές γραμμής'));
    if(moveMode==='drops'&&!worldOn())items.push(t('My filters','Τα φίλτρα μου'));
    if(!worldOn()&&favoritesOnly)items.push(t('Favourites','Αγαπημένες'));
    if(!worldOn()&&includeQuiet&&!requireBooks()&&filter!=='signals'&&!dropMarketFilter.active()&&!cardOddsActive())items.push(t('Monitoring','Παρακολούθηση'));
    if(moveMode!=='drops'&&confirmedOnly)items.push(t('2+ bookmakers','2+ εταιρείες'));
    if(!worldOn()&&(Array.isArray(F.books)||F.excludedBooks?.length))items.push(t('Selected books','Επιλογή εταιρειών'));
    if(!worldOn()&&(F.oddsMin!==FDEF.oddsMin||F.oddsMax))items.push(t('Before drop','Πριν την πτώση')+' '+F.oddsMin+'–'+(F.oddsMax||'∞'));
    if(!worldOn()&&(F.markets.length!==FDEF.markets.length||!otherMarketsOn()))items.push(t('Selected markets','Επιλογή αγορών'));
    if(!worldOn()&&(F.lineMin||F.lineMax||F.basketLineMax||F.lineTypes.length!==3))items.push(t('Handicap','Χάντικαπ'));
    if(!worldOn()&&!nextHourActive()&&(F.hoursMin||F.hoursMax!==FDEF.hoursMax))items.push(F.hoursMin+'–'+F.hoursMax+'h');
    const c=dropMarketFilter.criteria();
    if(c.period&&c.quick!=='1X2'||c.selection||c.line!=null)items.push($('dm-toggle').textContent);
    if(compact.matches&&order.value==='largest'&&!order.hidden)items.push(order.selectedOptions[0].textContent);
    return items;
  }
  function sync(){
    const drops=moveMode==='drops',global=worldOn();
    if(oddsProfile!==F||!drops)loadRange();
    const priced=cardOddsActive();
    $('st-price').hidden=$('st-odds').hidden=!drops;
    text(el('#st-price span'),priceLabel+(priced?' '+rangeLabel():''));
    $('st-price').classList.toggle('st-active',priced);
    $('st-odds-preset').setAttribute('aria-pressed',String(F.cardOddsMin===1.6&&F.cardOddsMax===3));
    $('st-odds-any').setAttribute('aria-pressed',String(!priced));
    // Keep saved opt-ins, but hide unpriced alternatives during a range search.
    $('includeLines').hidden=priced;
    $('quiet-label').hidden=priced||filter==='signals';
    const activeTab=tabs.querySelector('[aria-pressed=true]');
    text(section,(activeTab?.querySelector('.tab-small')||activeTab||title).textContent);
    section.title=title.textContent;
    text(el('#st-mode span'),modeNamesUI[moveMode]);
    text($('st-done'),t('Show','Προβολή')+' · '+count.textContent);
    $('st-pins').setAttribute('aria-pressed',String(pinsOnly));
    $('st-market').hidden=$('st-markets').hidden=$('st-more-market').hidden=options.hidden;
    $('st-min').hidden=$('st-drop').hidden=$('st-sort').hidden=$('st-orders').hidden=!drops;
    text(el('#st-min span'),(F.dropBasis==='total'?t('Total','Σύνολο'):t('Signal','Σήμα'))+' ≥ '+F.minDrop+'%');
    $('st-min').title=$('drop-basis').title;
    drawer.classList.toggle('global-on',global);
    $('st-advanced').hidden=global;
    if(global)$('st-advanced').open=false;
    $('st-hint').hidden=!drops;
    text($('st-hint'),global?
      t('All leagues, last 24h. Choose My filters for bookmakers, pre-drop odds and favourite leagues.','Όλες οι λίγκες του 24ώρου. Επίλεξε «Τα φίλτρα μου» για εταιρείες, αποδόσεις πριν την πτώση και αγαπημένες διοργανώσεις.'):
      t('Personal settings are saved for this sport on this device.','Οι ρυθμίσεις αποθηκεύονται για αυτό το άθλημα στη συσκευή σου.'));
    for(const b of presets.children)b.setAttribute('aria-pressed',String(parseFloat(b.textContent)===F.minDrop));
    showChoice('st-sports',sport);showChoice('st-markets',go);showChoice('st-orders',order);
    const list=tags();
    const active=$('st-applied');
    active.hidden=!list.length;
    const label=list.join(' · ');
    if(active.textContent!==label){
      const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>openFilters(phone.matches&&cardOddsActive()?'odds':undefined);
      active.replaceChildren(b);
    }
    text(filterButton.querySelector('small'),list.length?String(list.length):'');
  }
  $('st-clear').onclick=()=>{
    // Clear the current sport's visible constraints without deleting other
    // sports, personal lists, pins, or a hidden custom bookmaker selection.
    pinsOnly=false;searchText='';showSearch(false);
    if(worldOn())F={...F,minDrop:FDEF.minDrop,dropMarket:null,dropBasis:'total',lowerLeagues:false,cardOddsMin:null,cardOddsMax:null};
    else{
      F={...FDEF};favoritesOnly=false;confirmedOnly=false;includeQuiet=filter==='all';
      imminent=false;
    }
    includeLineOnly=false;
    setDropBooks(1);
    sportTabs[filter]={...sportTabs[filter],[worldOn()?'nextHourWorld':'nextHour']:false};
    if($('sudden-only').checked)$('sudden-only').click();
    if(order.value!=='recent'){order.value='recent';order.dispatchEvent(new Event('change'))}
    if(!$('dm-extras').hidden)$('dm-toggle').click();
    panel.hidden=true;$('st-advanced').open=false;
    board.scrollTop=0;applyBoardPrefs();
  };
  drawer.addEventListener('change',()=>{board.scrollTop=0});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&document.body.classList.contains('match-open'))$('back-board')?.click();
  });
  const detail=el('.detail');
  let detailWasOpen=document.body.classList.contains('match-open');
  new MutationObserver(()=>{
    const open=document.body.classList.contains('match-open');
    if(open===detailWasOpen)return;
    detailWasOpen=open;
    if(open){detail.scrollTop=0;$('back-board')?.focus({preventScroll:true})}
    else if(!document.querySelector('dialog[open]'))el('#rows .mcard.sel')?.focus({preventScroll:true});
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
  globalThis.studioBoard={sync,pinsOnly:()=>pinsOnly,emptyPins};
  root.classList.add('studio');layout();sync();
  if(searchText)$('st-find').hidden=false;
})();
