const escapeText = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
const contract = row => JSON.stringify([row.phase, row.period, row.mtype, row.selection, row.line == null ? null : Number(row.line)]);
const contractLabel = r => r.phase+' · '+marketText(r,r.fixture);
const clockTime = ts => athens.clock(ts);
const desk = {id:null, sourceKey:'', rows:[], key:null, minutes:60, book:'', revision:0, history:0};

// OddFeeds timestamps the last price change separately from the last successful read.
function deskObservedAt(row){
  return row.book?.startsWith('OF_') ? row.seen_at : row.source_at || row.seen_at;
}
function hourlyQuote(book){
  return typeof isOddsLinkBook==='function' ? isOddsLinkBook(book) : book==='PINNACLE_OL'||book?.startsWith('OL_');
}
function deskBookOn(book){
  if(typeof pickerScope==='function')return bookOn(book,pickerScope());
  return (typeof worldOn==='function' && worldOn()) || typeof bookOn!=='function' || bookOn(book);
}

function groupsForDesk(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = contract(row);
    if (!groups.has(key)) groups.set(key,new Map());
    const books = groups.get(key);
    if (!books.has(row.book) || Date.parse(row.ts)>Date.parse(books.get(row.book).ts)) books.set(row.book,row);
  }
  return groups;
}

function freshQuote(r,now=Date.now()) {
  if(!r.seen_at) return false;
  if(hourlyQuote(r.book)){
    return [r.source_at,r.seen_at].every(ts=>{
      const age=now-Date.parse(ts);
      return age>=-5000 && age<quoteFreshMs(r.book);
    });
  }
  const stamp=Date.parse(deskObservedAt(r));
  const age=now-stamp;
  return age>=-5000 && (r.book?.startsWith('OF_')?age<quoteFreshMs(r.book):age<=quoteFreshMs(r.book));
}

// Validate each bookmaker independently. Never combine outcomes from two
// different bookmakers, captures or paired fixtures to complete a snapshot.
function activeDeskQuotes(rows,now=Date.now()){
  const snapshots=new Map(), rejected=new Set();
  for(const row of rows){
    if(!hourlyQuote(row.book))continue;
    if(!snapshots.has(row.book))snapshots.set(row.book,[]);
    snapshots.get(row.book).push(row);
  }
  for(const [book,quotes] of snapshots){
    const [first]=quotes;
    const complete=quotes.length===3 && new Set(quotes.map(r=>r.selection)).size===3 &&
      quotes.every(r=>r.event_id===first.event_id && r.seen_at===first.seen_at && r.source_at===first.source_at &&
        r.stage==='pre' && r.sourceStatus==='pre' && Date.parse(r.kickoff)>now &&
        r.period==='FT' && r.mtype==='1X2' && r.line==null && ['HOME','DRAW','AWAY'].includes(r.selection) &&
        r.odds>1 && r.odds<1000 && freshQuote(r,now));
    if(!complete)rejected.add(book);
  }
  return rejected.size ? rows.filter(r=>!rejected.has(r.book)) : rows;
}

function quotePhase(stage,ts,source,book) {
  if(stage==='pre') return 'Pre-match';
  if(stage==='live') return 'Live';
  if(source?.start_ts){
    if(Date.parse(ts)<Date.parse(source.start_ts)) return 'Pre-match';
    if(source.status==='live') return 'Live';
  }
  return `${slText('Άγνωστη φάση ·')} `+bookName(book);
}

