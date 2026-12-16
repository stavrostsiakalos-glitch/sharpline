// Private pre-match context. Nothing here requests prices or persists results.
(()=>{
 'use strict';
 const common=typeof module!=='undefined'&&module.exports;
 const {band,bands}=common?require('./prematch-rank.js'):globalThis.prematchRank;
 const learning=common?require('./prematch-learning.js'):globalThis.prematchLearning;
 const days90=90*86400000;
 const time=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
 const alpha=new Intl.Collator('el-GR',{numeric:true});
 const compare=(a,b)=>{
  const diff=b.net-a.net;
  if(Math.abs(diff)>Number.EPSILON*Math.max(a.n,b.n))return diff;
  return b.n-a.n||alpha.compare(a.league,b.league)||bands.indexOf(a.range)-bands.indexOf(b.range)||
    (a.league<b.league?-1:a.league>b.league?1:0);
 };
 // Store the largest selectable top list at each change. Switching limits
 // only changes the lookup, never rebuilds the whole history.
 function timeline(cap){
  const totals=new Map(),ordered=[],history=[];
  function apply(item,range,min){
   const {at,league,sign,value}=item,key=range||league;
   const prior=totals.get(key);
   const next={league,range,key,n:(prior?.n||0)+sign,net:(prior?.net||0)+sign*value};
   totals.set(key,next);
   const before=prior&&prior.n>=min&&prior.net>Number.EPSILON*prior.n;
   const after=next.n>=min&&next.net>Number.EPSILON*next.n;
   if(!before&&!after)return;
   if(before)ordered.splice(ordered.indexOf(prior),1);
   if(after){
    let lo=0,hi=ordered.length;
    while(lo<hi){
     const m=(lo+hi)>>1;
     if(compare(next,ordered[m])<0)hi=m;else lo=m+1;
    }
    ordered.splice(lo,0,next);
   }
   const last=history.at(-1),top=ordered.slice(0,cap);
   if(last&&last.top.length===top.length&&top.every((v,i)=>v===last.top[i]))return;
   if(last?.at===at)last.top=top;
   else history.push({at,top});
  }
  function lookup(stamp,key,limit){
   let lo=0,hi=history.length;
   while(lo<hi){
    const m=(lo+hi)>>1;
    // A result stamped exactly at the signal was not known beforehand.
    if(history[m].at<stamp)lo=m+1;else hi=m;
   }
   if(!lo)return null;
   const {top}=history[lo-1],place=top.findIndex(x=>x.key===key);
   return place>=0&&place<limit?{...top[place],place:place+1}:null;
  }
  return {apply,lookup};
 }
 function index(rows,settle,min){
  const sports=new Map(),changes=[];
  for(const x of rows){
   if(x.origin!=='board'||x.c?.[1]!=='pre'||!x.linked||!x.r||!x.s||
      typeof x.l!=='string'||!x.l.trim()||(x.lead!=null&&(!Number.isInteger(x.lead)||x.lead<0)))continue;
   const start=time(x.kickoffAt),sent=time(x.sentAt),known=time(x.gradedAt),range=band(x.o);
   if(!range||!(sent<start&&start<=known&&known<sent+days90))continue;
   const value=(x.grade||settle(x)).net;
   if(!Number.isFinite(value))continue;
   const change={league:x.l,sport:x.s,range,value,at:known,sign:1};
   changes.push(change,{...change,at:sent+days90,sign:-1});
  }
  changes.sort((a,b)=>a.at-b.at);
  for(const x of changes){
   if(!sports.has(x.sport))sports.set(x.sport,{leagues:timeline(5),prices:new Map()});
   const {leagues,prices}=sports.get(x.sport);
   if(!prices.has(x.league))prices.set(x.league,timeline(3));
   leagues.apply(x,'',min);
   prices.get(x.league).apply(x,x.range,min);
  }
  return function lookup(sport,league,price,at,limit,priceLimit=limit){
   const table=sports.get(sport);
   if(!table||!(limit||priceLimit)||!Number.isFinite(at)||!band(price))return {};
   return {league:table.leagues.lookup(at,league,limit),
    price:table.prices.get(league)?.lookup(at,band(price),priceLimit)};
  };
 }
 function target(e,source,row,path,now){
  if(e?.status!=='pre'||e.snapshotOnly||source?.status!=='pre'||source.snapshotOnly||
     !row||row.sourceId!==source.id||source.sport!==e.sport||row.stage!=='pre'||
     row.archived||row.archiveContext||row.lineChanged||row.incident||!row.book||
     !['logged','price'].includes(row.type)||row.baselineStage&&row.baselineStage!=='pre'||
     row.type==='price'&&row.lf!==row.lt||
     row.fixtureSnapshot&&['home','away','sport'].some(k=>row.fixtureSnapshot[k]!==source[k]))return null;
  const start=time(source.start_ts),at=time(row.ts);
  if(time(e.start_ts)!==start||row.kickoffAt!=null&&time(row.kickoffAt)!==start||
     !(at<=now&&now<start&&time(row.collectedAt??row.ts)<=now&&time(row.observedAt??row.ts)<=now))return null;
  if(!(Number.isFinite(row.of)&&row.of>row.ot&&row.ot>1)||path?.recovery)return null;
  const o=path?.end??row.ot;
  if(!band(o)||path&&!(path.first>o))return null;
  return {origin:'board',s:source.sport,l:source.league,h:source.home,a:source.away,b:row.book,
    c:[source.id,'pre',row.period,row.mtype,row.selection,row.line??null],
    // The odds tag follows the bold price. The cutoff always stays at the
    // original observation so later scores cannot leak into this signal.
    o,d:100*(1-row.ot/row.of),sentAt:row.ts,kickoffAt:source.start_ts};
 }
 if(common){module.exports={index,target};return}
 const en=!!globalThis.slEnglish,t=(el,english)=>en?english:el;
 const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
 const fmt=(n,d=2)=>n.toFixed(d).replace('.',en?'.':',');
 const units=n=>(n>0?'+':'')+fmt(n);
 const pct=v=>v==null?'—':(v>0?'+':'')+fmt(v*100,1)+'%';
 const rangeLabel=range=>range.replaceAll(' ','').replaceAll(',',en?'.':',');
 const prefKey='sl-top-badges-v2',cache=new Map(),preferences=new Map();
 const normalize=o=>({
  min:[30,50,100].includes(o?.min)?o.min:30,
  limit:[0,1,3,5].includes(o?.limit)?o.limit:5,
  priceLimit:[0,1,3].includes(o?.priceLimit)?o.priceLimit:1
 });
 let settings=normalize(),data=null,lookup=null,model=null,scope='';
 try{
  const saved=JSON.parse(localStorage.getItem(prefKey)||'null');
  if(saved)settings=normalize(saved);
  else{
   // v1 used one control for both badges. Keep disabled users opted out,
   // retain their odds limit, and expand enabled league rankings to five.
   const old=JSON.parse(localStorage.getItem('sl-top-badges-v1')||'null');
   if(old){
    settings=normalize({min:old.min,limit:old.limit===0?0:5,priceLimit:old.limit});
    localStorage.setItem(prefKey,JSON.stringify(settings));
   }
  }
 }catch{}
 const control=document.getElementById('sl-top-filter');
 const applies=()=>(typeof moveMode==='undefined'||moveMode==='drops')&&
   (typeof filter==='undefined'||!['history','live'].includes(filter));
 const delayed=()=>typeof snapshotFailures!=='undefined'&&!!snapshotFailures;
 const enabled=()=>!!model&&applies()&&!delayed();
 let availability='locked';
 function status(value){availability=value;sync()}
 const allowed=mode=>Boolean(mode==='league'?settings.limit:mode==='price'?settings.priceLimit:
   mode==='both'&&settings.limit&&settings.priceLimit);
 const active=()=>enabled()&&allowed(control?.value);
 function sync(){
  if(!control)return;
  const key='sl-top-mode:'+(typeof sportScope==='function'?sportScope():'');
  if(key!==scope){
   scope=key;
   let mode=preferences.get(key);
   if(mode==null)try{mode=localStorage.getItem(key)}catch{}
   preferences.set(key,['league','price','both'].includes(mode)?mode:'');
  }
  // An unavailable saved mode must not leave the board silently empty.
  const mode=preferences.get(key),value=allowed(mode)?mode:'';
  for(const option of control.options||[]){
   const off=!!option.value&&!allowed(option.value);
   if(option.disabled!==off||option.hidden!==off)option.disabled=option.hidden=off;
  }
  if(control.value!==value)control.value=value;
  control.hidden=!enabled()||!(settings.limit||settings.priceLimit);
  control.disabled=control.hidden;
  const state=!applies()?'inactive':delayed()?'delayed':!model?availability:control.hidden?'disabled':'ready';
  if(control.dataset&&control.dataset.topState!==state)control.dataset.topState=state;
 }
 function redraw(){
  if(typeof renderRows==='function')renderRows(false,true);
  if(typeof renderDetail==='function')renderDetail();
 }
 if(control)control.addEventListener('change',()=>{
  preferences.set(scope,control.value);
  try{localStorage.setItem(scope,control.value)}catch{}
  redraw();
 });
 function update({rows,settle}){
  const next=learning.build(rows,settle);
  lookup=index(rows,settle,settings.min);
  data={rows,settle};model=next;cache.clear();sync();
 }
 function clear(){availability='locked';data=lookup=model=null;cache.clear();sync()}
 function settingsChanged(value){
  const next=normalize({...settings,...value});
  if(data&&next.min!==settings.min)lookup=index(data.rows,data.settle,next.min);
  settings=next;
  try{localStorage.setItem(prefKey,JSON.stringify(next))}catch{}
  sync();redraw();
 }
 function current(e,row){
  if(!enabled()||!row||row.stage!=='pre')return null;
  const source=typeof eventById!=='undefined'?eventById.get(row.sourceId):e;
  if(!source)return null;
  const path=typeof pricePaths!=='undefined'?pricePaths.get(row):null;
  return target(e,source,row,path,Date.now());
 }
 function badges(x){return lookup(x.s,x.l,x.o,time(x.sentAt),settings.limit,settings.priceLimit)}
 function accepts(e,row){
  if(!active())return true;
  const x=current(e,row);if(!x)return false;
  const hits=badges(x);
  return Boolean(control.value==='both'?hits.league&&hits.price:hits[control.value]);
 }
 function badge(x,hit,kind){
  if(!hit)return '';
  const league=kind==='league';
  const label=(league?t('★ Top λίγκα','★ Top league'):'◆ Top '+rangeLabel(hit.range))+
    ((league?settings.limit:settings.priceLimit)>1?' #'+hit.place:'');
  const note=[label,x.l,units(hit.net)+' '+t('μον.','units'),hit.n+' '+t('αποτελέσματα','results'),
    t('Πριν το σήμα · Έως 90 ημέρες','Before signal · Up to 90 days')].join(' · ');
  const action={sport:x.s,league:x.l,band:league?'':hit.range,by:league?'league':'band',min:settings.min};
  return '<span class="pm-top pm-'+kind+'" role="button" tabindex="0" data-top="'+esc(JSON.stringify(action))+
   '" title="'+esc(note)+'" aria-label="'+esc(note)+'">'+esc(label)+'</span>';
 }
 function markup(e,row){
  if(!(settings.limit||settings.priceLimit))return '';
  const x=current(e,row);if(!x)return '';
  const hits=badges(x);
  return badge(x,hits.league,'league')+badge(x,hits.price,'price');
 }
 function decorate(e,row,html){
  const tags=markup(e,row);
  if(!tags)return html;
  const marker='<div class="pattern-tags">',start=html.indexOf(marker);
  const end=start<0?-1:html.indexOf('</div>',start);
  return end<0?html+'<div class="pattern-tags pm-fallback">'+tags+'</div>':
    html.slice(0,end)+tags+html.slice(end);
 }
 function chart(ctx){
  const values=[0];
  let hi=1,lo=-1;
  for(const a of ctx.list){
   const value=values.at(-1)+a.g.net;
   values.push(value);hi=Math.max(hi,value);lo=Math.min(lo,value);
  }
  const y=v=>(5+46*(hi-v)/(hi-lo)).toFixed(1),step=Math.max(1,Math.ceil(ctx.n/144));
  let path='M0 '+y(0);
  for(let i=step;i<ctx.n;i+=step)path+='L'+(280*i/ctx.n).toFixed(1)+' '+y(values[i]);
  path+='L280 '+y(ctx.net);
  const label=t('Σωρευτικό κέρδος','Cumulative return')+' · '+units(ctx.net)+' '+t('μον.','units');
  return '<svg class="pm-plot" role="img" aria-label="'+label+'" viewBox="0 0 280 56">'+
    '<path d="M0 '+y(0)+'H280" stroke="var(--muted)" stroke-dasharray="3 4"/>'+
    '<path d="'+path+'" stroke="var(--'+(ctx.net<0?'live':'accent')+')" stroke-linejoin="round" stroke-width="1.7" fill="none"/></svg>';
 }
 function extra(e,row){
  if(!model||row?.wide)return '';
  const x=current(e,row);if(!x)return '';
  const key=JSON.stringify([x.c,x.sentAt,x.kickoffAt,x.s,x.h,x.a,x.l,x.b,x.o,x.d]);
  if(cache.has(key))return cache.get(key);
  const ctx=model.compare(x);
  let html='';
  if(ctx?.n){
   const labels={
    positive:t('Θετικό ιστορικό','Positive history'),negative:t('Αρνητικό ιστορικό','Negative history'),
    unclear:t('Χωρίς σαφή τάση','No clear trend'),small:t('Μικρό δείγμα','Small sample'),few:t('Λίγα δεδομένα','Limited data')
   };
   const dims={league:t('λίγκα','league'),book:t('εταιρεία','book'),time:t('χρόνος έως την έναρξη','time to start'),drop:t('πτώση','drop')};
   const range=x.o>4?'>4,00':x.o>3?'>3,00–4,00':band(x.o);
   const enough=ctx.n>=learning.minimum;
   const title=[labels[ctx.kind],ctx.n+' '+t('αγώνες','matches')];
   if(enough)title.push('ROI '+pct(ctx.roi));
   const criteria=[t('Άθλημα, περίοδος, αγορά, σημείο και γραμμή','Sport, period, market, side and line'),
     rangeLabel(range),...ctx.scope.map(k=>dims[k])].join(' · ');
   const body=enough?'<div class="pm-metrics">'+t('Επιτυχία','Hit rate')+' '+fmt(100*ctx.rate,1)+'% · '+
    units(ctx.net)+' '+t('μον.','units')+' · CLV '+pct(ctx.clv.value)+' ('+ctx.clv.n+')</div>'+chart(ctx):
    '<p>'+t('Τα ποσοστά εμφανίζονται από 30 αγώνες.','Rates appear after 30 matches.')+'</p>';
   html='<details class="pm-context" data-pm-key="'+esc(key)+'"><summary class="pm-'+ctx.kind+'">'+
    esc(title.join(' · '))+'</summary><div>'+body+'<p>'+esc(criteria)+'</p><p>'+
    t('Μόνο διαθέσιμα αποτελέσματα πριν το σήμα, έως 90 ημέρες.','Only results available before the signal, up to 90 days.')+
    '</p></div></details>';
  }
  if(cache.size>=1000)cache.delete(cache.keys().next().value);
  cache.set(key,html);
  return html;
 }
 function activate(event){
  const tag=event.target.closest?.('[data-top].pm-top');
  if(!tag||event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  if(!enabled()||event.repeat)return;
  let request;
  try{request=JSON.parse(tag.dataset.top)}catch{return}
  if(!allowed(request?.by==='band'?'price':request?.by))return;
  globalThis.openTopStats?.(request);
 }
 const root=document.getElementById('rows');
 root?.addEventListener('click',activate,true);
 root?.addEventListener('keydown',activate,true);
 globalThis.prematchBoard={update,clear,status,settingsChanged,getSettings:()=>({...settings}),historyFor:x=>lookup?badges(x):{},sync,active,accepts,markup,extra,decorate};
})();
