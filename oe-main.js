(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (sel, root = document) => root.querySelector(sel);
  const t = (gr, en) => window.slEnglish ? en : gr;
  const get = key => { try { return localStorage.getItem('oe-'+key) } catch { return null } };
  const put = (key,value) => { try { localStorage.setItem('oe-'+key,value) } catch {} };
  const icon = path => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
  const links = [
    ['prematch','Pre-match','pre'],['live','Live','live'],['scores','Live Scores'],
    ['signals',t('Σήματα','Signals'),'signals'],['matches',t('Αγώνες','Matches'),'all'],
    ['leagues',t('Διοργανώσεις','Leagues')],['prices',t('Τιμές','Prices')],
    ['suspensions',t('Κλειστές αγορές','Suspensions')],['history',t('Ιστορικό','History'),'history'],
    ['analytics',t('Αναλύσεις','Analytics')]
  ];
  const head = el('.app > header'), base = $('dropScreen'), tools = el('.board-tools',base);
  const status = el('.stats',head);
  const hero = document.createElement('section');
  hero.id = 'oe-hero';
  hero.innerHTML = '<div class="oe-wide"><div class="oe-lettering"><h1 id="oe-heading"></h1><div id="oe-counts"></div></div><button id="oe-hide" type="button">'+icon('m5 13 7-6 7 6M5 19l7-6 7 6')+'</button></div>';
  head.after(hero);
  $('oe-counts').append($('board-count'));
  const searchLabel = t('Αναζήτηση','Search');
  const menuLabel = t('Μενού','Menu');
  const picksLabel = t('Οι επιλογές μου','My picks');
  const ui = document.createElement('div');
  ui.id = 'oe-shell';
  ui.innerHTML =
    '<div class="oe-strip"><div class="oe-wide"><div id="oe-date"></div><div id="oe-pulse"></div><div id="oe-controls"><span class="oe-city">'+t('Αθήνα','Athens')+'　·</span></div></div></div>'+
    '<div class="oe-brand oe-wide">'+
      '<div class="oe-left"><button id="oe-menu" aria-label="'+menuLabel+'" aria-expanded="false" aria-controls="oe-nav">'+icon('M3 5h18M3 12h18M3 19h18')+'</button>'+
      '<button id="oe-find" aria-label="'+searchLabel+'">'+icon('M16.5 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 7 7')+'<span>'+searchLabel+'</span></button></div>'+
      '<a class="oe-logo" href="#prematch" aria-label="OddsEdit — We edit the odds."><div class="oe-type-depth"><div class="oe-mark">ODDS<span>EDIT</span></div><em lang="en">We edit the odds.</em></div></a>'+
      '<div class="oe-right"><a id="oe-picks" href="#analytics/leagues" aria-label="'+picksLabel+'">'+icon('M12 21 3 12C-3 5 7-1 12 6 17-1 27 5 21 12Z')+'<span>'+picksLabel+'</span></a></div>'+
    '</div><nav id="oe-nav" aria-label="'+menuLabel+'">'+
      links.map(([route,name])=>'<a href="#'+route+'">'+name+'</a>').join('')+'</nav>';
  head.id = 'oe-head';
  head.append(ui);
  $('oe-pulse').append($('src'),status);
  $('oe-controls').append($('clk'),$('theme'),$('slLanguage'));
  el('.oe-left',ui).append($('snd'));
  if ($('viewPinned')) el('.oe-right',ui).prepend($('viewPinned'));
  for (const id of ['viewPinned','src']) $(id)?.removeAttribute('aria-haspopup');
  for (const old of head.children) if (old!==ui) old.hidden=true;
  const today = new Intl.DateTimeFormat(slLocale,{timeZone:'Europe/Athens',weekday:'long',day:'numeric',month:'long'});
  function showDay(){ $('oe-date').textContent=today.format(new Date()) }
  showDay();
  setInterval(showDay,60000);
  function paintTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const title = dark ? t('Λευκό','Light') : t('Μαύρο','Black');
    $('theme').setAttribute('aria-label',title);
    $('theme').innerHTML = (dark ? icon('M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4') : icon('M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z'))+'<span>'+title+'</span>';
  }
  function paintSound(){
    $('snd').innerHTML=icon('M3 9h4l5-4v14l-5-4H3Z'+($('snd').getAttribute('aria-pressed')==='true'?'M15 8q4 4 0 8M18 5q7 7 0 14':'M16 10l5 5m0-5-5 5'));
  }
  paintTheme(); paintSound();
  $('theme').addEventListener('click',paintTheme);
  $('snd').addEventListener('click',paintSound);
  base.prepend(tools);
  // Keep the Top control discoverable even before the private history is available.
  const topFilter=$('sl-top-filter'),topLink=document.createElement('button');
  topLink.id='oe-top-open';topLink.type='button';
  topFilter.after(topLink);
  const leaders=document.createElement('button');
  leaders.id='oe-leaders';leaders.type='button';leaders.textContent='Top 5 ↗';
  $('oe-counts').append(leaders);
  function openLeaders(){
    const sport=typeof sportFilter==='string'&&sportFilter?sportFilter:'futbol';
    window.openTopStats({sport,by:'league',min:1});
  }
  topLink.onclick=leaders.onclick=openLeaders;
  const states={
    locked:t('Ξεκλείδωμα','Unlock'),loading:t('Φόρτωση…','Loading…'),
    disabled:t('Ρυθμίσεις','Settings'),retry:t('Νέα προσπάθεια','Retry'),
    delayed:t('Αναμονή','Waiting')
  };
  const topNote=document.createElement('p');
  topNote.id='oe-top-note';topNote.hidden=true;tools.after(topNote);
  function topStatus(){
    const state=topFilter.dataset.topState||'locked';
    const min=window.prematchBoard.getSettings().min;
    const hint=t('Κέρδος και τουλάχιστον '+min+' αποτελέσματα πριν από το σήμα, σε έως 90 ημέρες.',
      'Positive net units and at least '+min+' results before the signal, over up to 90 days.');
    topLink.hidden=!states[state];
    leaders.hidden=state==='inactive';
    if(states[state]){
      const label='Top · '+states[state];
      if(topLink.textContent!==label)topLink.textContent=label;
      topLink.title=state==='delayed'?t('Αναμονή ενημέρωσης αγώνων','Waiting for board update'):label;
    }
    topFilter.title=hint;leaders.title=t('Πεντάδα ανά άθλημα. Σήματα καρτών · ','Leaders by sport. Card badges · ')+hint;
    const empty=state==='ready'&&topFilter.value&&!el('.mcard',$('rows'))&&el('.empty',$('rows'));
    topNote.hidden=!empty;
    if(empty)topNote.textContent=t('Δεν βρέθηκε αντίστοιχο Top. ','No matching Top badge. ')+hint;
  }
  window.prematchBoard.sync();topStatus();
  new MutationObserver(topStatus).observe(topFilter,{attributes:true,attributeFilter:['data-top-state']});
  new MutationObserver(topStatus).observe($('rows'),{childList:true});
  topFilter.addEventListener('change',topStatus);
  const layout=document.createElement('div');
  layout.className='oe-layout';
  for (const [mode,title,path] of [
    ['list',t('Λίστα με ανάλυση','List and details'),'M3 4h18v16H3ZM11 4v16M3 10h8m-8 5h8'],
    ['grid',t('Πλέγμα αγώνων','Match grid'),'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z']
  ]) {
    const button=document.createElement('button');
    button.type='button';button.title=title;button.setAttribute('aria-label',title);
    button.innerHTML=icon(path);button.dataset.layout=mode;
    button.onclick=()=>{setLayout(mode);put('layout',mode)};
    layout.append(button);
  }
  el('.move-stack',tools).append(layout);
  function setLayout(mode) {
    document.body.classList.toggle('oe-grid',mode==='grid');
    for (const control of layout.children) control.setAttribute('aria-pressed',String(control.dataset.layout===mode));
  }
  function collapse(value){
    const button=$('oe-hide');
    hero.classList.toggle('compact',value);
    button.title=value ? t('Εμφάνιση εικόνας','Show banner') : t('Σύμπτυξη εικόνας','Collapse banner');
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-expanded',String(!value));
  }
  collapse(get('banner')==='small');
  $('oe-hide').onclick=()=>{
    collapse(!hero.classList.contains('compact'));
    put('banner',hero.classList.contains('compact')?'small':'large');
  };
  const mobile=matchMedia('(max-width:860px)');
  const single=()=>mobile.matches||document.body.classList.contains('oe-grid');
  function menu(open) {
    head.classList.toggle('expanded',open);
    $('oe-menu').setAttribute('aria-expanded',String(open));
  }
  $('oe-menu').onclick=()=>menu(!head.classList.contains('expanded'));
  head.addEventListener('keydown',e=>{if(e.key==='Escape'){menu(false);$('oe-menu').focus()}});
  const tab=()=>links.find(row=>row[2]===el('#tabs [data-f].on')?.dataset.f && !!row[2]) || links[0];
  const route=()=>location.hash.slice(1).split('/')[0];
  function sync(){
    const sub = el('dialog.oe-page[open]')?.dataset.route || (!$('pauses').hidden?'suspensions':'');
    document.body.classList.toggle('oe-subpage',!!sub);
    const current=tab();
    for(const a of $('oe-nav').children){
      if(a.hash==='#'+(sub||current[0]))a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
    $('oe-heading').textContent=current[1];
    if(sub && $('cf-dialog')?.open)$('cf-dialog').close();
  }
  let pendingSearch=false, pendingPicks=false;
  function showPage() {
    const key=route(), target=links.find(row=>row[0]===key);
    if(target?.[2])el('#tabs [data-f="'+target[2]+'"]').click();
    if(key==='pinned'&&!$('pinnedBoard')?.open)$('viewPinned')?.click();
    if(key==='feeds'&&!$('feedInfo').open)$('src').click();
    sync();
    if(pendingSearch){
      pendingSearch=false;
      $('match-search').focus({preventScroll:true});
      $('match-search').scrollIntoView({block:'center'});
    }
    if(pendingPicks) {
      pendingPicks=false;
      const origin=$('statsOrigin');
      origin.value='mine'; origin.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  $('oe-find').onclick=()=>{
    menu(false);pendingSearch=true;
    if(document.body.classList.contains('oe-subpage') || (single()&&document.body.classList.contains('match-open')))location.hash=tab()[0];
    else showPage();
  };
  ui.addEventListener('click',event=>{
    if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    const a=event.target.closest('a');
    if(!a)return;
    menu(false);
    pendingPicks=a.id==='oe-picks';
    if(location.hash===a.hash){
      event.preventDefault();
      window.dispatchEvent(new Event('hashchange'));
    }
  });
  const previousURL=()=>location.pathname+location.search+(tab()[0]==='prematch'?'':'#'+tab()[0]);
  for(const id of ['src','viewPinned']) $(id)?.addEventListener('click',()=>{
    menu(false);
    if(!$('pauses').hidden)$('pClose').click();
  },true);
  window.addEventListener('oe-view',sync);
  window.addEventListener('hashchange',showPage);
  new MutationObserver(sync).observe($('tabs'),{subtree:true,attributes:true,attributeFilter:['class']});
  new MutationObserver(sync).observe($('pauses'),{attributes:true,attributeFilter:['hidden']});
  let restoreY=0, wasOpen=false;
  document.addEventListener('click',e=>{
    if(e.target.closest('#rows .mcard')&&!document.body.classList.contains('match-open'))restoreY=window.scrollY;
  },true);
  new MutationObserver(()=>{
    const opened=document.body.classList.contains('match-open');
    if(wasOpen!==opened && single() && !document.body.classList.contains('oe-subpage')){
      if(opened)window.scrollTo(0,0);
      else if(!location.hash) {
        history.replaceState(history.state,'',previousURL());
        window.scrollTo(0,restoreY);
      }
    }
    wasOpen=opened;
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
  setLayout(get('layout')==='grid'?'grid':'list');
  showPage();
  // The shortcut only exists when this market has recorded prices.
  const pad=$('dpad');
  function chartShortcut(){
    const chart=el('#desk-history .oe-depth-modes button:last-child',pad);
    const heading=el('.dhead .dlg',pad);
    const current=$('oe-chart-link');
    if(!chart || !heading || chart.disabled){current?.remove();return}
    if(current)return;
    const link=document.createElement('button');
    link.type='button';link.id='oe-chart-link';link.textContent='3D ↘';
    link.title=t('Ιστορικό αποδόσεων σε 3D','3D odds history');
    link.setAttribute('aria-label',link.title);
    link.onclick=()=>{
      const button=el('#desk-history .oe-depth-modes button:last-child',pad);
      if(!button)return;
      button.click();
      button.focus({preventScroll:true});
      $('desk-history').scrollIntoView({block:'center'});
    };
    heading.append(link);
  }
  new MutationObserver(chartShortcut).observe(pad,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  chartShortcut();
  // Only type and foreground planes move. Leave the pitch and market data still.
  const allowed=matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)');
  for (const [zone,face,size] of [[el('.oe-logo'),el('.oe-type-depth'),14],[hero,el('.oe-lettering'),9]]) {
    let frame=0;
    zone.addEventListener('pointermove',ev=>{
      if(!allowed.matches||ev.pointerType==='touch'||frame)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        const r=zone.getBoundingClientRect();
        const x=(ev.clientX-r.left)/r.width-.5, y=(ev.clientY-r.top)/r.height-.5;
        face.style.transform='rotateY('+(x*size)+'deg) rotateX('+(-y*size)+'deg)';
      });
    });
    function reset(){cancelAnimationFrame(frame);frame=0;face.style.transform=''}
    zone.addEventListener('pointerleave',reset);
    zone.addEventListener('pointercancel',reset);
    allowed.addEventListener?.('change',reset);
  }
})();
