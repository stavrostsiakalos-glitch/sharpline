// Browse the full schedule without applying or changing the alert board's preferences.
(()=>{
  const el=id=>document.getElementById(id);
  const win=el('world'),list=el('wList'),q=el('wQuery'),sport=el('wSport'),scope=el('wScope'),book=el('wBook'),summary=el('wCount');
  const label=(el,text)=>el.textContent=text;
  let rows=[],selected='',version=0,position=0,last=0;
  const name=e=>e.league||slText('Χωρίς όνομα διοργάνωσης');
  const when=ts=>athens.kickoff(ts,Date.now(),slText('σε'));
  const key=e=>JSON.stringify([e.sport,name(e)]);
  const active=e=>e.status==='live'||Date.parse(e.start_ts)>Date.now();
  function filter(){
    return rows.filter(e=>active(e)&&(!sport.value||e.sport===sport.value)&&leagueScope.matches(e,scope.value)
      &&(!book.value||(book.value==='gr'?Object.keys(e.books).some(b=>BOOKS[b]?.via==='PropLine'):Object.hasOwn(e.books,book.value)))
      &&leagueScope.search(e,q.value.trim()));
  }
  function draw(reset=true){
    const scrolled=reset?0:list.scrollTop;
    const groups=new Map(),filtered=filter();
    for(const e of filtered){
      const k=key(e);
      if(!groups.has(k))groups.set(k,[]);
      groups.get(k).push(e);
    }
    const group=groups.get(selected);
    el('wBack').hidden=!group;
    if(!group)selected='';
    label(summary,group?name(group[0])+' · '+group.length:
      groups.size+' '+(groups.size===1?slText('διοργάνωση'):slText('διοργανώσεις'))+' · '+filtered.length+' '+(filtered.length===1?slText('εγγραφή αγώνα'):slText('εγγραφές αγώνων'))+' · '+filtered.filter(e=>Object.keys(e.books).length).length+' '+slText('με τιμές'));
    list.replaceChildren();
    list.classList.toggle('wGames',!!group);
    const add=(icon,title,sub,tail,fn,live=false)=>{
      const b=document.createElement('button');
      b.type='button';
      b.innerHTML='<span aria-hidden="true"></span><span><b></b><small></small></span><strong></strong>';
      label(b.children[0],icon);label(b.querySelector('b'),title);label(b.querySelector('small'),sub);label(b.lastChild,tail);
      if(live)b.classList.add('wActive');
      b.onclick=fn;
      list.append(b);
    };
    if(group){
      for(const e of group){
        const books=Object.entries(e.books).sort((a,b)=>Date.parse(b[1])-Date.parse(a[1]));
        const sub=books.length?books.map(([b,ts])=>bookName(b)+' '+timeago(ts)).join('  ·  '):slText('Μόνο πρόγραμμα');
        add(sportEmoji[e.sport]||'🏅',e.home+' — '+e.away,sub,e.status==='live'?'● LIVE':when(e.start_ts),()=>{
          win.close();
          const hash='#match/'+e.id;
          if(location.hash===hash)window.dispatchEvent(new Event('hashchange'));
          else location.hash=hash;
        },e.status==='live');
      }
    }else{
      const data=[...groups].sort((a,b)=>{
        const x=a[1][0],y=b[1][0];
        return Number(favorites.has(leagueKey(y)))-Number(favorites.has(leagueKey(x)))||
          name(x).localeCompare(name(y),slLocale,{numeric:true})||x.sport.localeCompare(y.sport);
      });
      for(const [k,g] of data){
        const e=g[0],live=g.filter(x=>x.status==='live').length,n=g.filter(x=>Object.keys(x.books).length).length;
        add(sportEmoji[e.sport]||'🏅',(favorites.has(leagueKey(e))?'★ ':'')+name(e),
          (sportNames[e.sport]||e.sport)+' · '+n+'/'+g.length+' '+slText('με τιμές')+(live?' · '+live+' LIVE':''),
          g.length+' ›',()=>{selected=k;position=list.scrollTop;draw();el('wBack').focus()},!!live);
      }
    }
    if(!list.children.length)label(list,slText('Δεν βρέθηκαν αγώνες με αυτά τα φίλτρα.'));
    list.scrollTop=scrolled;
  }
  function options(select,entries){
    const prev=select.value;
    select.replaceChildren(...entries.map(([value,title])=>new Option(title,value)));
    if(prev&&!entries.some(([v])=>v===prev))select.add(new Option(prev,prev));
    select.value=prev;
  }
  async function refresh(){
    const token=++version;
    if(!rows.length)label(summary,slText('Φόρτωση…'));
    el('wRefresh').disabled=true;
    try{
      const {data,error}=await sb.rpc('world_fixtures');
      if(error||!Array.isArray(data))throw Error();
      if(token!==version||!win.open)return;
      const merged=new Map();
      // The schedule extends beyond the board's rolling window. Recompute
      // source groups from this complete response on every refresh.
      const schedule=data.map(e=>e.source_prefix?{...e,ext_key:e.source_prefix+':'+e.id}:e);
      const groups=fixtureGroups.index(schedule,pairedEvents,e=>e.status==='live');
      for(const e of schedule){
        const id=e.ext_key?(groups.canonicalIds.get(e.id)??e.id):(canonicalIds.get(e.id)??e.id);
        const prior=merged.get(id);
        const combined={...e.books};
        if(prior)for(const [b,t] of Object.entries(prior.books)){
          if(!combined[b]||Date.parse(t)>Date.parse(combined[b]))combined[b]=t;
        }
        merged.set(id,{...(!prior||e.id===id?e:prior),id,books:combined});
      }
      rows=[...merged.values()];
      scheduleIds.clear();
      for(const [id,members] of groups.members)if(members.length>1)scheduleIds.set(id,members.map(s=>s.id));
      options(sport,[['',sportOptionLabel('')],...[...new Set(rows.map(e=>e.sport))].sort().map(s=>[s,sportOptionLabel(s)])]);
      options(book,[['',slText('Όλες οι εταιρείες')],['gr',slText('Ελληνικές εταιρείες')],...[...new Set(rows.flatMap(e=>Object.keys(e.books)))].sort().map(b=>[b,bookName(b)])]);
      last=Date.now();
      label(el('wStamp'),slText('Ώρα Ελλάδας')+' · '+athens.clock(last));
      draw(false);
    }catch{
      label(el('wStamp'),slText('Αποτυχία ενημέρωσης'));
      if(!rows.length)label(summary,slText('Δοκίμασε ανανέωση.'));
    }finally{if(token===version)el('wRefresh').disabled=false;}
  }
  function mode(managing){
    win.classList.toggle('managing',managing);
    el('wSchedule').setAttribute('aria-pressed',String(!managing));
    el('wManage').setAttribute('aria-pressed',String(managing));
    el('leagueManager').hidden=!managing;
    el('wRefresh').hidden=managing;
  }
  window.openLeagueManager=(section='all',fixture=null)=>{
    if(!win.open)globalThis.oePage(win,'leagues');
    mode(true);
    leagueManager.open(section,fixture,rows);
  };
  el('wManage').onclick=()=>{if(!win.classList.contains('managing'))openLeagueManager(F.lowerLeagues?'lower':favoritesOnly&&!worldOn()?'favorite':'all')};
  el('wSchedule').onclick=()=>{if(win.classList.contains('managing')){leagueManager.close();show();}};
  function show(){
    mode(false);
    if(!win.open)globalThis.oePage(win,'leagues');
    draw(false);refresh();
  }
  el('viewWorld').onclick=show;
  el('wClose').onclick=()=>win.close();
  win.onclose=()=>{
    leagueManager.close();
    if(/^#leagues(?:\/|$)/.test(location.hash))history.replaceState(history.state,'',location.pathname+location.search);
  };
  el('wRefresh').onclick=refresh;
  el('wBack').onclick=()=>{selected='';draw();list.scrollTop=position;};
  for(const input of [q,sport,scope,book])input.oninput=()=>{selected='';draw();};
  el('wReset').onclick=()=>{for(const input of [q,sport,scope,book])input.value='';selected='';draw();q.focus()};
  setInterval(()=>{if(win.open&&!document.hidden&&!el('wRefresh').disabled&&Date.now()-last>=60000)refresh()},15000);
  function route(){
    if(location.hash==='#leagues')show();
    else if(/^#leagues\/(lower|manage|favourites)$/.test(location.hash)){
      openLeagueManager({'#leagues/lower':'lower','#leagues/favourites':'favorite'}[location.hash]||'all');
    }
  }
  route();
  window.addEventListener('hashchange',route);
  window.addEventListener('sl-list-change',()=>{if(win.open&&!win.classList.contains('managing'))draw(false)});
})();
