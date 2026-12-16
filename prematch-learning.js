// Historical context for pre-match reports. All timestamps are instants.
// The model never reads a result before it was observed, even on a replay.
(()=>{
 'use strict';
 const matchWinners=new Set(['volleyball','badminton','handball','bandy','ice_hockey','baseball','american_football','australian_rules','rugby_union','rugby_league','darts','mma','esports','floorball','snooker']);
 const DAY=86400000,minimum=30,directionMinimum=100;
 const instant=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
 const validPrice=n=>Number.isFinite(n)&&n>1;
 const priceBand=n=>n<1.6?0:n<1.7?1:n<2?2:n<2.5?3:n<=3?4:n<=4?5:6;
 const size=n=>n<10?0:n<15?1:n<20?2:n<25?3:n<30?4:5;
 const tidy=v=>String(v??'').trim().normalize('NFC').replace(/\s+/g,' ').toLowerCase();
 function closing(x){
  const at=instant(x.closeAt),start=instant(x.kickoffAt);
  // close and closeAt are populated together by the matching same-book contract.
  if(x.c?.[1]!=='pre'||!validPrice(x.o)||!validPrice(x.close)||
     !(instant(x.sentAt)<at&&at<start&&start-at<=600000))return null;
  return x.o/x.close-1;
 }
 function clv(rows){
  let n=0,total=0;
  for(const x of rows){const v=closing(x);if(v!=null){n++;total+=v}}
  return {n,value:n?total/n:null};
 }
 function describe(x){
  if(x.origin!=='board'||!Array.isArray(x.c)||x.c.length!==6||x.c[1]!=='pre')return null;
  const [id,,p,m,b,l]=x.c,start=instant(x.kickoffAt),sent=instant(x.sentAt);
  if(!id||!x.s||!tidy(x.h)||!tidy(x.a)||!p||!b||!(sent<start)||!validPrice(x.o)||
     !(Number.isFinite(x.d)&&x.d>0&&x.d<100)||
     !(m==='1X2'?l===null:['HDP','TOT'].includes(m)&&Number.isFinite(l)))return null;
  const periodOK=x.s==='futbol'?['1H','FT'].includes(p):x.s==='basket'?p==='B365_GAME':
    m==='1X2'&&(p==='FT'&&['table_tennis','tennis','volleyball'].includes(x.s)||p==='B365_GAME'&&matchWinners.has(x.s));
  const sideOK=m==='1X2'?['HOME','AWAY'].includes(b)||b==='DRAW'&&['futbol','handball','bandy'].includes(x.s):
    Number.isInteger(l*4)&&(m==='HDP'?['HOME','AWAY']:['OVER','UNDER']).includes(b);
  if(!periodOK||!sideOK)return null;
  const base=JSON.stringify([x.s,p,m,b,l,priceBand(x.o)]);
  const fixture=JSON.stringify([x.s,start,tidy(x.h),tidy(x.a)]);
  const lead=(start-sent)/60000;
  return {base,fixture,sent,start,id,league:tidy(x.l),book:tidy(x.b),drop:size(x.d),
    time:lead<15?0:lead<60?1:lead<180?2:lead<720?3:4};
 }
 // Fixed priority, chosen by breadth alone. Never hunt for the most profitable subgroup.
 const levels=[
  ['league','book','time','drop'],['league','time','drop'],['time','drop'],['drop'],[]
 ];
 function historyBuckets(rows,settle,needed,descriptions){
  const buckets=new Map();
  for(const row of rows){
   // A query is often also a historical observation. Reuse its parsed fields
   // once, keeping repeated references in the input as independent candidates.
   const cached=descriptions?.get(row);
   if(cached)descriptions.delete(row);
   const f=cached||describe(row),known=instant(row.gradedAt);
   if(!f||needed&&!needed.has(f.base)||!row.linked||!row.r||!(f.start<=known))continue;
   const g=settle(row);
   if(!Number.isFinite(g.net)||!(g.w+g.l>0))continue;
   if(!buckets.has(f.base))buckets.set(f.base,[]);
   buckets.get(f.base).push(Object.assign(f,{known,g,row}));
  }
  for(const bucket of buckets.values())bucket.sort((a,b)=>a.sent-b.sent||a.id-b.id);
  return buckets;
 }
 function direction(n,net,squares){
  const roi=net/n;
  // Descriptive noise filter, not a significance test or a probability forecast.
  const se=Math.sqrt(Math.max(0,squares-n*roi**2)/(n*(n-1)));
  const kind=n<directionMinimum?'small':Math.abs(roi)<=2*se?'unclear':roi>0?'positive':'negative';
  return {roi,se,kind};
 }
 function compareBucket(t,bucket){
   const seen=new Set(),ids=new Set(),pool=[];
   for(const a of bucket){
    if(a.sent>=t.sent)break;
    if(a.known>=t.sent||a.sent<t.sent-90*DAY||a.fixture===t.fixture||a.id===t.id||
       seen.has(a.fixture)||ids.has(a.id))continue;
    seen.add(a.fixture);ids.add(a.id);pool.push(a);
   }
   let list=pool,scope=[];
   for(const keys of levels){
    if(!keys.length)break;
    if(keys.some(k=>t[k]==null||t[k]===''))continue;
    const subset=pool.filter(x=>keys.every(k=>x[k]===t[k]));
    if(subset.length>=directionMinimum){list=subset;scope=keys;break}
   }
   const n=list.length;
   if(n<minimum)return {n,scope,kind:'few'};
   let w=0,l=0,net=0,squares=0;
   for(const {g} of list){w+=g.w;l+=g.l;net+=g.net;squares+=g.net**2}
   const {roi,se,kind}=direction(n,net,squares);
   return {n,scope,kind,rate:w/(w+l),roi,net,se,clv:clv(list.map(a=>a.row)),list};
 }
 function build(rows,settle){
  const buckets=historyBuckets(rows,settle);
  function compare(target){
   const t=describe(target);
   return t?compareBucket(t,buckets.get(t.base)||[]):null;
  }
  return {compare};
 }
 // Only first eligible signal per fixture is used in the chronological check.
 // Pick it before looking at settlement, including when a later row happens to win.
 function firstSignals(rows){
  const seen=new Set(),ids=new Set();
  const series=rows.map(row=>({row,f:describe(row)})).filter(x=>x.f)
   .sort((a,b)=>a.f.sent-b.f.sent||a.f.id-b.f.id||JSON.stringify(a.row.c).localeCompare(JSON.stringify(b.row.c)));
  return series.filter(({f})=>{
   if(seen.has(f.fixture)||ids.has(f.id))return false;
   seen.add(f.fixture);ids.add(f.id);
   return true;
  });
 }
 function entry({row,f},context,settle){
  const grade=f.g||(row.linked&&row.r&&instant(row.gradedAt)>=f.start?settle(row):{});
  return {row,kind:context.kind,n:context.n,grade};
 }
 function replay(rows,model,settle){
  return firstSignals(rows).map(x=>entry(x,model.compare(x.row),settle));
 }
 // Only rows sharing an ID or a fixture can affect one another's selection.
 // Merge small components into larger ones; a unique row has no component.
 function joinAliases(a,b){
  if(!b||a.aliases&&a.aliases===b.aliases)return;
  let large=a.aliases||[a],small=b.aliases||[b];
  if(large.length<small.length)[large,small]=[small,large];
  large[0].aliases=large;
  for(const member of small){member.aliases=large;large.push(member)}
 }
 function replayWindow(bucket,queries,settle){
  const byId=new Map(),byFixture=new Map(),dirty=new Set();
  for(const [index,a] of bucket.entries()){
   a.index=index;
   joinAliases(a,byId.get(a.id));
   joinAliases(a,byFixture.get(a.fixture));
   byId.set(a.id,a);byFixture.set(a.fixture,a);
  }
  for(const a of bucket)if(a.aliases)dirty.add(a.aliases);
  for(const group of dirty)group.sort((a,b)=>a.index-b.index);
  dirty.clear();
  // Add results on their observation clock and age them out on the signal clock.
  // Retain only the count and two return moments per active scope.
  const known=bucket.slice().sort((a,b)=>a.known-b.known);
  const totals=levels.map(()=>new Map());
  const key=(a,keys)=>JSON.stringify(keys.map(k=>a[k]));
  function adjust(a,include){
   if(!!a.included===include)return;
   a.included=include;
   const d=include?1:-1,net=a.g.net;
   for(let i=0;i<levels.length;i++){
    const map=totals[i],k=key(a,levels[i]);
    let s=map.get(k);
    if(!s){s={n:0,net:0,squares:0};map.set(k,s)}
    s.n+=d;s.net+=d*net;s.squares+=d*net**2;
    if(!s.n)map.delete(k);
   }
  }
  function update(a,active){
   a.active=active;
   if(a.aliases)dirty.add(a.aliases);
   else adjust(a,active);
  }
  function reconcile(group,omit){
   const seen=new Set(),ids=new Set();
   for(const a of group){
    const take=!!a.active&&a.id!==omit&&!seen.has(a.fixture)&&!ids.has(a.id);
    if(take){seen.add(a.fixture);ids.add(a.id)}
    adjust(a,take);
   }
  }
  function context(t){
   for(let i=0;i<levels.length;i++){
    const keys=levels[i];
    if(keys.some(k=>t[k]==null||t[k]===''))continue;
    const s=totals[i].get(key(t,keys)),n=s?.n||0;
    if(keys.length&&n<directionMinimum)continue;
    if(n<minimum)return {n,kind:'few'};
    if(n<directionMinimum)return {n,kind:'small'};
    const {roi,se,kind}=direction(n,s.net,s.squares);
    // At a numerical tie, use the reference summation order for the decision.
    if(!Number.isFinite(se)||Math.abs(Math.abs(roi)-2*se)<=1e-8*Math.max(1,Math.abs(roi))){
     const exact=compareBucket(t,bucket);
     return {n:exact.n,kind:exact.kind};
    }
    return {n,kind};
   }
  }
  let arrived=0,expired=0;
  for(const x of queries){
   const t=x.f,cut=t.sent-90*DAY;
   while(expired<bucket.length&&bucket[expired].sent<cut)update(bucket[expired++],false);
   while(arrived<known.length&&known[arrived].known<t.sent){
    const a=known[arrived++];
    if(a.sent>=cut)update(a,true);
   }
   for(const group of dirty)reconcile(group);
   dirty.clear();
   // An identical fixture cannot have settled before its own future kickoff.
   // A rescheduled match can reuse its ID, so exclude it before deduplication.
   const same=byId.get(t.id);
   if(same?.aliases)reconcile(same.aliases,t.id);
   else if(same?.active)adjust(same,false);
   x.result=entry(x,context(t),settle);
   if(same?.aliases)reconcile(same.aliases);
   else if(same?.active)adjust(same,true);
  }
 }
 function replayFast(queries,history,settle){
  const series=firstSignals(queries),groups=new Map();
  for(const x of series){
   if(!groups.has(x.f.base))groups.set(x.f.base,[]);
   groups.get(x.f.base).push(x);
  }
  if(!series.length)return [];
  const buckets=historyBuckets(history,settle,groups,new Map(series.map(x=>[x.row,x.f])));
  for(const [base,group] of groups){
   replayWindow(buckets.get(base)||[],group,settle);
   buckets.delete(base);
  }
  return series.map(x=>x.result);
 }
 const api={build,replay,replayFast,closing,clv,minimum,directionMinimum};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else window.prematchLearning=api;
})();
