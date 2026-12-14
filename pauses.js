(() => {
'use strict';
const {slText,slLocale,slEnglish}=typeof module!=='undefined' && module.exports ? require('./language.js') : window;
const t=(en,el)=>slEnglish?en:el;
const ms=Date.parse;
const now=()=>Date.now();
const fmt=new Intl.DateTimeFormat(slLocale,{timeZone:'Europe/Athens',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const time=t=>fmt.format(ms(t));
function elapsed(start,end){
 const s=Math.max(0,Math.floor((end-ms(start))/1000));
 return [s>=3600?Math.floor(s/3600)+` ${slText('ώρ.')}`:'',s>=60?Math.floor(s/60)%60+'′':'',s%60||!s?s%60+'″':''].filter(Boolean).join(' ');
}
function state(r,t){
 if(r.ended)return 'reopened';
 return r.is_active&&t-ms(r.seen)<=240000&&(r.stage==='live'||ms(r.start_ts)>t)?'active':'unknown';
}
function status(r,at){
 switch(state(r,at)){
 case 'reopened':return `${slText('Κλειστή για')} `+elapsed(r.started,ms(r.ended))+` ${slText('→ Άνοιξε ξανά')}`;
 case 'active':return `${slText('Κλειστή εδώ και')} `+elapsed(r.started,at);
 default:return slText('Χωρίς πρόσφατη επιβεβαίωση');
 }
}
const sortTime=r=>ms(r.ended||r.started);
const order=(a,b)=>Number(state(b,now())==='active')-Number(state(a,now())==='active')||sortTime(b)-sortTime(a);
function group(rows){
 const map=new Map();
 for(const r of rows.slice().sort(order)){
  if(!map.has(r.event_id))map.set(r.event_id,[]);
  map.get(r.event_id).push(r);
 }
 return [...map.values()];
}
const price=n=>Number(n).toLocaleString(slLocale,{minimumFractionDigits:2,maximumFractionDigits:3});
const pct=n=>(100*n).toFixed(1).replace('.',slEnglish?'.':',')+'%';
const side=k=>({HOME:'1',AWAY:'2',DRAW:slText('Χ'),OVER:'Over',UNDER:'Under'}[k]||k);
function market(r){
 return (r.period==='1H'?slText('1ο ημ.'):slText('Αγώνας'))+' · '+(r.mtype==='HDP'?`${slText('AH γηπεδούχου')} `+(r.line>0?'+':'')+r.line:r.mtype==='TOT'?`${slText('Σύνολο')} `+r.line:r.mtype);
}
const lines={HDP:['HOME','AWAY'],TOT:['OVER','UNDER'],'1X2':['HOME','DRAW','AWAY']};
const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>1;
const sameMarket=(a,b)=>['event_id','stage','book','period','mtype'].every(k=>a[k]===b[k])
 &&(a.archive_fixture_id==null||b.archive_fixture_id==null||a.archive_fixture_id===b.archive_fixture_id);
const sameCycle=(a,b)=>sameMarket(a,b)&&a.line===b.line&&a.suspended_at===b.suspended_at;
// Use the source's clock at both ends, or explicitly show observation times at
// both ends. A different line (even the new main line) never closes this cycle.
function reopening(row,starts,fixture){
 if(row.kind!=='reopened'||!row.suspended_at||!(ms(row.ts)>ms(row.suspended_at)))return null;
 const start=starts.find(s=>s.kind==='suspended'&&s.ts===s.suspended_at&&sameCycle(s,row));
 const exact=start&&ms(start.source_at)<ms(row.source_at);
 return {...row,home:fixture?.home,away:fixture?.away,league:fixture?.league,sport:fixture?.sport,
  start_ts:fixture?.start_ts,score:start?.score_home!=null&&start.score_away!=null?start.score_home+'–'+start.score_away:null,
  started:exact?start.source_at:row.suspended_at,ended:exact?row.source_at:row.ts,
  observedOnly:!exact,seen:row.ts};
}
function duration(r,t){
 const end=r.ended?ms(r.ended):state(r,t)==='active'?t:NaN;
 return end-ms(r.started);
}
// A drop cached by pause_board is a 60-minute peak, not the closing price.
// Compare only a matching transition at reopening. A main-line switch has
// separate evidence and cannot be converted to a price change or a reopening.
function evidence(r,moves){
 const quotes=[],shifts=[],start=ms(r.started),end=ms(r.ended);
 const until=r.ended?ms(r.ts||r.ended):ms(r.seen);
 const eligible=moves.filter(m=>sameMarket(r,m)&&m.baseline_stage===r.stage&&
  m.line_from===r.line&&ms(m.baseline_at)<=start&&ms(m.baseline_at)>=start-3600000&&
  valid(m.odds_from)&&valid(m.odds_to)&&ms(m.observed_at)>=ms(r.suspended_at||r.started));
 for(const k of lines[r.mtype]||[]){
  if(!valid(r.prices?.[k])||!r.ended||r.observedOnly)continue;
  const matches=eligible.filter(m=>m.selection===k&&m.line_to===r.line&&m.odds_to===r.prices[k]&&
   ms(m.quote_at)===end&&(!r.ts||ms(m.observed_at)===ms(r.ts)));
  if(matches.length===1)quotes.push(matches[0]);
 }
 const primary=r.mtype==='HDP'?'HOME':r.mtype==='TOT'?'OVER':null;
 if(primary&&Number.isFinite(r.line)&&!r.observedOnly){
  const changes=eligible.filter(m=>m.selection===primary&&Number.isFinite(m.line_to)&&m.line_to!==r.line&&
   ms(m.observed_at)<=until);
  if(changes.length===1)shifts.push(changes[0]);
 }
 return {quotes,shifts};
}
if(typeof module!=='undefined'&&module.exports){module.exports={elapsed,state,status,group,market,reopening,duration,evidence};return}
const $=id=>document.getElementById(id),dlg=$('pauses'),list=$('pList'),filters=$('pFilters');
const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const day=new Intl.DateTimeFormat(slLocale,{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit'});
const when=v=>day.format(ms(v))+' '+time(v);
function el(parent,tag,css,text){
 const n=document.createElement(tag);n.className=css;if(text!=null)n.textContent=text;parent.append(n);return n;
}
function button(parent,css,label,click){
 const b=el(parent,'button',css,label);b.type='button';b.onclick=click;return b;
}
function select(id,title,options){
 const s=el(filters,'select','');s.id=id;s.setAttribute('aria-label',title);
 for(const [key,text] of options)s.add(new Option(text,key));
 return s;
}
const tabs=document.createElement('div');tabs.className='pTabs';filters.before(tabs);
const recent=button(tabs,'',t('Reopened','Άνοιξαν ξανά'),()=>switchView(true));
const overview=button(tabs,'',t('Overview','Επισκόπηση'),()=>switchView(false));
const refresh=button(dlg.querySelector('.ptop'),'pReload',t('↻ Refresh','↻ Ανανέωση'),()=>{dlg.scrollTop=0;load()});
refresh.after($('pClose'));
const marketOptions=[['',t('All markets','Όλες οι αγορές')]];
for(const period of ['FT','1H'])for(const type of ['1X2','TOT','HDP']){
 const label=type==='HDP'?'Asian handicap':type==='TOT'?'Over / Under':'1X2';
 marketOptions.push([period+':'+type,(period==='FT'?slText('Αγώνας'):slText('1ο ημ.'))+' · '+label]);
}
const pMarket=select('pMarket',slText('Αγορά'),marketOptions);
const pMin=select('pMin',slText('Διάρκεια κλεισίματος'),[
 ['',t('Any duration','Κάθε διάρκεια')],...[5,15,30,60].map(n=>[n,'≥ '+n+'′'])]);
const extra=el(filters,'details','pExtra');
el(extra,'summary','',t('More filters','Περισσότερα φίλτρα'));
for(const id of ['pOnly','pFull','pDrop','pStar'])extra.append($(id).parentElement);
const coverage=dlg.querySelector(':scope > details');
el(coverage,'p','',t('Reopened shows explicit market returns. If the starting quote time is unavailable, both times are labelled as observations. Comparisons require the same selection, line and bookmaker with a baseline in the preceding hour. The main line can move while an individual line is still suspended.',
 'Οι επαναφορές αφορούν ρητό άνοιγμα αγοράς. Όπου λείπει ο χρόνος κλεισίματος της πηγής, εμφανίζονται οι ώρες παρατήρησης. Η σύγκριση απαιτεί ίδια επιλογή, γραμμή και εταιρεία με τιμή στο προηγούμενο 60λεπτο. Η κύρια γραμμή μπορεί να αλλάξει ενώ η συγκεκριμένη γραμμή παραμένει κλειστή.'));
let isRecent=true,eventId=null,board=[],rows=[],before=null,stamp,seq=0,limit=40,busy=false,failed=false;
let saved=null,anchor;
const PAGE=40,fields='id,event_id,archive_fixture_id,stage,book,period,mtype,line,ts,source_at,suspended_at,kind,prices,score_home,score_away';
async function read(query){
 const {data,error}=await boardRead(signal=>query.abortSignal(signal));
 if(error||!data)throw Error('Read failed');
 return data;
}
async function readReopens(cursor,summary,until){
 // Stable cursor even when many contracts within one match share a timestamp.
 const cutoff=new Date(until-86400000).toISOString();
 let q=sb.from('market_incidents').select(fields).eq('kind','reopened').gte('ts',cutoff)
  .lte('ts',new Date(until).toISOString()).order('ts',{ascending:false}).order('id',{ascending:false});
 if(cursor)q=q.or('ts.lt.'+cursor.ts+',and(ts.eq.'+cursor.ts+',id.lt.'+cursor.id+')');
 if($('pStage').value)q=q.eq('stage',$('pStage').value);
 if($('pBook').value)q=q.eq('book',$('pBook').value);
 if(pMarket.value){
  const [period,type]=pMarket.value.split(':');q=q.eq('period',period).eq('mtype',type);
 }
 const page=await read(q.limit(PAGE+1));
 const items=page.slice(0,PAGE),meta=new Map(summary.map(r=>[r.event_id,r]));
 if(!items.length)return {rows:[],before:null};
 const ids=[...new Set(items.map(r=>r.event_id))],unknown=ids.filter(id=>!meta.has(id));
 const dates=[...new Set(items.map(r=>r.suspended_at).filter(Boolean))];
 const [starts,fixtures]=await Promise.all([
  dates.length?read(sb.from('market_incidents').select(fields).eq('kind','suspended')
   .in('event_id',ids).in('ts',dates).limit(500)).catch(()=>[]):[],
  unknown.length?read(sb.from('events').select('id,home,away,league,sport,start_ts').in('id',unknown)):[]
 ]);
 for(const e of fixtures)meta.set(e.id,e);
 return {rows:items.map(r=>reopening(r,starts,meta.get(r.event_id))).filter(Boolean),
  before:page.length>PAGE?items.at(-1):null};
}
async function comparisons(r,panel,btn){
 btn.disabled=true;panel.hidden=false;panel.replaceChildren();
 el(panel,'div','pMuted',t('Checking prices…','Έλεγχος αποδόσεων…'));
 try{
  const moves=await read(sb.from('line_moves')
   .select('event_id,archive_fixture_id,stage,baseline_stage,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,baseline_at,observed_at,quote_at')
   .eq('event_id',r.event_id).eq('stage',r.stage).eq('book',r.book).eq('period',r.period).eq('mtype',r.mtype)
   .gte('ts',r.started).lte('ts',new Date(ms(r.ts||r.ended||r.seen)+600000).toISOString())
   .order('ts',{ascending:false}).order('id',{ascending:false}).limit(501));
  const {quotes,shifts}=evidence(r,moves);
  panel.replaceChildren();
  for(const m of quotes){
   const diff=m.odds_to/m.odds_from-1;
   el(panel,'div','pMuted',side(m.selection)+' · '+t('Before','Πριν')+' '+time(m.baseline_at)+' → '+t('Reopened','Άνοιγμα')+' '+time(r.ended));
   el(panel,'div',diff<0?'pGreen':'pPrice',price(m.odds_from)+' → '+price(m.odds_to)+'  '+(diff>0?'+':'')+pct(diff));
  }
  for(const m of shifts){
   const value=n=>r.mtype==='HDP'&&n>0?'+'+n:n;
   el(panel,'div','pMuted',t('Main line · ','Κύρια γραμμή · ')+time(m.observed_at));
   el(panel,'div','pPrice',(r.mtype==='HDP'?slText('AH γηπεδούχου'):'O/U')+'  '+value(m.line_from)+' → '+value(m.line_to));
  }
  if(r.ended&&!quotes.length)el(panel,'div','pMuted',t('No verified pre-close price for comparison.','Δεν βρέθηκε επιβεβαιωμένη τιμή πριν κλείσει για σύγκριση.'));
  if(!r.ended&&!shifts.length)el(panel,'div','pMuted',t('No confirmed main line change.','Δεν βρέθηκε επιβεβαιωμένη αλλαγή κύριας γραμμής.'));
  if(moves.length>500)el(panel,'div','pMuted',t('Latest 501 changes checked.','Ελέγχθηκαν οι τελευταίες 501 αλλαγές.'));
  btn.hidden=true;
 }catch{
  panel.textContent=slText('Η ανανέωση απέτυχε.');btn.disabled=false;
 }
}
function card(r){
 const life=state(r,now()),c=el(list,'article','pCard '+life);
 const meta=el(c,'div','pLine pMeta');
 el(meta,'span','',r.stage==='pre'?'Pre-match'+(r.start_ts?' · '+time(r.start_ts).slice(0,5):''):'Live'+(r.score?' · '+r.score:''));
 el(meta,'span','',bookName(r.book));
 el(c,'h3','pName',r.home&&r.away?(sportEmoji[r.sport]||'')+' '+r.home+' — '+r.away:'#'+r.event_id);
 if(r.league)el(c,'div','pMeta',r.league);
 const heading=el(c,'div','pLine pMarket');
 el(heading,'strong','',market(r));
 const badge=el(heading,'span','pBadge',status(r,now()));
 if(life==='active')badge.pause=r;
 el(c,'div','pMeta',(r.observedOnly?t('Observed · ','Παρατήρηση · '):'')+when(r.started)+(r.ended?' → '+
  (day.format(ms(r.started))===day.format(ms(r.ended))?time(r.ended):when(r.ended)):''));
 if(r.ended&&r.prices){
  const keys=(lines[r.mtype]||[]).filter(k=>valid(r.prices[k]));
  if(keys.length){
   const prices=el(c,'div','pQuotes');el(prices,'span','pMeta',t('At reopening','Στο άνοιγμα'));
   for(const k of keys){
    const quote=el(prices,'span','pSide',side(k)+' ');el(quote,'b','',price(r.prices[k]));
   }
  }
 }
 const m=r.movement;
 if(m)el(c,'div','pMuted',t('Largest prior drop','Μεγαλύτερη προηγούμενη πτώση')+' · '+time(m.at)+' · '+side(m.side)+'  '+price(m.old)+' → '+price(m.new)+'  ↓ '+pct(1-m.new/m.old));
 if(r.full_seen)el(c,'div','pWarn',t('All monitored markets suspended','Όλες οι παρακολουθούμενες αγορές έκλεισαν')+' · '+time(r.full_seen));
 const panel=el(c,'div','pComparison');panel.hidden=true;
 const actions=el(c,'div','pLine pActions');
 if(!r.observedOnly&&(r.ended||life==='active'&&r.mtype!=='1X2')){
  const btn=button(actions,'pCompare',r.ended?t('Compare before / after','Σύγκριση πριν / μετά'):t('Check main line','Έλεγχος κύριας γραμμής'),()=>comparisons(r,panel,btn));
 }
 if(!eventId)button(actions,'pMatch',t('Match history ↗','Ιστορικό αγώνα ↗'),()=>openMatch(r.event_id));
 if(!actions.childElementCount)actions.remove();
}
function matches(r,q,at){
 return (!$('pStage').value||$('pStage').value===r.stage)&&(!$('pBook').value||$('pBook').value===r.book)&&
  (!pMarket.value||pMarket.value===r.period+':'+r.mtype)&&(!pMin.value||duration(r,at)>=Number(pMin.value)*60000)&&
  (isRecent||((!$('pOnly').checked||state(r,at)==='active')&&(!$('pFull').checked||r.had_full)&&(!$('pDrop').checked||r.peak>=.1)))&&
  (!$('pStar').checked||r.league&&favorites.has(leagueKey(r)))&&norm([r.home,r.away,r.league,bookName(r.book),market(r)].join(' ')).includes(q);
}
function render(){
 const q=norm($('pQuery').value.trim()),at=now();
 const items=eventId?rows.slice().sort((a,b)=>sortTime(b)-sortTime(a)):rows.filter(r=>matches(r,q,at));
 if(!eventId&&!isRecent)items.sort(order);
 list.replaceChildren();
 for(const r of items.slice(0,limit))card(r);
 $('pMore').hidden=busy||(!before&&limit>=items.length);
 $('pMore').textContent=limit<items.length?t('Show more','Περισσότερα'):t('Load older records','Παλαιότερες καταγραφές');
 const note=eventId?t('All bookmakers and stages','Όλες οι εταιρείες και φάσεις'):isRecent?
  t('Matching markets on loaded pages','Αγορές που ταιριάζουν στις φορτωμένες σελίδες'):
  t('One recent market per match, bookmaker and stage. Open history for all.','Μία πρόσφατη αγορά ανά αγώνα, εταιρεία και φάση. Όλες στο ιστορικό.');
 $('pMsg').textContent=(failed?slText('Η ανανέωση απέτυχε.')+' ':'')+
  (busy?slText('Φόρτωση κλειστών αγορών…'):items.length+' · '+note+(stamp?' · '+time(stamp):''));
}
function updateBooks(){
 const entries=new Set([...board,...rows].map(r=>r.book)),box=$('pBook'),prev=box.value;
 if(prev)entries.add(prev);
 box.length=1;
 for(const b of [...entries].sort((a,b)=>bookName(a).localeCompare(bookName(b))))box.add(new Option(bookName(b),b));
 box.value=prev;
}
function layout(){
 tabs.hidden=filters.hidden=!!eventId;$('pBack').hidden=!eventId;
 recent.setAttribute('aria-pressed',String(isRecent));overview.setAttribute('aria-pressed',String(!isRecent));
 for(const id of ['pOnly','pFull','pDrop'])$(id).parentElement.hidden=isRecent;
}
async function load(more=false){
 const n=++seq,requestEvent=eventId;
 failed=false;busy=true;refresh.disabled=true;
 if(!more){rows=[];before=null;limit=PAGE;stamp=null;anchor=now()}
 layout();render();
 try{
  if(requestEvent||(!more&&(!isRecent||!board.length))){
   const data=await read(sb.rpc('pause_board',{p_event:requestEvent,p_before:more?before:null})).catch(error=>{
    // The projection can be temporarily behind. Explicit returns are also
    // independently readable, with fixture metadata from events.
    if(!requestEvent&&isRecent)return {rows:[]};
    throw error;
   });
   if(n!==seq||!dlg.open)return;
   if(!Array.isArray(data.rows))throw Error('Invalid data');
   stamp=data.stamp;
   if(requestEvent){
    rows=rows.concat(data.rows);
    before=data.rows.length===2000?data.rows.at(-1).id:null;
   }else{
    board=data.rows;updateBooks();
    if(!isRecent)rows=board;
   }
  }
  if(!requestEvent&&isRecent){
   const page=await readReopens(before,board,anchor);
   if(n!==seq||!dlg.open)return;
   rows=rows.concat(page.rows);before=page.before;stamp=new Date(anchor).toISOString();
   updateBooks();
  }
  if(more)limit+=PAGE;
 }catch{if(n===seq)failed=true}
 finally{
  if(n===seq&&dlg.open){busy=false;refresh.disabled=false;render()}
 }
}
function openMatch(id){
 saved={rows,before,stamp,anchor,limit,scroll:dlg.scrollTop};
 eventId=id;dlg.scrollTop=0;load();
}
function switchView(next){
 if(isRecent===next)return;
 isRecent=next;dlg.scrollTop=0;load();
}
$('viewPauses').onclick=()=>{eventId=null;saved=null;board=[];dlg.showModal();dlg.scrollTop=0;load()};
$('pBack').onclick=()=>{
 ++seq;eventId=null;failed=busy=refresh.disabled=false;
 ({rows,before,stamp,anchor,limit}=saved);layout();render();dlg.scrollTop=saved.scroll;saved=null;
};
$('pClose').onclick=()=>dlg.close();
dlg.addEventListener('close',()=>{++seq});
$('pMore').onclick=()=>{
 const q=norm($('pQuery').value.trim()),at=now();
 if(limit<(eventId?rows:rows.filter(r=>matches(r,q,at))).length){limit+=PAGE;render()}
 else if(before&&!busy)load(true);
};
filters.oninput=e=>{
 if(isRecent&&['pStage','pBook','pMarket'].includes(e.target.id))load();
 else{limit=PAGE;render()}
};
// Update visible timers without re-reading thousands of transitions or
// replacing expanded comparisons when the user is inspecting a match.
setInterval(()=>{
 if(!dlg.open||document.hidden)return;
 for(const badge of list.querySelectorAll('.active .pBadge')){
  if(!badge.pause)continue;
  const at=now();badge.textContent=status(badge.pause,at);
  if(state(badge.pause,at)!=='active'){
   if(!eventId&&($('pOnly').checked||pMin.value)){render();break}
   const c=badge.closest('.pCard');c.classList.replace('active','unknown');
   c.querySelector('.pCompare')?.remove();
  }
 }
},1000);
if(location.hash==='#suspensions')$('viewPauses').click();
})();
