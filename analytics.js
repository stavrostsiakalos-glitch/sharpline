// On demand only. The scanner, notification rules and saved board filters are independent.
(()=>{
'use strict';
const propLineBooks=new Set(['STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','SAZKA','UNIBET','BETMGM']);
function flowState(r,asOf){
 if(!r.book)return 'schedule';
 if(r.missing)return 'gap';
 const propLine=typeof isPropLineBook==='function' ? isPropLineBook(r.book) : propLineBooks.has(r.book)||r.book.startsWith('PL_');
 const hourly=typeof isOddsLinkBook==='function' ? isOddsLinkBook(r.book) : r.book==='PINNACLE_OL'||r.book.startsWith('OL_');
 const oddFeeds=r.book.startsWith('OF_');
 const allowance=oddFeeds?90:hourly?75:propLine?60:r.book==='BET365_MOVI'?22:r.stage==='pre'?15:6;
 const age=(asOf-Date.parse(r.received))/60000;
 if(oddFeeds&&age< -5000/60000)return 'late';
 return Number.isFinite(age)&&(hourly||oddFeeds?age<allowance:age<=allowance)?'ok':'late';
}
const sameLine=(a,b)=>a==null||b==null?a==null&&b==null:Number(a)===Number(b);
function traceData(ticks,events,choice){
 const matches=r=>['event_id','book','period','mtype','stage'].every(k=>r[k]===choice[k]);
 const all=[];
 for(const t of ticks)if(matches(t)&&choice.selection&&t.selection===choice.selection){
  const valid=sameLine(t.line,choice.line)&&Number(t.odds)>1;
  all.push({time:Date.parse(t.ts),kind:valid?'price':'break',price:valid?Number(t.odds):null,id:t.id});
 }
 for(const i of events)if(matches(i)&&sameLine(i.line,choice.line)&&['suspended','reopened'].includes(i.kind)){
  const time=Date.parse(i.ts),from=Date.parse(i.suspended_at),p=Number(i.prices?.[choice.selection]);
  all.push({time,kind:i.kind,id:i.id,price:i.kind==='reopened'&&p>1?p:null,
   from:i.kind==='reopened'&&Number.isFinite(from)&&from<=time?from:null});
 }
 const order={suspended:0,reopened:1,break:2,price:2};
 const log=[],segments=[],zones=[];
 let segment=[],blocked=false;
 for(const r of all.filter(x=>Number.isFinite(x.time)).sort((a,b)=>a.time-b.time||order[a.kind]-order[b.kind]||a.id-b.id)){
  if(r.kind!=='price'){
   if(segment.length)segments.push(segment);
   segment=[];
   if(r.kind==='break')continue;
   if(r.kind==='suspended')blocked=true;
   if(r.kind==='reopened'){
    blocked=false;
    if(r.from!=null)zones.push([r.from,r.time]);
   }
  }
  if(r.kind==='price'&&blocked)continue;
  const prev=log.at(-1);
  if(r.kind==='price'&&r.time===prev?.time&&prev.price===r.price)continue;
  log.push(r);
  if(r.price)segment.push(r);
 }
 if(segment.length)segments.push(segment);
 return {log,segments,zones};
}
function orderChoices(data){
 // Lead with a stream that has both price ticks and incidents whenever one exists.
 const rank=c=>c.selection?(c.paused?0:1):2;
 return [...data].sort((a,b)=>rank(a)-rank(b));
}
if(typeof module!=='undefined'&&module.exports){module.exports={flowState,traceData,orderChoices};return;}
const $=id=>document.getElementById(id),dialog=$('slStats');
const set=(id,t)=>$(id).textContent=t;
const n=x=>x.toLocaleString(slLocale),price=x=>x==null?'—':x.toLocaleString(slLocale,{minimumFractionDigits:2,maximumFractionDigits:3});
const dateTime=x=>x?athens.kickoff(x,Date.now(),slText('σε')).split(' · ')[0]:'—';
const moment=x=>x?(athens.today(x)?'':dateTime(x).slice(0,6))+athens.clock(x):'—';
const interval=ms=>ms<60000?Math.floor(ms/1000)+'″':Math.floor(ms/60000)+'′ '+(Math.floor(ms/1000)%60)+'″';
const unique=values=>[...new Set(values)];
function optionList(id,items,selected=$(id).value){
 const el=$(id);
 el.replaceChildren(...items.map(([v,t])=>new Option(t,String(v))));
 if(items.some(([v])=>String(v)===String(selected)))el.value=String(selected);
 el.disabled=!items.length;
}
function numbers(id,items){
 $(id).replaceChildren(...items.map(([t,v])=>{
  const box=document.createElement('div'),num=document.createElement('b');
  num.textContent=v;box.append(t,num);return box;
 }));
}
function cell(tr,t,cls){
 const td=tr.insertCell();
 if(cls){
  const span=document.createElement('span');span.className='aTag '+cls;span.textContent=t;td.append(span);
 }else td.textContent=t;
 return td;
}
function heading(titles){
 const tr=$('aHead').insertRow();
 titles.forEach(t=>{const th=document.createElement('th');th.textContent=t;tr.append(th)});
}
const loading=slText('Φόρτωση…'),failed=slText('Αδυναμία σύνδεσης. Δοκίμασε ξανά.');
const pages={coverage:'aCoverage',history:'aHistory',leagues:'aLeagues'};
let page='',returnHash='',coverVersion=0,fixtureVersion=0,menuVersion=0,traceVersion=0;
const active=p=>dialog.open&&page===p;
let coverage=null,coverageLimit=80,coverAge=0;
const external=()=>$('aSource').value==='survey';
const stateNames={gap:slText('Χωρίς νέες τιμές'),late:slText('Καθυστέρηση'),ok:slText('Πρόσφατη λήψη'),schedule:slText('Μόνο πρόγραμμα')};
const lastAge=(x,ref)=>{
 if(!x)return '—';
 const m=Math.max(0,Math.floor((ref-Date.parse(x))/60000));
 return m<1?'<1′':m<60?m+'′':Math.floor(m/60)+'h '+m%60+'′';
};
function coverageOptions(reset=true){
 const survey=external();
 $('aBook').hidden=$('aStatus').hidden=survey;
 $('aExternal').hidden=!survey;
 if(!coverage)return;
 const list=survey?coverage.extra:coverage.rows;
 const sports=unique(list.map(r=>r.sport)).sort((a,b)=>sportOptionLabel(a).localeCompare(sportOptionLabel(b),slLocale));
 optionList('aSport',[['',sportOptionLabel('')],...sports.map(s=>[s,sportOptionLabel(s)])]);
 const books=unique(coverage.rows.map(r=>r.book).filter(Boolean)).sort();
 optionList('aBook',[['',slText('Όλες οι εταιρείες')],...books.map(b=>[b,bookName(b)])]);
 renderCoverage(reset);
}
function renderCoverage(reset=true){
 if(!coverage)return;
 if(reset){coverageLimit=80;$('aBody').closest('.scroll').scrollTop=0}
 const survey=external(),{rows,extra,scanned,survey:samples}=coverage;
 const asOf=Date.parse(scanned),now=Date.parse(coverage.now)+(Date.now()-coverAge);
 const sport=$('aSport').value,book=$('aBook').value,mode=$('aStatus').value,query=$('aFind').value.trim();
 const list=(survey?extra:rows).filter(r=>(!sport||sport===r.sport)&&(!query||leagueScope.search(r,query))
    &&(survey||((!book||r.book===book)&&(!mode||(mode==='issues'?['gap','late'].includes(r.state):mode===r.state)))));
 const leagues=unique(list.map(r=>JSON.stringify([r.sport,r.league]))).length;
 const count=k=>list.filter(r=>r.state===k).length;
 $('aHead').replaceChildren();$('aBody').replaceChildren();
 if(survey){
  const scannedSports=samples.filter(r=>r.stamp),issues=samples.filter(r=>r.issue).length;
  numbers('aNumbers',[[slText('Διοργανώσεις'),n(leagues)],[slText('Αγώνες'),n(list.reduce((v,r)=>v+r.n,0))],
    [slText('Με τιμές'),n(list.reduce((v,r)=>v+r.priced,0))],[slText('Έλεγχος αθλημάτων'),scannedSports.length+' / '+samples.length]]);
  heading([slText('Διοργάνωση'),slText('Αγώνες'),slText('Με τιμές'),slText('Ώρα Ελλάδας')]);
  const s=samples.find(r=>r.normal===sport);
  set('aCaption',slText('Κυλιόμενος έλεγχος ανά άθλημα')+(s?' · '+s.n+' / '+s.available:'')+
   (issues?' · '+slText('Αποτυχίες λήψης')+' '+issues:''));
  set('aInfo','');
 }else{
  numbers('aNumbers',[[slText('Διοργανώσεις'),n(leagues)],[slText('Στοιχηματικές'),bookmakerCount(list.map(r=>r.book).filter(Boolean))],
    [slText('Πρόσφατες ροές'),n(count('ok'))],[slText('Κενά και καθυστερήσεις'),n(count('late')+count('gap'))]]);
  heading([slText('Διοργάνωση'),slText('Στοιχηματική'),slText('Κατάσταση ροής'),slText('Αγώνες'),slText('Λήψη'),slText('Ώρα τιμής')]);
  set('aCaption',(now-asOf>12*60000?slText('Παλιό στιγμιότυπο')+' · ':'')+slText('Έλεγχος ανά 5′')+' · '+moment(scanned)+' · '+slText('Ώρα Ελλάδας')+
   (coverage.pinnacle?' · Pinnacle (PinnFeed) · '+slText('Τελευταία πτώση')+' '+moment(coverage.pinnacle):''));
  set('aInfo',slText('Κάθε γραμμή αφορά μία λίγκα, εταιρεία και φάση. Καθυστέρηση μετά από 6′ live ή 15′ pre-match, 22′ για bet365 AU και 60′ για την PropLine. Η απουσία τιμών δεν σημαίνει ότι έκλεισε η αγορά. Η PinnFeed δίνει μόνο πτώσεις.')+' · OddsLink 75′ · OddFeeds 90′');
 }
 for(const r of list.slice(0,coverageLimit)){
  const tr=$('aBody').insertRow(),td=cell(tr,r.league||slText('Χωρίς όνομα διοργάνωσης')),sub=document.createElement('small');
  sub.textContent=sportOptionLabel(r.sport)+(survey?'':' · '+(r.stage==='live'?'Live':'Pre-match'));td.append(sub);
  if(survey){
   cell(tr,r.n);cell(tr,r.priced);cell(tr,moment(r.stamp),r.issue||now-Date.parse(r.stamp)>3600000?'late':'ok');
  }else{
   cell(tr,r.book?bookName(r.book):'—');
   cell(tr,stateNames[r.state]+(r.missing?' · '+lastAge(r.missing,now):''),r.state);
   cell(tr,r.n);cell(tr,moment(r.received));cell(tr,moment(r.observed));
  }
 }
 if(!list.length){const td=cell($('aBody').insertRow(),slText('Δεν βρέθηκαν αγώνες με αυτά τα φίλτρα.'));td.colSpan=survey?4:6;}
 $('aMore').hidden=list.length<=coverageLimit;
 if(!$('aMore').hidden)set('aMore',slText('Περισσότερα')+' · '+coverageLimit+' / '+list.length);
}
async function loadCoverage(automatic=false){
 const rev=++coverVersion;
 set('aCaption',loading);
 try{
  const {data,error}=await sb.rpc('analysis_coverage');
  if(rev!==coverVersion||!active('coverage'))return;
  if(error||!data)throw error;
  const when=Date.parse(data.scanned),rank={gap:0,late:1,ok:2,schedule:3};
  for(const r of data.rows)r.state=flowState(r,when);
  data.rows.sort((a,b)=>rank[a.state]-rank[b.state]||b.n-a.n||a.league.localeCompare(b.league));
  data.extra=data.survey.flatMap(s=>{
    s.normal=({soccer:'futbol',basketball:'basket'})[s.sport]||s.sport.replaceAll('-','_');
    return (s.leagues||[]).map(r=>({...r,sport:s.normal,stamp:s.stamp,issue:s.issue}));
  }).sort((a,b)=>b.n-a.n||a.league.localeCompare(b.league));
  coverage=data;coverAge=Date.now();coverageOptions(automatic!==true);
 }catch{if(rev===coverVersion)set('aCaption',failed)}
}
$('aSource').onchange=coverageOptions;
for(const id of ['aStatus','aSport','aBook'])$(id).onchange=()=>renderCoverage();
$('aFind').oninput=()=>renderCoverage();
$('aMore').onclick=()=>{coverageLimit+=100;renderCoverage(false)};
$('aReload').onclick=loadCoverage;

let catalogue=[],fixture=null,choices=[],plot=null,logLimit=80,searchTimer,indexAt=0;
const formatter=new Intl.DateTimeFormat(slLocale,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Athens'});
const dayClock=t=>formatter.format(new Date(t));
function chart(){
 if(!plot||!active('history')||$('aTrace').hidden)return;
 const {log,segments,zones}=plot;
 const wrap=$('aChart'),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 const w=Math.max(wrap.clientWidth,290),h=w<560?195:225,L=49,R=w-26,T=22,B=h-34;
 svg.setAttribute('viewBox',[0,0,w,h].join(' '));svg.setAttribute('role','img');
 svg.setAttribute('aria-label',slText('Ιστορικό αγοράς')+' · '+$('aTraceMsg').textContent);
 const add=(name,attrs,content,parent=svg)=>{
  const el=document.createElementNS(ns,name);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  if(content!=null)el.textContent=content;
  parent.append(el);return el;
 };
 const stamps=log.map(x=>x.time),prices=log.filter(x=>x.price).map(x=>x.price);
 const minTime=stamps[0],maxTime=stamps.at(-1),delta=maxTime-minTime;
 const max=Math.max(...prices),min=Math.min(...prices),pad=prices.length?Math.max(.01,(max-min)*.12):0;
 const low=prices.length?min-pad:0,high=prices.length?max+pad:1;
 const X=t=>delta?L+(R-L)*Math.max(0,Math.min(1,(t-minTime)/delta)):(L+R)/2;
 const Y=p=>B-((p-low)/(high-low))*(B-T);
 for(let i=0;i<=4;i++){
  const p=low+i*(high-low)/4;
  add('line',{x1:L,x2:R,y1:Y(p),y2:Y(p),stroke:'var(--line)','stroke-dasharray':'3 4'});
  if(prices.length)add('text',{x:L-6,y:Y(p)+4,fill:'currentColor','text-anchor':'end'},price(Math.round(p*1000)/1000));
 }
 const labels=delta>0?Math.max(1,Math.min(w<500?2:5,Math.floor(delta/1000))):0;
 for(let i=0;i<=labels;i++){
  const t=minTime+(labels?i*delta/labels:0);
  add('text',{x:X(t),y:h-12,'text-anchor':!labels?'middle':!i?'start':i===labels?'end':'middle',fill:'currentColor'},delta<360000?athens.clock(t):athens.hhmm(t));
 }
 for(const [from,to] of zones){
  if(to<minTime||from>maxTime)continue;
  add('rect',{x:X(from),width:Math.max(1,X(to)-X(from)),y:T,height:B-T,fill:'var(--warn)',opacity:.12});
 }
 for(const e of log){
  if(e.kind==='price')continue;
  const color=e.kind==='suspended'?'var(--warn)':'var(--accent)';
  const marker=add('line',{x1:X(e.time),x2:X(e.time),y1:T,y2:B,stroke:color,'stroke-width':1.5,'stroke-dasharray':'5 3'});
  add('title',{},moment(e.time)+' · '+kindName[e.kind],marker);
  add('rect',{x:X(e.time)-3,y:T-7,width:6,height:6,rx:e.kind==='suspended'?1:3,fill:color});
 }
 for(const segment of segments){
  if(segment.length>1)add('polyline',{points:segment.map(r=>X(r.time)+','+Y(r.price)).join(' '),
   stroke:'var(--you)','stroke-width':2,'stroke-linejoin':'round',fill:'none'});
  for(const r of segment){
   const dot=add('circle',{cx:X(r.time),cy:Y(r.price),r:segment.length>100?1.8:3.3,fill:r.kind==='reopened'?'var(--accent)':'var(--you)'});
   add('title',{},moment(r.time)+' · '+price(r.price),dot);
  }
 }
 if(!prices.length)add('text',{x:(L+R)/2,y:(B+T)/2,'text-anchor':'middle',fill:'currentColor'},slText('Μόνο συμβάντα'));
 wrap.replaceChildren(svg);
}
const kindName={suspended:slText('Έκλεισε'),reopened:slText('Άνοιξε ξανά'),price:slText('Απόδοση')};
function traceTable(){
 $('aLog').replaceChildren();
 for(const r of plot.log.slice(-logLimit).reverse()){
  const tr=$('aLog').insertRow();
  cell(tr,moment(r.time));cell(tr,kindName[r.kind],({suspended:'late',reopened:'ok'})[r.kind]);
  cell(tr,price(r.price));cell(tr,r.from!=null?interval(r.time-r.from):'—');
 }
 $('aOlder').hidden=plot.log.length<=logLimit;
}
function drawTrace(){
 const {log}=plot,values=log.filter(r=>r.price),first=values[0]?.price,last=values.at(-1)?.price;
 const change=last!=null&&values.length>1?((last/first-1)*100).toLocaleString(slLocale,{maximumFractionDigits:2,signDisplay:'exceptZero'})+'%':'—';
 const suspended=log.filter(r=>r.kind==='suspended').length,open=log.filter(r=>r.kind==='reopened').length;
 numbers('aPrices',[[slText('Πρώτη τιμή'),price(first)],[slText('Τελευταία τιμή'),price(last)],[slText('Μεταβολή'),change],[slText('Κλεισίματα / Νέα ανοίγματα'),suspended+' / '+open]]);
 $('aTrace').hidden=false;logLimit=80;chart();traceTable();$('aLog').closest('.scroll').scrollTop=0;
}
function noTrace(message){
 $('aTrace').hidden=true;plot=null;set('aTraceMsg',message);
}
const sameMarket=(a,b)=>a&&b&&['stage','period','mtype','selection'].every(k=>a[k]===b[k])&&sameLine(a.line,b.line);
async function fetchTrace(){
 const rev=++traceVersion,c=choices[$('aChoice').value];
 if(!fixture||!c)return;
 noTrace(loading);
 const event_id=fixture.id;
 const since=new Date(Date.now()-Number($('aRange').value)*3600000).toISOString();
 const read=(table,cols)=>paged(()=>{
  let q=sb.from(table).select('id,event_id,book,ts,period,mtype,line,stage,'+cols).eq('event_id',event_id)
   .eq('book',c.book).eq('stage',c.stage).eq('period',c.period).eq('mtype',c.mtype).gte('ts',since);
  // Keep other lines in sequence so a move away and back never draws an uninterrupted path.
  if(table==='ticks')q=q.eq('selection',c.selection);
  else q=c.line==null?q.is('line',null):q.eq('line',c.line);
  return q.order('ts').order('id');
 });
 try{
  const [ticks,events]=await Promise.all([c.selection?read('ticks','selection,odds'):[],read('market_incidents','kind,suspended_at,prices')]);
  if(!active('history')||rev!==traceVersion)return;
  plot=traceData(ticks,events,{...c,event_id});
  if(!plot.log.length)return noTrace(slText('Καμία καταγραφή στο επιλεγμένο διάστημα.'));
  set('aTraceMsg',dayClock(plot.log[0].time)+' – '+dayClock(plot.log.at(-1).time)+' · '+slText('Ώρες καταγραφής')+' · '+slText('Ώρα Ελλάδας')+' · '+slText('Έναρξη')+' '+dayClock(fixture.start_ts));
  drawTrace();
 }catch{if(rev===traceVersion)noTrace(failed)}
}
function marketOptions(prior){
 const items=[],book=$('aOperator').value;
 let selected;
 choices.forEach((c,i)=>{
  if(c.book!==book)return;
  const line=selectionLine(c.book,c.mtype,c.selection,c.line);
  let title=c.selection?marketText({...c,line},fixture):incidentMarket(c,fixture)+' · '+slText('Μόνο συμβάντα');
  if(c.mtype==='1X2'&&['1H','H1','2H','H2'].includes(c.period)){
   title=title.replace(slText('Τελικό αποτέλεσμα'),'1X2');
  }
  items.push([i,(c.paused?'⏸ ':'')+(c.stage==='pre'?'Pre-match':'Live')+' · '+title]);
  if(sameMarket(prior,c))selected=i;
 });
 optionList('aChoice',items,selected??items[0]?.[0]??'');
 if(items.length)fetchTrace();else noTrace(slText('Καμία καταγραφή στο επιλεγμένο διάστημα.'));
}
async function selectFixture(preserve=false){
 const rev=++menuVersion;traceVersion++;
 const previous=preserve?choices[$('aChoice').value]:null;
 const id=Number($('aFixture').value);
 fixture=catalogue.find(x=>x.id===id);choices=[];
 optionList('aChoice',[]);optionList('aOperator',[]);
 if(!fixture)return noTrace(slText('Δεν βρέθηκαν αγώνες με αυτά τα φίλτρα.'));
 noTrace(loading);
 try{
  const {data,error}=await sb.rpc('trace_menu',{p_id:id});
  if(!active('history')||rev!==menuVersion)return;
  if(error)throw error;
  choices=orderChoices(data);
  const books=unique(choices.map(r=>r.book));
  optionList('aOperator',books.map(b=>[b,bookName(b)]),previous?.book??books[0]);
  marketOptions(previous);
 }catch{if(rev===menuVersion)noTrace(failed)}
}
function filterFixtures(preferred){
 $('aQuery').disabled=false;
 const q=$('aQuery').value.trim(),hits=catalogue.filter(x=>leagueScope.search(x,q));
 const items=hits.slice(0,160);
 const wanted=hits.find(x=>x.id===preferred);
 if(wanted&&!items.includes(wanted))items.unshift(wanted);
 const labels=items.map(e=>[e.id,(e.pause?'⏸ ':'')+(sportEmoji[e.sport]||'🏅')+' '+e.home+' – '+e.away+' · '+e.league+' · '+dayClock(e.start_ts)+' · #'+e.id]);
 optionList('aFixture',labels,preferred??'');
 set('aHelpLabel',slText('Αγώνες')+' · '+n(hits.length));
 selectFixture(!!wanted&&fixture?.id===preferred);
}
async function loadIndex(){
 const rev=++fixtureVersion;
 menuVersion++;traceVersion++;noTrace(loading);
 $('aQuery').disabled=true;
 for(const id of ['aFixture','aOperator','aChoice'])$(id).disabled=true;
 try{
  const {data,error}=await sb.rpc('trace_index');
  if(!active('history')||rev!==fixtureVersion)return;
  if(error)throw error;
  catalogue=data.map(([id,sport,league,home,away,start_ts,pause])=>({id,sport,league:league||'',home,away,start_ts,pause}));
  indexAt=Date.now();filterFixtures(fixture?.id??(returnHash.startsWith('#match/')?cur:null));
 }catch{if(rev===fixtureVersion)noTrace(failed)}
 finally{if(rev===fixtureVersion)$('aQuery').disabled=false}
}
$('aQuery').oninput=()=>{
 clearTimeout(searchTimer);menuVersion++;traceVersion++;
 noTrace(loading);
 searchTimer=setTimeout(()=>{if(active('history'))filterFixtures()},320);
};
$('aFixture').onchange=()=>selectFixture();
$('aOperator').onchange=()=>marketOptions(choices[$('aChoice').value]);
$('aChoice').onchange=$('aRange').onchange=fetchTrace;
$('aUpdate').onclick=loadIndex;
$('aOlder').onclick=()=>{logLimit+=100;traceTable()};
if(typeof ResizeObserver!=='undefined')new ResizeObserver(chart).observe($('aChart'));

function show(p){
 const key=Object.hasOwn(pages,p)?p:'coverage';
 if(!dialog.open){
  returnHash=/^#(analytics|statistics)/.test(location.hash)?'':location.hash;
  if(returnHash.startsWith('#match/')&&cur!==fixture?.id){fixture=null;$('aQuery').value='';}
  globalThis.oePage(dialog,'analytics');
 }
 page=key;
 for(const [name,id] of Object.entries(pages))$(id).hidden=name!==key;
 for(const b of dialog.querySelectorAll('[data-page]'))b.setAttribute('aria-pressed',String(b.dataset.page===key));
 if(!returnHash||location.hash.startsWith('#analytics'))history.replaceState(history.state,'','#analytics'+(key==='coverage'?'':'/'+key));
 dialog.scrollTop=0;
 if(key==='leagues')window.refreshLeagueStats();
 else if(key==='coverage'){
   if(!coverage||Date.now()-coverAge>60000)loadCoverage();else coverageOptions();
 }else if(!catalogue.length||Date.now()-indexAt>180000)loadIndex();
 else filterFixtures(fixture?.id??(returnHash.startsWith('#match/')?cur:null));
}
function route(){
 if(location.hash==='#analytics/top')window.openTopStats({sport:'futbol',by:'league',min:1});
 else if(location.hash==='#statistics')show('leagues');
 else if(/^#analytics(\/|$)/.test(location.hash))show(location.hash.split('/')[1]);
 else if(dialog.open)dialog.close();
}
dialog.addEventListener('close',()=>{
 coverVersion++;fixtureVersion++;menuVersion++;traceVersion++;clearTimeout(searchTimer);
 if(/^#analytics(\/|$)/.test(location.hash))history.replaceState(history.state,'',location.pathname+location.search+returnHash);
});
for(const button of dialog.querySelectorAll('[data-page]'))button.onclick=()=>show(button.dataset.page);
$('viewStats').onclick=()=>show(page||'coverage');
window.addEventListener('hashchange',route);
setInterval(()=>{if(active('coverage')&&!document.hidden)loadCoverage(true)},300000);
route();
})();
