// Device-local pins. sl-pins stays the authoritative array of source IDs so
// old pins and the normal board's pin ordering keep working.
(() => {
  'use strict';
  const idsKey='sl-pins', metadataKey='sl-pins-v2';
  const validId=id=>Number.isSafeInteger(id)&&id>0;
  const text=value=>typeof value==='string'?value:'';
  const fixture=e=>e&&e.home&&e.away?{
    home:text(e.home),away:text(e.away),league:text(e.league),sport:text(e.sport),start_ts:text(e.start_ts)
  }:null;
  const money=value=>Number.isFinite(+value)&&+value>1;
  const rank=phase=>phase==='live'?0:phase==='pre'?1:phase==='history'?2:3;
  const timestamp=value=>Number.isFinite(Date.parse(value))?value:null;
  const best=(a,b,phase)=>!a||rank(phase(b))<rank(phase(a))?b:a;

  // Store only the lead price actually shown, never a whole feed response.
  function snapshot(row,path){
    if(!row||row.incident||row.lineChanged||row.type==='reversal'||row.type==='synchronized'||
       row.archiveContext||row.baselineStage&&row.baselineStage!==row.stage||
       !validId(row.sourceId)||!['pre','live'].includes(row.stage)||!row.period||
       !row.mtype||!row.book||!row.selection||!timestamp(row.ts))return null;
    const line=row.line==null?null:Number(row.line);
    if((line!=null&&!Number.isFinite(line))||(row.lf??null)!==(row.lt??null))return null;
    if(line==null&&['HDP','TOT','CRD','COR'].includes(row.mtype))return null;
    const of=path?.first??row.of,ot=path?.end??row.ot;
    if(!money(of)||!money(ot))return null;
    return {sourceId:row.sourceId,stage:row.stage,book:text(row.book),period:text(row.period),
      mtype:text(row.mtype),selection:text(row.selection),subject:text(row.subject),variant:text(row.variant),
      wide:row.wide===true,feed:row.wide?text(row.feed):'',line,of:+of,ot:+ot,
      ts:timestamp(path?.latestAt)||row.ts};
  }
  function sameContract(a,b){
    return ['sourceId','stage','book','period','mtype','selection','subject','variant','line','wide','feed']
      .every(key=>a[key]===b[key]);
  }
  function latest(rows,phase,initial){
    let result=null;
    // A separate live move can be shown alongside the saved pre-match price.
    // Within a phase only compare the exact original bookmaker and contract.
    for(const row of rows){
      if(!row||row.stage!==phase)continue;
      if(initial?.stage===phase&&(!sameContract(initial,row)||Date.parse(row.ts)<=Date.parse(initial.ts)))continue;
      if(!result||Date.parse(row.ts)>Date.parse(result.ts))result=row;
    }
    return result;
  }
  function restored(ids,saved){
    const unclaimed=new Set([...ids].filter(validId)),records=[];
    for(const entry of Array.isArray(saved)?saved:[]){
      if(!Array.isArray(entry?.ids))continue;
      const members=entry.ids.filter(id=>unclaimed.delete(id));
      if(!members.length)continue;
      const price=snapshot(entry.price);
      records.push({ids:members,fixture:fixture(entry.fixture),price:price&&members.includes(price.sourceId)?price:null});
    }
    for(const id of unclaimed)records.push({ids:[id],fixture:null,price:null});
    return records;
  }

  // Merge by the board's authoritative membership. If a pre-match provider ID
  // vanished at kickoff, accept a replacement only for one exact, unambiguous
  // active fixture. Never match two teams by a partial name or day alone.
  function reconcile(records,byId,sources,phase,sameFixture){
    const index=new Map(),out=new Set();
    let byStart;
    function replacement(saved){
      const time=Date.parse(saved.start_ts);
      if(!Number.isFinite(time))return;
      if(!byStart){
        byStart=new Map();
        for(const e of byId.values()){
          const t=Date.parse(e.start_ts);
          if(!Number.isFinite(t)||phase(e)==='history')continue;
          if(!byStart.has(t))byStart.set(t,[]);
          byStart.get(t).push(e);
        }
      }
      const possible=new Map();
      for(const e of byStart.get(time)||[]){
        if(!sameFixture(saved,e))continue;
        const group=sources(e);
        possible.set(group[0].id,group);
      }
      if(possible.size===1)return possible.values().next().value;
    }
    for(const original of records){
      const ids=new Set(original.ids);
      let e=null;
      function include(group){
        for(const row of group){
          ids.add(row.id);
          e=best(e,row,phase);
        }
      }
      for(const id of original.ids)if(byId.has(id))include(sources(byId.get(id)));
      const old=original.fixture||fixture(e);
      if(old&&(!e||phase(e)==='history')){
        const next=replacement(old);
        if(next)include(next);
      }
      let price=original.price;
      // A previously separate pair may now belong to a single merged card.
      for(const previous of new Set([...ids].map(id=>index.get(id)).filter(Boolean))){
        for(const id of previous.ids)ids.add(id);
        if(previous.e)e=best(e,previous.e,phase);
        price=previous.price||price;
        out.delete(previous);
      }
      const view={ids:[...ids],fixture:fixture(e)||old,price,e};
      for(const id of ids)index.set(id,view);
      out.add(view);
    }
    return [...out];
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={snapshot,sameContract,latest,restored,reconcile};
  if(typeof document==='undefined')return;
  const tabs=document.getElementById('tabs');
  if(!tabs)return;
  const t=(en,el)=>slEnglish?en:el,esc=escapeText;
  const title=t('Pinned matches','Καρφιτσωμένοι αγώνες');
  const pin='<svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 3 6 6-3 1-3 4v3l-2 2-4-4-5 5-1-1 5-5-4-4 2-2h3l4-3z"/></svg>';
  const open=document.createElement('button');
  open.id='viewPinned';open.type='button';open.title=title;
  open.setAttribute('aria-haspopup','dialog');open.setAttribute('aria-controls','pinnedBoard');
  open.innerHTML=pin+'<span></span>';tabs.append(open);
  const win=document.createElement('dialog');
  win.id='pinnedBoard';win.setAttribute('aria-labelledby','pinHeading');
  win.innerHTML='<div class="pin-heading"><div><h2 id="pinHeading">'+title+'</h2><small>'+
    t('All sports and phases · Saved on this device','Όλα τα αθλήματα και οι φάσεις · Σε αυτή τη συσκευή')+
    '</small></div><button type="button" class="fbtn">'+t('Close','Κλείσιμο')+'</button></div>'+
    '<div class="pin-list"></div>';
  document.body.append(win);
  const list=win.querySelector('.pin-list');
  const read=key=>{try{const a=JSON.parse(localStorage.getItem(key));return Array.isArray(a)?a:[]}catch{return []}};
  let records=restored(pinnedIds,read(metadataKey)),views=[],lastMap,lastSize,lastHot,htmlBefore='';
  let persisted=JSON.stringify(records);
  const phase=e=>fixturePhase.phase(e);

  function refresh(){
    views=reconcile(records,eventById,sourcesFor,phase,fixtureGroups.sameFixture);
    records=views.map(({ids,fixture,price})=>({ids,fixture,price}));
    const next=JSON.stringify(records);
    if(next!==persisted){
      const all=records.flatMap(row=>row.ids);
      pinnedIds.clear();
      for(const id of all)pinnedIds.add(id);
      try{
        localStorage.setItem(idsKey,JSON.stringify(all));
        localStorage.setItem(metadataKey,next);
      }catch{}
      persisted=next;
    }
    lastMap=eventById;lastSize=eventById.size;lastHot=hotEvents;
    open.lastElementChild.textContent=views.length>99?'99+':views.length||'';
    open.setAttribute('aria-label',title+' ('+views.length+')');
  }
  function remove(id){
    records=records.filter(r=>!r.ids.includes(id));
    refresh();renderRows();renderDetail();
  }
  function toggle(e){
    const ids=sourcesFor(e).map(source=>source.id);
    const existing=ids.find(id=>pinnedIds.has(id));
    if(existing!=null){remove(existing);return}
    const lead=boardAlerts(e)[0];
    const price=lead?snapshot(lead,pricePaths.get(lead)):null;
    records.push({ids,fixture:fixture(e),price});
    refresh();renderRows();renderDetail();
  }
  function movement(e,initial){
    if(!e||phase(e)==='history')return null;
    const rows=observationRows(e).concat(globalThis.wideDropRows?.forEvent(e,[],true)||[]);
    const quotes=[];
    for(const row of rows){
      if(row.stage!==phase(e)||row.fixtureSnapshot&&!fixtureGroups.sameFixture(row.fixtureSnapshot,e))continue;
      const q=snapshot(row,pricePaths.get(row));
      if(q)quotes.push(q);
    }
    return latest(quotes,phase(e),initial);
  }
  function line(row,e,label){
    if(!row)return '';
    return '<span class="pin-label">'+label+' · '+(row.stage==='live'?'Live':'Pre-match')+
      ' · '+esc(archiveStamp(row.ts))+'</span><span class="pin-prices">'+num(row.of)+' → <b>'+
      num(row.ot)+'</b></span><span class="pin-market">'+esc(marketText(row,e))+' · '+esc(bookName(row.book))+'</span>';
  }
  function card(view){
    const {e,price,ids}=view,detail=e?displayFixture(e):view.fixture;
    const id=ids[0],name=detail?detail.home+' — '+detail.away:t('Match','Αγώνας')+' #'+id;
    const status=e?[phaseLabel(e),scoreLabel(e)].filter(Boolean).join(' · '):t('Not in the current data','Εκτός τρέχουσας ροής');
    const quote=movement(e,price);
    return '<article><button type="button" class="pin-open" data-key="'+id+'" '+
      (e?'data-match="'+e.id+'"':'disabled')+'><span class="pin-phase'+(e&&phase(e)==='live'?' pin-live':'')+'">'+esc(status)+'</span>'+
      '<strong>'+esc(name)+'</strong><small>'+esc(detail?.league)+'</small>'+
      line(price,detail||{},t('When pinned','Στο καρφίτσωμα'))+
      line(quote,detail||{},t('Latest recorded move','Τελευταία καταγραφή'))+
      '</button><button type="button" class="pin-remove" data-remove="'+id+'" aria-label="'+
      t('Unpin','Ξεκαρφίτσωμα')+' '+esc(name)+'">'+pin+'</button></article>';
  }
  function paint(){
    const order=e=>e?rank(phase(e)):3;
    const html=[...views].sort((a,b)=>order(a.e)-order(b.e)||
      Date.parse(a.fixture?.start_ts)-Date.parse(b.fixture?.start_ts)).map(card).join('')||
      '<p>'+t('Use the pin on any match card to save it here.','Πάτησε την πινέζα σε μια κάρτα αγώνα για να τη βρεις εδώ.')+'</p>';
    if(html===htmlBefore)return;
    const active=document.activeElement;
    const key=active?.dataset?.key,removeId=active?.dataset?.remove;
    const top=list.scrollTop;
    list.innerHTML=html;htmlBefore=html;list.scrollTop=top;
    if(key||removeId){
      const selector=key?'[data-key="'+Number(key)+'"]':'[data-remove="'+Number(removeId)+'"]';
      (list.querySelector(selector)||win.querySelector('.pin-heading button')).focus({preventScroll:true});
    }
  }
  function sync(){
    if(lastMap!==eventById||lastSize!==eventById.size||lastHot!==hotEvents||win.open)refresh();
    if(win.open)paint();
  }
  open.onclick=click=>{click.stopPropagation();refresh();paint();globalThis.oePage?globalThis.oePage(win,'pinned'):win.showModal()};
  win.querySelector('.pin-heading button').onclick=()=>win.close();
  list.addEventListener('click',click=>{
    const button=click.target.closest('button');
    if(!button)return;
    if(button.dataset.remove){remove(Number(button.dataset.remove));return}
    if(!button.dataset.match)return;
    win.close();
    const hash='#match/'+button.dataset.match;
    if(location.hash===hash)window.dispatchEvent(new Event('hashchange'));
    else location.hash=hash;
  });
  window.addEventListener('storage',event=>{
    if(event.key!==idsKey&&event.key!==metadataKey)return;
    pinnedIds=new Set(read(idsKey).filter(validId));
    records=restored(pinnedIds,read(metadataKey));
    persisted=JSON.stringify(records);
    refresh();renderRows();renderDetail();
  });
  globalThis.pinnedBoard={sync,toggle};
  sync();
})();
