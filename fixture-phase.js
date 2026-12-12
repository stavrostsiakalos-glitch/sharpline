// The stage on an observation is immutable. The fixture can move between tabs.
const fixturePhase=(()=>{
  const liveTTL=15*60*1000;
  const ended=e=>['ended','finished','closed'].includes(e.status);
  const liveUntil=e=>Date.parse(e.updated_at || e.last_move_ts)+liveTTL;
  function live(e,now=Date.now()){
    const until=liveUntil(e);
    return !e.snapshotOnly && e.status==='live' && now<until && until<=now+liveTTL+5000;
  }
  function phase(e,now=Date.now()){
    if(live(e,now))return 'live';
    if(!e.snapshotOnly && e.status==='pre' && Date.parse(e.start_ts)>now)return 'pre';
    return 'history';
  }
  // Only re-render on a clock boundary, even when no new prices arrive.
  function boundary(events,now=Date.now()){
    let next=Infinity;
    for(const e of events){
      if(e.snapshotOnly)continue;
      if(e.status==='pre'){
        const start=Date.parse(e.start_ts);
        if(start>now)next=Math.min(next,start);
        if(start-3600000>now)next=Math.min(next,start-3600000);
      }else if(e.status==='live'){
        const until=liveUntil(e);
        if(until>now)next=Math.min(next,until);
      }
    }
    return next;
  }
  return {phase,live,ended,boundary};
})();
if(typeof module!=='undefined' && module.exports)module.exports=fixturePhase;
