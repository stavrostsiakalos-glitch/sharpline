(() => {
'use strict';
const {slText,slLocale,slEnglish}=typeof module!=='undefined' && module.exports ? require('./language.js') : window;
const sport={futbol:slText('⚽ Ποδόσφαιρο'),table_tennis:slText('🏓 Πινγκ πονγκ'),basket:slText('🏀 Μπάσκετ'),tennis:slText('🎾 Τένις')};
const num=(n,k=2)=>n.toFixed(k).replace('.',slEnglish?'.':',');
const signed=n=>(n>0?'+':'')+num(n,3);
const percent=n=>num(n*100,1)+'%';
const bands=['<1,60','1,60 – <1,70','1,70 – <2,00','2,00 – <2,50','2,50 – 3,00','>3,00'].map(t=>slEnglish?t.replaceAll(',','.'):t);
const drops=['<10%','10 – <15%','15 – <20%','20 – <25%','25 – <30%','≥30%'];
const leadBands=['0–14′','15–59′',slText('1 έως <3 ώρες'),slText('3 έως <12 ώρες'),slText('≥12 ώρες'),slText('Άγνωστη')];
const origins={mine:slText('Οι επιλογές μου'),board:slText('Πίνακας'),legacy:slText('Αρχείο')};
const outcomes={win:slText('Νίκη'),halfWin:slText('Μισή νίκη'),loss:slText('Ήττα'),halfLoss:slText('Μισή ήττα'),push:slText('Επιστροφή'),pending:slText('Εκκρεμεί'),ungraded:slText('Δεν αξιολογείται')};
function leadBand(minutes){
  if(!Number.isInteger(minutes)||minutes<0)return leadBands[5];
  return leadBands[minutes<15?0:minutes<60?1:minutes<180?2:minutes<720?3:4];
}
function marketOf(x){
  const [,,period,m]=x.c;
  const market=({'1X2':'1X2',HDP:slText('Χάντικαπ'),TOT:'Over / Under'})[m]||m;
  return (period==='1H'?slText('1ο ημίχρονο'):period==='B365_GAME'?slText('Αγώνας · bet365'):period==='GR_GAME'?slText('Αγώνας · PropLine'):period)+' · '+market;
}
function isPrematch(x){
  if(!Array.isArray(x.c)||x.c[1]!=='pre')return false;
  if(x.lead!=null)return Number.isInteger(x.lead)&&x.lead>=0;
  // Older reports have local, minute-resolution timestamps only.
  return !x.t||x.at<x.t;
}
function prematchRows(input){
  // The key deliberately excludes the bookmaker. Do this before book/league filtering.
  const first=new Map(),fixtures=new Map();
  function record(map,key,x){
    const prior=map.get(key);
    // UTC ISO strings retain microseconds. Preserve legacy minute precision
    // when an old report doesn't contain the original timestamps.
    if(!prior){map.set(key,x);return}
    const exact=x.sentAt&&prior.sentAt;
    const a=exact?x.sentAt.replace(/(Z|[+]00:00)$/,''):x.at;
    const b=exact?prior.sentAt.replace(/(Z|[+]00:00)$/,''):prior.at;
    if(a<b||(a===b&&(x.d>prior.d||x.d===prior.d&&x.c[0]<prior.c[0])))map.set(key,x);
  }
  for(const x of input)if(isPrematch(x))record(first,JSON.stringify(x.c),x);
  for(const x of first.values()){
    // Two providers sometimes assign different event IDs to an identical
    // fixture. Keep exact identities only, never infer from a partial name.
    const exact=x.origin==='board'&&x.linked&&x.kickoffAt&&x.s&&x.l&&x.h&&x.a;
    const key=exact?[x.s,x.l,x.h,x.a,x.kickoffAt,...x.c.slice(1)]:x.c;
    record(fixtures,JSON.stringify(key),x);
  }
  return [...fixtures.values()].sort((a,b)=>b.at.localeCompare(a.at));
}
const outcomeOf=g=>g.ungraded?'ungraded':g.net==null?'pending':g.w===1?'win':g.w===.5?'halfWin':g.l===1?'loss':g.l===.5?'halfLoss':'push';
function matchesOutcome(g,filter){
  if(!filter)return true;
  if(filter==='wins')return g.w>0;
  if(filter==='losses')return g.l>0;
  return outcomeOf(g)===filter;
}
const pair=str=>typeof str==='string'&&/^\s*\d{1,3}\s*-\s*\d{1,3}\s*$/.test(str)?str.split('-').map(Number):null;
function setScore(sport,str,deciding){
  const tennis=sport==='tennis';
  const bracketed=tennis&&str.startsWith('[')&&str.endsWith(']');
  const tieNote=tennis&&/\(\d{1,3}\)/.test(str);
  const raw=bracketed?str.slice(1,-1):tieNote?str.replace(/(\d)\(\d{1,3}\)/g,'$1'):str;
  const points=pair(raw);
  if(!points)return null;
  const hi=Math.max(...points),lo=Math.min(...points);
  const complete=target=>hi===target?lo<=target-2:hi>target&&hi-lo===2;
  if(sport==='volleyball')return complete(deciding?15:25)?points:null;
  if(sport==='badminton')return hi<=30&&(complete(21)||hi===30&&lo===29)?points:null;
  if(!tennis)return complete(11)?points:null;
  // Match tie-breaks can replace the final set after an even split.
  if(bracketed)return deciding&&complete(10)?points:null;
  if(hi===7&&lo===6)return points;
  if(tieNote)return null;
  return complete(6)||deciding&&complete(10)?points:null;
}
function setWinner(sport,score){
  if(typeof score!=='string')return null;
  const sets=score.split(','),wins=[0,0],max=sport==='table_tennis'?4:sport==='badminton'?2:3;
  if(sets.length<2||sets.length>2*max-1)return null;
  let winner;
  for(const [i,set] of sets.entries()){
    if(wins.includes(max))return null;
    const deciding=sport==='volleyball'?i===4:i===sets.length-1&&i>=2&&wins[0]===wins[1];
    const points=setScore(sport,set.trim(),deciding);
    if(!points)return null;
    winner=points[0]>points[1]?0:1;
    wins[winner]++;
  }
  if(sport==='volleyball'||sport==='badminton')return wins[winner]===max?wins:null;
  // A finished match must end with the eventual winner taking the last set.
  return wins[winner]>=2&&wins[winner]<=max&&wins[winner]>wins[1-winner]?wins:null;
}
// These are the exact primary matchWinner contracts in poll-moviodds/normalize.ts.
// Cricket has no reliable home/away mapping. Other providers' periods and
// alternate markets must not inherit these rules from a matching sport name.
const matchWinners=new Set(['volleyball','badminton','handball','bandy','ice_hockey','baseball',
  'american_football','australian_rules','rugby_union','rugby_league','darts','mma','esports','floorball','snooker']);
const threeWay=new Set(['futbol','handball','bandy']);
function gameWinner(s,r){
  const final=pair(r.score);
  if(!final||final[0]===final[1])return null;
  if(s==='mma'){
    if(final[0]+final[1]!==1)return null;
    if(r.fight!=null&&r.fight.result!==(final[0]?'home':'away'))return null;
  }
  if(s==='esports'&&r.periods?.length){
    // Match scores count maps, not rounds. A partial or contradictory map
    // summary cannot establish the match winner.
    const maps=[0,0];
    for(const [i,map] of r.periods.entries()){
      const rounds=pair(map?.score);
      if(map?.name!=='Map '+(i+1)||!rounds||rounds[0]===rounds[1])return null;
      maps[rounds[0]>rounds[1]?0:1]++;
    }
    if(maps.some((n,i)=>n!==final[i]))return null;
  }
  return final;
}
function score(x){
  const r=x.r,period=x.c[2];
  // The private RPC supplies only finished results. Honor explicit status
  // if present as well, even when an unfinished match carries a score.
  if(!r||r.status!=null&&r.status!=='finished'||r.periods!=null&&!Array.isArray(r.periods))return null;
  const overtime=r.ot||r.overtime||r.periods?.some(p=>/^(?:OT|ET|Overtime|Extra Time|Penalties)\b/i.test(p?.name));
  if(threeWay.has(x.s)){
    const halves=['1st Half','2nd Half'].map(name=>r.periods?.filter(p=>p?.name===name)||[]);
    if(period==='1H')return halves[0].length===1?pair(halves[0][0].score):null;
    if(period!==(x.s==='futbol'?'FT':'B365_GAME'))return null;
    const final=pair(r.score);
    if(halves.some(h=>h.length>1||h.length&&!pair(h[0].score)))return null;
    const [first,second]=halves.map(h=>pair(h[0]?.score));
    const regular=first&&second?[first[0]+second[0],first[1]+second[1]]:null;
    if(overtime||r.periods?.length>2)return regular;
    if(!final||regular&&regular.some((n,i)=>n!==final[i]))return null;
    if([first,second].some(h=>h&&h.some((n,i)=>n>final[i])))return null;
    return final;
  }
  if(x.s==='basket'&&period==='B365_GAME')return pair(r.score);
  if(overtime&&!['ice_hockey','american_football','baseball'].includes(x.s))return null;
  if(['tennis','table_tennis','volleyball','badminton'].includes(x.s))return setWinner(x.s,r.score);
  return gameWinner(x.s,r);
}
// The scoreboard always shows the fixture result, even for first-half picks.
// A result can be displayable without settling a particular contract.
function finalPoints(x){
 if(!x?.r||x.linked===false||x.r.status!=null&&x.r.status!=='finished')return null;
 return ['tennis','table_tennis','volleyball','badminton'].includes(x.s)?
   setWinner(x.s,x.r.score):pair(x.r.score);
}
function settle(x){
  if(!Array.isArray(x?.c)||x.c.length!==6||x.c[1]!=='pre'||x.linked===false)return {ungraded:true};
  const [,,period,m,b,l]=x.c;
  const supported=x.s==='futbol'&&['1H','FT'].includes(period)
    ||x.s==='basket'&&period==='B365_GAME'
    ||m==='1X2'&&(period==='B365_GAME'&&matchWinners.has(x.s)
      ||period==='FT'&&['tennis','table_tennis','volleyball'].includes(x.s));
  const side=m==='1X2'?l===null&&(['HOME','AWAY'].includes(b)||(b==='DRAW'&&threeWay.has(x.s)))
    :Number.isFinite(l)&&Number.isInteger(4*l)&&(
      m==='HDP'&&['HOME','AWAY'].includes(b)||m==='TOT'&&['OVER','UNDER'].includes(b));
  if(!supported||!side||!Number.isFinite(x.o)||x.o<=1)return {ungraded:true};
  if(!x.r)return {};
  const points=score(x);
  if(!points)return {ungraded:true};
  const [h,a]=points;
  if(!threeWay.has(x.s)&&h===a)return {ungraded:true};
  if(m==='1X2'){
    const won=b===(h>a?'HOME':h<a?'AWAY':'DRAW');
    return {points,w:won?1:0,l:won?0:1,net:won?x.o-1:-1};
  }
  const lines=[Math.floor(2*l)/2,Math.ceil(2*l)/2];
  const margins=m==='HDP'?lines.map(v=>(b==='HOME'?h-a:a-h)+v)
    :lines.map(v=>(h+a-v)*(b==='OVER'?1:-1));
  const w=margins.filter(v=>v>0).length/2,loss=margins.filter(v=>v<0).length/2;
  return {points,w,l:loss,net:w*(x.o-1)-loss};
}
function summary(rows){
  const grades=rows.map(x=>x.grade||settle(x)),done=grades.filter(g=>g.net!=null);
  const sum=k=>done.reduce((a,g)=>a+g[k],0),w=sum('w'),l=sum('l'),net=sum('net'),n=done.length;
  const wins=done.filter(g=>g.w>0).length,losses=done.filter(g=>g.l>0).length;
  const ungraded=grades.filter(g=>g.ungraded).length;
  return {n,w,l,net,wins,losses,pushes:n-wins-losses,ungraded,coverage:rows.length?percent(n/rows.length):'—',pending:rows.length-n-ungraded,rate:w+l?percent(w/(w+l)):'—',roi:n?percent(net/n):'—'};
}
const paceLabels={sudden:slText('Απότομη'),gradual:slText('Σταδιακή'),unknown:slText('Ανεπαρκή στοιχεία')};
const paceOf=x=>['sudden','gradual'].includes(x.pace?.kind)?x.pace.kind:'unknown';
function sportGroups(rows,day,origin=''){
 const sports=new Map();
 for(const x of rows){
  if(!isPrematch(x)||origin&&origin!==(x.origin||'legacy'))continue;
  if(day&&!x.at.startsWith(day))continue;
  if(!sports.has(x.s))sports.set(x.s,[]);
  sports.get(x.s).push(x);
 }
 return [...sports].map(([key,list])=>({key,list,s:summary(list)}))
  .sort((a,b)=>Number(b.key==='futbol')-Number(a.key==='futbol')||b.list.length-a.list.length||String(a.key).localeCompare(String(b.key)));
}
function groupResults(rows,group,minimum=0,paceFilter=''){
 const buckets=new Map(),order=group==='band'?bands:group==='drop'?drops:group==='leadBand'?leadBands:null;
 if(group==='pace'&&rows.length)for(const key of paceFilter?[paceFilter]:Object.keys(paceLabels))buckets.set(key,[]);
 for(const x of rows){
  const key=group==='league'?x.sport+' · '+x.league:group==='pace'?paceOf(x):x[group];
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push(x);
 }
 const result=[...buckets].map(([key,list])=>({key,list,s:summary(list)})).filter(r=>r.s.n>=minimum);
 if(order)result.sort((a,b)=>order.indexOf(a.key)-order.indexOf(b.key));
 if(group==='league')result.sort((a,b)=>b.s.n-a.s.n||b.list.length-a.list.length);
 return result;
}
if(typeof module!=='undefined'&&module.exports){module.exports={summary,settle,finalPoints,groupResults,sportGroups,paceOf,prematchRows,leadBand,marketOf,outcomeOf,matchesOutcome};return;}
const dialog=document.getElementById('slStats'), $=id=>dialog.querySelector('#'+id);
const fields=['league','book','band','drop','market','leadBand'];
const tokenName='sharpline.stats.v1';
const sportKey='sl-stats-sport';
let data,personal=[],rows=[],seq=0,selected='',preferred='',scoped=[],filtered=[],details=[],shown=0;
try{preferred=localStorage.getItem(sportKey)||''}catch{}
const date=s=>s.slice(8,10)+'/'+s.slice(5,7);
const fullDate=s=>date(s)+'/'+s.slice(0,4);
const getKey=()=>{try{return localStorage.getItem(tokenName)||''}catch{return ''}};
const decorate=list=>list.map(x=>({...x,grade:settle(x),day:date(x.at),sport:typeof sportOptionLabel==='function'?sportOptionLabel(x.s):sport[x.s]||x.s,book:bookName(x.b)||slText('Άγνωστη'),league:x.l||slText('Άγνωστη'),
    origin:x.origin||'legacy',market:marketOf(x),leadBand:leadBand(x.lead),band:x.o==null?slText('Άγνωστη'):bands[x.o<1.6?0:x.o<1.7?1:x.o<2?2:x.o<2.5?3:x.o<=3?4:5],
    drop:x.d==null?slText('Άγνωστη'):drops[x.d<10?0:x.d<15?1:x.d<20?2:x.d<25?3:x.d<30?4:5]}));
function fill(id,values){
 const el=$(id),old=el.value;
 el.length=1;
 for(const v of values)el.add(new Option(v,v));
 el.value=values.includes(old)?old:'';
}
function options(){
 const span=$('days').value,yday=new Date(Date.parse(data.today)-86400000).toISOString().slice(0,10);
 const day=span==='today'?data.today:span==='yesterday'?yday:null;
 const groups=sportGroups($('statsOrigin').value==='mine'?personal:rows,day,$('statsOrigin').value);
 const active=groups.find(g=>g.key===preferred)||groups[0];
 if(selected!==active?.key)$('league').value='';
 selected=active?.key||'';
 scoped=active?.list||[];
 const tabs=$('sportTabs');
 tabs.replaceChildren();
 for(const {key,list,s} of groups){
  const btn=document.createElement('button'),count=document.createElement('span');
  btn.type='button';btn.dataset.sport=key;
  btn.textContent=list[0].sport;
  count.textContent=s.n+'/'+list.length;
  btn.setAttribute('aria-pressed',String(selected===key));
  btn.append(count);tabs.append(btn);
  btn.onclick=()=>{
   preferred=key;
   try{localStorage.setItem(sportKey,key)}catch{}
   options();render();
   tabs.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  };
 }
 for(const id of fields){
  const values=[...new Set(scoped.map(x=>x[id]))].sort((a,b)=>a.localeCompare(b,slLocale));
  fill(id,id==='band'?bands:id==='drop'?drops:id==='leadBand'?leadBands:values);
 }
}
function rowCells(tr,table){
 const head=$(table).tHead.rows[0].cells;
 return (value,style='')=>{
  const td=tr.insertCell();td.textContent=value;td.className=style;
  td.dataset.label=head[td.cellIndex].textContent;
  return td;
 };
}
function caption(td,value){
 const tag=document.createElement('small');tag.textContent=value;td.append(tag);
}
function clvText(v){return v==null?'—':(v>0?'+':'')+percent(v)}
function resultClass(n){return n>0?'plus':n<0?'minus':''}
function pick(x){
 const [,,,m,b,l]=x.c;
 return ({HOME:x.h,AWAY:x.a,DRAW:slText('Ισοπαλία'),OVER:'Over',UNDER:'Under'}[b]||b)
  +(m==='1X2'?'':(m==='HDP'?' AH '+(l>0?'+':''):' ')+(l==null?'—':String(l).replace('.',slEnglish?'.':',')));
}
function openLeague(league){
 $('league').value=league;
 $('statsResult').value='';
 render();
 $('statsDetails').open=true;
 $('detailCount').focus({preventScroll:true});
 $('statsDetails').scrollIntoView({block:'start'});
}
function appendHistory(count=150){
 const end=Math.min(shown+count,details.length);
 const fragment=document.createDocumentFragment();
 for(;shown<end;shown++){
  const x=details[shown],v=x.grade,pace=paceOf(x);
  const tr=document.createElement('tr'),td=rowCells(tr,'historyTable');
  caption(td(date(x.at)+' '+x.at.slice(11)),origins[x.origin]);
  caption(td(x.h+' – '+x.a),x.league);
  caption(td(pick(x)),x.market);
  caption(td(outcomes[outcomeOf(v)],'outcome '+resultClass(v.net)),v.net==null?'—':signed(v.net));
  td(v.points?v.points.join('–'):'—');
  caption(td(x.o==null?'—':String(x.o).replace('.',slEnglish?'.':',')),x.book);
  caption(td(x.d==null?'—':num(x.d,1)+'%'),paceLabels[pace]);
  td(x.lead==null?'—':x.lead+'′');
  const value=prematchLearning.closing(x);
  caption(td(clvText(value),resultClass(value)),value==null?'':slText('Κλείσιμο αγοράς')+' '+num(x.close));
  fragment.append(tr);
 }
 $('history').append(fragment);
 $('historyMore').hidden=shown>=details.length;
 $('detailCount').textContent=($('league').value||slText('Πτώσεις'))+' · '+shown+' / '+details.length;
}
function renderHistory(limit=150){
 const filter=$('statsResult').value;
 details=filtered.filter(x=>matchesOutcome(x.grade,filter));
 $('history').replaceChildren();shown=0;
 $('historyEmpty').hidden=!!details.length;
 $('historyTable').hidden=!details.length;
 $('allLeagues').hidden=!$('league').value;
 appendHistory(limit);
}
function render(keepPage=false){
 if(!data)return;
 const paceFilter=$('paceFilter').value;
 const same=$('same').checked,filters=fields.map(id=>[id,$(id).value]).filter(([,v])=>v);
 const accept=x=>(!paceFilter||paceOf(x)===paceFilter)&&(!same||x.t?.slice(0,10)===x.at.slice(0,10))&&filters.every(([id,v])=>x[id]===v);
 const a=scoped.filter(accept);
 const archive=data.first?slText('Συνολικό ιστορικό από')+' '+fullDate(data.first):'';
 const sample=a.length?slText('Πρώτο σήμα στο δείγμα')+' '+fullDate(a[a.length-1].at):'';
 $('message').textContent=[archive,sample,slText('Ώρα Ελλάδας'),slText('Τελευταία ανάκτηση')+' '+data.retrieved].filter(Boolean).join(' · ');
 const g=summary(a);
 $('total').textContent=g.n+' / '+a.length;
 $('resultCoverage').textContent=slText('Κάλυψη')+' · '+g.coverage;
 $('won').textContent=g.rate;
 $('roi').textContent=g.roi;
 $('net').textContent=g.n?signed(g.net):'—';
 $('roi').className=$('net').className=resultClass(g.net);
 $('note').textContent=!a.length?slText('Δεν υπάρχουν σήματα με αυτά τα φίλτρα.'):[
  slText('Νίκες')+' '+g.wins,slText('Ήττες')+' '+g.losses,slText('Επιστροφές')+' '+g.pushes,slText('Εκκρεμή')+' '+g.pending,slText('Χωρίς αξιολόγηση')+' '+g.ungraded
 ].join(' · ')+(g.n<100?' · '+slText('Μικρό δείγμα'):'');
 const c=prematchLearning.clv(a);
 $('clvNote').textContent=slText('Μέσο CLV')+' '+clvText(c.value)+' · '+slText('Συγκρίσιμες τιμές')+' '+c.n+' / '+a.length;
 const group=$('by').value;
 const groups=groupResults(a,group,Number($('aMin').value),paceFilter);
 $('statsTable').querySelector('th').textContent=$('by').selectedOptions[0].textContent;
 $('leagueHint').hidden=group!=='league'||!groups.length;
 $('matrix').replaceChildren();
 if(!groups.length){
   const tr=$('matrix').insertRow();
   rowCells(tr,'statsTable')(slText('Καμία ομάδα με αυτό το δείγμα.'));
   tr.cells[0].colSpan=$('statsTable').tHead.rows[0].cells.length;
 }
 for(const {key:k,list,s} of groups){
  const tr=$('matrix').insertRow(),cell=rowCells(tr,'statsTable');
  if(group==='league'){
   const btn=document.createElement('button');
   btn.type='button';btn.className='leagueLink';btn.textContent=list[0].league;
   btn.setAttribute('aria-controls','statsDetails');
   btn.onclick=()=>openLeague(list[0].league);
   cell('').append(btn);
  }else cell(group==='pace'?paceLabels[k]:k,group==='pace'?'pace '+k:'');
  cell(s.n+' / '+list.length+(list.length?' · '+s.coverage:''));
  if(s.n<100&&list.length){
   const flag=document.createElement('span');flag.className='aFlag';flag.textContent=slText('Μικρό δείγμα');
   tr.cells[1].append(flag);
  }
  cell(s.rate);cell(s.wins+' / '+s.losses);cell(s.pushes);cell(s.pending+s.ungraded);cell(s.n?signed(s.net):'—',resultClass(s.net));cell(s.roi,resultClass(s.net));
  const value=prematchLearning.clv(list);
  const close=cell(clvText(value.value),resultClass(value.value));
  close.title=slText('Συγκρίσιμες τιμές')+' '+value.n+' / '+list.length;
  const bar=tr.cells[2];if(s.w+s.l)bar.style.setProperty('--pct',(100*s.w/(s.w+s.l))+'%');
 }
 filtered=a;
 renderContext(accept);
 renderHistory(keepPage?Math.max(shown,150):150);
}
const t=(el,en)=>slEnglish?en:el;
const board=window.prematchBoard,panel=window.rankPanel;
const modal=id=>document.getElementById(id);
const matches=modal('rankMatches');
const sync=window.createStatsSync(params=>{
 const read=signal=>{
  const request=sb.rpc('stats_sync',params);
  return signal&&request.abortSignal?request.abortSignal(signal):request;
 };
 return typeof boardRead==='function'?boardRead(read,25000):read();
});
let historyRows=[],boardRows=[],lastModel='',lastUpdate=0,sessionKey='',jump=null;
function brief(list){
 const g=summary(list);
 return [g.n+' / '+list.length,g.n?signed(g.net)+' '+t('μον.','units'):'—','ROI '+g.roi].join(' · ');
}
function line(parent,tag,text,cls=''){
 const el=document.createElement(tag);el.className=cls;el.textContent=text;parent.append(el);return el;
}
function showDetails(list,title){
 const ordered=[...list].sort((a,b)=>Date.parse(b.sentAt)-Date.parse(a.sentAt));
 modal('rmTitle').textContent=title;
 modal('rmSummary').textContent=brief(list);
 const host=modal('rmList'),more=modal('rmMore');
 host.replaceChildren();
 let offset=0;
 function append(){
  const fragment=document.createDocumentFragment(),end=Math.min(offset+80,ordered.length);
  for(;offset<end;offset++){
   const x=ordered[offset],g=x.grade;
   const item=document.createElement('article');
   line(item,'small',date(x.at)+' '+x.at.slice(11)+' · '+x.league+' · '+x.book);
   line(item,'strong',x.h+' – '+x.a);
   line(item,'div',[x.market,pick(x),num(x.o),'CLV '+clvText(prematchLearning.closing(x))].join(' · '));
   line(item,'b',[g.points?.join('–'),outcomes[outcomeOf(g)],g.net==null?'':signed(g.net)].filter(Boolean).join(' · '),resultClass(g.net));
   fragment.append(item);
  }
  host.append(fragment);more.hidden=offset>=ordered.length;
 }
 more.onclick=append;append();matches.showModal();matches.scrollTop=0;
}
function clearMatches(){
 modal('rmList').replaceChildren();modal('rmTitle').textContent=modal('rmSummary').textContent='';modal('rmMore').onclick=null;
}
modal('rmClose').onclick=()=>matches.close();
matches.onclose=clearMatches;
function renderContext(accept){
 const source=$('statsOrigin').value;
 $('mineHint').hidden=source!=='mine';
 if(source==='mine'){
  const span=$('days').value,yday=new Date(Date.parse(data.today)-86400000).toISOString().slice(0,10);
  const day=span==='today'?data.today:span==='yesterday'?yday:null;
  const benchmark=rows.filter(x=>x.origin==='board'&&x.s===selected&&(!day||x.at.startsWith(day))&&accept(x));
  $('mineHint').textContent=t('Οι επιλογές σου μένουν σε αυτή τη συσκευή.','Your picks stay on this device.')+' '+
   (selected?t('Πίνακας με τα ίδια φίλτρα','Board with the same filters')+' · '+brief(benchmark):
    t('Πάτησε το + στην κάρτα για να κρατήσεις την τιμή.','Use + on a card to save its price.'));
 }
 $('outcomeCheck').hidden=source!=='board';
 renderOutcomes();
}
function renderOutcomes(){
 const el=$('outcomeRows');
 el.replaceChildren();
 if(!data||$('outcomeCheck').hidden||!$('outcomeCheck').open)return;
 const results=prematchLearning.replayFast(filtered,boardRows,settle);
 if(!results.length){el.textContent=slText('Δεν υπάρχουν σήματα με αυτά τα φίλτρα.');return}
 const labels={positive:t('Θετικό ιστορικό','Positive history'),negative:t('Αρνητικό ιστορικό','Negative history'),
  unclear:t('Χωρίς σαφή τάση','No clear trend'),small:slText('Μικρό δείγμα'),few:t('Λίγα δεδομένα','Limited data')};
 const entry=(label,list)=>{
  const div=line(el,'div','','pm-summary');
  line(div,'strong',label);line(div,'span',brief(list));
 };
 line(el,'strong',t('Ιστορικό παρόμοιων αγώνων','Similar match history'));
 for(const [kind,label] of Object.entries(labels)){
  const list=results.filter(v=>v.kind===kind);
  if(list.length)entry(label,list);
 }
 const settings=board.getSettings();
 if(!settings.limit&&!settings.priceLimit)return;
 const top={league:[],price:[],both:[]};
 for(const x of results){
  const hit=board.historyFor(x.row);
  if(hit.league)top.league.push(x);
  if(hit.price)top.price.push(x);
  if(hit.league&&hit.price)top.both.push(x);
 }
 line(el,'strong',t('Σήματα με τις τωρινές ρυθμίσεις','Badges using current settings')+' · ≥'+settings.min);
 if(settings.limit)entry(slText('★ Top λίγκα')+' · '+settings.limit,top.league);
 if(settings.priceLimit)entry(slText('◆ Top εύρος')+' · '+settings.priceLimit,top.price);
 if(settings.limit&&settings.priceLimit)entry(slText('★ ◆ Και τα δύο'),top.both);
}
$('outcomeCheck').ontoggle=renderOutcomes;
panel.mount($('rankHost'),{summary,settle,showDetails,getSettings:board.getSettings,
 settingsChanged:v=>{board.settingsChanged(v);renderOutcomes()}});
function hydrate(){
 if(!data)return;
 const days=Number($('days').value)||2;
 const first=new Date(Date.parse(data.today)-(days-1)*86400000).toISOString().slice(0,10);
 rows=historyRows.filter(x=>x.at.slice(0,10)>=first);
 personal=decorate(window.myPicks?.rows(data.rows,{today:data.today,days})||[]);
 options();render(true);
}
function redraw(){
 if(typeof renderRows==='function')renderRows(false,true);
 if(typeof renderDetail==='function')renderDetail();
}
function clearReport(){
 seq++;data=null;historyRows=[];boardRows=[];rows=[];personal=[];scoped=[];filtered=[];details=[];shown=0;jump=null;
 if(matches.open)matches.close();
 clearMatches();panel.clear();
 $('report').hidden=true;$('unlock').hidden=false;$('password').value='';$('pmHint').hidden=false;
 for(const id of ['message','matrix','history','sportTabs','outcomeRows','mineHint','total','resultCoverage','won','roi','net','note','clvNote'])$(id).replaceChildren();
 for(const id of fields)$(id).length=1;
 $('detailCount').textContent=slText('Πτώσεις');
}
function lock(remove=true){
 if(remove)try{localStorage.removeItem(tokenName)}catch{}
 sessionKey='';lastModel='';lastUpdate=0;sync.clear();board.clear();clearReport();redraw();
 window.dispatchEvent(new Event('sl-results-locked'));
}
function syncBadges(result,base){
 if(lastModel===result.asOf)return;
 board.update({rows:base.filter(x=>x.origin==='board'&&x.r),settle});
 lastModel=result.asOf;redraw();
}
async function refresh({background=false,force=false,manual=false}={}){
 const key=manual?$('password').value.trim():sessionKey||getKey();
 if(!key){board.status('locked');$('unlock').hidden=false;return}
 board.status('loading');
 const request=++seq;
 if(!background)$('message').textContent=slText('Ανανέωση…');
 try{
  const res=await sync.load(key,{graded:background,force});
  if(request!==seq||!background&&!dialog.open)return;
  if(manual){
   sessionKey=key;
   if($('save').checked)try{localStorage.setItem(tokenName,key)}catch{}
  }
  lastUpdate=Date.now();
  const base=prematchRows(res.rows);
  syncBadges(res,base);
  if(background)return;
  data={...res,retrieved:new Date(res.asOf).toLocaleTimeString(slLocale,{timeZone:'Europe/Athens'})};
  historyRows=decorate(base);boardRows=historyRows.filter(x=>x.origin==='board');
  $('password').value='';$('unlock').hidden=true;$('pmHint').hidden=true;$('report').hidden=false;
  panel.update({rows:boardRows,today:data.today});
  hydrate();
  if(jump){panel.open(jump);jump=null}
 }catch(e){
  if(request!==seq||e?.name==='AbortError')return;
  const locked=e?.message==='locked';
  if(locked)lock();else board.status('retry');
  if(!background||locked)$('message').textContent=locked?slText('Ο κωδικός δεν αναγνωρίστηκε.'):slText('Αδυναμία σύνδεσης. Δοκίμασε ξανά.');
 }
}
// The results dialog shares the existing private report and its session.
window.scoreHistory=async function({manualKey='',force=false}={}){
 const key=manualKey.trim()||sessionKey||getKey();
 if(!key)return null;
 try{
  const result=await sync.load(key,{force:force||!!manualKey});
  if(manualKey)sessionKey=key;
  const list=prematchRows(result.rows).filter(x=>x.origin==='board');
  syncBadges(result,list);
  return {at:result.asOf,rows:decorate(list).map(x=>({...x,points:finalPoints(x),choice:pick(x)}))};
 }catch(e){
  if(e?.message==='locked'){lock();return null}
  throw e;
 }
};
window.openTopStats=options=>{jump=options;dialog.querySelector('[data-page="leagues"]').click()};
window.refreshLeagueStats=()=>refresh();
$('unlock').onsubmit=e=>{e.preventDefault();refresh({manual:true,force:true})};
$('days').onchange=hydrate;
$('again').onclick=()=>refresh({force:true});
$('exit').onclick=()=>dialog.close();
$('lock').onclick=()=>{lock();dialog.close()};
$('reset').onclick=()=>{for(const id of [...fields,'paceFilter','statsResult'])$(id).value='';$('aMin').value='0';$('same').checked=false;$('by').value='league';render()};
$('statsOrigin').onchange=()=>{options();render()};
$('statsResult').onchange=()=>renderHistory();
$('historyMore').onclick=()=>appendHistory();
$('allLeagues').onclick=()=>{
 const previous=$('league').value;
 $('league').value='';render();
 const link=[...$('matrix').querySelectorAll('button')].find(btn=>btn.textContent===previous);
 (link||$('league')).focus();
};
for(const id of [...fields,'paceFilter','by','same','aMin'])$(id).onchange=()=>render();
dialog.onclose=()=>{
 if(dialog.open)return;
 clearReport();
 if(!lastModel){
  board.status(sessionKey||getKey()?'loading':'locked');
  if(sessionKey||getKey())auto();
 }
};
function auto(){
 if(document.hidden)return;
 if(dialog.open&&!$('aLeagues').hidden){
  if(data&&Date.now()-lastUpdate>=290000)refresh();
 }else if((sessionKey||getKey())&&Date.now()-lastUpdate>=600000)refresh({background:true});
}
window.addEventListener('storage',e=>{
 if(e.key===tokenName||e.key===null){
  lock(false);
  if(getKey())refresh({background:!dialog.open||$('aLeagues').hidden});
 }
});
document.addEventListener('visibilitychange',auto);
if(getKey())board.status('loading');
setTimeout(auto,2200);setInterval(auto,60000);
})();
