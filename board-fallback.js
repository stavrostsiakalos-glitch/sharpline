// Display-only copy. Never restore these rows into the scanner or its alert history.
const boardFallback=(()=>{
  'use strict';
  const key='sl-board-fallback',version=1,ttl=3600000,limit=30,maxSize=32768;
  const validTime=t=>Number.isSafeInteger(t)&&t>0&&t<=Date.now()&&Date.now()-t<ttl;
  const clean=(s,n)=>typeof s==='string'?s.replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,n):'';
  const shown=new WeakMap();
  let savedScope,attempt=0,partial=false;

  function summarize(event,total){
    const lead=boardAlerts(event)[0],fixture=displayFixture(lead?.fixtureSnapshot||event);
    const home=clean(fixture.home,120),away=clean(fixture.away,120);
    if(!home||!away)return null;
    const kick=Date.parse(fixture.start_ts);
    const row={teams:home+' — '+away,meta:[Number.isFinite(kick)?archiveStamp(kick):'',
      clean(fixture.league,120)].filter(Boolean).join(' · ')};
    if(!lead||lead.incident||lead.lineChanged||lead.type==='reversal')return row;
    const time=Date.parse(lead.ts),from=Number(lead.of),to=Number(lead.ot);
    if(!Number.isFinite(time)||!Number.isFinite(from)||!(from>to&&to>1))return row;
    const phase=lead.stage==='pre'?'Pre-match':lead.stage==='live'?'Live':'';
    row.market=clean([phase,marketText(lead,fixture)].filter(Boolean).join(' · '),180);
    const path=total&&pricePaths.get(lead);
    if(path){
      row.price=clean([path.latestAt?slText('σύνολο'):slText('Στο σήμα'),archiveStamp(path.latestAt||time),bookName(lead.book),
        path.first.toFixed(2)+' → '+path.end.toFixed(2)+' ('+pricePaths.signed(path.total)+')'].join(' · '),180);
      return row;
    }
    row.price=clean([slText('Στο σήμα'),archiveStamp(time),bookName(lead.book),
      from.toFixed(2)+' → '+to.toFixed(2)].join(' · '),180);
    return row;
  }

  function remember(list,stamp,scope,scanning=false,total=false){
    if(!validTime(stamp)||!Array.isArray(list)||typeof scope!=='string'||scope.length>8192)return;
    const now=Date.now();
    if(scope===savedScope&&now-attempt<15000&&(!partial||scanning))return;
    if(scanning&&read(scope)?.rows.length>list.length)return;
    savedScope=scope;attempt=now;partial=scanning;
    try{
      const rows=list.slice(0,limit).map(e=>summarize(e,total)).filter(Boolean);
      const raw=JSON.stringify({version,stamp,scope,locale:slLocale,rows});
      if(raw.length<=maxSize)localStorage.setItem(key,raw);
    }catch{} // Storage can be full or denied. The live board works independently.
  }

  function read(scope){
    try{
      const raw=localStorage.getItem(key);
      if(!raw||raw.length>maxSize)return null;
      const data=JSON.parse(raw);
      if(data?.version!==version||data.locale!==slLocale||typeof scope!=='string'||data.scope!==scope||
        !validTime(data.stamp)||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>limit)return null;
      if(data.rows.every(row=>row&&typeof row.teams==='string'&&row.teams.trim()&&
        typeof row.meta==='string'&&[row.market,row.price].every(s=>s===undefined||typeof s==='string')))return data;
    }catch{}
    return null;
  }

  function element(tag,text){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    return node;
  }
  function show(container,scope,retryCallback){
    if(!container)return;
    const snapshot=read(scope),prior=shown.get(container);
    if(prior&&prior.scope===scope&&prior.stamp===snapshot?.stamp){
      prior.retry=retryCallback;
      return;
    }
    clear(container);
    const state={scope,stamp:snapshot?.stamp,retry:retryCallback};
    shown.set(container,state);
    const notice=element('div'),button=element('button',slText('Νέα προσπάθεια'));
    button.type='button';
    button.onclick=()=>state.retry?.();
    const status=element('div');
    status.setAttribute('role','status');
    status.append(element('strong',slText('Προσωρινά εκτός σύνδεσης')));
    if(snapshot){
      status.append(element('small',slText('Αποθηκευμένη λίστα')+' · '+archiveStamp(snapshot.stamp)+
        ' · '+slText('Ώρα Ελλάδας')));
      status.append(element('small',slText('Οι τιμές είναι παλιές. Εμφανίζεται το τελευταίο σήμα ανά αγώνα.')));
    }else status.append(element('small',slText('Δεν υπάρχει πρόσφατη λίστα για αυτά τα φίλτρα.')));
    notice.append(status,button);
    container.append(notice);
    if(snapshot){
      const list=element('ul');
      for(const row of snapshot.rows){
        const item=element('li');
        item.append(element('strong',row.teams));
        if(row.meta)item.append(element('small',row.meta));
        if(row.market)item.append(element('small',row.market));
        if(row.price)item.append(element('span',row.price));
        list.append(item);
      }
      container.append(list);
      state.timer=setTimeout(()=>show(container,scope,state.retry),snapshot.stamp+ttl-Date.now());
    }
    container.hidden=false;
  }
  function clear(container){
    if(!container||!shown.has(container))return;
    clearTimeout(shown.get(container).timer);
    shown.delete(container);
    container.hidden=true;
    container.replaceChildren();
  }
  return {remember,show,clear};
})();
