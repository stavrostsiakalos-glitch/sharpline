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
function groupResults(rows,group,minimum=0){
 const buckets=new Map(),order=group==='band'?bands:group==='drop'?drops:null;
 for(const x of rows){
  const key=group==='league'?x.sport+' · '+x.league:x[group];
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push(x);
 }
 const result=[...buckets].map(([key,list])=>({key,list,s:summary(list)})).filter(r=>r.s.n>=minimum);
 if(order)result.sort((a,b)=>order.indexOf(a.key)-order.indexOf(b.key));
 if(group==='league')result.sort((a,b)=>b.s.n-a.s.n||b.list.length-a.list.length);
 return result;
}
if(typeof module!=='undefined'&&module.exports){module.exports={summary,settle,groupResults};return;}
const dialog=document.getElementById('slStats'), $=id=>dialog.querySelector('#'+id);
const fields=['sport','stage','league','book','band','drop'];
const tokenName='sharpline.stats.v1';
let data,rows=[],seq=0;
const date=s=>s.slice(8,10)+'/'+s.slice(5,7);
const getKey=()=>{try{return localStorage.getItem(tokenName)||''}catch{return ''}};
function fill(id,values){
 const el=$(id),old=el.value;
 el.length=1;
 for(const v of values)el.add(new Option(v,v));
 el.value=values.includes(old)?old:'';
}
function options(){
 for(const id of fields){
  const list=rows.filter(x=>id!=='league'||!$('sport').value||x.sport===$('sport').value);
  const values=[...new Set(list.map(x=>x[id]))].sort((a,b)=>a.localeCompare(b,'el'));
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
 const span=$('days').value,yday=new Date(Date.parse(data.today)-86400000).toISOString().slice(0,10);
 const day=span==='today'?data.today:span==='yesterday'?yday:null;
 const a=rows.filter(x=>(!day||x.at.startsWith(day))&&(!$('same').checked||x.t.slice(0,10)===x.at.slice(0,10))&&fields.every(id=>!$(id).value||x[id]===$(id).value));
 const g=summary(a);
 $('total').textContent=g.n+' / '+a.length;
 $('resultCoverage').textContent=slText('Κάλυψη')+' · '+g.coverage;
 $('won').textContent=g.rate;
 $('roi').textContent=g.roi;
 $('net').textContent=g.n?signed(g.net):'—';
 $('roi').className=$('net').className=resultClass(g.net);
 $('note').textContent=!a.length?slText('Δεν υπάρχουν σήματα με αυτά τα φίλτρα.'):g.pending+` ${slText('χωρίς επιβεβαίωση ·')} `+g.w+` ${slText('κερδισμένες /')} `+g.l+` ${slText('χαμένες μονάδες πονταρίσματος')}`+(g.n<100?` ${slText('· Μικρό δείγμα')}`:'');
 const group=$('by').value;
 const groups=groupResults(a,group,Number($('aMin').value));
 $('matrix').replaceChildren();
 if(!groups.length){
   const tr=$('matrix').insertRow();
   cell(tr,slText('Καμία ομάδα με αυτό το δείγμα.'));
   tr.cells[0].colSpan=6;
 }
 for(const {key:k,list,s} of groups){
  const tr=$('matrix').insertRow();
  cell(tr,k);cell(tr,s.n+' / '+list.length+' · '+s.coverage);
  if(s.n<100){
   const flag=document.createElement('span');flag.className='aFlag';flag.textContent=slText('Μικρό δείγμα');
   tr.cells[1].append(flag);
  }
  cell(tr,s.rate);cell(tr,s.pending);cell(tr,s.n?signed(s.net):'—',resultClass(s.net));cell(tr,s.roi,resultClass(s.net));
  const bar=tr.cells[2];if(s.w+s.l)bar.style.setProperty('--pct',(100*s.w/(s.w+s.l))+'%');
 }
 $('history').replaceChildren();
 let limit=0;
 for(const x of a){
  if(limit++>=150)break;
  const tr=$('history').insertRow(),v=x.grade;
  cell(tr,date(x.at)+' '+x.at.slice(11));cell(tr,x.h+' – '+x.a+' · '+x.league);cell(tr,pick(x));cell(tr,x.book);
  cell(tr,x.o==null?'—':String(x.o).replace('.',slEnglish?'.':','));cell(tr,x.d==null?'—':num(x.d,1)+'%');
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
  rows=res.rows.map(x=>({...x,grade:settle(x),day:date(x.at),sport:sport[x.s]||x.s,book:books[x.b]||x.b||slText('Άγνωστη'),league:x.l||slText('Άγνωστη'),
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
$('reset').onclick=()=>{for(const id of fields)$(id).value='';$('aMin').value='0';$('same').checked=false;options();render()};
for(const id of [...fields,'by','same','aMin'])$(id).onchange=()=>{if(id==='sport')options();render()};
dialog.onclose=()=>{seq++;rows=[];data=null;$('report').hidden=true;$('unlock').hidden=false;$('password').value='';$('message').textContent='';$('matrix').replaceChildren();$('history').replaceChildren()};
setInterval(()=>{if(dialog.open&&!$('aLeagues').hidden&&data&&!document.hidden)refresh()},300000);
})();
