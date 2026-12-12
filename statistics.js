(() => {
'use strict';
const {slText,slLocale,slEnglish}=typeof module!=='undefined' && module.exports ? require('./language.js') : window;
const sport={futbol:slText('⚽ Ποδόσφαιρο'),table_tennis:slText('🏓 Πινγκ πονγκ'),basket:slText('🏀 Μπάσκετ'),tennis:slText('🎾 Τένις')};
const books={BET365_MOVI:'bet365 AU',M8BET:'M88','1XBET':'1xBet',CROWN:'Crown',NOVA88:'Nova88',MACAU:'Macau',PINNACLE:'Pinnacle',STOIXIMAN:'Stoiximan',NOVIBET:'Novibet',PAMESTOIXIMA:'Pame Stoixima'};
const num=(n,k=2)=>n.toFixed(k).replace('.',slEnglish?'.':',');
const signed=n=>(n>0?'+':'')+num(n,3);
const percent=n=>num(n*100,1)+'%';
const bands=['<1,60','1,60 – <1,70','1,70 – <2,00','2,00 – <2,50','2,50 – 3,00','>3,00'].map(t=>slEnglish?t.replaceAll(',','.'):t);
const drops=['<10%','10 – <15%','15 – <20%','20 – <25%','25 – <30%','≥30%'];
const pair=str=>/^\d+-\d+$/.test(str)?str.split('-').map(Number):null;
function score(x){
  const r=x.r,period=x.c[2];
  if(!r)return null;
  if(x.s==='futbol'){
    if(period==='1H')return pair(r.periods?.find(p=>p.name==='1st Half')?.score);
    if(period!=='FT')return null;
    if(r.ot||r.periods?.length>2){
      const halves=['1st Half','2nd Half'].map(name=>pair(r.periods?.find(p=>p.name===name)?.score));
      return halves.every(Boolean)?[0,1].map(i=>halves[0][i]+halves[1][i]):null;
    }
    return pair(r.score);
  }
  if(x.s==='basket'&&period==='B365_GAME')return pair(r.score);
  if(!['tennis','table_tennis'].includes(x.s)||period!=='FT'||x.c[3]!=='1X2')return null;
  if(typeof r.score!=='string')return null;
  const sets=r.score.split(',').map(p=>pair(p.trim()));
  if(sets.length<2||sets.some(p=>!p||p[0]===p[1]))return null;
  const h=sets.filter(p=>p[0]>p[1]).length,a=sets.length-h;
  return h!==a&&Math.max(h,a)>=2?[h,a]:null;
}
function settle(x){
  const points=score(x),[,,,m,b,l]=x.c;
  if(!points||!(x.o>1))return {};
  const [h,a]=points;
  if(m==='1X2'&&['HOME','AWAY','DRAW'].includes(b)){
    if(x.s!=='futbol'&&h===a)return {};
    const won=b===(h>a?'HOME':h<a?'AWAY':'DRAW');
    return {points,w:won?1:0,l:won?0:1,net:won?x.o-1:-1};
  }
  if(!Number.isFinite(l)||!Number.isInteger(4*l))return {};
  const lines=[Math.floor(2*l)/2,Math.ceil(2*l)/2];
  let margins;
  if(m==='HDP'&&['HOME','AWAY'].includes(b)) margins=lines.map(v=>(b==='HOME'?h-a:a-h)+v);
  else if(m==='TOT'&&['OVER','UNDER'].includes(b)) margins=lines.map(v=>(h+a-v)*(b==='OVER'?1:-1));
  else return {};
  const w=margins.filter(v=>v>0).length/2,loss=margins.filter(v=>v<0).length/2;
  return {points,w,l:loss,net:w*(x.o-1)-loss};
}
function summary(rows){
  const done=rows.map(x=>x.grade||settle(x)).filter(g=>g.net!=null);
  const sum=k=>done.reduce((a,g)=>a+g[k],0),w=sum('w'),l=sum('l'),net=sum('net'),n=done.length;
  return {n,w,l,net,coverage:rows.length?percent(n/rows.length):'—',pending:rows.length-n,rate:w+l?percent(w/(w+l)):'—',roi:n?percent(net/n):'—'};
}
const paceLabels={sudden:slText('Απότομη'),gradual:slText('Σταδιακή'),unknown:slText('Ανεπαρκή στοιχεία')};
const paceOf=x=>['sudden','gradual'].includes(x.pace?.kind)?x.pace.kind:'unknown';
function sportGroups(rows,day){
 const sports=new Map();
 for(const x of rows){
  if(day&&!x.at.startsWith(day))continue;
  if(!sports.has(x.s))sports.set(x.s,[]);
  sports.get(x.s).push(x);
 }
 return [...sports].map(([key,list])=>({key,list,s:summary(list)}))
  .sort((a,b)=>Number(b.key==='futbol')-Number(a.key==='futbol')||b.list.length-a.list.length||String(a.key).localeCompare(String(b.key)));
}
function groupResults(rows,group,minimum=0,paceFilter=''){
 const buckets=new Map(),order=group==='band'?bands:group==='drop'?drops:null;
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
if(typeof module!=='undefined'&&module.exports){module.exports={summary,settle,groupResults,sportGroups,paceOf};return;}
const dialog=document.getElementById('slStats'), $=id=>dialog.querySelector('#'+id);
const fields=['stage','league','book','band','drop'];
const tokenName='sharpline.stats.v1';
const sportKey='sl-stats-sport';
let data,rows=[],seq=0,selected='',preferred='',scoped=[];
try{preferred=localStorage.getItem(sportKey)||''}catch{}
const date=s=>s.slice(8,10)+'/'+s.slice(5,7);
const getKey=()=>{try{return localStorage.getItem(tokenName)||''}catch{return ''}};
function fill(id,values){
 const el=$(id),old=el.value;
 el.length=1;
 for(const v of values)el.add(new Option(v,v));
 el.value=values.includes(old)?old:'';
}
function options(){
 const span=$('days').value,yday=new Date(Date.parse(data.today)-86400000).toISOString().slice(0,10);
 const day=span==='today'?data.today:span==='yesterday'?yday:null;
 const groups=sportGroups(rows,day);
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
  fill(id,id==='band'?bands:id==='drop'?drops:values);
 }
}
function cell(tr,value,style=''){
 const td=tr.insertCell();td.textContent=value;td.className=style;
}
function resultClass(n){return n>0?'plus':n<0?'minus':''}
function pick(x){
 const [,,p,m,b,l]=x.c;
 return (p==='1H'?`${slText('1ο ημ. ·')} `:'')+({HOME:x.h,AWAY:x.a,DRAW:slText('Ισοπαλία'),OVER:'Over',UNDER:'Under'}[b]||b)
  +(m==='1X2'?'':(m==='HDP'?' AH '+(l>0?'+':''):' ')+String(l).replace('.',slEnglish?'.':','));
}
function render(){
 if(!data)return;
 const paceFilter=$('paceFilter').value;
 const a=scoped.filter(x=>(!paceFilter||paceOf(x)===paceFilter)&&(!$('same').checked||x.t?.slice(0,10)===x.at.slice(0,10))&&fields.every(id=>!$(id).value||x[id]===$(id).value));
 const g=summary(a);
 $('total').textContent=g.n+' / '+a.length;
 $('resultCoverage').textContent=slText('Κάλυψη')+' · '+g.coverage;
 $('won').textContent=g.rate;
 $('roi').textContent=g.roi;
 $('net').textContent=g.n?signed(g.net):'—';
 $('roi').className=$('net').className=resultClass(g.net);
 $('note').textContent=!a.length?slText('Δεν υπάρχουν σήματα με αυτά τα φίλτρα.'):g.pending+` ${slText('χωρίς επιβεβαίωση ·')} `+g.w+` ${slText('κερδισμένες /')} `+g.l+` ${slText('χαμένες μονάδες πονταρίσματος')}`+(g.n<100?` ${slText('· Μικρό δείγμα')}`:'');
 const group=$('by').value;
 const groups=groupResults(a,group,Number($('aMin').value),paceFilter);
 $('statsTable').classList.toggle('comparePace',group==='pace');
 $('statsTable').querySelector('th').textContent=group==='pace'?slText('Ρυθμός πτώσης'):slText('Ομάδα');
 $('matrix').replaceChildren();
 if(!groups.length){
   const tr=$('matrix').insertRow();
   cell(tr,slText('Καμία ομάδα με αυτό το δείγμα.'));
   tr.cells[0].colSpan=6;
 }
 for(const {key:k,list,s} of groups){
  const tr=$('matrix').insertRow();
  cell(tr,group==='pace'?paceLabels[k]:k,group==='pace'?'pace '+k:'');
  cell(tr,s.n+' / '+list.length+(list.length?' · '+s.coverage:''));
  if(s.n<100&&list.length){
   const flag=document.createElement('span');flag.className='aFlag';flag.textContent=slText('Μικρό δείγμα');
   tr.cells[1].append(flag);
  }
  cell(tr,s.rate);cell(tr,s.pending);cell(tr,s.n?signed(s.net):'—',resultClass(s.net));cell(tr,s.roi,resultClass(s.net));
  if(group==='pace')for(const td of tr.cells)td.dataset.label=$('statsTable').tHead.rows[0].cells[td.cellIndex].textContent;
  const bar=tr.cells[2];if(s.w+s.l)bar.style.setProperty('--pct',(100*s.w/(s.w+s.l))+'%');
 }
 $('history').replaceChildren();
 let limit=0;
 for(const x of a){
  if(limit++>=150)break;
  const tr=$('history').insertRow(),v=x.grade;
  cell(tr,date(x.at)+' '+x.at.slice(11));cell(tr,x.h+' – '+x.a+' · '+x.league);cell(tr,pick(x));cell(tr,x.book);
  cell(tr,x.o==null?'—':String(x.o).replace('.',slEnglish?'.':','));cell(tr,x.d==null?'—':num(x.d,1)+'%');
  const pace=paceOf(x);
  cell(tr,paceLabels[pace],'pace '+pace);
  cell(tr,v.points?v.points.join('–'):'—');cell(tr,v.net==null?slText('Εκκρεμεί'):signed(v.net),resultClass(v.net));
 }
 $('detailCount').textContent=`${slText('Αγώνες ·')} `+Math.min(150,a.length)+` ${slText('πιο πρόσφατες επιλογές από')} `+a.length;
}
async function refresh(){
 const key=$('password').value.trim()||getKey(),request=++seq;
 if(!key){$('unlock').hidden=false;return}
 $('message').textContent=slText('Ανανέωση…');
 try{
  const {data:res,error}=await sb.rpc('stats_read',{p_key:key,p_days:Number($('days').value)||2});
  if(request!==seq||!dialog.open)return;
  if(error||!res)throw error||Error();
  data=res;
  if($('save').checked){try{localStorage.setItem(tokenName,key)}catch{}}
  $('password').value=key;$('unlock').hidden=true;$('report').hidden=false;
  rows=res.rows.map(x=>({...x,grade:settle(x),day:date(x.at),sport:typeof sportOptionLabel==='function'?sportOptionLabel(x.s):sport[x.s]||x.s,book:books[x.b]||x.b||slText('Άγνωστη'),league:x.l||slText('Άγνωστη'),
    stage:x.c[1]==='live'?'Live':'Pre-match',band:x.o==null?slText('Άγνωστη'):bands[x.o<1.6?0:x.o<1.7?1:x.o<2?2:x.o<2.5?3:x.o<=3?4:5],
    drop:x.d==null?slText('Άγνωστη'):drops[x.d<10?0:x.d<15?1:x.d<20?2:x.d<25?3:x.d<30?4:5]}));
  $('message').textContent=`${slText('Δεδομένα από')} `+(data.first?date(data.first)+'/'+data.first.slice(0,4):'—')+` ${slText('· Ώρα Ελλάδας · Ανάκτηση')} `+new Date().toLocaleTimeString(slLocale,{timeZone:'Europe/Athens'});
  options();render();
 }catch(e){
  if(request!==seq)return;
  $('report').hidden=true;$('unlock').hidden=false;
  $('message').textContent=e?.message==='locked'?slText('Ο κωδικός δεν αναγνωρίστηκε.'):slText('Αδυναμία σύνδεσης. Δοκίμασε ξανά.');
 }
}
window.refreshLeagueStats=refresh;
$('unlock').onsubmit=e=>{e.preventDefault();refresh()};
$('days').onchange=refresh;
$('again').onclick=refresh;
$('exit').onclick=()=>dialog.close();
$('lock').onclick=()=>{try{localStorage.removeItem(tokenName)}catch{}dialog.close()};
$('reset').onclick=()=>{for(const id of [...fields,'paceFilter'])$(id).value='';$('aMin').value='0';$('same').checked=false;render()};
for(const id of [...fields,'paceFilter','by','same','aMin'])$(id).onchange=render;
dialog.onclose=()=>{seq++;rows=[];scoped=[];data=null;$('report').hidden=true;$('unlock').hidden=false;$('password').value='';$('message').textContent='';$('matrix').replaceChildren();$('history').replaceChildren();$('sportTabs').replaceChildren()};
setInterval(()=>{if(dialog.open&&!$('aLeagues').hidden&&data&&!document.hidden)refresh()},300000);
})();
