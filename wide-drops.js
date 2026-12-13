// Supplemental rows enter Drops before filtering/grouping. They never enter the
// legacy alert store, path queue, audio detector or Telegram.
(()=>{
 'use strict';
 const empty=()=>({market:[],period:[],selection:[],sport:[]});
 let rows=[],loadedSport='',extras=new Map(),bySource=new Map(),last='',pending='',generation=0,controller,timer,until=0;
 let options=[],optionsUntil=0,loading=false;
 const active=()=>moveMode==='drops'&&filter!=='history';
 const finite=n=>Number.isFinite(n)&&n>1;
 function request(){
  const criteria=sportFilter?globalThis.dropMarketFilter?.criteria?.()||{}:{};
  const p_filters={board:true};
  if(filter==='pre'||filter==='live')p_filters.stage=filter;
  if(sportFilter)p_filters.sport=sportFilter;
  if(criteria.quick)p_filters.quick=criteria.quick;
  else for(const key of ['market','period','selection','line']){
   const value=criteria[key];
   if(value!==''&&value!=null)p_filters[key]=value;
  }
  return {p_filters,p_events:null,p_min:Math.max(0,+F.minDrop||0),p_metric:F.dropBasis==='signal'?'step':'total'};
 }
 // Stable safe integer for local-only fixtures. No fuzzy joins or database writes.
 function localId(key){
  let a=2166136261,b=5381;
  for(let i=0;i<key.length;i++){
   a=Math.imul(a^key.charCodeAt(i),16777619);
   b=Math.imul(b,33)^key.charCodeAt(i);
  }
  return 2**52+(a>>>6)*2**26+(b>>>6);
 }
 function index(map){
  for(const [id,e] of extras)if(map.get(id)===e)map.delete(id);
  extras=new Map();bySource=new Map();
  for(const r of rows){
   const linked=r.event_id!=null?map.get(Number(r.event_id)):null;
   let source=linked;
   if(source){
    // Feed adapters have already checked normalized names and schedule. Reject
    // a phase change or rescheduling after the provider's observation.
    if(source.wideOnly||source.sport!==r.sport||source.status!==r.stage)continue;
    const diff=Date.parse(source.start_ts)-Date.parse(r.starts_at);
    if(Number.isFinite(diff)&&(diff< -240000||diff>(r.scope==='basketball_nba'?600000:240000)))continue;
    if(['1xBet','InferSports'].includes(r.feed)&&(source.home!==r.home||source.away!==r.away))continue;
   }else{
    if(!r.feed||!r.scope||!r.provider_id||!r.home||!r.away||!r.sport)continue;
    const key=JSON.stringify([r.feed,r.scope,r.provider_id,r.sport,r.home,r.away,r.starts_at]);
    const id=localId(key);
    source=map.get(id);
    if(source&&source.wideKey!==key)continue;
    if(!source){
     source={id,ext_key:'market:'+id,wideOnly:true,wideKey:key,
      wideFixture:{feed:r.feed,scope:r.scope,provider_id:r.provider_id},
      home:r.home,away:r.away,sport:r.sport,league:r.league||'',start_ts:r.starts_at,
      status:r.stage,updated_at:r.seen_at,last_move_ts:r.changed_at};
     map.set(id,source);extras.set(id,source);
    }
   }
   if(!bySource.has(source.id))bySource.set(source.id,[]);
   bySource.get(source.id).push(r);
  }
 }
 function valid(r){
  const first=+r.opening,previous=+r.previous,odds=+r.odds;
  if(![first,previous,odds].every(finite)||previous<=odds||!r.period||!r.market||!r.book||!r.selection)return false;
  if(r.line!=null&&!Number.isFinite(+r.line)||r.line==null&&['TOT','HDP'].includes(r.market))return false;
  const time=Date.parse(r.changed_at),stamp=Date.parse(r.seen_at),now=Date.now();
  if(!(time>=now-86400000&&time<=stamp&&stamp<=now+15000))return false;
  const ttl=r.stage==='live'?5:r.feed==='OddsLink'?75:r.feed==='5Dollar'&&r.scope==='list'?15:
    ['5Dollar','PropLine'].includes(r.feed)?60:10;
  if(now>=stamp+ttl*60000)return false;
  const start=F.dropBasis==='signal'?previous:first;
  return start>odds&&100*(1-odds/start)>=Number(F.minDrop)-1e-9;
 }
 const observation=a=>JSON.stringify([a.sourceId,a.book,a.stage,a.period,a.mtype,a.selection,
  a.line==null?null:Number(a.line),Number(a.of),Number(a.ot),Date.parse(a.collectedAt||a.ts)]);
 function forEvent(e,existing=[]){
  // A sport-specific result cannot stand in for All sports while a wider
  // request is pending, even when this particular fixture matches both views.
  if(!active()||!bySource.size||loadedSport!==sportFilter||sportFilter&&e.sport!==sportFilter)return [];
  const out=[];
  let legacy;
  for(const source of sourcesFor(e)){
   const records=bySource.get(source.id);
   if(!records)continue;
   for(const r of records){
    if(fixturePhase.phase(source)!==r.stage||!valid(r))continue;
    if((filter==='pre'||filter==='live')&&filter!==r.stage)continue;
    const line=r.line==null?null:Number(r.line),of=+r.previous,ot=+r.odds;
    const a={wide:true,feed:r.feed,id:'market:'+r.id+':'+r.changed_at,eventId:e.id,sourceId:source.id,
     book:r.book,books:[r.book],stage:r.stage,period:r.period,mtype:r.market,selection:r.selection,
     subject:r.subject||'',variant:r.variant||'',line,lf:line,lt:line,of,ot,pct:100*(ot/of-1),
     opening:+r.opening,ts:r.changed_at,collectedAt:r.changed_at,observedAt:r.seen_at,kickoffAt:r.starts_at,
     type:'price',lineChanged:false,patterns:[],evidence:[],stepOnly:F.dropBasis==='signal'};
    if((sportFilter&&globalThis.dropMarketFilter?.matches?.(a)===false)||
        !passMarket({...a,odds_from:of,odds_to:ot},e.sport))continue;
    if(r.primary_quote&&existing.length){
     legacy??=new Set(existing.flatMap(x=>[x,...(x.evidence||[])]).map(observation));
     if(legacy.has(observation(a)))continue;
    }
    out.push(a);
   }
  }
  return out.sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
 }
 function withExtras(fixtures){
  if(!active()||!extras.size)return fixtures;
  return fixtures.concat([...extras.values()].filter(e=>forEvent(e).length));
 }
 function describe(raw){
  if(!raw?.startsWith('['))return raw;
  try{
   const tags=JSON.parse(raw);
   if(Array.isArray(tags))return tags.map(part=>Array.isArray(part)?part.join(' '):part).join(' · ');
  }catch{}
  return raw;
 }
 function description(a){
  // The provider group identifier is available in match details.
  let variant=a.variant;
  if(a.feed==='MoviOdds'&&variant?.startsWith('[')){
   try{variant=JSON.stringify(JSON.parse(variant).slice(2))}catch{}
  }
  return [describe(a.subject),describe(variant)].filter(Boolean).join(' · ');
 }
 async function loadOptions(){
  if(loading||Date.now()<optionsUntil||!sb)return;
  loading=true;
  try{
   const {data,error}=await sb.rpc('market_drop_options');
   if(error||!Array.isArray(data))throw Error('options');
   options=data;optionsUntil=Date.now()+300000;
   globalThis.dropMarketFilter?.sync?.();
  }catch{optionsUntil=Date.now()+30000}
  finally{loading=false}
 }
 function facets(details=true){
  if(!active())return empty();
  // One cached catalogue serves all sports. The All sports board only needs
  // the sport names already present in those choices or in the price rows.
  if(sportFilter&&!document.hidden)void loadOptions();
  const sets={sport:new Set(),market:new Set(),selection:new Set(),period:new Set()};
  const market=sportFilter&&globalThis.dropMarketFilter?.criteria?.()?.market;
  for(const item of [...options,...rows]){
   sets.sport.add(item.sport);
   if(!sportFilter||sportFilter!==item.sport)continue;
   sets.market.add(item.market);
   if(!details||market&&market!==item.market)continue;
   for(const s of item.selections||[item.selection])sets.selection.add(s);
   for(const p of item.periods||[item.period])sets.period.add(p);
  }
  return Object.fromEntries(Object.entries(sets).map(([k,v])=>[k,[...v].filter(Boolean).sort()]));
 }
 function repaint(){
  alertCache.clear();
  renderRows(false,true);
  if(typeof cur!=='undefined'&&cur!=null&&eventById.has(cur)&&typeof renderDetail==='function')renderDetail(true);
 }
 function report(failed){
  const node=document.getElementById?.('market-retry');
  if(!node||typeof slEnglish==='undefined')return;
  node.hidden=!failed;
  node.textContent=failed?(slEnglish?'Some markets are unavailable. Retrying…':'Κάποιες αγορές δεν φόρτωσαν. Νέα προσπάθεια…'):'';
 }
 async function collect(args,key,token){
  const signal=controller.signal,next=[];
  const current=()=>token===generation&&!signal.aborted&&active()&&key===JSON.stringify(request());
  try{
   let cursor=null;
   for(;;){
    const query=sb.rpc('market_prices',{...args,p_before:cursor}).order('id',{ascending:false});
    const {data,error}=await (query.abortSignal?query.abortSignal(signal):query);
    if(!current())return;
    if(error||!Array.isArray(data))throw Error('prices');
    for(const r of data){
     if(!Number.isSafeInteger(r.id)||r.id<=0||cursor!=null&&r.id>=cursor)throw Error('cursor');
     cursor=r.id;
     if(valid(r))next.push(r);
    }
    if(data.length<500)break;
   }
   rows=next;loadedSport=sportFilter;index(eventById);report(false);last=key;until=Date.now()+45000;
  }catch{
   if(!current())return;
   // Fail independently. A failed or partial page must never imply complete coverage.
   rows=[];index(eventById);report(true);last=key;until=Date.now()+15000;
   console.warn('Additional market drops unavailable. Retrying shortly.');
  }finally{if(token===generation)pending=''}
  repaint();
 }
 function refresh(force=false){
  if(!active()||document.hidden||!sb){
   if(!active())report(false);
   if(pending){generation++;clearTimeout(timer);controller.abort();pending=''}
   return;
  }
  const args=request(),key=JSON.stringify(args);
  if(!force&&(key===pending||!pending&&key===last&&Date.now()<until))return;
  clearTimeout(timer);controller?.abort();
  const token=++generation;
  controller=new AbortController();pending=key;
  if(force)return collect(args,key,token);
  timer=setTimeout(()=>void collect(args,key,token),220);
 }
 globalThis.wideDropRows={refresh,index,withExtras,forEvent,facets,description};
})();
