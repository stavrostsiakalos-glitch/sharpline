// Display the board's live observations and private prematch results separately.
// A last live score must never turn into a final result by aging out.
(()=>{
 'use strict';
 const key=(s,l,h,a,k)=>JSON.stringify([s,l,h,a,Date.parse(k)]);
 const identity=x=>key(x.s,x.l,x.h,x.a,x.kickoffAt);
 const idOf=e=>key(e.sport,e.league,e.home,e.away,e.start_ts);
 const sets=s=>['tennis','table_tennis','volleyball','badminton'].includes(s);
 function group(rows){
  const groups=new Map();
  for(const x of rows){
   if(x.origin!=='board'||x.c?.[1]!=='pre'||!Number.isFinite(Date.parse(x.kickoffAt)))continue;
   const k=identity(x);
   if(!groups.has(k))groups.set(k,[]);
   groups.get(k).push(x);
  }
  return groups;
 }
 function finals(groups){
  const matches=[];
  for(const [k,list] of groups){
   const picks=list.filter(x=>x.linked!==false&&x.r&&x.r.score&&(!x.r.status||x.r.status==='finished'));
   if(!picks.length||new Set(picks.map(x=>x.r.score)).size!==1)continue;
   const x=picks[0];
   matches.push({k,s:x.s,h:x.h,a:x.a,l:x.l,start:x.kickoffAt,points:x.points,detail:sets(x.s)?x.r.score:'',picks});
  }
  return matches.sort((a,b)=>Date.parse(b.start)-Date.parse(a.start));
 }
 function recent(sources,now){
  const valid=sources.filter(x=>x&&Number.isSafeInteger(x.score_home)&&x.score_home>=0&&
   Number.isSafeInteger(x.score_away)&&x.score_away>=0&&Date.parse(x.score_as_of)<=now);
  valid.sort((a,b)=>Date.parse(b.score_as_of)-Date.parse(a.score_as_of));
  const top=valid[0];
  if(!top||valid.some(x=>Date.parse(x.score_as_of)===Date.parse(top.score_as_of)&&
   (x.score_home!==top.score_home||x.score_away!==top.score_away)))return {};
  return {points:[top.score_home,top.score_away],at:top.score_as_of,clock:top.clock,
    old:now-Date.parse(top.score_as_of)>180000};
 }
 // Additional display aliases used by the two football providers. Only a
 // unique pair with the exact ordered teams, competition and kickoff can join.
 const competitions=new Map([
  ['Aze1','Azerbaijan Division 1'],['HKU22','Hong Kong U22 League'],
  ['ItaU20','Italy Campionato Primavera 1'],['Jap1','Japan J-League'],
  ['JFL','Japan Football League'],['Kenya','Kenya Premier League']
 ]);
 const synonyms=new Map([
  ['Azerbaijan Division 1|Sahdag Qusar','FK Sahdag Qusar'],
  ['Japan J-League|Machida.Z','Machida Zelvia'],['Japan J-League|Gamba.O','Gamba Osaka'],
  ['Japan Football League|Tiamo Hirakata','FC Tiamo Hirakata']
 ]);
 function groupedLive(board,members,live,now){
  const buckets=new Map(),output=[];
  for(const entry of board){
   const peers=members(entry).filter(x=>live(x,now));
   if(!peers.length)continue;
   const e=peers[0],source=e.ext_key?.split(':')[0];
   if(e.sport!=='futbol'||peers.length!==1||!['movi','is'].includes(source)||
    !Number.isFinite(Date.parse(e.start_ts))||!e.league||!e.home||!e.away){
     output.push([entry,peers]);continue;
   }
   const l=competitions.get(e.league)||e.league;
   const normalize=name=>synonyms.get(l+'|'+name)||name;
   const id=key(e.sport,l,normalize(e.home),normalize(e.away),e.start_ts);
   if(!buckets.has(id))buckets.set(id,[]);
   buckets.get(id).push([entry,peers,source]);
  }
  for(const pairs of buckets.values()){
   if(pairs.length===2&&pairs[0][2]!==pairs[1][2]){
    pairs.sort((a,b)=>Number(competitions.has(a[1][0].league))-Number(competitions.has(b[1][0].league)));
    output.push([pairs[0][0],pairs.flatMap(p=>p[1])]);
   }else output.push(...pairs);
  }
  return output;
 }
 const hasScore=x=>!!(x.points||x.raw);
 function liveRows(board,members,groups,live,cache,now,labels=new Map()){
  const list=[];
  for(const [e,peers] of groupedLive(board,members,live,now)){
   const f=peers.find(x=>x.league&&x.league!==x.sport)||peers[0];
   const signals=new Map();
   for(const p of peers)for(const x of groups.get(idOf(p))||[]){
    const contract=JSON.stringify(x.c.slice(1)),old=signals.get(contract);
    if(!x.r&&(!old||Date.parse(x.sentAt)<Date.parse(old.sentAt)))signals.set(contract,x);
   }
   let score=recent(peers.flatMap(p=>[p,cache.get(p.id)]),now);
   const labelsHere=peers.map(p=>{
    const row=labels.get(p.id),at=Date.parse(row?.score_at);
    if(!row||row.sport!==p.sport||Date.parse(row.kickoff)!==Date.parse(p.start_ts)||
       !(at<=now&&at>now-900000)||typeof row.score_text!=='string'||!row.score_text.trim())return null;
    return row;
   }).filter(Boolean).sort((a,b)=>Date.parse(b.score_at)-Date.parse(a.score_at));
   const label=labelsHere[0];
   if(label&&(!score.at||Date.parse(label.score_at)>Date.parse(score.at))&&
      !labelsHere.some(row=>row.score_at===label.score_at&&row.score_text!==label.score_text)){
    score={at:label.score_at,old:now-Date.parse(label.score_at)>180000,raw:label.score_text};
   }
   list.push({k:String(e.id),id:e.id,s:f.sport,h:f.home,a:f.away,l:f.league,start:f.start_ts,
    picks:[...signals.values()],...score});
  }
  return list.sort((a,b)=>Number(hasScore(b))-Number(hasScore(a))||
   Number(b.s==='futbol')-Number(a.s==='futbol')||Number(!!a.old)-Number(!!b.old)||
   (a.l||'').localeCompare(b.l||'')||Date.parse(a.start)-Date.parse(b.start));
 }
 if(typeof module!=='undefined'&&module.exports){module.exports={recent,group,finals,liveRows};return}
 const t=(el,en)=>slEnglish?en:el;
 const node=(host,tag,label='',cls='')=>{
  const x=document.createElement(tag);x.className=cls;x.textContent=label;host.append(x);return x;
 };
 const make=(host,tag,id,label='')=>{const x=node(host,tag,label);x.id=id;return x};
 const button=(host,id,label,act)=>{const b=make(host,'button',id,label);b.type='button';b.onclick=act;return b};
 const when=x=>Number.isFinite(Date.parse(x))?athens.clock(x):'—';
 const day=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',month:'2-digit',day:'2-digit'});
 const date=x=>Number.isFinite(Date.parse(x))?day.format(new Date(x)):'—';
 const net=x=>(x>0?'+':'')+x.toLocaleString(slLocale,{minimumFractionDigits:2,maximumFractionDigits:2});
 const dialog=make(document.body,'dialog','slScores');dialog.setAttribute('aria-labelledby','scTitle');
 let from='',done=false,groups=new Map(),finished=[],limit=60,version=0,checked=0,privateAt='',failure=false,timer,stamp='',rows=[];
 let labels=new Map(),lastLabels=0,labelsRequest,missed=false;
 async function liveLabels(){
  if(done||!dialog.open||labelsRequest)return;
  const controller=labelsRequest=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),10000);
  try{
   const {data,error}=await sb.rpc('live_score_labels').abortSignal(controller.signal);
   if(labelsRequest!==controller||!dialog.open)return;
   if(error||!Array.isArray(data))throw Error('scores');
   labels=new Map(data.map(x=>[x.event_id,x]));missed=false;
  }catch{if(labelsRequest===controller)missed=true}
  finally{
   clearTimeout(timeout);
   if(labelsRequest===controller){labelsRequest=null;lastLabels=Date.now();if(!done)render()}
  }
 }
 const head=node(dialog,'div','','scHead');
 make(head,'h2','scTitle',t('Σκορ και αποτελέσματα','Scores and results'));
 const refresh=button(head,'scRefresh','↻',()=>read('',true));
 refresh.setAttribute('aria-label',t('Ανανέωση','Refresh'));
 button(head,'scClose','×',()=>dialog.close()).setAttribute('aria-label',t('Κλείσιμο','Close'));
 const tabs=node(dialog,'div','','scTabs');
 const current=button(tabs,'scLive','Live',()=>select(false));
 const ft=button(tabs,'scFinal',t('Τελικά','Finals'),()=>select(true));
 button(tabs,'scTop','★ Top 5',()=>{dialog.close();history.replaceState(history.state,'',location.pathname+location.search+from);window.openTopStats({sport:sport.value||'futbol',by:'league',min:1})});
 const form=make(dialog,'form','scAuth');form.hidden=true;
 node(form,'strong',t('Για τα τελικά και τα σήματα χρειάζεται ξεκλείδωμα των Αναλύσεων.','Unlock Analytics for final scores and signals.'));
 const pass=make(form,'input','scPassword');pass.type='password';pass.autocomplete='current-password';
 pass.required=true;pass.placeholder=t('Κωδικός Αναλύσεων','Analytics password');pass.setAttribute('aria-label',pass.placeholder);
 const submit=make(form,'button','scUnlock',t('Ξεκλείδωμα','Unlock'));submit.type='submit';
 form.onsubmit=e=>{e.preventDefault();const p=pass.value.trim();pass.value='';if(p)read(p,true)};
 const filters=node(dialog,'div','','scFilters');
 const input=(key,label,type='select')=>{
  const x=make(filters,type,key);x.setAttribute('aria-label',label);return x;
 };
 const sport=input('scSport',t('Άθλημα','Sport')),league=input('scLeague',t('Λίγκα','League'));
 const show=input('scShow',t('Φίλτρο αγώνων','Filter matches'));
 const book=input('scBook',t('Εταιρεία σήματος','Signal bookmaker'));
 const dates=input('scDates',t('Ημερομηνία έναρξης','Kickoff date'));
 const query=input('scQuery',t('Αναζήτηση','Search'),'input');query.type='search';
 query.placeholder=t('Ομάδα, παίκτης ή διοργάνωση','Team, player or competition');
 button(filters,'scReset',t('Καθαρισμός','Reset'),()=>{query.value=dates.value=sport.value=league.value=book.value=show.value='';render(true)});
 const summary=make(dialog,'output','scSummary');
 const info=make(dialog,'small','scInfo');
 const list=make(dialog,'div','scList');
 const toggle=button(dialog,'scLock',t('Κλείδωμα Αναλύσεων','Lock Analytics'),()=>document.getElementById('lock').click());
 toggle.hidden=true;
 const mode=(x,active)=>x.setAttribute('aria-pressed',String(active));
 const menu=(ctrl,all,items,keep=true)=>{
  const old=ctrl.value,options=[['',all],...items];
  const id=JSON.stringify(options);
  if(ctrl._values!==id){ctrl.replaceChildren(...options.map(([k,label])=>new Option(label,k)));ctrl._values=id}
  if(old&&keep&&!options.some(v=>v[0]===old)){ctrl.add(new Option(ctrl._label||old,old));ctrl._values=''}
  ctrl.value=keep?old:'';ctrl._label=ctrl.selectedOptions[0]?.text;
 };
 const uniq=values=>[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,slLocale,{numeric:true}));
 function render(reset=false){
  if(!dialog.open)return;
  if(reset){limit=60;list.scrollTop=0}
  const now=Date.now();
  rows=done?finished:liveRows(boardMatches,sourcesFor,groups,fixturePhase.live,scoreCache,now,labels);
  current.textContent='Live'+(!done?' · '+rows.length:'');
  ft.textContent=t('Τελικά','Finals')+(done&&privateAt?' · '+rows.length:'');
  mode(current,!done);mode(ft,done);
  form.hidden=!done||!!privateAt||refresh.disabled||failure;
  filters.hidden=done&&!privateAt;
  toggle.hidden=!privateAt;
  const names=uniq(rows.map(r=>r.s)).sort((a,b)=>Number(b==='futbol')-Number(a==='futbol'));
  menu(sport,t('Όλα τα αθλήματα','All sports'),names.map(s=>[s,sportOptionLabel(s)]));
  const base=rows.filter(x=>!sport.value||sport.value===x.s);
  menu(league,t('Όλες οι λίγκες','All leagues'),uniq(base.map(x=>x.l)).map(l=>[l,l]));
  const pool=base.filter(x=>!league.value||x.l===league.value);
  dates.hidden=!done;
  menu(dates,t('Όλες οι ημέρες','All dates'),done?[...new Set(pool.map(r=>date(r.start)))].map(d=>[d,d]):[]);
  const books=new Map(pool.flatMap(x=>x.picks.map(p=>[p.b,p.book])));
  book.hidden=!privateAt;
  menu(book,t('Όλες οι εταιρείες','All bookmakers'),[...books].sort((a,b)=>a[1].localeCompare(b[1],slLocale)));
  const modes=done?[['win',t('Κερδισμένα σήματα','Winning signals')],['loss',t('Χαμένα σήματα','Losing signals')],['today',t('Σήμερα','Today')]]:
   [['score',t('Με σκορ','With score')],['none',t('Χωρίς σκορ','Without score')],['fresh',t('Σκορ ως 3′','Score ≤3 min')]];
  if(!done&&privateAt)modes.push(['signal',t('Με σήμα','With signal')]);
  menu(show,t('Όλοι οι αγώνες','All matches'),modes);
  const selected=[];
  for(const x of pool){
   if(done&&dates.value&&date(x.start)!==dates.value)continue;
   if(query.value.trim()&&!leagueScope.search({home:x.h,away:x.a,league:x.l},query.value.trim()))continue;
   const picks=x.picks.filter(p=>(!book.value||book.value===p.b)&&(show.value!=='win'||p.grade.net>0)&&(show.value!=='loss'||p.grade.net<0));
   if((book.value||['signal','win','loss'].includes(show.value))&&!picks.length||show.value==='score'&&!hasScore(x)||
     show.value==='none'&&hasScore(x)||show.value==='fresh'&&(!hasScore(x)||x.old)||show.value==='today'&&!athens.today(x.start))continue;
   selected.push({...x,picks});
  }
  const scores=selected.filter(hasScore).length,graded=selected.flatMap(x=>x.picks).filter(p=>p.grade.net!=null);
  const units=graded.reduce((a,p)=>a+p.grade.net,0);
  const n=selected.length;
  summary.textContent=done&&!privateAt?'':n+t(' αγώνες',' matches')+' · '+(done?
   graded.length+t(' σήματα κρίθηκαν',' graded signals')+(graded.length?' · '+net(units)+t(' μον.',' u'):''):
   scores+t(' με σκορ',' scored')+' · '+(n-scores)+t(' χωρίς',' without'));
  const delayed=snapshotFailures||!lastSnapshot||now-lastSnapshot>90000;
  info.textContent=done?(privateAt?t('Τελικά αγώνων με prematch σήμα · Ώρα Ελλάδας · ','Finals with a pre-match signal · Athens time · ')+when(privateAt):
    refresh.disabled?t('Φόρτωση…','Loading…'):t('Ιδιωτικό ιστορικό','Private history')):
    (delayed?t('Αναμονή ενημέρωσης · ','Waiting for an update · '):'')+
     t('«Τελευταίο» πάνω από 3′ · Παύλα αν λείπει το σκορ','“Last” over 3 min · Dash for unavailable scores');
  if(missed&&!done)info.textContent+=' · '+t('Εκκρεμεί ενημέρωση επιμέρους σκορ.','Waiting for detailed scores.');
  if(failure)info.textContent+=' · '+t('Σφάλμα ανάγνωσης. Πάτησε ↻.','Refresh failed. Tap ↻.');
  const focus=list.contains(document.activeElement)?document.activeElement?.closest('details')?.dataset.fixture:null;
  const pos=list.scrollTop,open=new Set([...list.querySelectorAll('details[open]')].map(e=>e.dataset.fixture));
  const frag=document.createDocumentFragment();
  for(const x of selected.slice(0,limit)){
   const box=node(frag,'details');box.dataset.fixture=x.k;box.open=open.has(x.k);
   const item=node(box,'summary');
   const start=node(item,'span','','scWhen');
   node(start,'b',done?date(x.start):'LIVE');node(start,'small',when(x.start).slice(0,5));
   const teams=node(item,'span','','scTeams');
   node(teams,'small',sportOptionLabel(x.s)+' · '+(x.l||'—'));
   node(teams,'strong',x.h);node(teams,'strong',x.a);
   const pts=node(item,'span','','scPoints');
   node(pts,'small',done?(sets(x.s)?t('Σετ','Sets'):'FT'):'');
   if(x.raw){
    pts.hidden=true;node(teams,'b',x.raw,'scRaw');item.classList.add('scNative');
   }else for(const value of x.points||['–','–'])node(pts,'b',String(value));
   const sub=node(item,'span','','scMeta');
   if(x.picks.length)node(sub,'b',x.picks.length+(x.picks.length===1?t(' σήμα',' signal'):t(' σήματα',' signals')));
   const pnl=x.picks.filter(p=>p.grade.net!=null);
   if(!done)node(sub,'span',hasScore(x)?(x.old?t('Τελευταίο ','Last '):'')+when(x.at):t('Χωρίς σκορ','No score'),x.old?'scOld':'');
   else if(pnl.length){const value=pnl.reduce((s,p)=>s+p.grade.net,0);node(sub,'span',net(value)+t(' μον.',' u'),value>0?'scGood':value<0?'scBad':'')}
   else node(sub,'span',t('Χωρίς αξιολόγηση','Ungraded'));
   const detail=node(box,'div','','scExtra');
   if(x.detail)node(detail,'strong',t('Σετ · ','Sets · ')+x.detail);
   if(!done){
    if(x.raw)node(detail,'strong',t('Σκορ πηγής · ','Provider score · ')+'MoviOdds');
    if(x.clock)node(detail,'strong',x.clock);
    const link=node(detail,'a',t('Αγορές αγώνα ↗','Match markets ↗'));link.href='#match/'+x.id;
    link.onclick=()=>dialog.close();
   }
   for(const p of x.picks){
    const value=p.grade.net;
    node(detail,'div',[p.market,p.choice,Number(p.o).toFixed(2),p.book,'−'+Number(p.d).toFixed(1)+'%',when(p.sentAt),
     !done?'':value==null?t('Εκτός υπολογισμού','Ungraded'):net(value)+t(' μον.',' u')].filter(Boolean).join(' · '));
   }
  }
  if(!n&&(!done||privateAt))node(frag,'p',!done&&!lastSnapshot?t('Φόρτωση…','Loading…'):t('Δεν βρέθηκαν αγώνες.','No matches found.'));
  if(n>limit)button(frag,'scMore',t('Περισσότερα','More')+' · '+limit+' / '+n,()=>{limit+=60;render()});
  list.replaceChildren(frag);list.scrollTop=pos;
  if(focus)[...list.querySelectorAll('details')].find(d=>d.dataset.fixture===focus)?.querySelector('summary')?.focus({preventScroll:true});
 }
 function empty(){
  finished=[];groups=new Map();privateAt='';rows=[];checked=0;book.value='';
  if(show.value==='signal')show.value='';
  book.replaceChildren();book._values=null;book._label='';
  dates.replaceChildren();dates._values=null;dates._label='';
  if(done){
   for(const input of [sport,league]){input.replaceChildren();input._values=null;input._label=''}
   ft.textContent=t('Τελικά','Finals');
  }
  list.replaceChildren();toggle.hidden=true;
 }
 function select(final){
  if(done!==final){
   dates.value=show.value=book.value=league.value='';
   if(sport.value&&!(final?finished:liveRows(boardMatches,sourcesFor,groups,fixturePhase.live,scoreCache,Date.now())).some(x=>x.s===sport.value))sport.value='';
  }
  done=final;if(!done&&Date.now()-lastLabels>=30000)liveLabels();render(true);
  if(done&&!refresh.disabled&&!privateAt&&!failure)pass.focus();
 }
 async function read(password='',force=false){
  const job=++version;
  refresh.disabled=submit.disabled=true;
  failure=false;
  if(force&&!password&&!done){liveLabels();if(Date.now()-lastSnapshot>=15000)retryBoard()}
  render();
  try{
   const data=await window.scoreHistory({manualKey:password,force});
   if(job!==version||!dialog.open)return;
   if(!data)empty();
   else{groups=group(data.rows);finished=finals(groups);privateAt=data.at}
  }catch(e){if(job===version&&e?.name!=='AbortError')failure=true}
  finally{
   if(job===version&&dialog.open){
    checked=Date.now();refresh.disabled=submit.disabled=false;render();
    if(password&&!privateAt&&!failure){info.textContent=t('Ο κωδικός δεν αναγνωρίστηκε.','Incorrect password.');pass.focus()}
   }
  }
 }
 function open(){
  if(dialog.open)return;
  from=location.hash==='#scores'?'':location.hash;
  history.replaceState(history.state,'','#scores');
  done=false;failure=false;checked=0;stamp='';
  globalThis.oePage(dialog,'scores');
  liveLabels();read();
  timer=setInterval(()=>{
   if(document.hidden||!dialog.open)return;
   const value=[lastSnapshot,snapshotFailures,Math.floor(Date.now()/15000),scoreCache.size].join('/');
   if(!done&&Date.now()-lastLabels>=30000)liveLabels();
   if(!done&&stamp!==value){stamp=value;render()}
   if(!refresh.disabled&&Date.now()-checked>=300000)read();
  },2000);
 }
 function route(){
  if(location.hash==='#scores')open();
  else if(dialog.open)dialog.close();
 }
 window.addEventListener('sl-results-locked',()=>{
  empty();render();
 });
 window.addEventListener('hashchange',route);
 dialog.onclose=()=>{
  labelsRequest?.abort();labelsRequest=null;labels.clear();missed=false;lastLabels=0;
  version++;clearInterval(timer);pass.value=query.value=dates.value=sport.value=league.value=show.value='';
  if(location.hash==='#scores')history.replaceState(history.state,'',location.pathname+location.search+from);
  empty();summary.textContent=info.textContent='';ft.textContent=t('Τελικά','Finals');
 };
 sport.onchange=()=>{dates.value=league.value=book.value='';render(true)};
 league.onchange=()=>{dates.value=book.value='';render(true)};
 dates.onchange=book.onchange=show.onchange=query.oninput=()=>render(true);
 const entry=button(document.querySelector('.board-heading'),'viewScores',t('Σκορ','Scores'),open);
 document.getElementById('viewStats').before(entry);
 entry.setAttribute('aria-haspopup','dialog');entry.setAttribute('aria-controls','slScores');
 route();
})();
