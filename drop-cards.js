// Reuse each row's own price path. No quote lookup per bookmaker or fixture.
const groupedLeads=new WeakMap();
function marketDrops(e,alerts,minimum=1,accept){
  const ready=groupedLeads.get(alerts);
  if(ready)return ready;
  if(!alerts.length)return [];
  const cutoff=worldOn()&&!expandedDropHistory()?Date.now()-86400000:-Infinity;
  const groups=dropGroups.collect(alerts,minimum,row=>{
    if(Date.parse(row.ts)<cutoff)return false;
    const past=row.fixtureSnapshot,source=eventById.get(row.sourceId);
    if(past&&source&&sourcesFor(e).length>1&&!fixtureGroups.sameFixture(past,source))return false;
    return (!past||withinSelection(past))&&(!accept||accept(row));
  });
  // A confirmation can lose a participant when its price rebounds.
  if(accept)for(const group of groups){
    if(group.rows.length===1&&group.lead.patterns?.includes('multi-book')){
      group.rows[0]=group.lead={...group.lead,patterns:group.lead.patterns.filter(t=>t!=='multi-book')};
    }
  }
  return groups;
}
function companyDrop(row,featured=false){
  const name=bookName(row.book),path=pricePaths.get(row);
  const original=num(row.of)+' → <b>'+num(row.ot)+'</b> <span class="apct d">'+
    pricePaths.signed(row.pct??100*(row.ot/row.of-1))+' '+slText('στο σήμα')+'</span>';
  // The compact path may show the current total, even in signal mode.
  const step=featured&&F.dropBasis==='signal'&&path?
    '<span>'+slText('Στο σήμα')+' '+pricePaths.signed(row.pct??100*(row.ot/row.of-1))+'</span>':'';
  const badge=step+pricePaths.badge(path)+pricePaths.paceTag(path,name);
  const score=scoreAtMove(row);
  return '<div class="book-drop"><div class="bd-name" title="'+escapeText(name)+'">'+
    '<i class="dot2" style="background:'+bookColor(row.book)+'"></i>'+escapeText(isOddsLinkBook(row.book)?name:name.split(' · ')[0])+
    '<time datetime="'+escapeText(row.ts)+'" title="'+slText('Τελευταία πτώση')+' · '+
    escapeText(shownTime(row.ts))+' · '+slText('Ώρα Ελλάδας')+'">'+slText('Πτώση')+' '+
    escapeText(athens.today(row.ts)?hhmm(row.ts):archiveStamp(row.ts))+'</time></div>'+
    '<div class="bd-prices mono">'+pricePaths.compact(row,original,path)+'</div>'+
    (score?'<div class="bd-score">'+escapeText(score)+'</div>':'')+
    (badge?'<div class="pattern-tags">'+badge+'</div>':'')+'</div>';
}
function dropMarket(e,group){
  const {lead,rows,earlier=[]}=group;
  const phase=lead.stage==='pre'?'Pre-match':lead.stage==='live'?'Live':slText('Άγνωστη φάση');
  const label=rows.length>1?'<span class="bd-count">'+rows.length+' '+slText('στοιχηματικές')+
    ' · '+dropGroups.minutes(lead.stage)+'′</span>':'';
  const market=escapeText(marketText(lead,e))+' · '+phase;
  const head='<div class="drop-market"><div class="bd-head"><span>'+market+'</span>'+label+'</div>';
  const books=rows.concat(earlier);
  if(books.length<=2)return {summary:head+books.map(row=>companyDrop(row)).join('')+'</div>',more:''};

  // Pick a display row only. The chronological lead still drives alerts and sorting.
  // Newest first in both arrays, so an equal drop never replaces a newer one.
  let best=0,lowest=0;
  for(const [index,row] of books.entries()){
    const pct=F.dropBasis==='total'?pricePaths.get(row)?.total:row.pct??100*(row.ot/row.of-1);
    if(Number.isFinite(pct)&&pct<lowest){lowest=pct;best=index}
  }
  const [featured]=books.splice(best,1);
  const summary=head+companyDrop(featured,true)+'</div>';
  const more='<details class="book-more" data-market="'+escapeText(group.marketKey)+'">'+
    '<summary><span>+'+books.length+' '+slText('ακόμη στοιχηματικές')+'</span>'+
    '<span>'+slText('Λιγότερα')+'</span><small>'+market+'</small></summary>'+
    '<div class="book-list" tabindex="0" role="region" aria-label="'+slText('Στοιχηματικές')+' · '+market+'">'+
    books.map(row=>companyDrop(row)).join('')+'</div></details>';
  return {summary,more};
}
// Rank the already eligible books from each contract window. This is only
// a summary: the original lead, chronological groups and full rows stay intact.
function dropHighlights(e,groups){
  if(groups.length<2)return '';
  const total=typeof F!=='undefined'&&F.dropBasis==='total';
  const minimum=typeof F!=='undefined'?Number(F.minDrop)||0:0;
  const catalogue=globalThis.marketCatalogue,best=new Map();
  for(const group of groups)for(const row of group.rows){
    // Freeze the two endpoints with the same observation used for ranking.
    // A later price can differ from the one recorded when the signal fired.
    const path=total?pricePaths.get(row):null;
    const pct=total?path?.total:row.pct??100*(row.ot/row.of-1);
    if(!Number.isFinite(pct)||pct>=0||-pct<minimum-1e-9)continue;
    const period=row.period==='H1'?'1H':row.period==='H2'?'2H':row.period;
    const family=catalogue?.family?.(row.mtype,period,e.sport)??catalogue?.key?.(row.mtype,e.sport)??row.mtype;
    const key=JSON.stringify([row.stage,period,family]);
    if(!best.has(key)||pct<best.get(key).pct)best.set(key,{row,pct,group,
      before:total?path.first:row.of,after:total?path.end:row.ot});
  }
  const top=[...best.values()].sort((a,b)=>a.pct-b.pct).slice(0,3);
  if(!top.length||(top.length===1&&top[0].group===groups[0]))return '';
  const english=typeof slEnglish!=='undefined'&&slEnglish;
  const title=top.length===1?(english?'Largest drop':'Μεγαλύτερη πτώση'):
    (english?'Top '+top.length+' drops':'Οι '+top.length+' μεγαλύτερες πτώσεις');
  const basis=total?(english?'From opening':'Από την πρώτη τιμή'):(english?'At signal':'Στο σήμα');
  const mixed=top.some(item=>item.row.stage!==top[0].row.stage);
  const odds=value=>Number.isFinite(+value)&&+value>1?num(+value):'—';
  const items=top.map(({row,pct,before,after})=>{
    const name=bookName(row.book),short=name.split(' · ')[0]||name;
    const stage=!mixed?'':row.stage==='live'?'Live · ':row.stage==='pre'?'Pre-match · ':
      (english?'Unknown stage · ':'Άγνωστη φάση · ');
    return '<li><span class="dh-label"><span class="dh-market">'+stage+escapeText(marketText(row,e))+'</span>'+
      ' <span class="dh-book" title="'+escapeText(name)+'">'+escapeText(short)+'</span></span>'+
      '<span class="dh-odds">'+odds(before)+' → <strong>'+odds(after)+'</strong></span>'+
      '<b>'+escapeText(pricePaths.signed(pct))+'</b></li>';
  }).join('');
  return '<div class="drop-highlights"><div class="dh-title">'+title+' <span>'+basis+'</span></div>'+
    '<ol>'+items+'</ol></div>';
}
function dropPreview(e,alerts){
  if(moveMode!=='drops'||!alerts.length||alerts[0].lineChanged)return null;
  if(alerts.length===1&&alerts[0].type!=='confirmed'&&!groupedLeads.has(alerts))return null;
  const groups=marketDrops(e,alerts);
  if(!groups.length)return null;
  const [first,...rest]=groups;
  const leadBooks=first.rows.length+first.earlier.length;
  const primary=leadBooks>1?dropMarket(e,first):{summary:alertLine(first.lead,true,e),more:''};
  const summary=primary.summary+dropHighlights(e,groups);
  // Keep the disclosure outside the clickable match card, just like the market list.
  const extra=primary.more+(rest.length?'<details class="drop-extra"><summary><span>+'+rest.length+' '+
    (rest.length===1?slText('ακόμη αγορά με πτώση'):slText('ακόμη αγορές με πτώση'))+'</span>'+
    '<span>'+slText('Λιγότερα')+'</span></summary>'+rest.map(group=>{
      const {summary,more}=dropMarket(e,group);
      return summary+more;
    }).join('')+'</details>':'');
  return {summary,extra,markets:groups.length,leadBooks,
    books:bookmakerCount(groups.flatMap(g=>g.rows.concat(g.earlier).map(r=>r.book)))};
}
