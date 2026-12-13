const hourlyOddsBook=b=>b==='PINNACLE_OL'||/^OL_[A-Z0-9][A-Z0-9_-]{0,63}$/.test(b);
// Optional read-only projections. The regular board and feed drawer never await these.
async function optionalOddsLink(name,args={}){
  try{
    const request=sb.rpc(name,args);
    const signal=AbortSignal.timeout(5000);
    const {data,error}=await (request.abortSignal?.(signal) ?? request);
    if(!signal.aborted && !error && Array.isArray(data))return data.filter(r=>hourlyOddsBook(r?.book));
  }catch{} // The trial RPC may not yet be installed.
  return [];
}

(() => {
  'use strict';
  function relatedEvents(events,sources,phase){
    const stage=phase==='Pre-match'?'pre':phase==='Live'?'live':'';
    return events.filter(r=>{
      const q=sources.get(r.event_id)?.get(r.book);
      return q && stage===r.stage && q.period===r.period && q.mtype===r.mtype &&
        (q.rawLine==null ? r.line==null : r.line!=null && Number(q.rawLine)===Number(r.line));
    }).map(r=>({...r,time:Date.parse(r.ts)})).filter(r=>Number.isFinite(r.time));
  }
  function interrupted(events,a,b){
    return events.some(r=>r.book===a.tick.book&&r.event_id===a.tick.event_id&&r.time>=a.time&&r.time<=b.time);
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={relatedEvents,interrupted};return;}
  window.marketTimeline={relatedEvents,interrupted};
  const drawer=document.getElementById('feedInfo'),panel=document.getElementById('bookStamps');
  let saved=null,at=0,busy=false;
  async function refresh(){
    if(!drawer.open||busy||document.hidden)return;
    if(Date.now()-at>60000){
      busy=true;
      try{
        const query=sb.rpc('book_updates');
        const {data,error}=await (query.abortSignal?.(AbortSignal.timeout(8000))??query);
        if(error||!data?.length)throw Error();
        const base=data.filter(r=>!hourlyOddsBook(r.book));
        saved=base;at=Date.now();
        optionalOddsLink('oddslink_stamp').then(rows=>{
          const newest=new Map();
          for(const row of rows){
            const stamp=Date.parse(row.stamp);
            if(row.kind!=='quote'||!Number.isFinite(stamp))continue;
            if(!newest.has(row.book)||stamp>Date.parse(newest.get(row.book).stamp))newest.set(row.book,row);
          }
          if(!newest.size || saved!==base)return;
          saved=base.concat([...newest.values()]);
          if(drawer.open && !document.hidden)render();
        });
      }catch{panel.textContent=slText('Δεν φορτώθηκαν οι χρόνοι ενημέρωσης.');return}
      finally{busy=false}
    }
    render();
  }
  function render(){
    const items=saved.slice().sort((a,b)=>a.kind===b.kind?bookName(a.book).localeCompare(bookName(b.book)):a.kind==='drop'?1:-1);
    panel.replaceChildren();
    for(const r of items){
      const row=document.createElement('div'),age=Date.now()-Date.parse(r.stamp);
      const old=r.kind==='quote'&&(!Number.isFinite(age)||age< -5000||
        (hourlyOddsBook(r.book)?age>=quoteFreshMs(r.book):age>quoteFreshMs(r.book)));
      row.className=old?'feedOld':'';
      const name=document.createElement('span'),when=document.createElement('span');
      name.textContent=bookName(r.book)+(r.kind==='drop'?' · '+slText('Τελευταία πτώση'):hourlyOddsBook(r.book)?' · '+slText('ανά ώρα'):'');
      when.textContent=(old?slText('Παλιά ένδειξη')+' · ':'')+(r.stamp?shownTime(r.stamp):'—');
      row.append(name,when);panel.append(row);
    }
  }
  window.openSourceStatus=()=>{
    if(!drawer.open)drawer.showModal();
    void refresh();
  };
  const status=document.getElementById('src');
  if(status)status.onclick=window.openSourceStatus;
  drawer.ontoggle=refresh;
  setInterval(refresh,30000);
  document.addEventListener('visibilitychange',refresh);
})();
