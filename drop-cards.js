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
function companyDrop(row){
  const name=bookName(row.book),path=pricePaths.get(row);
  const original=num(row.of)+' → <b>'+num(row.ot)+'</b> <span class="apct d">'+
    pricePaths.signed(row.pct??100*(row.ot/row.of-1))+' '+slText('στο σήμα')+'</span>';
  const badge=pricePaths.badge(path)+pricePaths.paceTag(path,name);
  const score=scoreAtMove(row);
  return '<div class="book-drop"><div class="bd-name" title="'+escapeText(name)+'">'+
    '<i class="dot2" style="background:'+bookColor(row.book)+'"></i>'+escapeText(isOddsLinkBook(row.book)?name:name.split(' · ')[0])+
    '<time datetime="'+escapeText(row.ts)+'" title="'+escapeText(shownTime(row.ts))+'">'+
    escapeText(athens.today(row.ts)?hhmm(row.ts):archiveStamp(row.ts))+'</time></div>'+
    '<div class="bd-prices mono">'+pricePaths.compact(row,original,path)+'</div>'+
    (score?'<div class="bd-score">'+escapeText(score)+'</div>':'')+
    (badge?'<div class="pattern-tags">'+badge+'</div>':'')+'</div>';
}
function dropMarket(e,group){
  const {lead,rows}=group;
  const phase=lead.stage==='pre'?'Pre-match':lead.stage==='live'?'Live':slText('Άγνωστη φάση');
  const label=rows.length>1?'<span class="bd-count">'+rows.length+' '+slText('στοιχηματικές')+
    ' · '+dropGroups.minutes(lead.stage)+'′</span>':'';
  return '<div class="drop-market"><div class="bd-head"><span>'+escapeText(marketText(lead,e))+
    ' · '+phase+'</span>'+label+'</div>'+rows.map(companyDrop).join('')+'</div>';
}
function dropPreview(e,alerts){
  if(moveMode!=='drops'||!alerts.length||alerts[0].lineChanged)return null;
  if(alerts.length===1&&alerts[0].type!=='confirmed'&&!groupedLeads.has(alerts))return null;
  const groups=marketDrops(e,alerts);
  if(!groups.length)return null;
  const [first,...rest]=groups;
  const summary=first.rows.length>1?dropMarket(e,first):alertLine(first.lead,true,e);
  const extra=rest.length?'<details class="drop-extra"><summary><span>+'+rest.length+' '+
    (rest.length===1?slText('ακόμη αγορά με πτώση'):slText('ακόμη αγορές με πτώση'))+'</span>'+
    '<span>'+slText('Λιγότερα')+'</span></summary>'+rest.map(group=>dropMarket(e,group)).join('')+'</details>':'';
  return {summary,extra,markets:groups.length,leadBooks:first.rows.length,
    books:bookmakerCount(groups.flatMap(g=>g.rows.map(r=>r.book)))};
}
