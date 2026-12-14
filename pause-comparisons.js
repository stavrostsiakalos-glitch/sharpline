// Load comparison evidence for an entire list, without a request per card.
// No timer: the active view, its filters and pagination supply the work.
globalThis.pauseComparisons=(()=>{
 'use strict';
 const fields='event_id,archive_fixture_id,stage,baseline_stage,book,period,mtype,selection,line_from,line_to,odds_from,odds_to,baseline_at,observed_at,quote_at,ts';
 const MAX_ROWS=250,BATCH=12,MAX_CACHE=600;
 const iso=ms=>new Date(ms).toISOString();
 const empty=()=>({quotes:[],shifts:[]});
 function plan(r){
  const start=Date.parse(r.started),first=Date.parse(r.suspended_at||r.started);
  const last=Date.parse(r.ts||r.ended||r.seen);
  const spread=r.mtype==='TOT'||r.mtype==='HDP';
  if(r.observedOnly||!Number.isSafeInteger(r.event_id)||!['live','pre'].includes(r.stage)||
   !['FT','1H'].includes(r.period)||typeof r.book!=='string'||!r.book.length||r.book.length>128||
   !Number.isFinite(start)||!Number.isFinite(first)||!Number.isFinite(last)||last<start||
   (!r.ended&&(!r.is_active||!spread))||
   (spread?!Number.isFinite(r.line):r.mtype!=='1X2'||r.line!==null))return null;
  // The overview uses source time. Allow the same 10-minute collection
  // margin as the single-market lookup. The recent feed carries both clocks.
  const until=last+600000;
  const observedUntil=r.ts||!r.ended?last:until;
  const key=JSON.stringify([r.event_id,r.archive_fixture_id,r.stage,r.book,r.period,r.mtype,r.line,
   r.suspended_at,r.started,r.ended,r.ts,r.seen,r.prices]);
  // Quote free-form book names before they enter the PostgREST logic tree.
  const book=/^[a-zA-Z0-9_-]+$/.test(r.book)?r.book:JSON.stringify(r.book);
  // Scope each branch to its own cycle, including the baseline interval.
  // Exact quote, line, side and uniqueness checks still belong to evidence().
  const clause='and(event_id.eq.'+r.event_id+',stage.eq.'+r.stage+',book.eq.'+book+
   ',period.eq.'+r.period+',mtype.eq.'+r.mtype+','+(spread?'line_from.eq.'+r.line:'line_from.is.null')+
   ',baseline_at.gte.'+iso(start-3600000)+',baseline_at.lt.'+iso(start+1)+
   ',observed_at.gte.'+iso(first)+',observed_at.lt.'+iso(observedUntil+1)+')';
  return {key,r,start,until,clause,rows:[]};
 }
 function create({sb,read,evidence}){
  const cache=new Map();
  let pending=new Map(),sink,worker=null,version=0;
  function cancel(){
   version++;pending.clear();sink=null;worker=null;
  }
  function clear(){cancel();cache.clear()}
  function nextBatch(){
   const batch=[];
   let size=0;
   for(const job of pending.values()){
    // Bound the encoded URL as well as the number of markets.
    size+=encodeURIComponent(job.clause).length+8;
    if(batch.length===BATCH||batch.length&&size>5200)break;
    batch.push(job);
   }
   return batch;
  }
  async function drain(epoch){
   try{
    while(epoch===version&&pending.size){
     const batch=nextBatch();
     const ids=[...new Set(batch.map(job=>job.r.event_id))];
     const since=iso(Math.min(...batch.map(job=>job.start)));
     const until=iso(Math.max(...batch.map(job=>job.until)));
     let moves;
     try{
      moves=await read(sb.from('line_moves').select(fields).in('event_id',ids)
       .gte('ts',since).lte('ts',until).or(batch.map(job=>job.clause).join(',')).limit(MAX_ROWS+1));
     }catch{moves=null}
     if(epoch!==version)return;
     for(const job of batch){
      if(epoch!==version)return;
      // A truncated result cannot establish that a matching move was unique.
      const result=!Array.isArray(moves)?{...empty(),failed:true}:
       moves.length>MAX_ROWS?{...empty(),partial:true}:
       evidence(job.r,moves.filter(m=>m.ts==null||Date.parse(m.ts)>=job.start&&Date.parse(m.ts)<=job.until));
      if(!result.failed){
       cache.set(job.key,result);
       if(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);
      }
      const wanted=pending.get(job.key);
      pending.delete(job.key);
      if(wanted)for(const row of wanted.rows)sink(row,result);
     }
    }
   }finally{if(epoch===version)worker=null}
  }
  // A new render replaces obsolete rows but shares reads already underway.
  // One worker at a time prevents a burst after typing into the search box.
  function load(rows,callback){
   pending=new Map();sink=callback;
   for(const row of rows){
    const job=plan(row);
    if(!job){callback(row,empty());continue}
    if(cache.has(job.key)){callback(row,cache.get(job.key));continue}
    if(!pending.has(job.key))pending.set(job.key,job);
    pending.get(job.key).rows.push(row);
   }
   if(!pending.size)return Promise.resolve();
   if(!worker){
    const epoch=version;
    worker=Promise.resolve().then(()=>drain(epoch));
   }
   return worker;
  }
  return {load,cancel,clear};
 }
 return {create};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=globalThis.pauseComparisons;