// Only compare the displayed contract. A book with two feeds gets one vote,
// using its newest observation rather than the more attractive price.
function bestDeskQuotes(rows,key,{sources,incidents,moves,enabled,now=Date.now()}){
  const best=new Set(), books=new Map();
  let until=Infinity;
  const fixtures=new Map(sources.map(s=>[s.id,{phase:fixturePhase.phase(s,now),until:fixturePhase.boundary([s],now)}]));
  const kickoff=sources.every(s=>fixtures.get(s.id).phase==='pre') ? Math.min(...sources.map(s=>Date.parse(s.start_ts))) : 0;
  for(const row of rows){
    const {book,event_id,stage,period,mtype,line,selection}=row;
    const fixture=fixtures.get(event_id);
    const identity=bookmakerIdentity(book), price=quoteNumber(row.odds);
    if(!identity || hourlyQuote(book) || BOOKS[book]?.comparisonOnly || !enabled(book) || !(price>1 && price<1000) ||
       !period || !mtype || !selection || contract(row)!==key ||
       (line!=null && !Number.isFinite(quoteNumber(line))) ||
       (line==null && ['HDP','TOT'].includes(mtype)) ||
       !['pre','live'].includes(stage) || row.sourceStatus!==stage || fixture?.phase!==stage ||
       row.phase!==(stage==='pre'?'Pre-match':'Live') || !freshQuote(row,now))continue;
    const seen=Date.parse(row.seen_at), stamp=Date.parse(deskObservedAt(row));
    const expires=Math.min(Math.min(seen,stamp)+quoteFreshMs(book),
      stage==='pre'?Math.min(kickoff,Date.parse(row.kickoff)):fixture.until);
    if(!(expires>now) || seen>now+5000 || !(Date.parse(row.ts)<=now+5000))continue;
    // Board updates can arrive before the next desk refresh. Both records
    // use provider lines, before selectionLine() normalizes the handicap.
    const market=i=>i.book===book && i.stage===stage && i.period===period && i.mtype===mtype;
    const sameLine=x=>row.rawLine==null ? x==null : x!=null && +x===+row.rawLine;
    if((moves[event_id]||[]).some(m=>market(m) && m.selection===selection && Date.parse(m.ts)>Date.parse(row.ts) &&
      (sameLine(m.line_from) || sameLine(m.line_to))))continue;
    const state=(incidents[event_id]||[]).filter(i=>market(i) && sameLine(i.line))
      .sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts) || Number(b.id)-Number(a.id))[0];
    if(state && (state.kind!=='reopened' || !(stamp>=Date.parse(state.ts))))continue;
    const prior=books.get(identity);
    if(!prior || stamp>prior.stamp || (stamp===prior.stamp && seen>prior.seen)){
      books.set(identity,{row,stamp,seen,price,expires});
    }else if(stamp===prior.stamp && seen===prior.seen && price!==prior.price){
      prior.ambiguous=true;
    }
  }
  const eligible=[...books.values()].filter(q=>!q.ambiguous);
  if(eligible.length>=2){
    const high=Math.max(...eligible.map(q=>q.price));
    for(const q of eligible){
      if(q.price===high)best.add(q.row);
      until=Math.min(until,q.expires);
    }
  }
  return {best,until};
}

function watchDeskQuotes(el,rows){
  clearTimeout(desk.bestExpiry);
  desk.updateBest=null;
  const badges=el.querySelectorAll?.('.best-quote');
  if(!badges?.length)return;
  const update=()=>{
    if(desk.updateBest!==update || !badges[0].isConnected)return;
    clearTimeout(desk.bestExpiry);
    const fixture=eventById.get(desk.id);
    const {best,until}=bestDeskQuotes(rows,desk.key,{sources:fixture && incidentsReadable?sourcesFor(fixture):[],
      incidents:incidentsBy,moves:movesBy,enabled:deskBookOn});
    badges.forEach((badge,i)=>{
      const row=rows[i];
      badge.hidden=!best.has(row);
      if(!badge.hidden){
        badge.textContent=slText('Καλύτερη');
        badge.title=slText('Υψηλότερη πρόσφατη απόδοση στις επιλεγμένες εταιρείες')+' · '+clockTime(deskObservedAt(row));
      }
    });
    if(best.size)desk.bestExpiry=setTimeout(update,Math.max(1,until-Date.now()));
  };
  desk.updateBest=update;
  update();
}

