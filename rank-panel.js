// Private pre-match rankings. This panel has its own filters. It never writes to the board.
(()=>{
 'use strict';
 const {rank,bands}=window.prematchRank;
 const en=!!window.slEnglish, t=(el,eng)=>en?eng:el;
 const amount=n=>(n>0?'+':'')+(en?n.toFixed(2):n.toFixed(2).replace('.',','));
 const color=n=>n>0?'plus':n<0?'minus':'';
 const range=b=>en?b.replaceAll(',','.'):b;
 const modes={league:t('Λίγκες','Leagues'),band:t('Αποδόσεις','Odds'),pair:t('Λίγκα × απόδοση','League × odds')};
 const allLeagues=t('Όλες οι λίγκες','All leagues'),allSports=t('Όλα τα αθλήματα','All sports');
 const allBands=t('Όλα τα εύρη','All ranges'), sample=t('Ελάχιστο δείγμα','Minimum sample');
 const day=86400000, pageSize=50;
 const clean=()=>({by:'league',sport:'',league:'',band:'',days:90,min:30,sort:'net',positive:true});
 const groupID=(s,l)=>JSON.stringify([s,l]);
 const labels=[t('Μονάδες','Units'),'ROI',t('Επιτυχία','Hit rate'),t('Κρίθηκαν / σήματα','Graded / signals'),t('Καλύτερο εύρος','Best range')];
 const sampleOptions=values=>values.map(n=>[n,n===1?t('Χωρίς όριο','Any sample'):n+t(' αποτελέσματα',' results')]);
 let api,pane,body,items=[],today='',options=clean(),expanded='',limit=pageSize,dirty=false;
 let topSport='',topExpanded='',leaders=null,available=null;
 function node(tag,cls='',text){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(text!=null)n.textContent=text;
  return n;
 }
 function button(label,cls,act){
  const n=node('button',cls,label);
  n.type='button';n.onclick=act;return n;
 }
 function select(host,label,key,values,current,act){
  const wrap=node('label','',label),field=node('select');
  field.dataset.filter=key;
  for(const [id,title] of values)field.add(new Option(title,String(id)));
  field.value=String(current);
  field.onchange=()=>act(field.value);
  wrap.append(field);host.append(wrap);
 }
 const sportOf=x=>x.sport||x.s;
 function titleOf(g,scope){
  return [g.league||scope.league||allLeagues,g.band||scope.band?range(g.band||scope.band):allBands].join(' · ');
 }
 function badgeSettings(host){
  const settings={limit:5,priceLimit:1,min:30,...api.getSettings()};
  const box=node('details','rp-setup'),fields=node('div','rp-grid');
  box.append(node('summary','',t('Σήματα στις κάρτες','Card badges')));
  const save=(key,v)=>{settings[key]=Number(v);api.settingsChanged({...settings})};
  const positions=values=>values.map(n=>[n,n?'Top '+n:t('Χωρίς σήμα','Off')]);
  select(fields,t('★ Λίγκες ανά άθλημα','★ Leagues per sport'),'limit',positions([1,3,5,0]),settings.limit,v=>save('limit',v));
  select(fields,t('◆ Εύρη ανά λίγκα','◆ Ranges per league'),'priceLimit',positions([1,3,0]),settings.priceLimit,v=>save('priceLimit',v));
  select(fields,t('Ελάχιστο για σήμα','Minimum for a badge'),'threshold',sampleOptions([30,50,100]),settings.min,v=>save('min',v));
  box.append(fields,node('p','',t(
   '★ Κορυφαίες λίγκες ανά άθλημα. ◆ Κορυφαία εύρη αποδόσεων στη συγκεκριμένη λίγκα. Και τα δύο απαιτούν θετικό καθαρό κέρδος στο διαθέσιμο ιστορικό έως 90 ημερών. Τα φίλτρα της κατάταξης δεν αλλάζουν τα σήματα.',
   '★ Top leagues by sport. ◆ Top odds ranges in that league. Both require positive net units in up to 90 days of available history. Ranking filters do not change the badges.')));
  host.append(box);
 }
 function controls(host,list){
  const nav=node('div','rp-modes'),fields=node('div','rp-grid'),bar=node('div','rp-bar');
  nav.setAttribute('role','group');nav.setAttribute('aria-label',t('Ομαδοποίηση','Grouping'));
  function change(key,value){
   options[key]=value;
   if(key==='sport')options.league='';
   expanded='';limit=pageSize;render();
  }
  for(const [key,label] of Object.entries(modes)){
   const btn=button(label,'',()=>change('by',key));
   btn.dataset.filter=key+'Mode';btn.setAttribute('aria-pressed',String(options.by===key));nav.append(btn);
  }
  const sports=new Map(),leagues=new Map();
  for(const x of list){
   sports.set(x.s,sportOf(x));
   if(!x.l?.trim()||options.sport&&x.s!==options.sport)continue;
   leagues.set(groupID(x.s,x.l),options.sport?x.l:x.l+' · '+sportOf(x));
  }
  const sort=options=>[...options].sort((a,b)=>a[1].localeCompare(b[1],en?'en':'el'));
  // Keep the drill-down scope even if the latest refresh no longer contains that league.
  if(options.sport&&!sports.has(options.sport))sports.set(options.sport,options.sport);
  const selected=options.league?groupID(options.sport,options.league):'';
  if(selected&&!leagues.has(selected))leagues.set(selected,options.league);
  select(fields,t('Άθλημα','Sport'),'sport',[['',allSports],...sort(sports)],options.sport,v=>change('sport',v));
  select(fields,t('Διοργάνωση','League'),'league',[['',allLeagues],...sort(leagues)],selected,v=>{
   if(!v)return change('league','');
   const [sport,league]=JSON.parse(v);options.sport=sport;change('league',league);
  });
  select(fields,t('Εύρος απόδοσης','Odds range'),'band',[['',allBands],...bands.map(b=>[b,range(b)])],options.band,v=>change('band',v));
  select(fields,t('Περίοδος','Period'),'days',[90,30,7].map(n=>[n,n+t(' ημέρες',' days')]),options.days,v=>change('days',Number(v)));
  select(fields,t('Ταξινόμηση','Sort by'),'sort',[
   ['net',t('Καθαρό κέρδος','Net units')],['roi','ROI'],['n',t('Πλήθος αποτελεσμάτων','Results count')]
  ],options.sort,v=>change('sort',v));
  select(fields,sample,'min',sampleOptions([1,10,30,50,100]),options.min,v=>change('min',Number(v)));
  const label=node('label'),check=node('input');check.type='checkbox';check.checked=options.positive;
  check.dataset.filter='positive';check.onchange=()=>change('positive',check.checked);
  label.append(check,t('Μόνο κερδοφόρα','Profitable only'));
  const reset=button(t('Επαναφορά','Reset'),'',()=>{options=clean();change('by','league')});
  reset.dataset.filter='reset';
  bar.append(label,reset);host.append(nav,fields,bar);
 }
 function breakdown(g,scope){
  const box=node('div','rp-detail'),{s}=g;
  const close=window.prematchLearning?.clv(g.list);
  const stats=[t('Νίκες ','Wins ')+s.wins,t('Ήττες ','Losses ')+s.losses,t('Επιστροφές ','Pushes ')+s.pushes];
  if(close?.n)stats.push('CLV '+amount(close.value*100)+'% ('+close.n+')');
  box.append(node('p','',stats.join(' · ')));
  if(scope.by!=='pair'){
   const by=scope.by==='league'?'band':'league';
   const splits=rank(g.list,api.summary,{by,min:1});
   box.append(node('strong','',by==='band'?t('Κέρδος ανά εύρος','Units by odds range'):t('Κέρδος ανά λίγκα','Units by league')));
   const list=node('div','rp-splits');
   for(const a of splits){
    const row=node('div','rp-split');
    row.append(node('span','',by==='band'?range(a.band):a.league+' · '+sportOf(a.list[0])),
     node('span','',a.s.n+(a.s.n<scope.min?' *':'')),
     node('span',color(a.s.net),amount(a.s.net)+t(' μον.',' u')),node('span','',a.s.roi));
    list.append(row);
   }
   box.append(list);
   if(splits.some(a=>a.s.n<scope.min))box.append(node('p','',t('* Κάτω από το όριο δείγματος.','* Below the sample threshold.')));
  }
  box.append(button(t('Αγώνες και αποτελέσματα ↗','Matches and results ↗'),'rp-view',()=>api.showDetails(g.list,titleOf(g,scope))));
  return box;
 }
 function result(g,index){
  const {s}=g,on=g.key===expanded;
  const row=button('','rp-row',()=>{
   expanded=on?'':g.key;
   render();
  });
  row.dataset.result=String(index);row.setAttribute('aria-expanded',String(on));
  const title=options.by==='band'?range(g.band):g.league+(g.band?' · '+range(g.band):'');
  const subtitle=options.by==='band'?(options.league||allLeagues):sportOf(g.list[0]);
  const name=node('span','rp-name'),text=node('span');
  text.append(node('strong','',title),node('small','',subtitle));
  name.append(node('span','rp-place',index+1),text);row.append(name);
  const values=[amount(s.net),s.roi,s.rate,s.n+' / '+g.list.length];
  if(options.by==='league'){
   const best=rank(g.list,api.summary,{by:'band',min:options.min,positive:true})[0];
   values.push(best?range(best.band):'—');
  }
  values.forEach((value,i)=>{
   const cell=node('span',i===4?'rp-best':i<2?color(s.net):'');
   cell.append(node('span','rp-label',labels[i]),value);row.append(cell);
  });
  const arrow=node('span','rp-icon',on?'−':'+');arrow.setAttribute('aria-hidden','true');row.append(arrow);
  return row;
 }
 // Keep the 90-day leaders independent of the report's sport, period and filters.
 function topLeagues(host){
  if(!leaders){
   leaders=new Map();available=new Map();
   for(const x of items){
    if(!available.has(x.s))available.set(x.s,{label:sportOf(x),n:0});
    available.get(x.s).n++;
   }
   for(const g of rank(items,api.summary,{by:'league',min:1})){
    if(!leaders.has(g.sport))leaders.set(g.sport,[]);
    const list=leaders.get(g.sport);
    if(list.length<5)list.push(g);
   }
  }
  const sports=[...available].map(([key,g])=>[key,g.label+(leaders.has(key)?'':t(' · χωρίς αποτελέσματα',' · awaiting results'))])
   .sort(([a,x],[b,y])=>Number(b==='futbol')-Number(a==='futbol')||x.localeCompare(y,en?'en':'el'));
  if(!available.has(topSport)){topSport=sports[0]?.[0]||'';topExpanded=''}
  const box=node('section','rp-top');
  if(!sports.length){
   box.append(node('p','',t('Top 5 ανά άθλημα · Δεν υπάρχουν ακόμη αποτελέσματα.','Top 5 by sport · No graded results yet.')));
   host.append(box);return;
  }
  select(box,t('Top 5 ανά άθλημα','Top 5 by sport'),'topSport',sports,topSport,v=>{
   topSport=v;topExpanded='';render();
  });
  const list=leaders.get(topSport);
  if(!list){
   box.append(node('p','',available.get(topSport).n+t(' σήματα · Δεν υπάρχουν ακόμη αξιολογημένα αποτελέσματα για κατάταξη.',' signals · No graded results to rank yet.')));
   host.append(box);return;
  }
  const head=node('div','rp-top-head');
  head.append(node('span','',t('Λίγκα · 90 ημέρες','League · 90 days')),node('span','',labels[0]),node('span','',t('Δείγμα','Graded')));
  box.append(head);
  for(const [i,g] of list.entries()){
   const {n}=g.s,net=Math.abs(g.s.net)<=Number.EPSILON*n?0:g.s.net,on=topExpanded===g.key;
   const row=button('','rp-leader',()=>{topExpanded=on?'':g.key;render()});
   row.dataset.filter='leader'+i;row.setAttribute('aria-expanded',String(on));
   const name=node('span','rp-leader-name'),notes=[];
   name.append(node('strong','',g.league));
   if(n<30)notes.push(t('Μικρό δείγμα','Small sample'));
   if(net<0)notes.push(t('Ζημία','Loss'));
   else if(net===0)notes.push(t('Χωρίς κέρδος','Break-even'));
   if(notes.length)name.append(node('small',net<0?'minus':'',notes.join(' · ')));
   row.setAttribute('aria-label',[i+1,g.league,amount(net)+t(' μονάδες',' units'),n+t(' αποτελέσματα',' graded results'),...notes].join(' · '));
   const icon=node('span','',on?'−':'+');icon.setAttribute('aria-hidden','true');
   row.append(node('span','rp-place',i+1),name,node('strong',color(net),amount(net)),node('span','',n),icon);
   box.append(row);
   if(on)box.append(breakdown(g,{by:'league',min:30}));
  }
  if(list.length<5)box.append(node('p','',t('Εμφανίζονται όλες οι λίγκες με αποτελέσματα.','Showing all leagues with graded results.')));
  host.append(box);
 }
 function render(jump=false){
  if(!pane?.open){dirty=true;return}
  dirty=false;
  const active=body.contains(document.activeElement)?document.activeElement?.dataset:null;
  const fragment=document.createDocumentFragment(),onSetup=body.querySelector('.rp-setup')?.open;
  const since=new Date(Date.parse(today)-(options.days-1)*day).toISOString().slice(0,10);
  const list=options.days===90?items:items.filter(x=>x.at.slice(0,10)>=since);
  topLeagues(fragment);
  fragment.append(node('p','',t(
   'Σήματα του πίνακα πριν από την έναρξη. Μία μονάδα ανά αξιολογημένο σήμα στην απόδοση μετά την πτώση. Μικρό δείγμα κάτω από 30 αποτελέσματα.',
   'Pre-match board signals. One unit per graded signal at the post-drop odds. Fewer than 30 results count as a small sample.')));
  badgeSettings(fragment);
  fragment.append(node('strong','rp-analysis',t('Ανάλυση με φίλτρα','Filtered rankings')));
  controls(fragment,items);
  const groups=rank(list,api.summary,options);
  const rows=node('div','rp-rows'+(options.by==='league'?' rp-leagues':''));
  if(!groups.length){
   const msg=node('p','',t('Δεν υπάρχει κατάταξη. Μείωσε το ελάχιστο δείγμα ή εμφάνισε και τις ζημιογόνες ομάδες.','No ranking. Reduce the minimum sample or include groups with losses.'));
   msg.setAttribute('role','status');rows.append(msg);
  }else{
   const head=node('div','rp-head');
   for(const v of [modes[options.by],...labels.slice(0,options.by==='league'?5:4),''])head.append(node('span','',v));
   rows.append(head);
   const target=groups.findIndex(g=>g.key===expanded);
   if(target>=0)limit=Math.max(limit,target+1);
   for(const [i,g] of groups.slice(0,limit).entries()){
    rows.append(result(g,i));
    if(g.key===expanded)rows.append(breakdown(g,options));
   }
   if(limit<groups.length){
    const more=button(t('Περισσότερα','More')+' · '+limit+' / '+groups.length,'rp-more',()=>{
     const first=limit;limit+=pageSize;render();rowsAfter(first)?.focus();
    });
    rows.append(more);
   }
   rows.append(node('p','',t('Πάτησε γραμμή για ανάλυση. Το καλύτερο εύρος βασίζεται στις καθαρές μονάδες και στο ελάχιστο δείγμα.','Select a row for details. The best range uses net units and the minimum sample.')));
  }
  fragment.append(rows);
  window.oeRank?.render(fragment,body,leaders.get(topSport),groups,options);
  body.replaceChildren(fragment);
  if(onSetup)body.querySelector('.rp-setup').open=true;
  if(jump){
   const target=body.querySelector('.rp-row[aria-expanded=true]')||pane.querySelector('summary');
   target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
  }else if(active?.filter){
   [...body.querySelectorAll('[data-filter]')].find(x=>x.dataset.filter===active.filter)?.focus({preventScroll:true});
  }else if(active?.result)rowsAfter(active.result)?.focus({preventScroll:true});
 }
 function rowsAfter(index){return body.querySelector('[data-result="'+Number(index)+'"]')}
 function clear(){
  items=[];today='';expanded='';options=clean();limit=pageSize;dirty=false;
  available=leaders=null;topSport=topExpanded='';
  if(pane){pane.open=false;body.replaceChildren()}
 }
 function mount(host,callbacks){
  clear();api=callbacks;
  pane=node('details','rp-panel');body=node('div','rp-body');
  pane.append(node('summary','',t('Top 5 λίγκες και αποδόσεις','Top 5 leagues and odds')),body);
  pane.ontoggle=()=>{if(pane.open&&dirty&&today)render()};
  host.replaceChildren(pane);
 }
 function update(data){
  if(!data?.today||!Number.isFinite(Date.parse(data.today))){clear();return}
  today=data.today;
  const since=new Date(Date.parse(today)-89*day).toISOString().slice(0,10);
  items=data.rows.filter(x=>x.origin==='board'&&x.c?.[1]==='pre'&&x.s&&typeof x.at==='string'&&
   x.at.slice(0,10)>=since&&x.at.slice(0,10)<=today);
  leaders=null;
  render();
 }
 function open({sport='',league='',band='',by='league',min=30}={}){
  if(!pane)return;
  const key=typeof band==='number'?window.prematchRank.band(band):String(band).replaceAll('.',',');
  const isBand=by==='band';
  if(sport)topSport=sport;
  topExpanded='';
  options={...clean(),sport,league:isBand?league:'',by:isBand?'band':'league',min:Number(min),positive:!isBand};
  expanded=isBand?JSON.stringify(['','',key]):JSON.stringify([sport,league,'']);
  limit=pageSize;pane.open=true;
  if(today)render(true);
 }
 window.rankPanel={mount,update,open,clear};
})();
