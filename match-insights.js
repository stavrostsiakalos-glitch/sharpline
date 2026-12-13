// Only the open disclosure can request historical moves. A timestamp assigned
// to the snapshot itself (source_at, or the archive sort key) is not evidence
// that the provider supplied a quote time.
const matchInsights=(()=>{
  'use strict';
  function validStamp(value){
    const t=Date.parse(value);
    return Number.isFinite(t)&&t>0&&t<=Date.now()?t:null;
  }
  function sameInstant(a,b){
    // Preserve Postgres microseconds across Z / +00:00 representations.
    const extra=t=>(String(t).match(/\.(\d+)/)?.[1]||'').padEnd(6,'0').slice(3,6);
    return Date.parse(a)===Date.parse(b)&&extra(a)===extra(b);
  }
  function sameMarket(a,b){
    return a.period===b.period&&a.stage===b.stage&&a.mtype===b.mtype&&a.selection===b.selection;
  }
  function findMove(row,moves){
    const ext=eventById.get(row.sourceId)?.ext_key;
    const line=value=>selectionLine(row.book,row.mtype,row.selection,value,ext);
    const matches=moves.filter(m=>m.event_id===row.sourceId&&m.book===row.book&&sameMarket(row,m)&&
      sameInstant(m.ts,row.ts)&&Number(m.odds_to)===Number(row.ot)&&
      line(m.line_from)===row.line&&line(m.line_to)===row.line);
    return matches.length===1?matches[0]:null;
  }
  function timing(row,move=null){
    const logged=row.type==='logged';
    const recorded=validStamp(logged?row.ts:row.collectedAt);
    const observed=validStamp(logged?move?.observed_at:row.observedAt);
    const source=validStamp(logged?move?.quote_at:row.quoteAt);
    const baseline=logged?move?.baseline_stage:row.baselineStage;
    const propLine=typeof isPropLineBook==='function' ? isPropLineBook(row.book) :
      row.book?.startsWith('PL_')||BOOKS[row.book]?.via?.startsWith('PropLine');
    const fallback=row.book==='BET365_5D'||(propLine&&source===observed);
    if(fallback||recorded===null||source===null||observed===null||source>observed||observed>recorded||
       !['pre','live'].includes(row.stage)||baseline!==row.stage||row.lineChanged||
       (!logged&&(row.lf!==row.lt||row.lt!==row.line)))return {recorded,source:null,delay:null};
    return {recorded,source,delay:recorded-source};
  }
  function duration(ms){
    if(ms===null)return '—';
    if(ms>0&&ms<1000)return '<1″';
    const seconds=Math.floor(ms/1000);
    const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60;
    return (h?h+'h ':'')+(m?m+'′ ':'')+(seconds%60)+'″';
  }
  async function resolve(rows,signal){
    const matches=new Map(),missing=[];
    for(const row of rows){
      if(row.type!=='logged'||row.book==='BET365_5D'||!validStamp(row.ts)||!Number.isSafeInteger(row.sourceId))continue;
      const move=findMove(row,recordsFor('move',row.sourceId,movesBy));
      if(move?.quote_at&&move.observed_at)matches.set(row,move);
      else missing.push(row);
    }
    // Keep requests within URL and result bounds even when many books drop
    // at once. The entire disclosure shares the same cancellation signal.
    for(let start=0;start<missing.length;start+=32){
      const batch=missing.slice(start,start+32),first=batch[0];
      const values=key=>[...new Set(batch.map(r=>r[key]))];
      const request=sb.from('line_moves').select('event_id,book,mtype,selection,period,stage,baseline_stage,line_from,line_to,odds_to,ts,quote_at,observed_at')
        .in('event_id',values('sourceId')).in('ts',values('ts')).in('book',values('book'))
        .eq('period',first.period).eq('mtype',first.mtype).eq('selection',first.selection).eq('stage',first.stage)
        .limit(80).abortSignal(signal);
      const {data,error}=await request;
      if(error||!Array.isArray(data)||data.length>=80)throw Error('Timing unavailable');
      for(const row of batch)matches.set(row,findMove(row,data));
    }
    return rows.map(row=>timing(row,matches.get(row)));
  }
  function groupsFor(e,lead){
    if(!lead||lead.incident||lead.lineChanged||lead.type==='reversal')return [];
    if(moveMode==='drops'&&transientMatch!==e.id){
      const groups=marketDrops(e,boardAlerts(e));
      if(groups.length)return groups;
    }
    const rows=lead.evidence?.length?lead.evidence:[lead];
    return [{lead,rows:rows.filter(r=>sameMarket(lead,r)&&r.line===lead.line)}];
  }
  const marketKey=row=>JSON.stringify([row.stage,row.period,row.mtype,row.selection,row.line]);
  const label=(e,row)=>[marketText(row,e),row.stage==='live'?'Live':row.stage==='pre'?'Pre-match':''].filter(Boolean).join(' · ');
  function element(tag,text){
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    return node;
  }
  function render(target,rows,results){
    const list=element('ul');
    for(const [index,row] of rows.entries()){
      const {recorded,source,delay}=results[index],item=element('li');
      const heading=element('div');
      heading.append(element('b',bookName(row.book)),element('span',num(row.of)+' → '+num(row.ot)));
      item.append(heading);
      const values=element('dl');
      for(const [title,value] of [
        [slText('Ώρα πηγής'),source===null?'—':shownTime(source)],
        [slText('Καταγραφή SharpLine'),recorded===null?'—':shownTime(recorded)],
        [slText('Διαφορά'),duration(delay)]
      ]){
        const cell=element('div');
        cell.append(element('dt',title),element('dd',value));
        values.append(cell);
      }
      item.append(values);
      list.append(item);
    }
    target.replaceChildren(list,element('p',slText('Ώρα Ελλάδας. Η διαφορά μετρά τον χρόνο από την τιμή της πηγής μέχρι την καταγραφή της στο SharpLine.')));
    if(results.some(r=>r.source===null))target.append(element('p',slText('Η παύλα σημαίνει ότι δεν υπάρχει επιβεβαιωμένη ώρα.')));
  }

  let pending=null;
  function cancel(){
    if(!pending)return;
    pending.abort();
    pending=null;
  }
  function attach(e,lead){
    const info=document.getElementById('signal-info');
    document.getElementById('source-status').onclick=window.openSourceStatus;
    const panel=document.getElementById('signal-timing');
    function update(){
      if(!info.open){cancel();return;}
      const groups=groupsFor(e,lead);
      const signature=JSON.stringify(groups.map(g=>[marketKey(g.lead),g.rows.map(r=>
        [r.sourceId,r.rawId,r.type,r.book,r.ts,r.of,r.ot,r.quoteAt,r.observedAt,r.collectedAt,r.baselineStage])]));
      if(panel.signature===signature)return;
      cancel();
      panel.signature=signature;
      panel.replaceChildren();
      if(!groups.length)return;
      const body=element('div');
      function select(group){
        cancel();
        panel.market=marketKey(group.lead);
        const controller=pending=new AbortController();
        const timer=setTimeout(()=>controller.abort(),7000);
        body.textContent=slText('Φόρτωση…');
        const current=()=>info.isConnected&&info.open&&pending===controller;
        resolve(group.rows,controller.signal).then(result=>{
          if(current())render(body,group.rows,result);
        }).catch(()=>{
          if(!current())return;
          render(body,group.rows,group.rows.map(r=>timing(r)));
          const retry=element('button',slText('Νέα προσπάθεια'));
          retry.className='fbtn';retry.type='button';retry.onclick=()=>select(group);
          body.append(retry);
        }).finally(()=>{clearTimeout(timer);if(pending===controller)pending=null;});
      }
      const index=Math.max(0,groups.findIndex(g=>marketKey(g.lead)===panel.market));
      if(groups.length>1){
        const selectMarket=element('select');
        selectMarket.setAttribute('aria-label',slText('Αγορά σήματος'));
        for(const group of groups)selectMarket.append(element('option',label(e,group.lead)));
        selectMarket.selectedIndex=index;
        selectMarket.onchange=()=>select(groups[selectMarket.selectedIndex]);
        panel.append(selectMarket);
      }else panel.append(element('strong',label(e,groups[0].lead)));
      panel.append(body);
      select(groups[index]);
    }
    info.ontoggle=()=>{
      if(!info.isConnected)return;
      if(!info.open&&pending)panel.signature=null;
      update();
    };
    update();
  }
  return {attach,timing,duration,findMove,resolve};
})();