function renderDeskControls(keepHistory=false) {
  const el=document.getElementById('market-desk');
  if (!el) return;
  const history=keepHistory && el.querySelector('#desk-history'), previousKey=desk.key;
  const historyExpanded=!!el.querySelector('#desk-history details[open]');
  const priorTable=el.querySelector('.desk-quotes');
  const priorScroll=priorTable?.scrollTop;
  const groups=groupsForDesk(desk.rows.filter(r=>deskBookOn(r.book)));
  if (!groups.size) {
    clearTimeout(desk.bestExpiry);
    desk.updateBest=null;
    el.textContent=desk.rows.length ? slText('Δεν υπάρχουν αποδόσεις με τα επιλεγμένα φίλτρα.') :
      slText('Δεν υπάρχουν καταγεγραμμένες αποδόσεις για τον αγώνα.');
    return;
  }
  const options=[...groups].sort((a,b)=>bookmakerCount([...b[1].keys()])-bookmakerCount([...a[1].keys()]) ||
    contractLabel([...a[1].values()][0]).localeCompare(contractLabel([...b[1].values()][0]),'el',{numeric:true}));
  if (!groups.has(desk.key)) desk.key=options[0][0];
  const rows=[...groups.get(desk.key).values()].sort((a,b)=>Number(freshQuote(b))-Number(freshQuote(a)) || Date.parse(b.ts)-Date.parse(a.ts) || bookName(a.book).localeCompare(bookName(b.book)));
  if (!rows.some(r=>r.book===desk.book)) desk.book='';
  const operators=bookmakerCount(rows.map(r=>r.book));
  const hourly=rows.some(r=>hourlyQuote(r.book));
  const tableTime=ts=>Number.isFinite(Date.parse(ts)) ? clockTime(ts) : '—';
  const quoteRows=rows.map(r=>{
    const snapshot=hourlyQuote(r.book),fresh=freshQuote(r);
    const name=bookName(r.book),feed=typeof bookFeed==='function' ? bookFeed(r.book) : '';
    const source=feed&&!name.includes(feed) ? `<small>${escapeText(feed)}</small>` : '';
    const recorded=snapshot ? `${shownTime(r.seen_at)}<small>${slText('Πηγή')} ${shownTime(r.source_at)}</small>` :
      r.seen_at ? tableTime(deskObservedAt(r))+(fresh?'':` ${slText('· παλαιότερη καταγραφή')}`) : '—';
    return `<tr><th scope="row"><i style="background:${bookColor(r.book)}"></i>${escapeText(name)}${source}</th>
      <td>${num(r.odds)}<span class="best-quote" hidden></span></td><td>${snapshot?'—':tableTime(r.quote_at||r.ts)}</td>
      <td class="${fresh?'':'old-quote'}">${recorded}</td></tr>`;
  }).join('');
  el.innerHTML=`<label class="contract-select">${slText('Επιλογή αγοράς')}
    <select id="desk-contract">${options.map(([k,rs])=>`<option value="${escapeText(k)}" ${k===desk.key?'selected':''}>${escapeText(contractLabel([...rs.values()][0]))} (${bookmakerCount([...rs.keys()])})</option>`).join('')}</select></label>
    <div class="desk-summary"><h3>${slText('Ιστορικό αποδόσεων')}</h3>
      <label><select id="desk-range" aria-label="${slText('Χρονικό παράθυρο')}">${[15,60,180,720].map(m=>`<option value="${m}" ${m===desk.minutes?'selected':''}>${m<60?m+` ${slText('λεπτά')}`:m===60?slText('1 ώρα'):m/60+` ${slText('ώρες')}`}</option>`).join('')}</select></label></div>
    <div id="desk-history" aria-live="polite"></div>
    <div class="desk-summary"><h3>${slText('Τελευταίες αποδόσεις')}</h3><span>${operators} ${operators===1?slText('στοιχηματική'):slText('στοιχηματικές')}${rows.length>operators?' · '+rows.length+` ${slText('πηγές')}`:''}</span></div>
    <div class="desk-quotes"><table class="desk-table"><thead><tr><th>${slText('Στοιχηματική')}</th><th>${slText('Απόδοση')}</th><th title="${slText('Ώρα αλλαγής στην πηγή ή πρώτη καταγραφή της αλλαγής')}">${slText('Ώρα αλλαγής')}</th><th>${slText('Ώρα καταγραφής')}</th></tr></thead><tbody>${quoteRows}</tbody></table></div>
    ${hourly?`<div class="chart-key">${slText('OddsLink · 1Χ2 πριν την έναρξη · Οι μεταβολές μετρώνται μεταξύ ωριαίων ελέγχων.')}</div>`:''}
    ${rows.some(r=>r.book==='BET365_5D')?`<div class="chart-key">${slText('bet365 · 5DollarFootballAPI · Η ώρα δείχνει πότε καταγράψαμε την αλλαγή. Η εταιρεία δεν δίνει ακριβή ώρα αλλαγής.')}</div>`:''}
    ${rows.some(r=>BOOKS[r.book]?.via?.startsWith('PropLine'))?`<div class="chart-key">${slText('PropLine · Μόνο πριν την έναρξη · Οι αποδόσεις έχουν μετατραπεί σε δεκαδικές.')}</div>`:''}`;
  const table=el.querySelector('.desk-quotes');
  if(priorTable && table && priorTable.dataset.contract===desk.key)table.scrollTop=priorScroll;
  if(table)table.dataset.contract=desk.key;
  el.querySelector('#desk-contract').onchange=e=>{desk.key=e.target.value; desk.book=''; renderDeskControls();};
  el.querySelector('#desk-range').onchange=e=>{desk.minutes=Number(e.target.value); loadHistory();};
  watchDeskQuotes(el,rows);
  if(history && previousKey===desk.key)el.querySelector('#desk-history').replaceWith(history);
  else loadHistory(historyExpanded);
}

async function paged(query) {
  const rows=[];
  const pageSize=500;
  for (let start=0;;start+=pageSize) {
    const {data,error}=await query().range(start,start+pageSize-1);
    if (error) throw error;
    rows.push(...data);
    if (data.length<pageSize) return rows;
  }
}

