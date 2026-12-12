const athens=(()=>{
  // Fixed presentation zone only. Comparisons, cutoffs and countdowns use instants.
  const format=options=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',hourCycle:'h23',...options});
  const day=format({month:'2-digit',day:'2-digit'}), full=format({year:'numeric',month:'2-digit',day:'2-digit'});
  const hour=format({hour:'2-digit',minute:'2-digit'}),clock=format({hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const today=(value,now=Date.now())=>full.format(new Date(value))===full.format(now);
  function kickoff(value,now=Date.now(),label='σε'){
    const t=new Date(value).getTime();
    if(!Number.isFinite(t))return '—';
    const minutes=(t-now)/60000;
    let s=(today(t,now)?'':day.format(t)+' ')+hour.format(t);
    if(minutes>0 && minutes<60)s+=' · '+label+' '+Math.ceil(minutes)+'′';
    return s;
  }
  return {kickoff,today,hhmm:value=>hour.format(new Date(value)),clock:value=>clock.format(new Date(value))};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=athens;
