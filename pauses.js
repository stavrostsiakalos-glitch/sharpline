(() => {
'use strict';
const {slText,slLocale,slEnglish}=typeof module!=='undefined' && module.exports ? require('./language.js') : window;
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
function status(r,t){
 switch(state(r,t)){
 case 'reopened':return `${slText('Σε αναστολή')} `+elapsed(r.started,ms(r.ended))+` ${slText('→ Άνοιξε ξανά')}`;
 case 'active':return `${slText('Σε αναστολή εδώ και')} `+elapsed(r.started,t);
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
if(typeof module!=='undefined'&&module.exports){module.exports={elapsed,state,status,group,market};return}
const $=id=>document.getElementById(id), dlg=$('pauses'),list=$('pList');
let board=[],detail=[],event=null,limit=30,seq=0,stamp=null,failed=false;
const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const label=r=>BOOKS[r.book]?.name||r.book;
function el(parent,tag,css,text){
 const n=document.createElement(tag);n.className=css;if(text!=null)n.textContent=text;parent.append(n);return n;
}
function card(rows,expanded){
 const r=rows[0],c=el(list,expanded?'article':'button','pCard'),title=el(c,'div','pLine');
 el(title,'span','pName',(sportEmoji[r.sport]||'')+' '+r.home+' – '+r.away);
 el(title,'span','',r.stage==='pre'?'Pre-match · '+time(r.start_ts).slice(0,5):'Live'+(r.score?' · '+r.score:''));
 el(c,'div','pMuted',[r.league,label(r),market(r)].filter(Boolean).join('   ·   '));
 const line=el(c,'div','pLine');
 const badge=el(line,'span',r.ended?'pGreen':state(r,now())==='active'?'pWarn':'',status(r,now()));
 if(state(r,now())==='active')badge.pause=r;
 el(line,'span','',time(r.started)+(r.ended?' → '+time(r.ended):''));
 const m=r.movement;
 if(m)el(c,'div','pPrice',time(m.at)+' · '+side(m.side)+'  '+price(m.old)+' → '+price(m.new)+'  ↓ '+pct(1-m.new/m.old)+' · '+elapsed(m.at,ms(r.started))+` ${slText('πριν την αναστολή')}`);
 if(r.ended&&r.prices)el(c,'div','pGreen',`${slText('Ξανάνοιξε  ·')}  `+Object.entries(r.prices).map(([k,v])=>side(k)+' @ '+price(v)).join('   /   '));
 if(expanded){
  if(r.full_seen)el(c,'div','pWarn',`${slText('Όλες υπό αναστολή στη')} `+label(r)+` ${slText('στις')} `+time(r.full_seen));
  return;
 }
 const peak=Math.max(...rows.map(v=>v.peak||0));
 const tags=[...new Set(rows.map(label))];
 el(c,'div','pMuted',tags.join(', ')+' · '+rows.reduce((s,v)=>s+Number(v.n),0)+` ${slText('καταγραφές')}`+(peak?` ${slText('· Μέγιστη προηγούμενη πτώση')} `+pct(peak):'')+'  ↗');
 if(rows.some(v=>v.had_full))el(c,'div','pWarn',slText('Καταγράφηκε πλήρης αναστολή στις παρακολουθούμενες αγορές'));
 c.onclick=()=>{event=r.event_id;limit=40;detail=[];dlg.scrollTop=0;list.replaceChildren();$('pFilters').hidden=true;$('pBack').hidden=false;$('pMore').hidden=true;load()};
}
function render(){
 const q=norm($('pQuery').value.trim()),stage=$('pStage').value,book=$('pBook').value;
 const rows=event?detail.slice().sort((a,b)=>sortTime(b)-sortTime(a)):board.filter(r=>
 (!stage||stage===r.stage)&&(!book||book===r.book)&&(!$('pOnly').checked||state(r,now())==='active')&&
 (!$('pFull').checked||r.had_full)&&(!$('pDrop').checked||r.peak>=.1)&&
 (!$('pStar').checked||favorites.has(leagueKey(r)))&&norm([r.home,r.away,r.league].join(' ')).includes(q));
 const groups=event?rows.map(r=>[r]):group(rows);
 list.replaceChildren();
 for(const g of groups.slice(0,limit))card(g,!!event);
 $('pMore').hidden=limit>=groups.length;
 $('pMsg').textContent=(failed?`${slText('Η ανανέωση απέτυχε.')} `:'')+groups.length+(event?` ${slText('καταγραφές · όλες οι εταιρείες και φάσεις')}`:` ${slText('αγώνες')}`)+(stamp?` ${slText('· Ενημέρωση')} `+time(stamp):'')+(event&&detail.length===2000?` ${slText('· 2.000 πιο πρόσφατες εγγραφές')}`:'');
}
async function load(){
 const request=++seq;
 if(!list.childElementCount)$('pMsg').textContent=slText('Φόρτωση αναστολών…');
 try{
  const {data,error}=await sb.rpc('pause_board',{p_event:event,p_before:null});
  if(!dlg.open||seq!==request)return;
  if(error||!Array.isArray(data?.rows))throw Error();
  stamp=data.stamp;failed=false;
  if(event)detail=data.rows;
  else{
   board=data.rows;
   const b=$('pBook'),prev=b.value;
   b.length=1;
   for(const v of [...new Set(board.map(r=>r.book))].sort())b.add(new Option(BOOKS[v]?.name||v,v));
   b.value=prev;if(!b.value)b.value='';
  }
  render();
 }catch{if(seq===request){failed=true;render()}}
}
function reset(){event=null;limit=30;$('pFilters').hidden=false;$('pBack').hidden=true;dlg.scrollTop=0;render();load()}
$('viewPauses').onclick=()=>{dlg.showModal();reset()};
$('pBack').onclick=reset;
$('pClose').onclick=()=>dlg.close();
$('pMore').onclick=()=>{limit+=40;render()};
$('pFilters').oninput=()=>{limit=30;render()};
setInterval(()=>{if(dlg.open&&!document.hidden)load()},60000);
setInterval(()=>{if(dlg.open&&!document.hidden)for(const badge of list.querySelectorAll('.pWarn')){
 if(badge.pause)badge.textContent=status(badge.pause,now());
}},1000);
if(location.hash==='#suspensions')$('viewPauses').click();
})();
