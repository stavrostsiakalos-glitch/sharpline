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
 const period=r.period==='1H'?slText('1ο ημ.'):r.period==='FT'?slText('Αγώνας'):
  !r.period||r.period==='UNSPECIFIED'?'':globalThis.marketCatalogue?.periodLabel(r.period)??r.period;
 const name=r.mtype==='HDP'?`${slText('AH γηπεδούχου')} `+(r.line>0?'+':'')+r.line:r.mtype==='TOT'?`${slText('Σύνολο')} `+r.line:r.mtype;
 return [period,name].filter(Boolean).join(' · ');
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
const $=id=>document.getElementById(id),screen=$('pauses'),list=$('pList'),filters=$('pFilters');
const boardPane=$('pBoard'),detail=$('pDetail'),baseScreen=$('dropScreen'),toggle=$('pToggle');
const comparisons=globalThis.pauseComparisons.create({read,sb,evidence});
let selected=null,panels=new Map(),renderVersion=0,returnScroll=0,expanded=false,returnUrl='';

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
const tabs=$('pTabs');
const recent=button(tabs,'',t('Reopened','Άνοιξαν ξανά'),()=>switchView(true));
const overview=button(tabs,'',t('Overview','Επισκόπηση'),()=>switchView(false));
const refresh=$('pReload');
refresh.title=t('Refresh','Ανανέωση');
refresh.setAttribute('aria-label',refresh.title);
refresh.onclick=()=>{boardPane.scrollTop=0;comparisons.clear();board=[];load()};
$('pClose').textContent='← '+t('Drops','Πτώσεις');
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
const coverage=$('pInfo');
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
// One comparison per market. Always keep the return quote visible, including
// when there was no trustworthy baseline or the historical read failed.
const teamNames=r=>r.home&&r.away?(sportEmoji[r.sport]?sportEmoji[r.sport]+' ':'')+r.home+' — '+r.away:'#'+r.event_id;
const signedLine=(r,n)=>r.mtype==='HDP'&&n>0?'+'+n:String(n);
const canCompare=r=>!r.observedOnly&&(r.ended||state(r,now())==='active'&&r.mtype!=='1X2');
function paintPrices(r,container,result,full=false){
 container.replaceChildren();
 const seen=result?.quotes||[],shifts=result?.shifts||[];
 const sides=(lines[r.mtype]||[]).filter(k=>r.ended&&valid(r.prices?.[k]));
 const pending=canCompare(r)&&!result;
 if(sides.length){
  const head=el(container,'div','pPrices pLabels');
  el(head,'span','',t('Pick','Σημείο'));
  el(head,'span','',t('Before','Πριν'));
  el(head,'span','');
  el(head,'span','',t('Reopened','Άνοιγμα'));
  el(head,'span','',t('Change','Μεταβολή'));
  for(const k of sides){
   const m=seen.find(v=>v.selection===k);
   const line=el(container,'div','pPrices');
   el(line,'span','pPick',side(k));
   el(line,'span','pBefore',m?price(m.odds_from):pending?'…':'—');
   el(line,'span','pArrow',m?'→':'');
   el(line,'strong','pAfter',price(r.prices[k]));
   const diff=m?m.odds_to/m.odds_from-1:null;
   el(line,'span',diff<0?'pGreen':diff>0?'pRise':'pFlat',m?(diff>0?'+':'')+pct(diff):'—');
   if(m&&full)el(container,'div','pTime',t('Last recorded before close','Καταγραφή πριν κλείσει')+' · '+when(m.baseline_at));
  }
 }
 for(const m of shifts){
  const shift=el(container,'div','pShift');
  el(shift,'span','pMeta',t('Main line','Κύρια γραμμή')+' · '+time(m.observed_at));
  el(shift,'b','',(r.mtype==='HDP'?'AH':'O/U')+'  '+signedLine(r,m.line_from)+' → '+signedLine(r,m.line_to));
 }
 let message='';
 if(result?.failed)message=t('Comparison unavailable. Use refresh to retry.','Η σύγκριση απέτυχε. Πάτησε ανανέωση.');
 else if(result?.partial)message=t('Incomplete price history','Ελλιπές ιστορικό τιμών');
 else if(!r.ended)message=state(r,now())==='active'?t('Waiting for reopening','Αναμονή για άνοιγμα'):t('Reopening unconfirmed','Δεν έχει επιβεβαιωθεί άνοιγμα');
 else if(!pending&&!seen.length)message=t('No verified pre-close price','Χωρίς επιβεβαιωμένη τιμή πριν κλείσει');
 if(message)el(container,'div','pMissing',message);
}
function historyButton(parent,r){
 if(!eventId)button(parent,'pMatch',t('Match history','Ιστορικό αγώνα')+' ›',()=>openMatch(r.event_id));
}
function selectRow(r){
 if(selected!==r&&panels.has(selected))panels.get(selected).card.classList.remove('sel');
 selected=r;
 detail.replaceChildren();detail.scrollTop=0;
 if(!r){
  if(!busy)el(detail,'p','pEmpty',t('No markets to display','Δεν υπάρχουν αγορές για προβολή'));
  return;
 }
 const ref=panels.get(r);
 ref.card.classList.add('sel');
 const pad=el(detail,'div','dpad');
 el(pad,'div','pMeta',[(r.stage==='live'?'Live':'Pre-match'),r.league,bookName(r.book)].filter(Boolean).join(' · '));
 el(pad,'h2','dteams',teamNames(r));
 const box=el(pad,'section','pBox');
 el(box,'h3','',market(r));
 el(box,'div','pDuration',status(r,now())).pause=r;
 const observed=r.observedOnly?t('Observed · ','Παρατήρηση · '):'';
 el(box,'div','pMeta',observed+when(r.started)+(r.ended?' → '+when(r.ended):''));
 ref.large=el(box,'div','pComparison');
 paintPrices(r,ref.large,ref.result,true);
 if(r.movement){
  const m=r.movement;
  el(box,'div','pMeta',t('Largest prior drop','Μεγαλύτερη προηγούμενη πτώση')+' · '+time(m.at)+' · '+side(m.side)+'  '+price(m.old)+' → '+price(m.new)+'  ↓ '+pct(1-m.new/m.old));
 }
 historyButton(box,r);
 const siblings=[...panels.keys()].filter(x=>x!==r&&x.event_id===r.event_id);
 if(siblings.length){
  const section=el(pad,'div','pOthers');
  el(section,'h3','',t('More from this match','Άλλες καταγραφές του αγώνα'));
  for(const item of siblings){
   const other=button(section,'pSibling','',()=>{
    selectRow(item);
    panels.get(item).card.scrollIntoView({block:'nearest'});
   });
   el(other,'span','',market(item)+' · '+bookName(item.book));
   el(other,'span','pMeta',when(item.started)+' · '+status(item,now()));
  }
 }
}
function card(r){
 const life=state(r,now()),c=el(list,'article','pCard '+life);
 const hit=button(c,'pHit','',()=>{
  if(!eventId&&window.matchMedia?.('(max-width:820px)').matches)openMatch(r.event_id);
  else selectRow(r);
 });
 hit.setAttribute('aria-label',teamNames(r)+' · '+market(r)+' · '+bookName(r.book));
 const meta=el(c,'div','pLine pMeta');
 el(meta,'span','',r.stage==='pre'?'Pre-match'+(r.start_ts?' · '+time(r.start_ts).slice(0,5):''):'Live'+(r.score?' · '+r.score:''));
 el(meta,'span','',bookName(r.book));
 el(c,'h3','mteams',teamNames(r));
 if(r.league)el(c,'div','mmeta',r.league);
 const heading=el(c,'div','pMarket');
 el(heading,'strong','',market(r));
 const badge=el(heading,'span','pBadge',status(r,now()));
 if(life==='active')badge.pause=r;
 el(c,'div','pMeta',(r.observedOnly?t('Observed · ','Παρατήρηση · '):'')+when(r.started)+(r.ended?' → '+
  (day.format(ms(r.started))===day.format(ms(r.ended))?time(r.ended):when(r.ended)):''));
 const panel=el(c,'div','pComparison');
 panels.set(r,{card:c,panel});
 paintPrices(r,panel,null);
 if(r.movement){
  const m=r.movement;
  el(c,'div','pPrior',t('Largest prior drop','Μεγαλύτερη προηγούμενη πτώση')+' · '+time(m.at)+' · '+side(m.side)+'  '+price(m.old)+' → '+price(m.new)+'  ↓ '+pct(1-m.new/m.old));
 }
 if(r.full_seen)el(c,'div','pWarn',t('All monitored markets suspended','Όλες οι παρακολουθούμενες αγορές έκλεισαν')+' · '+time(r.full_seen));
 historyButton(c,r);
}
function matches(r,q,at){
 return (!$('pStage').value||$('pStage').value===r.stage)&&(!$('pBook').value||$('pBook').value===r.book)&&
  (!pMarket.value||pMarket.value===r.period+':'+r.mtype)&&(!pMin.value||duration(r,at)>=Number(pMin.value)*60000)&&
  (isRecent||((!$('pOnly').checked||state(r,at)==='active')&&(!$('pFull').checked||r.had_full)&&(!$('pDrop').checked||r.peak>=.1)))&&
  (!$('pStar').checked||r.league&&favorites.has(leagueKey(r)))&&norm([r.home,r.away,r.league,bookName(r.book),market(r)].join(' ')).includes(q);
}
function summary(){
 const current=s=>s.selectedOptions?.[0]?.textContent;
 const opts=[$('pStage'),pMarket,$('pBook'),pMin].filter((s,i)=>i===0||i===1||s.value).map(current);
 if($('pStar').checked)opts.push('★');
 if(!isRecent)for(const id of ['pOnly','pFull','pDrop'])if($(id).checked)opts.push($(id).parentElement.textContent.trim());
 toggle.textContent=opts.filter(Boolean).join(' · ');toggle.title=toggle.textContent;
}
function render(){
 const q=norm($('pQuery').value.trim()),at=now(),version=++renderVersion;
 const items=eventId?rows.slice().sort((a,b)=>sortTime(b)-sortTime(a)):rows.filter(r=>matches(r,q,at));
 if(!eventId&&!isRecent)items.sort(order);
 list.replaceChildren();panels=new Map();
 const visible=items.slice(0,limit);
 for(const r of visible)card(r);
 selectRow(panels.has(selected)?selected:visible[0]);
 comparisons.load(visible,(r,result)=>{
  if(version!==renderVersion||screen.hidden)return;
  const entry=panels.get(r);if(!entry)return;
  entry.result=result;
  paintPrices(r,entry.panel,result);
  if(selected===r)paintPrices(r,entry.large,result,true);
 });
 $('pMore').hidden=busy||(!before&&limit>=items.length);
 $('pMore').textContent=limit<items.length?t('Show more','Περισσότερα'):t('Load older records','Παλαιότερες καταγραφές');
 const note=eventId?t('All bookmakers and stages','Όλες οι εταιρείες και φάσεις'):isRecent?
  t('Matching markets on loaded pages','Αγορές που ταιριάζουν στις φορτωμένες σελίδες'):
  t('One recent market per match, bookmaker and stage. Open history for all.','Μία πρόσφατη αγορά ανά αγώνα, εταιρεία και φάση. Όλες στο ιστορικό.');
 $('pCount').textContent=busy&&!items.length?'…':items.length+(before&&items.length?'+':'');
 $('pCount').title=note;
 $('pNote').textContent=note+(stamp?' · '+time(stamp):'');
 const msg=$('pMsg');
 msg.hidden=!busy&&!failed&&!!items.length;
 msg.textContent=failed?slText('Η ανανέωση απέτυχε.'):busy?slText('Φόρτωση κλειστών αγορών…'):
  before?t('No matches on loaded pages. Try older records.','Δεν βρέθηκαν αγορές στις φορτωμένες σελίδες. Δοκίμασε παλαιότερες καταγραφές.'):
  t('No markets match these filters.','Δεν βρέθηκαν αγορές με αυτά τα φίλτρα.');
 summary();
}
function updateBooks(){
 const entries=new Set([...board,...rows].map(r=>r.book)),box=$('pBook'),prev=box.value;
 if(prev)entries.add(prev);
 box.length=1;
 for(const b of [...entries].sort((a,b)=>bookName(a).localeCompare(bookName(b))))box.add(new Option(bookName(b),b));
 box.value=prev;
}
function setTabs(stage){
 for(const button of document.querySelectorAll('#tabs button[data-f]')){
  const active=button.dataset.f===stage;
  button.classList.toggle('on',active);button.setAttribute('aria-pressed',String(active));
 }
}
function layout(){
 const historyMode=!!eventId;
 tabs.hidden=$('pSearch').hidden=toggle.hidden=historyMode;
 filters.hidden=historyMode||!expanded;
 toggle.setAttribute('aria-expanded',String(!filters.hidden));
 $('pBack').hidden=!historyMode;
 recent.setAttribute('aria-pressed',String(isRecent));overview.setAttribute('aria-pressed',String(!isRecent));
 for(const id of ['pOnly','pFull','pDrop'])$(id).parentElement.hidden=isRecent;
 const trigger=$('filt');
 trigger.setAttribute('aria-controls','pFilters');
 trigger.setAttribute('aria-expanded',String(!filters.hidden));
 trigger.removeAttribute('aria-haspopup');
 trigger.title=t('Market filters','Φίλτρα αγορών');
 setTabs(historyMode?'':$('pStage').value);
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
   if(n!==seq||screen.hidden)return;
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
   if(n!==seq||screen.hidden)return;
   rows=rows.concat(page.rows);before=page.before;stamp=new Date(anchor).toISOString();
   updateBooks();
  }
  if(more)limit+=PAGE;
 }catch{if(n===seq)failed=true}
 finally{
  if(n===seq&&!screen.hidden){busy=false;refresh.disabled=false;render()}
 }
}
function openMatch(id){
 saved={rows,before,stamp,anchor,limit,selected,scroll:boardPane.scrollTop};
 eventId=id;boardPane.scrollTop=0;load();
}
function back(){
 ++seq;eventId=null;failed=busy=refresh.disabled=false;
 ({rows,before,stamp,anchor,limit,selected}=saved);
 layout();render();boardPane.scrollTop=saved.scroll;saved=null;
}
function switchView(next){
 if(isRecent===next)return;
 isRecent=next;boardPane.scrollTop=0;load();
}
function toggleFilters(){
 if(eventId){back();expanded=true}
 else expanded=!expanded;
 layout();boardPane.scrollTop=0;
}
function open(fromLink=false){
 if(!screen.hidden)return;
 returnScroll=baseScreen.querySelector('.board').scrollTop;
 returnUrl=location.pathname+location.search+(fromLink?'':location.hash);
 if(!fromLink)history.pushState({...history.state,slPauses:true},'','#suspensions');
 eventId=null;saved=null;board=[];selected=null;expanded=false;
 $('pStage').value=['pre','live'].includes(filter)?filter:'';
 baseScreen.hidden=true;screen.hidden=false;
 boardPane.scrollTop=0;
 $('pClose').textContent='← '+(document.querySelector('.move-modes [aria-pressed=true]')?.textContent.trim().replace(/^↘\s*/,'')||t('Drops','Πτώσεις'));
 $('pClose').focus({preventScroll:true});
 comparisons.clear();load();
}
function leave(restoreUrl=true){
 if(screen.hidden)return;
 ++seq;++renderVersion;comparisons.cancel();
 screen.hidden=true;baseScreen.hidden=false;
 const trigger=$('filt');
 trigger.setAttribute('aria-controls','cf-dialog');trigger.setAttribute('aria-expanded','false');
 trigger.setAttribute('aria-haspopup','dialog');
 trigger.title=slText('Φίλτρα σημάτων ·')+' '+sportOptionLabel(sportFilter);
 setTabs(filter);
 if(restoreUrl&&location.hash==='#suspensions'){
  const state={...history.state};delete state.slPauses;
  history.replaceState(state,'',returnUrl);
 }
 baseScreen.querySelector('.board').scrollTop=returnScroll;
 $('viewPauses').focus({preventScroll:true});
}
function navigate(next){
 if(screen.hidden)return false;
 if(next==='pre'||next==='live'){
  if(eventId)back();
  if($('pStage').value!==next){
   $('pStage').value=next;
   boardPane.scrollTop=0;load();
  }
  return true;
 }
 leave();return false;
}
$('viewPauses').onclick=()=>open();
$('pBack').onclick=back;
$('pClose').onclick=()=>leave();
toggle.onclick=toggleFilters;
$('pMore').onclick=()=>{
 const q=norm($('pQuery').value.trim()),at=now();
 if(limit<(eventId?rows:rows.filter(r=>matches(r,q,at))).length){limit+=PAGE;render()}
 else if(before&&!busy)load(true);
};
$('pQuery').oninput=()=>{limit=PAGE;render()};
filters.oninput=e=>{
 if(isRecent&&['pStage','pBook','pMarket'].includes(e.target.id))load();
 else{limit=PAGE;layout();render()}
};
globalThis.pauseView={get active(){return !screen.hidden},toggleFilters,navigate};
window.addEventListener('hashchange',()=>{
 if(location.hash==='#suspensions')open(true);
 else if(!screen.hidden)leave(false);
});
window.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||screen.hidden||document.querySelector('dialog[open]'))return;
 if(eventId)back();
 else if(expanded)toggleFilters();
 else leave();
});
// Keep timers local. A stale signal cannot keep a market marked as closed.
setInterval(()=>{
 if(screen.hidden||document.hidden)return;
 for(const badge of list.querySelectorAll('.active .pBadge')){
  if(!badge.pause)continue;
  const at=now();badge.textContent=status(badge.pause,at);
  if(state(badge.pause,at)!=='active'){render();break}
 }
 const duration=detail.querySelector('.pDuration');
 if(duration?.pause)duration.textContent=status(duration.pause,now());
},1000);
if(location.hash==='#suspensions')open(true);
})();
