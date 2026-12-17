// A read-only view of observations already held by the board and match desk.
// Each arrow belongs to a single capture. Never build a path between books.
globalThis.moveTimeline=(()=>{
  'use strict';
  const label=(el,en)=>slEnglish?en:el;
  const phase=stage=>stage==='pre'?'Pre-match':'Live';
  const traditional=['1X2','HTFT','HDP','TOT','COR','CRD'];
  const price=n=>Number.isFinite(quoteNumber(n))&&Number(n)>1;
  const time=(ts,now)=>{
    const n=Date.parse(ts);
    return n>0&&n<=now?n:null;
  };
  function key(r){
    if(!r||r.lineChanged||r.incident||!r.book||!r.selection||!r.period||!r.mtype||
       !['pre','live'].includes(r.stage)||!price(r.of)||!price(r.ot)||+r.of===+r.ot)return null;
    const line=r.line==null?null:quoteNumber(r.line);
    if(line!==null&&!Number.isFinite(line))return null;
    if(['1X2','HTFT'].includes(r.mtype)?line!==null:line===null&&(!r.wide||traditional.includes(r.mtype)))return null;
    if(['lf','lt'].some(k=>k in r&&(r[k]==null?null:quoteNumber(r[k]))!==line))return null;
    const native=!traditional.includes(r.mtype)||r.period==='UNSPECIFIED';
    if(native&&!r.feed)return null;
    return JSON.stringify([r.stage,r.period,r.mtype,r.selection,line,r.subject||'',r.variant||'',
      native?r.feed:'',r.period==='UNSPECIFIED'?r.book:'']);
  }
  function sameFixture(source,r){
    const old=r.fixtureSnapshot;
    if(old&&(!['id','ext_key','sport','league','home','away'].every(k=>old[k]===source[k])||
       Date.parse(old.start_ts)!==Date.parse(source.start_ts)))return false;
    // The wide adapter already validates its provider-specific kickoff window.
    return r.wide||!r.kickoffAt||Date.parse(r.kickoffAt)===Date.parse(source.start_ts);
  }
  function observations(e,primary,now){
    const sources=new Map(sourcesFor(e).map(s=>[s.id,s]));
    const groups=new Map();
    const alerts=[primary,...detailAlerts(e)].filter(Boolean);
    // The menu follows the displayed alerts. Within one selection, include
    // smaller steps and rises so a rebound isn't hidden by the drop threshold.
    function add(r,extra=false){
      const id=key(r),source=sources.get(r.sourceId);
      if(!id||!source||!sameFixture(source,r)||!deskBookOn(r.book)||r.archiveContext||
         (extra&&!groups.has(id))||(r.eventId!=null&&r.eventId!==e.id))return;
      const recorded=time(r.collectedAt||r.ts,now);
      if(!recorded)return;
      const baseline=r.baselineStage||(r.baselineAt?moveStage(source,r.baselineAt):null);
      if((baseline&&baseline!==r.stage)||(!baseline&&!r.wide&&r.type!=='logged')||
         (r.baselineAt&&!(time(r.baselineAt,now)>0&&Date.parse(r.baselineAt)<recorded)))return;
      if(!groups.has(id))groups.set(id,new Map());
      const group=groups.get(id);
      const stream=JSON.stringify([r.sourceId,r.book,r.feed||'']);
      const capture=JSON.stringify([stream,recorded,+r.ot]);
      const prior=group.get(capture);
      // An opening/window signal may end at a real move. Prefer the step.
      if(!prior||prior.type==='logged'&&r.type!=='logged'){
        group.set(capture,{...r,source,stream,recorded,of:+r.of,ot:+r.ot});
      }
    }
    for(const a of alerts){
      add(a);
      for(const item of a.evidence||[])add(item);
    }
    if(groups.size&&!e.wideOnly)for(const row of observationRows(e))add(row,true);
    return groups;
  }

  function latest(r,quotes,now){
    const unknown={state:'unknown'};
    if(fixturePhase.phase(r.source,now)!==r.stage||r.archived||document.body.classList.contains('board-delayed'))return unknown;
    const match=x=>x.book===r.book&&x.stage===r.stage&&x.period===r.period&&x.mtype===r.mtype;
    let candidate;
    if(r.wide){
      // A legacy desk quote lacks subject, variant and native feed identity.
      const seen=time(r.observedAt,now);
      if(!seen||seen<r.recorded)return unknown;
      candidate={stamp:seen,odds:r.ot};
    }else{
      if(!incidentsReadable)return unknown;
      const incidents=(incidentsBy[r.sourceId]||[]).filter(i=>i.event_id===r.sourceId&&match(i)&&time(i.ts,now)&&
        selectionLine(i.book,i.mtype,r.selection,i.line,r.source.ext_key)===r.line)
        .sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
      const incident=incidents[0],changed=incident?Date.parse(incident.ts):0;
      if(incident&&incidents.some(i=>Date.parse(i.ts)===changed&&i.kind!==incident.kind))return unknown;
      if(incident?.kind==='suspended')return changed>=r.recorded?{state:'paused',stamp:changed}:unknown;
      if(incident&&incident.kind!=='reopened')return unknown;
      // A quote can be collected before it is written to the board. Compare
      // provider captures with captures, and require a newer change for a rise.
      const observed=time(r.observedAt,now)??r.recorded;
      const earliest=Math.max(observed,changed);
      for(const q of quotes){
        if(q.event_id!==r.sourceId||!match(q)||q.phase!==phase(r.stage)||q.sourceStatus!==r.stage||
           q.selection!==r.selection||q.line!==r.line||!price(q.odds))continue;
        const seen=time(q.seen_at,now),stamp=q.book.startsWith('OF_')?seen:time(q.source_at||q.seen_at,now);
        const tick=time(q.ts,now);
        if(!seen||!stamp||stamp>seen||stamp<earliest||!tick||
           (q.kickoff&&Date.parse(q.kickoff)!==Date.parse(r.source.start_ts))||
           (+q.odds!==r.ot&&(stamp<=observed||tick<=r.recorded)))continue;
        if(!candidate||stamp>candidate.stamp)candidate={stamp,odds:+q.odds};
        else if(stamp===candidate.stamp&&+q.odds!==candidate.odds)candidate.conflict=true;
      }
      if(!candidate)return changed>=r.recorded?{state:'reopened',stamp:changed}:unknown;
      if(candidate.conflict)return unknown;
    }
    const {stamp,odds}=candidate;
    const until=stamp+quoteFreshMs(r.book);
    const state=until<=now?'stale':odds===r.ot?(stamp<=r.recorded?'recorded':'same'):
      odds<r.ot?'lower':r.ot<r.of?'rebound':'higher';
    return {state,odds,stamp,until};
  }

  const states={
    unknown:['Χωρίς επιβεβαίωση','Unconfirmed'],
    paused:['Έκλεισε','Closed'],
    reopened:['Άνοιξε ξανά · χωρίς νέα τιμή','Reopened · no new price'],
    recorded:['Τιμή καταγραφής','Captured price'],
    stale:['Παλιά ένδειξη','Stale quote'],
    same:['Ίδια απόδοση','Same price'],
    lower:['Χαμηλότερα','Lower'],
    rebound:['Ανέκαμψε','Rebounded'],
    higher:['Υψηλότερα','Higher']
  };
  function node(tag,text){
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    return n;
  }
  function paint(view){
    clearTimeout(view.expiry);
    const {panel,e,menu,list}=view;
    if(!panel.open||panel.hidden||!panel.isConnected)return;
    const rows=[...view.groups.get(menu.value).values()].sort((a,b)=>a.recorded-b.recorded||a.book.localeCompare(b.book));
    const quotes=desk.id===e.id?desk.rows:[];
    let until=Infinity;
    const last=new Map();
    for(const r of rows)last.set(r.stream,r);
    const now=Date.now();
    const updates=rows.map(r=>{
      if(last.get(r.stream)!==r)return null;
      const q=latest(r,quotes,now);
      if(q.until>now)until=Math.min(until,q.until);
      return q;
    });
    if(Number.isFinite(until))view.expiry=setTimeout(()=>paint(view),Math.max(1,until-Date.now()));
    const signature=JSON.stringify([menu.value,rows.map(r=>[r.stream,r.recorded,r.of,r.ot,r.type]),updates]);
    if(signature===view.signature)return;
    view.signature=signature;
    list.replaceChildren(...rows.map((r,i)=>{
      const li=node('li'),head=node('div');
      const when=node('time',shownTime(new Date(r.recorded).toISOString()));
      when.dateTime=new Date(r.recorded).toISOString();
      const brand=bookName(r.book);
      const name=r.feed&&!brand.split(' · ').includes(r.feed)?brand+' · '+r.feed:brand;
      head.append(when,node('strong',name));
      const arrow=node('b',num(r.of)+' → '+num(r.ot));
      arrow.className=r.ot<r.of?'mtl-down':'mtl-up';
      head.append(arrow);
      li.append(head);
      if(r.type==='logged')li.append(node('small',r.baselineKind==='opening'?
        label('Από το άνοιγμα','From opening'):label('Σύγκριση σήματος','Signal comparison')));
      const q=updates[i];
      if(q){
        const status=node('small',[label(...states[q.state]),q.odds&&num(q.odds),q.stamp&&shownTime(new Date(q.stamp).toISOString())].filter(Boolean).join(' · '));
        status.className='mtl-'+q.state;
        li.append(status);
      }
      return li;
    }));
  }
  function render(view){
    const {panel,e,primary,menu,body}=view;
    if(!panel.open||panel.hidden||!panel.isConnected)return;
    const groups=observations(e,primary,Date.now());
    view.groups=groups;
    if(!groups.size){panel.hidden=true;return;}
    const keys=JSON.stringify([...groups.keys()]);
    if(keys!==view.keys){
      const chosen=menu.value;
      view.keys=keys;
      menu.replaceChildren(...[...groups].map(([id,items])=>{
        const row=items.values().next().value;
        const native=!traditional.includes(row.mtype)||row.period==='UNSPECIFIED';
        const opt=node('option',[phase(row.stage),marketText(row,e),native&&row.feed,
          row.period==='UNSPECIFIED'&&bookName(row.book)].filter(Boolean).join(' · '));
        opt.value=id;
        return opt;
      }));
      menu.value=groups.has(chosen)?chosen:groups.keys().next().value;
      body.replaceChildren(menu,view.list,node('p',label(
        'Ώρα Ελλάδας · Δείχνουμε τη σειρά καταγραφής στο OddsEdit. Οι πηγές ανανεώνονται σε διαφορετικές στιγμές.',
        'Athens time · Ordered by capture in OddsEdit. Sources refresh at different times.')));
    }
    paint(view);
  }
  let current;
  function attach(e,primary){
    const panel=document.getElementById('move-timeline');
    if(!panel)return;
    if(current?.panel!==panel){
      clearTimeout(current?.expiry);
      const menu=node('select'),body=panel.querySelector('.mtl-body');
      const view={panel,e,primary,menu,body,list:node('ol')};
      current=view;
      panel.querySelector('summary').textContent=label('Κινήσεις & τελευταίες τιμές','Moves & last prices');
      menu.setAttribute('aria-label',label('Αγορά και επιλογή','Market and selection'));
      menu.onchange=()=>paint(view);
      panel.ontoggle=()=>panel.open?render(view):clearTimeout(view.expiry);
    }
    current.e=e;
    current.primary=primary;
    panel.hidden=!primary||!key(primary)&&!detailAlerts(e).some(r=>key(r));
    if(panel.hidden)clearTimeout(current.expiry);
    else render(current);
  }
  function refresh(e){
    if(current?.e.id===e.id&&current.groups?.size)paint(current);
  }
  return {attach,refresh};
})();
