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
const pickButtons=(e,rows,withMarket=false)=>globalThis.myPicks?.buttons(e,rows,withMarket)||'';
function companyDrop(row,featured=false,pick=''){
  const name=bookName(row.book),path=pricePaths.get(row);
  const original=num(row.of)+' → <b>'+num(row.ot)+'</b> <span class="apct d">'+
    pricePaths.signed(row.pct??100*(row.ot/row.of-1))+' '+slText('στο σήμα')+'</span>';
  // The compact path may show the current total, even in signal mode.
  const step=featured&&F.dropBasis==='signal'&&path?
    '<span>'+slText('Στο σήμα')+' '+pricePaths.signed(row.pct??100*(row.ot/row.of-1))+'</span>':'';
  const badge=step+pricePaths.badge(path)+pricePaths.paceTag(path,name);
  const score=scoreAtMove(row);
  return '<div class="book-drop"><div class="bd-name" title="'+escapeText(name)+'">'+
    '<i class="dot2" style="background:'+bookColor(row.book)+'"></i>'+escapeText(isOddsLinkBook(row.book)||row.book.startsWith('OF_')?name:name.split(' · ')[0])+
    '<time datetime="'+escapeText(row.ts)+'" title="'+slText('Τελευταία πτώση')+' · '+
    escapeText(shownTime(row.ts))+' · '+slText('Ώρα Ελλάδας')+'">'+slText('Πτώση')+' '+
    escapeText(athens.today(row.ts)?hhmm(row.ts):archiveStamp(row.ts))+'</time></div>'+
    '<div class="bd-prices mono">'+pricePaths.compact(row,original,path)+'</div>'+
    (score?'<div class="bd-score">'+escapeText(score)+'</div>':'')+
    (badge?'<div class="pattern-tags">'+badge+'</div>':'')+pick+'</div>';
}
function featuredIndex(books){
  let best=0,lowest=0;
  for(const [index,row] of books.entries()){
    const pct=F.dropBasis==='total'?pricePaths.get(row)?.total:row.pct??100*(row.ot/row.of-1);
    if(Number.isFinite(pct)&&pct<lowest){lowest=pct;best=index}
  }
  return best;
}
// Match the actual featured quote without building HTML for offscreen fixtures.
function featuredDrop(e,alerts){
  if(!alerts.length||alerts[0].lineChanged)return null;
  if(alerts.length===1&&alerts[0].type!=='confirmed'&&!groupedLeads.has(alerts))return alerts[0];
  const first=marketDrops(e,alerts)[0];
  if(!first)return alerts[0];
  const books=first.rows.concat(first.earlier||[]);
  return books.length>2?books[featuredIndex(books)]:first.lead;
}
function dropMarket(e,group,primary=false){
  const {lead,rows,earlier=[]}=group;
  const phase=lead.stage==='pre'?'Pre-match':lead.stage==='live'?'Live':slText('Άγνωστη φάση');
  const label=rows.length>1?'<span class="bd-count">'+rows.length+' '+slText('στοιχηματικές')+
    ' · '+dropGroups.minutes(lead.stage)+'′</span>':'';
  const market=escapeText(marketText(lead,e))+' · '+phase;
  const head='<div class="drop-market"><div class="bd-head"><span>'+market+'</span>'+label+'</div>';
  const books=rows.concat(earlier);
  // The primary market is inside the match link. Its buttons are emitted
  // separately in preview.extra. Disclosed rows can host their own buttons.
  const display=(row,featured=false)=>companyDrop(row,featured,primary?'':pickButtons(e,[row]));
  if(books.length<=2)return {summary:head+books.map(row=>display(row)).join('')+'</div>',more:''};

  // Pick a display row only. The chronological lead still drives alerts and sorting.
  // Newest first in both arrays, so an equal drop never replaces a newer one.
  const best=featuredIndex(books);
  const [featured]=books.splice(best,1);
  const summary=head+display(featured,true)+'</div>';
  const more='<details class="book-more" data-market="'+escapeText(group.marketKey)+'">'+
    '<summary><span>+'+books.length+' '+slText('ακόμη στοιχηματικές')+'</span>'+
    '<span>'+slText('Λιγότερα')+'</span><small>'+market+'</small></summary>'+
    '<div class="book-list" tabindex="0" role="region" aria-label="'+slText('Στοιχηματικές')+' · '+market+'">'+
    books.map(row=>companyDrop(row,false,pickButtons(e,[row]))).join('')+'</div></details>';
  return {summary,more,featured};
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
// A matching signal on its own cannot show that the lower price held.
// Only count the current contract window, never the older books in "more".
function prematchDropTag(e,rows,featured=rows[0]){
  const now=Date.now(),start=Date.parse(e.start_ts),until=start-now;
  if(e.status!=='pre'||e.snapshotOnly||!(until>0&&until<=3600000)||
     (typeof snapshotFailures!=='undefined'&&snapshotFailures)||
     (typeof filter!=='undefined'&&filter==='history'))return '';
  const windowMs=dropGroups.minutes('pre')*60000;
  const held=new Set();
  for(const row of rows){
    const stamp=Date.parse(row.ts),basis=Date.parse(row.baselineAt);
    if(row.stage!=='pre'||row.archived||row.archiveContext||row.wide||row.incident||row.lineChanged||
       !row.period||row.period==='UNSPECIFIED'||!row.selection||!row.mtype||
       !(['1X2','HTFT'].includes(row.mtype)?row.line==null:Number.isFinite(row.line))||
       !(stamp<=now&&now-stamp<=windowMs&&basis<stamp)||
       !(row.of>row.ot&&row.ot>1))continue;
    if(row.type==='logged'?!['opening','window'].includes(row.baselineKind):
       row.type!=='price'||row.baselineStage!=='pre'||row.lf!==row.lt)continue;
    const source=eventById.get(row.sourceId);
    if(!source||source.status!=='pre'||source.snapshotOnly||Date.parse(source.start_ts)!==start||
       (row.kickoffAt&&Date.parse(row.kickoffAt)!==start))continue;
    // At render time the board's batch scan has finished. Check the cached
    // revision before using a path, in case another move invalidated it.
    if(!pricePaths.trackPrice(row,0,e.id))continue;
    // A delayed observation of the original price is still one observation.
    const observed=Math.max(stamp,Date.parse(row.collectedAt??row.ts),Date.parse(row.observedAt??row.ts));
    const path=pricePaths.get(row);
    if(!path||path.recovery||path.paceAtSignal||
       !(path.latestAt>observed&&path.latestAt<=now&&
         path.end>1&&path.end===path.low&&path.end<=row.ot&&path.total<0))continue;
    // A quick final step alone cannot qualify a much longer opening drop.
    if(rows.length===1&&(path.signalPace?.kind!=='sudden'||stamp-basis>180000||
       100*(1-row.ot/row.of)<15-1e-9))continue;
    held.add(row);
  }
  // In larger groups the preview may feature an older or recovered book.
  if(!held.has(featured)||!held.has(rows[0])||(rows.length>1&&held.size<2))return '';
  const en=typeof slEnglish!=='undefined'&&slEnglish;
  const label=held.size>1?held.size+(en?' books holding the drop':' εταιρείες κρατούν την πτώση'):
    (en?'Sudden drop ≥15% holding':'Κρατά η απότομη πτώση ≥15%');
  return '<div class="prematch-evidence"><strong>'+label+'</strong> · '+
    (en?'Starts in ':'Έναρξη σε ')+Math.ceil(until/60000)+'′</div>';
}
function dropPreview(e,alerts){
  if(moveMode!=='drops'||!alerts.length||alerts[0].lineChanged)return null;
  if(alerts.length===1&&alerts[0].type!=='confirmed'&&!groupedLeads.has(alerts)){
    const tag=prematchDropTag(e,alerts);
    const extra=pickButtons(e,alerts);
    return tag||extra?{summary:alertLine(alerts[0],true,e)+tag,extra,primary:alerts[0],markets:1,leadBooks:1,books:1}:null;
  }
  const groups=marketDrops(e,alerts);
  if(!groups.length)return null;
  const [first,...rest]=groups;
  const leadBooks=first.rows.length+first.earlier.length;
  const primary=leadBooks>1?dropMarket(e,first,true):{summary:alertLine(first.lead,true,e),more:''};
  const tag=leadBooks>1&&first.rows.length===1?'':prematchDropTag(e,first.rows,primary.featured);
  const summary=primary.summary+tag+dropHighlights(e,groups);
  // Keep the disclosure outside the clickable match card, just like the market list.
  const picks=pickButtons(e,primary.featured?[primary.featured]:first.rows.concat(first.earlier),groups.length>1);
  const extra=picks+primary.more+(rest.length?'<details class="drop-extra"><summary><span>+'+rest.length+' '+
    (rest.length===1?slText('ακόμη αγορά με πτώση'):slText('ακόμη αγορές με πτώση'))+'</span>'+
    '<span>'+slText('Λιγότερα')+'</span></summary>'+rest.map(group=>{
      const {summary,more}=dropMarket(e,group);
      return summary+more;
    }).join('')+'</details>':'');
  return {summary,extra,primary:primary.featured||first.lead,markets:groups.length,leadBooks,
    books:bookmakerCount(groups.flatMap(g=>g.rows.concat(g.earlier).map(r=>r.book)))};
}
