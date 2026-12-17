// Current market snapshots, including first prices. Grouping is for display
// only. A quote request always uses the source's exact provider identity.
(()=>{
 'use strict';
 const nonempty=v=>typeof v==='string'&&!!v.trim();
 function active(row,now=Date.now()){
  const start=Date.parse(row.starts_at),seen=Date.parse(row.seen_at),until=Date.parse(row.expires_at);
  return [row.feed,row.scope,row.provider_id,row.sport,row.home,row.away].every(nonempty)&&
   (row.stage==='live'||row.stage==='pre'&&start>now)&&until>now&&until>seen&&seen<=now+15000&&
   Array.isArray(row.books)&&row.books.some(nonempty);
 }
 function fixture(r,book,now=Date.now()){
  if(!active(r,now)||book&&!r.books.includes(book))return null;
  const {feed,scope,provider_id,sport,league,home,away,starts_at,stage}=r;
  return {wideOnly:true,wideFixture:{feed,scope,provider_id},sport,league,home,away,
    start_ts:starts_at,status:stage,fromDirectory:true,initialBook:book||''};
 }
 function same(row,item){
  return row.feed===item.wideFixture.feed&&row.scope===item.wideFixture.scope&&
   row.provider_id===item.wideFixture.provider_id&&row.sport===item.sport&&
   row.home===item.home&&row.away===item.away&&row.stage===item.status&&
   row.league===item.league&&row.starts_at===item.start_ts;
 }
 function leagueName(r){
  const fold=s=>s.trim().replace(/[_\s]+/g,' ').toLowerCase();
  return nonempty(r.league)&&fold(r.league)!==fold(r.sport)?r.league.trim():'';
 }
 function gameKey(row){
  // Identical instants may use different UTC offsets. Keep sub-millisecond
  // digits and never coalesce live games without a known kickoff.
  const instant=Date.parse(row.starts_at);
  const fraction=String(row.starts_at).match(/\.(\d+)/)?.[1]||'';
  const kickoff=Number.isFinite(instant)?[instant,fraction.slice(3).replace(/0+$/,'')]:
   [row.feed,row.scope,row.provider_id];
  return JSON.stringify([row.sport,row.stage,kickoff,row.home,row.away]);
 }
 function group(rows,now=Date.now()){
  const index=new Map();
  for(let row of rows){
   if(!active(row,now))continue;
   if(row.bookTimes){
    const books=row.books.filter(b=>row.bookTimes[b]+ttl(row.feed,row.stage)>now);
    if(!books.length)continue;
    row={...row,books,expires_at:new Date(Math.min(...books.map(b=>row.bookTimes[b]))+ttl(row.feed,row.stage)).toISOString()};
   }
   const key=gameKey(row);
   let g=index.get(key);
   if(!g){
    g={key,sport:row.sport,stage:row.stage,start:row.starts_at,home:row.home,away:row.away,
     sources:[],leagues:new Set(),books:new Set()};
    index.set(key,g);
   }
   const name=leagueName(row);
   if(name)g.leagues.add(name);
   g.sources.push(row);
   for(const book of row.books)if(nonempty(book))g.books.add(book);
  }
  return [...index.values()];
 }
 // world_fixtures also covers primary prices outside the expanded markets,
 // especially hourly OddsLink offers and the additional PropLine competitions.
 function ttl(feed,stage){
  return 60000*({PropLine:60,OddsLink:75,OddFeeds:90,MoviOdds:22,'5Dollar':60}[feed]??(stage==='pre'?15:6));
 }
 function supplementary(events,wide,feedOf,now=Date.now()){
  const byGame=new Map(group(wide,now).map(g=>[g.key,g.books]));
  const extra=[];
  for(const e of events){
   if(!Number.isSafeInteger(e.id)||e.id<=0)continue;
   const base={event:e.id,sport:e.sport,league:e.league,home:e.home,away:e.away,stage:e.status,
    starts_at:e.start_ts,scope:'board',provider_id:String(e.id)};
   const have=byGame.get(gameKey(base)),byFeed=new Map();
   for(const [code,stamp] of Object.entries(e.books||{})){
    if(have?.has(code)||!nonempty(code))continue;
    const feed=feedOf(code),at=Date.parse(stamp);
    if(!(at<=now+5000&&at+ttl(feed,e.status)>now))continue;
    if(!byFeed.has(feed))byFeed.set(feed,[]);
    byFeed.get(feed).push([code,at]);
   }
   for(const [feed,items] of byFeed){
    const t=items.map(x=>x[1]),last=Math.max(...t);
    const row={...base,feed,source_key:'board/'+e.id+'/'+feed,books:items.map(x=>x[0]),bookTimes:Object.fromEntries(items),
     seen_at:new Date(last).toISOString(),expires_at:new Date(last+ttl(feed,e.status)).toISOString()};
    if(active(row,now))extra.push(row);
   }
  }
  return extra;
 }
 function matching(e,r){
  return e?.id===r.event&&e.home===r.home&&e.away===r.away&&e.league===r.league&&e.sport===r.sport&&
    e.status===r.stage&&e.start_ts===r.starts_at;
 }
 const observedAt=p=>p.book?.startsWith('OF_')?p.seen_at:p.source_at||p.seen_at;
 function present(p,r,code,now=Date.now()){
  const at=Date.parse(observedAt(p)),age=now-at;
  return p.event_id===r.event&&p.stage===r.stage&&r.books.includes(p.book)&&(!code||p.book===code)&&
   p.odds>1&&Number.isFinite(+p.odds)&&age>=-5000&&age<ttl(r.feed,r.stage)&&
   (r.feed!=='OddsLink'||(Date.parse(p.expires_at)>now&&Date.parse(p.seen_at)>now-ttl(r.feed,r.stage)));
 }
 async function collect(read,signal){
  const found=[];let before=null;
  for(;;){
   const {data,error}=await read(before,signal);
   if(signal.aborted)throw new Error('aborted');
   if(error||!Array.isArray(data)||data.length>500)throw new Error('page');
   for(const row of data){
    const key=row?.source_key;
    if(typeof key!=='string'||!/^[1-9]\d{0,18}$/.test(key)||before&&BigInt(key)>=BigInt(before))throw new Error('cursor');
    before=key;
    if(active(row))found.push(row);
   }
   if(data.length<500)return found;
  }
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={active,fixture,same,collect,group,leagueName,supplementary,matching,present};return}
 if(!window.marketDirectory?.openPrices)return;
 const t=(el,en)=>slEnglish?en:el;
 const amount=(n,singular,many)=>n+' '+(n===1?singular:many);
 const companies=n=>amount(n,t('εταιρεία','bookmaker'),t('εταιρείες','bookmakers'));
 const count=books=>new Set(Array.from(books,b=>typeof bookmakerIdentity==='function'?bookmakerIdentity(b):b)).size;
 function node(parent,tag,text='',cls=''){
  const e=document.createElement(tag);e.className=cls;e.textContent=text;parent.append(e);return e;
 }
 function button(parent,text,action){
  const e=node(parent,'button',text);e.type='button';e.onclick=action;return e;
 }
 function bookLabel(code){
  const name=bookName(code);
  if(name===code&&code.endsWith('_5D'))return code.slice(0,-3).replaceAll('_',' ')+' · 5Dollar';
  return name;
 }
 async function boardPrices(row,code){
  const dialog=node(document.body,'dialog');dialog.id='fd-prices';
  const header=node(dialog,'div','','fd-head');
  node(header,'h2',row.home+' — '+row.away);
  dialog.setAttribute('aria-label',row.home+' — '+row.away);
  button(header,'×',()=>dialog.close()).setAttribute('aria-label',t('Κλείσιμο','Close'));
  const info=node(dialog,'small',t('Φόρτωση…','Loading…'));
  const panel=node(dialog,'div','','fd-quotes');
  const controller=new AbortController(),signal=controller.signal;
  const timer=setTimeout(()=>controller.abort(),15000);
  dialog.onclose=()=>{controller.abort();dialog.remove()};
  dialog.showModal();
  try{
   const [event,quotes]=await Promise.all([
    sb.from('events').select('id,home,away,league,sport,start_ts,status,ext_key').eq('id',row.event).abortSignal(signal).maybeSingle(),
    row.feed==='OddsLink'?sb.rpc('oddslink_compare',{p_events:[row.event]}).abortSignal(signal)
     :boardPages(signal,()=>sb.from('latest').select('event_id,book,period,mtype,selection,line,odds,seen_at,source_at,stage')
        .eq('event_id',row.event).eq('stage',row.stage).order('book').order('period').order('mtype').order('selection').order('line')).then(data=>({data}))
   ]);
   if(!dialog.open)return;
   if(event.error||quotes.error||!Array.isArray(quotes.data))throw Error();
   const e=event.data;
   const valid=matching(e,row)&&active(row)?quotes.data.filter(p=>present(p,row,code)):[];
   if(!valid.length){info.textContent=t('Οι τιμές έληξαν ή άλλαξε ο αγώνας. Ανανέωσε τη λίστα.','Offers expired or the match changed. Refresh the list.');return}
   info.textContent=row.feed+' · '+t('Τελευταίες καταγραφές · Ώρα Ελλάδας','Last observations · Athens time');
   for(const b of [...new Set(valid.map(p=>p.book))].sort()){
    node(panel,'strong',bookLabel(b));
    for(const p of valid.filter(x=>x.book===b)){
     const div=node(panel,'div');
     const line=selectionLine(p.book,p.mtype,p.selection,p.line,e.ext_key);
     node(div,'span',marketText({...p,line},e));
     node(div,'b',Number(p.odds).toFixed(2));
     node(div,'small',athens.clock(observedAt(p)));
    }
   }
  }catch{if(dialog.open)info.textContent=t('Δεν φορτώθηκαν οι τιμές. Δοκίμασε ξανά.','Could not load prices. Try again.')}
  finally{clearTimeout(timer)}
 }
 let current=null;
 function open(){
  if(current?.open)return;
  const prior=location.hash==='#prices'?'':location.hash;
  if(location.hash!=='#prices')history.replaceState(history.state,'','#prices');
  const dialog=current=node(document.body,'dialog');
  dialog.id='fresh-offers';dialog.setAttribute('aria-labelledby','fd-title');
  const top=node(dialog,'div','','fd-head');
  node(top,'h2',t('Τρέχουσες τιμές','Current prices')).id='fd-title';
  const refresh=button(top,'↻',load);refresh.setAttribute('aria-label',t('Ανανέωση','Refresh'));
  button(top,'×',()=>dialog.close()).setAttribute('aria-label',t('Κλείσιμο','Close'));
  node(dialog,'small',t('Αγώνες με τιμές, ακόμη και χωρίς πτώση. Πάτησε έναν αγώνα για πηγές, εταιρείες και αγορές.',
   'Matches with prices, including those with no drop. Select a match for sources, bookmakers and markets.'));
  const filters=node(dialog,'div','','fd-filters');
  const controls={},labels={sport:t('Άθλημα','Sport'),stage:t('Φάση','Stage'),
   league:t('Λίγκα','League'),book:t('Εταιρεία','Bookmaker')};
  function title(key,value){
   if(key==='stage')return value==='live'?'Live':'Pre-match';
   if(key==='sport')return sportOptionLabel(value);
   if(key==='book')return bookLabel(value);
   return value;
  }
  for(const [key,text] of Object.entries(labels)){
   const select=controls[key]=node(filters,'select');
   select.dataset.key=key;select.setAttribute('aria-label',text);
   select.add(new Option(text,''));
   select.onchange=()=>{
    if(key==='sport'||key==='stage')controls.league.value='';
    if(key!=='book')controls.book.value='';
    update();
   };
  }
  const input=node(filters,'input');input.type='search';
  input.placeholder=t('Ομάδα, παίκτης ή διοργάνωση','Team, player or league');
  input.setAttribute('aria-label',input.placeholder);
  const summary=node(dialog,'output');
  const coverage=node(dialog,'small','','fd-error');
  const list=node(dialog,'div','','fd-list');
  const alpha=new Intl.Collator(slLocale,{numeric:true});
  let rows=[],games=[],limit=50,request,timer;
  const valueSet=(g,key)=>key==='book'?g.books:key==='league'?g.leagues:new Set([g[key]]);
  function update(reset=true){
   let scope=group(rows);
   for(const [key,s] of Object.entries(controls)){
    const selected=s.value,options=new Set();
    for(const g of scope)for(const v of valueSet(g,key))options.add(v);
    const values=[...options].map(k=>[k,title(key,k)]).sort((a,b)=>alpha.compare(a[1],b[1]));
    s.replaceChildren(new Option(labels[key],''));
    for(const [k,name] of values)s.add(new Option(name,k));
    if(selected&&!options.has(selected))s.add(new Option(title(key,selected),selected));
    s.value=selected;
    if(selected)scope=scope.filter(g=>valueSet(g,key).has(selected));
   }
   games=scope;
   draw(reset);
   clearTimeout(timer);
   const now=Date.now();
   let expires=Infinity;
   for(const row of rows){
    if(!active(row,now))continue;
    expires=Math.min(expires,Date.parse(row.expires_at),row.stage==='pre'?Date.parse(row.starts_at):Infinity);
    if(row.bookTimes)for(const stamp of Object.values(row.bookTimes)){
     const boundary=stamp+ttl(row.feed,row.stage);
     if(boundary>now)expires=Math.min(expires,boundary);
    }
   }
   if(Number.isFinite(expires))timer=setTimeout(()=>update(false),Math.max(750,expires-now+1));
  }
  function sources(host,g,choice){
   const selected=controls.book.value;
   const visible=g.sources.filter(r=>!selected||r.books.includes(selected));
   const feed=node(host,'select');feed.className='fd-feed';
   feed.setAttribute('aria-label',t('Πηγή','Source'));
   const book=node(host,'select');book.className='fd-book';
   book.setAttribute('aria-label',labels.book);
   for(const r of visible){
    let label=r.feed;
    if(visible.some(x=>x!==r&&x.feed===r.feed))label+=' · '+r.scope;
    if(visible.some(x=>x!==r&&x.feed===r.feed&&x.scope===r.scope))label+=' · '+r.provider_id;
    feed.add(new Option(label,r.source_key));
   }
   if(choice&&visible.some(r=>r.source_key===choice.source))feed.value=choice.source;
   const read=()=>visible.find(r=>r.source_key===feed.value);
   const go=button(host,t('Αγορές ↗','Markets ↗'),()=>{
    const row=read(),request=row&&fixture(row,book.value);
    if(request&&row.event)boardPrices(row,book.value);
    else if(request)window.marketDirectory.openPrices(request);
    else update(false);
   });
   go.setAttribute('aria-haspopup','dialog');
   const note=node(host,'small');
   const books=()=>{
    const row=read();
    if(!row)return;
    const codes=row.books.filter(nonempty).sort((a,b)=>alpha.compare(bookLabel(a),bookLabel(b)));
    book.replaceChildren(new Option(t('Όλες','All books')+' ('+count(codes)+')',''));
    for(const code of codes)book.add(new Option(bookLabel(code).split(' · ')[0],code));
    book.value=choice&&choice.source===feed.value&&codes.includes(choice.code)?choice.code:selected;
    note.textContent=[leagueName(row),companies(count(codes)),t('Καταγραφή','Seen')+' '+athens.clock(row.seen_at)].filter(Boolean).join(' · ');
   };
   feed.onchange=()=>{choice=null;books()};
   books();
  }
  function draw(reset=true){
   const pos=reset?0:list.scrollTop;
   if(reset)limit=50;
   const now=Date.now(),text=input.value.trim(),selected=controls.book.value;
   const filtered=text?games.filter(g=>leagueScope.search({home:g.home,away:g.away,league:[...g.leagues].join(' ')},text)):games;
   const leagues=new Set(),books=new Set(),expanded=new Map();
   for(const g of filtered){
    for(const l of g.leagues)leagues.add(JSON.stringify([g.sport,l]));
    for(const b of g.books)if(!selected||selected===b)books.add(b);
   }
   if(!reset)for(const d of list.querySelectorAll('details[open]')){
    expanded.set(d.dataset.game,{source:d.querySelector('.fd-feed')?.value,code:d.querySelector('.fd-book')?.value});
   }
   summary.textContent=[amount(filtered.length,t('αγώνας','match'),t('αγώνες','matches')),
     amount(leagues.size,t('λίγκα','league'),t('λίγκες','leagues')),companies(count(books))].join(' · ');
   list.replaceChildren();
   for(const g of filtered.slice(0,limit)){
    const entry=node(list,'details','','fd-game');
    entry.dataset.game=g.key;
    const heading=node(entry,'summary');
    const info=node(heading,'span');
    node(info,'small',[sportOptionLabel(g.sport),...g.leagues].join(' · '));
    node(info,'strong',g.home+' — '+g.away);
    const available=g.sources.filter(r=>!selected||r.books.includes(selected));
    const feeds=[...new Set(available.map(r=>r.feed))];
    node(info,'small',companies(selected?1:count(g.books))+' · '+feeds.join(', '));
    const stamp=g.stage==='live'?'● LIVE':athens.kickoff(g.start,now,t('σε','in'));
    node(heading,'span',stamp,'fd-when');
    const expand=()=>{
     if(entry.open&&!entry.querySelector('.fd-sources'))sources(node(entry,'div','','fd-sources'),g,expanded.get(g.key));
    };
    entry.ontoggle=expand;
    if(expanded.has(g.key)){entry.open=true;expand()}
   }
   if(filtered.length>limit)button(list,t('Περισσότερα','More'),()=>{limit+=50;draw(false)});
   if(!filtered.length)node(list,'small',t('Δεν βρέθηκαν διαθέσιμες τιμές.','No available prices found.'));
   list.scrollTop=pos;
  }
  async function load(){
   request?.abort();clearTimeout(timer);
   const work=request=new AbortController();
   const deadline=setTimeout(()=>work.abort(),30000);
   list.replaceChildren();rows=[];games=[];refresh.disabled=true;
   summary.textContent=t('Φόρτωση…','Loading…');
   try{
    const [wide,board]=await Promise.allSettled([
     collect((before,signal)=>sb.rpc('market_directory',{p_before:before}).abortSignal(signal),work.signal),
     sb.rpc('world_fixtures').abortSignal(work.signal)
    ]);
    const result=wide.status==='fulfilled'?wide.value:[];
    const valid=board.status==='fulfilled'&&!board.value.error&&Array.isArray(board.value.data);
    if(wide.status==='rejected'&&!valid)throw Error('prices');
    if(valid)result.push(...supplementary(board.value.data,result,b=>b==='BET365_5D'?'5Dollar':bookFeed(b)));
    if(request!==work||!dialog.open)return;
    rows=result.sort((a,b)=>Number(b.stage==='live')-Number(a.stage==='live')||
      Date.parse(a.starts_at)-Date.parse(b.starts_at)||alpha.compare(a.home,b.home));
    coverage.textContent=wide.status==='rejected'||!valid?t('Μερική φόρτωση. Πάτησε ↻.','Incomplete load. Tap ↻.'):'';
    update();
   }catch{
    if(request===work&&dialog.open)summary.textContent=t('Αποτυχία φόρτωσης. Δοκίμασε ξανά με ↻.','Could not load. Retry with ↻.');
   }finally{
    clearTimeout(deadline);
    if(request===work)refresh.disabled=false;
   }
  }
  input.oninput=()=>draw();
  dialog.onclose=()=>{
   request?.abort();clearTimeout(timer);dialog.remove();
   if(current!==dialog)return;
   current=null;
   if(location.hash==='#prices')history.replaceState(history.state,'',location.pathname+location.search+prior);
  };
  globalThis.oePage(dialog,'prices');load();
 }
 function route(){
  if(location.hash==='#prices'){open();return}
  if(!current?.open)return;
  document.querySelector('#market-browser[open]')?.close();
  document.querySelector('#fd-prices[open]')?.close();
  current.close();
 }
 window.marketDirectory.same=same;
 const menu=document.querySelector('#world .wModes');
 if(menu){
  const b=button(menu,t('Τιμές','Prices'),()=>{location.hash='prices'});b.id='browse-offers';
 }
 window.addEventListener('hashchange',route);
 route();
})();
