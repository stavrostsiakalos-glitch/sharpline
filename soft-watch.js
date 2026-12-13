// Only the open disclosure reads history. The board supplies later observations.
const softWatch=(()=>{
  'use strict';
  const limit=300;
  const lang=(el,en)=>slEnglish?en:el;
  let active=null;

  function scopeFor(e,lead){
    if(!lead||lead.stage!=='pre'||lead.incident||lead.lineChanged||lead.type==='reversal'||
       fixturePhase.phase(e)!=='pre'||!lead.period||!lead.selection||!lead.mtype||
       (['1X2','HTFT'].includes(lead.mtype)?lead.line!==null:!Number.isFinite(lead.line)))return null;
    const sources=new Map(sourcesFor(e).filter(s=>fixturePhase.phase(s)==='pre').map(s=>[s.id,s]));
    const source=sources.get(lead.sourceId);
    if(!source||(lead.fixtureSnapshot&&!sameFixture(source,lead.fixtureSnapshot))||
       (lead.kickoffAt&&Date.parse(lead.kickoffAt)!==Date.parse(source.start_ts)))return null;
    // A feed may recycle an ID or reschedule a match. Both invalidate this view.
    const key=JSON.stringify([e.id,...[...sources.values()].map(identity),lead.period,lead.mtype,lead.selection,lead.line]);
    return {e,lead,sources,key};
  }
  function identity(s){
    return [s.id,s.ext_key,s.sport,s.league,s.home,s.away,Date.parse(s.start_ts)];
  }
  function sameFixture(a,b){
    const other=identity(b);
    return identity(a).every((v,i)=>v===other[i]);
  }
  function revisionsFor(sources,history){
    const revisions=new Map();
    for(const row of history){
      const source=sources.get(row.event_id);
      if(source&&row.status==='pre'&&sameFixture(source,{...row,id:row.event_id}))
        revisions.set(row.id,source.id);
    }
    return revisions;
  }
  function observation(scope,revisions,m){
    const {lead,sources}=scope;
    const source=sources.get(m.event_id),time=Date.parse(m.ts);
    if(!source||revisions.get(m.archive_fixture_id??-m.event_id)!==m.event_id||
       m.stage!=='pre'||m.baseline_stage!=='pre'||m.period!==lead.period||
       m.mtype!==lead.mtype||m.selection!==lead.selection||
       !(time>0&&time<=Date.now()&&time<Date.parse(source.start_ts))||
       !validBookCode(m.book)||isOddsLinkBook(m.book)||bookInfo(m.book)?.comparisonOnly)return null;
    const line=value=>selectionLine(m.book,m.mtype,m.selection,value,source.ext_key);
    if(line(m.line_from)!==lead.line||line(m.line_to)!==lead.line)return null;
    const from=quoteNumber(m.odds_from),to=quoteNumber(m.odds_to);
    if(!Number.isFinite(from)||!(from>to&&to>1))return null;
    return {time,book:m.book,from,to,drop:100*(from-to)/from};
  }

  // Deduplicate after applying filters. Two feeds covering one brand count once.
  // Time is always SharpLine's capture time, never a provider's backdated quote.
  function timeline(observations,floor){
    const first=new Map();
    for(const row of observations){
      if((!bookOn(row.book)&&!(typeof worldOn==='function'&&worldOn()))||row.drop+1e-9<floor)continue;
      const family=bookmakerIdentity(row.book),previous=first.get(family);
      if(!previous||row.time<previous.time||(row.time===previous.time&&row.book<previous.book))
        first.set(family,row);
    }
    const groups=[];
    for(const row of [...first.values()].sort((a,b)=>a.time-b.time||a.book.localeCompare(b.book))){
      const second=Math.floor(row.time/1000);
      if(groups.at(-1)?.second!==second)groups.push({second,rows:[]});
      groups.at(-1).rows.push(row);
    }
    return groups;
  }

  function node(tag,text){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    return el;
  }
  function render(state){
    const {scope,observations,revisions,output}=state;
    for(const id of scope.sources.keys()){
      for(const m of movesBy[id]||[]){
        if(observations.has(m.id))continue;
        const row=observation(scope,revisions,m);
        if(row)observations.set(m.id,row);
      }
    }
    const floor=Number(F.minDrop)||0;
    state.option.hidden=floor<=0;
    state.caption.textContent=lang('Μόνο μεμονωμένες πτώσεις ≥ ','Only individual drops ≥ ')+floor+'%';
    const groups=timeline(observations.values(),state.check.checked?floor:0);
    const signature=JSON.stringify(groups);
    if(state.signature===signature)return;
    state.signature=signature;
    output.replaceChildren();
    if(!groups.length){
      output.append(node('p',lang('Δεν καταγράφηκε αντίστοιχη πτώση στις επιλεγμένες εταιρείες.',
        'No matching drop recorded for the selected bookmakers.')));
      return;
    }
    const list=node('ol');
    for(const [index,group] of groups.entries()){
      const item=node('li'),heading=node('div');
      heading.className='watch-time';
      heading.append(node('time',shownTime(group.second*1000)));
      if(!index)heading.append(node('b',lang('Πρώτη καταγραφή','First recorded')));
      if(group.rows.length>1)heading.append(node('span',lang('Ίδιο δευτερόλεπτο','Same second')));
      item.append(heading);
      for(const row of group.rows){
        const line=node('div'),label=node('strong');
        label.textContent=bookName(row.book);
        if(BOOKS[bookmakerIdentity(row.book)]?.sharp)label.append(node('small','Sharp'));
        const pct=row.drop<0.05?'<0.1%':'−'+row.drop.toFixed(1)+'%';
        line.append(label,node('span',num(row.from)+' → '+num(row.to)+'  '+pct));
        item.append(line);
      }
      list.append(item);
    }
    output.append(list);
    if(groups.length===1&&groups[0].rows.length===1)
      output.append(node('p',lang('Δεν έχει καταγραφεί δεύτερη εταιρεία με αυτή την πτώση.',
        'No second bookmaker recorded with a matching drop yet.')));
  }

  async function load(state){
    const {scope,body,controller}=state,{lead,sources}=scope;
    const ids=[...sources.keys()];
    body.replaceChildren(node('p',lang('Φόρτωση ιστορικού…','Loading history…')));
    const timer=setTimeout(()=>controller.abort(),10000);
    try{
      const moves=sb.from('line_moves').select('id,event_id,archive_fixture_id,book,ts,period,mtype,selection,stage,baseline_stage,line_from,line_to,odds_from,odds_to')
        .in('event_id',ids).eq('stage','pre').eq('baseline_stage','pre')
        .eq('period',lead.period).eq('mtype',lead.mtype).eq('selection',lead.selection);
      // Narrow before limiting. Away handicaps have two storage conventions,
      // so validate the exact selection-relative sign again for each source.
      for(const field of ['line_from','line_to']){
        if(lead.line===null)moves.is(field,null);
        else if(lead.mtype==='HDP'&&lead.selection==='AWAY')moves.in(field,[lead.line,-lead.line]);
        else moves.eq(field,lead.line);
      }
      const [prices,history]=await Promise.all([
        moves.order('ts',{ascending:false}).order('id',{ascending:false}).limit(limit+1).abortSignal(controller.signal),
        sb.from('board_fixture_history').select('id,event_id,ext_key,sport,league,home,away,start_ts,status')
          .in('event_id',ids).eq('status','pre').order('ts',{ascending:false}).limit(limit+1).abortSignal(controller.signal)
      ]);
      if(active!==state||!state.panel.open)return;
      if(controller.signal.aborted||prices.error||history.error||!prices.data||!history.data)throw Error();
      state.revisions=revisionsFor(sources,history.data);
      if(!state.revisions.size)throw Error();
      state.observations=new Map();
      for(const m of prices.data.slice(0,limit)){
        const row=observation(scope,state.revisions,m);
        if(row)state.observations.set(m.id,row);
      }
      const option=node('label'),check=node('input'),caption=node('span'),output=node('div');
      check.type='checkbox';
      option.append(check,caption);
      check.onchange=()=>render(state);
      Object.assign(state,{option,check,caption,output});
      body.replaceChildren(node('strong',marketText(lead,scope.e)),option,output);
      if(prices.data.length>limit||history.data.length>limit||new Set(state.revisions.values()).size<sources.size)
        body.append(node('p',lang('Διατίθεται μόνο μέρος του ιστορικού.','Only part of the history is available.')));
      body.append(node('p',lang('Πρώτη πτώση ανά εταιρεία στο διαθέσιμο ιστορικό, με ώρα καταγραφής SharpLine. Οι πηγές ανανεώνονται σε διαφορετικούς χρόνους.',
        'First drop per bookmaker in available history, ordered by SharpLine capture time. Feeds update at different intervals.')));
      render(state);
    }catch{
      if(active===state&&state.panel.open){
        state.output=null;
        body.replaceChildren(node('p',lang('Το ιστορικό δεν είναι διαθέσιμο. Κλείσε και άνοιξε ξανά για νέα προσπάθεια.',
          'History unavailable. Close and reopen to retry.')));
      }
    }finally{clearTimeout(timer);}
  }

  function cancel(){
    if(!active)return;
    active.controller?.abort();
    active.panel.ontoggle=null;
    active.panel.open=false;
    active=null;
  }
  function attach(e,lead){
    const panel=document.getElementById('soft-watch');
    const scope=scopeFor(e,lead);
    if(!panel||!scope){
      cancel();
      if(panel)panel.hidden=true;
      return;
    }
    if(active?.panel===panel&&active.scope.key===scope.key){
      if(panel.open&&active.output)render(active);
      return;
    }
    cancel();
    panel.hidden=false;
    panel.querySelector('summary').textContent=lang('Σειρά πτώσεων ανά εταιρεία','Drop timeline by bookmaker');
    const body=panel.querySelector('.soft-watch-body');
    body.replaceChildren();
    active={panel,scope,body};
    panel.ontoggle=()=>{
      if(active?.panel!==panel)return;
      active.controller?.abort();
      active={panel,scope,body};
      if(panel.open){
        active.controller=new AbortController();
        load(active);
      }else body.replaceChildren();
    };
  }
  return {attach,cancel};
})();