async function loadHistory(expanded=false) {
  const area=document.getElementById('desk-history');
  if (!area || !desk.key) return;
  const rev=++desk.history;
  const [phase,period,mtype,selection,line]=JSON.parse(desk.key);
  const scope=desk.rows.filter(r=>deskBookOn(r.book) && contract(r)===desk.key);
  if(!scope.length){area.textContent=slText('Καμία καταγραφή στο επιλεγμένο διάστημα.');return;}
  const sources=new Map();
  for(const row of scope){
    if(!sources.has(row.event_id))sources.set(row.event_id,new Map());
    sources.get(row.event_id).set(row.book,row);
  }
  const e=eventById.get(desk.id);
  const reference=e && detailAlerts(e).find(a=>a.period===period && a.mtype===mtype && a.selection===selection &&
    a.line===line && ({pre:'Pre-match',live:'Live'}[a.stage]===phase));
  const end=archivedSignal(reference)?Math.min(Date.now(),Math.max(Date.parse(reference.ts),Date.parse(reference.collectedAt||reference.ts))):Date.now();
  const start=end-desk.minutes*60000;
  area.textContent=slText('Φόρτωση ιστορικού…');
  try {
    const changes=paged(()=>sb.from('market_incidents')
      .select('id,event_id,book,ts,period,mtype,line,stage,kind,prices')
      .in('event_id',[...sources.keys()]).eq('period',period).eq('mtype',mtype)
      .gte('ts',new Date(start).toISOString()).lte('ts',new Date(end).toISOString())
      .order('ts').order('id')).then(rows=>marketTimeline.relatedEvents(rows,sources,phase)).catch(()=>null);
    const batches=await Promise.all([...sources].map(async ([id,books])=>{
      const codes=[...books.keys()];
      // Avoid oversized PostgREST URLs when the feed returns many books.
      // The fixture, contract and time range still bound every page.
      const filterBooks=encodeURIComponent(codes.join(',')).length<1500;
      const all=await paged(()=>{
        const query=sb.from('ticks').select('id,event_id,book,ts,odds,line,stage').eq('event_id',id)
          .eq('period',period).eq('mtype',mtype).eq('selection',selection)
          .gte('ts',new Date(start).toISOString()).lte('ts',new Date(end).toISOString())
          .order('ts').order('id');
        return filterBooks ? query.in('book',codes) : query;
      });
      const prev=new Map(), selected=[];
      for(const tick of all){
        const quote=books.get(tick.book);
        if(!quote)continue;
        const actualPhase=quotePhase(tick.stage,tick.ts,{start_ts:quote.kickoff,status:quote.sourceStatus},tick.book);
        const actualLine=tick.line==null?null:Number(tick.line);
        const rawLine=quote.rawLine==null?null:Number(quote.rawLine);
        if(actualPhase!==phase || actualLine!==rawLine){prev.delete(tick.book);continue;}
        selected.push({...tick,previousTickId:prev.get(tick.book)});
        prev.set(tick.book,tick.id);
      }
      return selected;
    }));
    const history=await changes;
    const marks=history||[];
    const ticks=batches.flat().sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts) || b.id-a.id);
    if (rev!==desk.history || !area.isConnected) return;
    if (!ticks.length&&!marks.length) { area.textContent=slText('Καμία καταγραφή στο επιλεγμένο διάστημα.'); return; }
    const books=[...new Set([...ticks,...marks].map(t=>t.book))].sort();
    if (!books.includes(desk.book)) desk.book='';
    function draw() {
      const shown=ticks.filter(t=>!desk.book || t.book===desk.book);
      const events=marks.filter(t=>!desk.book||t.book===desk.book);
      const points=shown.filter(t=>Number.isFinite(Number(t.odds)) && t.odds>1);
      const label=kind=>kind==='suspended'?slText('Κλειστή'):slText('Άνοιξε ξανά');
      const log=[...shown,...events].sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
      const key=!history?slText('Χωρίς στοιχεία για κλειστές αγορές'):!events.length?'':`<span class="historyPaused">▼ ${slText('Έκλεισε')}</span><span class="historyOpen">▲ ${slText('Επαναφορά αγοράς')}</span><span>${slText('Ώρες καταγραφής')}</span>`;
      function value(t){
        if(!t.kind)return num(t.odds);
        const price=t.prices?.[selection];
        return `<span class="${t.kind==='suspended'?'historyPaused':'historyOpen'}">${label(t.kind)}${Number(price)>1?' · '+num(price):''}</span>`;
      }
      area.innerHTML=`<label class="history-book">${slText('Στοιχηματική')} <select id="history-book"><option value="">${slText('Όλες')}</option>
        ${books.map(b=>`<option value="${escapeText(b)}" ${b===desk.book?'selected':''}>${escapeText(bookName(b))}</option>`).join('')}</select></label>
        <canvas aria-label="${slText('Καταγεγραμμένες αποδόσεις στον χρόνο')}"></canvas>
        <div class="chart-key">${books.filter(b=>!desk.book||desk.book===b).map(b=>`<span><i style="background:${bookColor(b)}"></i>${escapeText(bookName(b))}</span>`).join('')}</div>
        ${key?'<div class="historyChanges">'+key+'</div>':''}
        <details ${expanded?'open':''}><summary>${slText('Καταγραφές (')}${log.length})</summary><div class="hist-scroll"><table class="desk-table"><thead><tr><th>${slText('Ώρα')}</th><th>${slText('Στοιχηματική')}</th><th>${slText('Απόδοση')}</th></tr></thead><tbody>${log.map(t=>`<tr><td>${clockTime(t.ts)}</td><td>${escapeText(bookName(t.book))}</td><td>${value(t)}</td></tr>`).join('')}</tbody></table></div></details>`;
      area.querySelector('details').ontoggle=e=>{expanded=e.currentTarget.open;};
      area.querySelector('#history-book').onchange=e=>{desk.book=e.target.value; draw();};
      const canvas=area.querySelector('canvas');
      const paint=()=>{if(canvas.isConnected) paintTicks(canvas,points,start,end,events);};
      desk.repaint=paint;
      paint();
      if (desk.observer) desk.observer.disconnect();
      desk.observer=new ResizeObserver(paint); desk.observer.observe(canvas);
      globalThis.OEChart?.attach(canvas, points, start, end, events);
    }
    draw();
  } catch { if(rev===desk.history && area.isConnected) area.textContent=slText('Δεν φορτώθηκε το ιστορικό. Δοκίμασε ξανά αλλάζοντας διάστημα.'); }
}

