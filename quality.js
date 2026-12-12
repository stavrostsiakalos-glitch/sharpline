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
        const {data,error}=await sb.rpc('book_updates');
        if(error||!data?.length)throw Error();
        saved=data;at=Date.now();
      }catch{panel.textContent=slText('Δεν φορτώθηκαν οι χρόνοι ενημέρωσης.');return}
      finally{busy=false}
    }
    const items=saved.slice().sort((a,b)=>a.kind===b.kind?bookName(a.book).localeCompare(bookName(b.book)):a.kind==='drop'?1:-1);
    panel.replaceChildren();
    for(const r of items){
      const row=document.createElement('div'),age=Date.now()-Date.parse(r.stamp);
      const old=r.kind==='quote'&&(!Number.isFinite(age)||age>quoteFreshMs(r.book)||age< -5000);
      row.className=old?'feedOld':'';
      const name=document.createElement('span'),when=document.createElement('span');
      name.textContent=bookName(r.book)+(r.kind==='drop'?' · '+slText('Τελευταία πτώση'):'');
      when.textContent=(old?slText('Παλιά ένδειξη')+' · ':'')+(r.stamp?shownTime(r.stamp):'—');
      row.append(name,when);panel.append(row);
    }
  }
  drawer.ontoggle=refresh;
  setInterval(refresh,30000);
  document.addEventListener('visibilitychange',refresh);
})();