function paintTicks(canvas, ticks, start, end, changes=[]) {
  const width = canvas.clientWidth, height = canvas.clientHeight || 180;
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const color = (key, fallback) => style.getPropertyValue(key).trim() || fallback;
  const ink = color('--muted', '#657485'), grid = color('--line', '#dce0e5');
  const paper = color('--panel', '#ffffff');
  ctx.font = '12px ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  canvas.setAttribute('role', 'img');

  const points = [];
  let low = Infinity, high = -Infinity;
  for (const tick of ticks) {
    const time = Date.parse(tick.ts), odds = Number(tick.odds);
    if (!tick.book || !Number.isFinite(time) || time < start || time > end ||
        !Number.isFinite(odds) || odds <= 1) continue;
    points.push({tick, time, odds});
    low = Math.min(low, odds);
    high = Math.max(high, odds);
  }
  if (!points.length && !changes.length) {
    const text = slText('Καμία έγκυρη καταγραφή στο διάστημα.');
    canvas.setAttribute('aria-label', text);
    ctx.textAlign = 'center';
    ctx.fillStyle = ink;
    ctx.fillText(text, width / 2, height / 2, width - 12);
    return;
  }

  points.sort((a,b) => a.time - b.time);
  const times=[...points,...changes].map(v=>v.time);
  const first = Math.min(...times), last = Math.max(...times);
  if(!points.length){low=1;high=2}
  const span = last - first;
  const axisSpan = span ? Math.max(span, Math.min(30000, end - start)) : 0;
  const axisStart = Math.max(start, Math.min(first - (axisSpan - span) / 2, end - axisSpan));
  const axisEnd = axisStart + axisSpan;
  const timeFormat = new Intl.DateTimeFormat(slLocale, {timeZone:'Europe/Athens',hour:'2-digit', minute:'2-digit',
    ...(span < 300000 ? {second:'2-digit'} : {}), hourCycle:'h23'});
  canvas.setAttribute('aria-label', `${slText('Ιστορικό αποδόσεων,')} ` + points.length + ` ${slText('καταγραφές,')} ` +
    timeFormat.format(first) + ` ${slText('έως')} ` + timeFormat.format(last) + `${slText(', αποδόσεις')} ` +
    low.toFixed(2) + ` ${slText('έως')} ` + high.toFixed(2) + slText('. Οι ακριβείς αποδόσεις δίνονται στον πίνακα καταγραφών.'));

  if(changes.length){
    const timeline=changes.map(v=>clockTime(v.ts)+' '+bookName(v.book)+' '+(v.kind==='suspended'?slText('Έκλεισε'):slText('Άνοιξε ξανά'))).join(' · ');
    canvas.setAttribute('aria-label',(points.length?canvas.getAttribute('aria-label')+' · ':'')+timeline);
  }
  // Cover the observed time range. A lone snapshot sits in the middle of the plot.
  const pad = Math.max((high - low) * 0.08, 0.01);
  const idealStep = Math.max((high - low + 2 * pad) / 4, 0.01);
  const power = 10 ** Math.floor(Math.log10(idealStep));
  const step = [1,2,5,10].find(n => n * power >= idealStep - 1e-9) * power;
  const min = Math.max(1, Math.floor((low - pad) / step + 1e-9) * step);
  const max = Math.ceil((high + pad) / step - 1e-9) * step;
  const left = Math.ceil(ctx.measureText(max.toFixed(2)).width) + 10, right = width - 8;
  const top = changes.length?24:11, bottom = height - 31;
  if (right <= left || bottom <= top) return;
  const x = t => axisSpan ? left + (t - axisStart) / axisSpan * (right - left) : (left + right) / 2;
  const y = odds => bottom - (odds - min) / (max - min) * (bottom - top);

  ctx.textAlign = 'right';
  ctx.lineWidth = 1;
  for (let i = 0; i <= Math.round((max - min) / step); i++) {
    const value = min + i * step, row = y(value);
    ctx.fillStyle = ink;
    if(points.length)ctx.fillText(value.toFixed(2), left - 8, row);
    ctx.strokeStyle = grid;
    ctx.beginPath(); ctx.moveTo(left, row); ctx.lineTo(right, row); ctx.stroke();
  }

  const timeLabel = (t, align) => {
    ctx.strokeStyle = grid;
    ctx.beginPath(); ctx.moveTo(x(t), bottom); ctx.lineTo(x(t), bottom + 4); ctx.stroke();
    ctx.fillStyle = ink;
    ctx.textAlign = align;
    ctx.fillText(timeFormat.format(t), x(t), bottom + 17);
  };
  if (!axisSpan) {
    timeLabel(first, 'center');
  } else {
    const labelWidth = Math.ceil(ctx.measureText(timeFormat.format(axisStart)).width);
    timeLabel(axisStart, 'left');
    // Keep interior labels on clock intervals and clear of both end labels.
    const spacing = labelWidth + 18;
    const idealMs = axisSpan * spacing / (right - left);
    const interval = [1000,2000,5000,10000,15000,30000,60000,120000,300000,600000,900000,
      1800000,3600000,7200000,10800000,21600000,43200000,86400000].find(v => v >= idealMs);
    if (interval) {
      for (let t = Math.ceil(axisStart / interval) * interval; t < axisEnd; t += interval) {
        if (x(t) - left > spacing + labelWidth / 2 && right - x(t) > spacing + labelWidth / 2)
          timeLabel(t, 'center');
      }
    }
    timeLabel(axisEnd, 'right');
  }

  // Mark observed transitions on the same axis as recorded odds. No interpolation across a pause.
  for(const event of changes){
    const cx=x(event.time),paused=event.kind==='suspended';
    const hue=paused?color('--warn','#bf790a'):color('--accent','#168861');
    ctx.strokeStyle=hue;ctx.globalAlpha=.5;ctx.setLineDash([3,4]);ctx.beginPath();
    ctx.moveTo(cx,top);ctx.lineTo(cx,bottom);ctx.stroke();ctx.globalAlpha=1;ctx.setLineDash([]);
    ctx.fillStyle=hue;ctx.beginPath();
    ctx.moveTo(cx-4,paused?5:21);ctx.lineTo(cx+4,paused?5:21);ctx.lineTo(cx,paused?12:14);ctx.closePath();ctx.fill();
  }
  const streams = new Map(), locations = new Map();
  for (const point of points) {
    const {tick, time, odds} = point;
    const key = JSON.stringify([tick.event_id, tick.book, tick.period, tick.mtype, tick.selection, tick.line, tick.stage]);
    if (!streams.has(key)) streams.set(key, []);
    streams.get(key).push(point);
    const location = time + '|' + odds;
    if (!locations.has(location)) locations.set(location, {time, odds, books:new Set()});
    locations.get(location).books.add(tick.book);
  }

  ctx.setLineDash([2.5, 3]); ctx.lineWidth = 1.5; ctx.globalAlpha = 0.6;
  for (const stream of streams.values()) {
    ctx.strokeStyle = bookColor(stream[0].tick.book);
    ctx.beginPath();
    for (let i = 1; i < stream.length; i++) {
      const a = stream[i - 1], b = stream[i], gap = b.time - a.time;
      if (gap <= 0 || gap > 90000 || marketTimeline.interrupted(changes,a,b) || a.time === stream[i - 2]?.time || b.time === stream[i + 1]?.time) continue;
      // loadHistory checks every quote in this book's stream, including
      // intervening line/phase changes, before supplying a predecessor.
      if (b.tick.event_id == null || a.tick.id == null || b.tick.previousTickId == null ||
          String(a.tick.id) !== String(b.tick.previousTickId)) continue;
      ctx.moveTo(x(a.time), y(a.odds)); ctx.lineTo(x(b.time), y(b.odds));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1; ctx.setLineDash([]);
  const radius = locations.size > (right - left) / 4 ? 2.5 : 3.5;
  for (const {time, odds, books} of locations.values()) {
    const cx = x(time), cy = y(odds);
    const size = books.size > 1 ? radius + 1.3 : radius;
    const sweep = 2 * Math.PI / books.size;
    let angle = -Math.PI / 2;
    for (const book of books) {
      ctx.fillStyle = bookColor(book);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, size, angle, angle + sweep); ctx.closePath(); ctx.fill();
      angle += sweep;
    }
    ctx.strokeStyle = paper; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.arc(cx, cy, size, 0, 2 * Math.PI); ctx.stroke();
  }
}

function eventIds(id,group) {
  // Scores and archived links also need every source, even outside the desk.
  if(!group && typeof sourcesFor==='function' && typeof eventById!=='undefined'){
    const event=eventById.get(id);
    if(event)group=sourcesFor(event);
  }
  if(group?.length)return [...new Set(group.map(source=>source.id))];
  return pairedEvents.has(id)?[id,pairedEvents.get(id)]:[id];
}

function renderDeskPrices(e,keepHistory=false){
  clearTimeout(desk.expiry);
  // Keep the entire fixture available for the filter picker. The user's
  // selection applies only to the rendered prices and the history query.
  const rows=desk.rows;
  const visible=rows.filter(r=>deskBookOn(r.book));
  desk.visibleBooks=new Set(visible.map(r=>r.book));
  renderLeadQuote(e);
  renderDeskControls(keepHistory);
  const comparison=document.getElementById('all-quotes'), priorOpen=!!comparison.querySelector('details[open]');
  const grid=comparison.querySelector('.cmpwrap'),x=grid?.scrollLeft,y=grid?.scrollTop;
  comparison.innerHTML=compareCard(visible,e);
  if(priorOpen && comparison.firstElementChild){
    comparison.firstElementChild.open=true;
    if(grid)comparison.querySelector('.cmpwrap')?.scrollTo(x,y);
  }
  // Expire only the affected bookmakers, even if the network is offline.
  const trial=rows.filter(r=>hourlyQuote(r.book));
  if(!trial.length)return;
  const until=Math.min(...trial.map(r=>Math.min(Date.parse(r.kickoff),
    Math.min(Date.parse(r.source_at),Date.parse(r.seen_at))+quoteFreshMs(r.book))));
  desk.expiry=setTimeout(()=>{
    if(desk.rows!==rows || !comparison.isConnected)return;
    desk.rows=activeDeskQuotes(rows);
    renderDeskPrices(e,true);
  },Math.max(1,until-Date.now()));
}

async function openDesk(e, refresh=false) {
  const el=document.getElementById('market-desk');
  if (!el) return;
  const group=typeof sourcesFor==='function' ? sourcesFor(e) : null;
  const ids=eventIds(e.id,group);
  // Verify every potential attachment in pairs, respecting the RPC limit.
  const trialIds=group ? [...new Set(group.filter(s=>/^(movi|pl|five|ol):/.test(s.ext_key)).map(s=>s.id))] : ids;
  const now=Date.now();
  const eligible=typeof optionalOddsLink==='function' && footballSports.has(e.sport)
    && trialIds.length>0 && trialIds.every(id=>Number.isSafeInteger(id) && id>0)
    && (group || [e]).every(s=>s.status==='pre' && Date.parse(s.start_ts)>now && !s.snapshotOnly);
  const sourceKey=ids.join(',')+'|'+(eligible ? (group || [e]).map(s=>s.start_ts).join(',') : '');
  if(desk.id===e.id && desk.sourceKey===sourceKey && el.dataset.ready){
    if(desk.rows.some(r=>desk.visibleBooks?.has(r.book)!==deskBookOn(r.book)))renderDeskPrices(e);
    else desk.updateBest?.();
  }
  if (desk.id===e.id && desk.sourceKey===sourceKey && !refresh && el.dataset.ready) return;
  if (desk.id!==e.id || desk.sourceKey!==sourceKey) {
    desk.rows=[]; desk.key=null; desk.book='';
    if(el.dataset.ready){
      // A regrouped match may keep its DOM. Never leave the previous sources
      // on screen while the replacement request is pending or unavailable.
      delete el.dataset.ready;
      el.textContent=slText('Φόρτωση αποδόσεων…');
      document.getElementById('all-quotes')?.replaceChildren();
    }
  }
  desk.id=e.id; desk.sourceKey=sourceKey;
  const rev=++desk.revision;
  ++desk.history;
  if (desk.observer) desk.observer.disconnect();
  let verified=null;
  const checks=[];
  if(eligible)for(let start=0;start<trialIds.length;start+=2){
    const pair=trialIds.slice(start,start+2);
    checks.push(optionalOddsLink('oddslink_compare',{p_events:pair},null).then(rows=>({pair,rows})));
  }
  const pending=checks.length?Promise.all(checks).then(results=>{verified=results}):null;
  try {
    const [quotes,metadata]=await Promise.all([paged(()=>sb.from('latest').select('event_id,book,period,mtype,selection,line,odds,ts,seen_at,source_at,stage,quote_at')
      .in('event_id',ids).order('event_id').order('book').order('period').order('mtype').order('selection')), sb.from('events').select('id,start_ts,status,ext_key').in('id',ids)]);
    if(metadata.error) throw metadata.error;
    const sources=new Map(metadata.data.map(source=>[source.id,source]));
    const starts=[...(group || [e]),...sources.values()].map(s=>s.start_ts);
    const prepare=row=>{
      const source=sources.get(row.event_id);
      let kickoff=source?.start_ts;
      if(hourlyQuote(row.book)){
        // Every source in the group can have a slightly different kickoff.
        for(const candidate of [row.expires_at,...starts]){
          if(Date.parse(candidate)<Date.parse(kickoff))kickoff=candidate;
        }
      }
      const phase=quotePhase(row.stage,deskObservedAt(row)||row.ts,source,row.book);
      return {...row,fixture:e,phase,kickoff,sourceStatus:source?.status,rawLine:row.line,line:selectionLine(row.book,row.mtype,row.selection,row.line,source?.ext_key)};
    };
    if (rev!==desk.revision || !el.isConnected) return;
    const base=quotes.filter(row=>!hourlyQuote(row.book)).map(prepare);
    const combined=()=>{
      if(!verified || metadata.data.some(source=>source.status!=='pre'))return base;
      // A successful verification, including an empty reply, is authoritative.
      // On an unavailable RPC, validate complete latest captures independently.
      const bySource=new Map();
      for(const {pair,rows} of verified)for(const row of rows??quotes){
        if(!hourlyQuote(row.book)||!pair.includes(row.event_id))continue;
        if(!bySource.has(row.event_id))bySource.set(row.event_id,[]);
        bySource.get(row.event_id).push(prepare(row));
      }
      const books=new Map();
      for(const source of bySource.values()){
        const snapshots=new Map();
        for(const row of activeDeskQuotes(source)){
          if(!snapshots.has(row.book))snapshots.set(row.book,[]);
          snapshots.get(row.book).push(row);
        }
        for(const [book,triplet] of snapshots){
          const prior=books.get(book)?.[0], row=triplet[0];
          if(!prior||Date.parse(row.source_at)>Date.parse(prior.source_at)||
            (Date.parse(row.source_at)===Date.parse(prior.source_at)&&Date.parse(row.seen_at)>Date.parse(prior.seen_at)))
            books.set(book,triplet);
        }
      }
      return base.concat([...books.values()].flat());
    };
    const rows=desk.rows=combined();
    if(!desk.key){
      const alert=detailAlerts(e,{summary:true})[0];
      const row=alert && rows.find(r=>deskBookOn(r.book) && r.period===alert.period && r.mtype===alert.mtype && r.selection===alert.selection &&
        r.line===alert.line && ({pre:'Pre-match',live:'Live'}[alert.stage]===r.phase));
      if(row) desk.key=contract(row);
    }
    el.dataset.ready='true'; renderDeskPrices(e);
    // A late verification can only augment the still-open match. Reload its history too.
    if(pending && !verified)void pending.then(()=>{
      if(rev!==desk.revision || !el.isConnected)return;
      const merged=combined();
      if(merged.length===base.length)return;
      desk.rows=merged;
      renderDeskPrices(e);
    });
  } catch {if (rev===desk.revision && el.isConnected) el.textContent=slText('Δεν φορτώθηκαν οι αποδόσεις του αγώνα.');}
}
