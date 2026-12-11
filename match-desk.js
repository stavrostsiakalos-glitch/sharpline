const escapeText = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
const contract = row => JSON.stringify([row.phase, row.period, row.mtype, row.selection, row.line == null ? null : Number(row.line)]);
const contractLabel = r => [r.phase, r.period, MKT[r.mtype] || r.mtype, selLabel(r.mtype,r.selection),
  r.line == null ? '' : r.mtype === 'TOT' ? Number(r.line) : sline(r.line)].filter(v => v !== '').join(' · ');
const clockTime = ts => new Date(ts).toLocaleTimeString('el-GR',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const desk = {id:null, sourceKey:'', rows:[], key:null, minutes:60, book:'', revision:0, history:0};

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

function freshQuote(r) {
  if(!r.seen_at) return false;
  const stamp=Date.parse(r.source_at || r.seen_at);
  const age=Date.now()-stamp;
  return age>=-5000 && age<=(BOOKS[r.book]?.you?90000:180000);
}

function renderDeskControls() {
  const el=document.getElementById('market-desk');
  if (!el) return;
  const groups=groupsForDesk(desk.rows);
  if (!groups.size) { el.textContent='Δεν υπάρχουν καταγεγραμμένες τιμές για τον αγώνα.'; return; }
  const options=[...groups].sort((a,b)=>b[1].size-a[1].size ||
    contractLabel([...a[1].values()][0]).localeCompare(contractLabel([...b[1].values()][0]),'el',{numeric:true}));
  if (!groups.has(desk.key)) desk.key=options[0][0];
  const rows=[...groups.get(desk.key).values()].sort((a,b)=>Number(freshQuote(b))-Number(freshQuote(a)) || Number(b.odds)-Number(a.odds));
  if (!rows.some(r=>r.book===desk.book)) desk.book='';
  const sharps=rows.filter(r=>BOOKS[r.book]?.sharp && freshQuote(r));
  const mean=sharps.length ? sharps.reduce((sum,r)=>sum+Number(r.odds),0)/sharps.length : null;
  const spreads=mean==null ? '' : rows.filter(r=>BOOKS[r.book]?.you && freshQuote(r)).map(r=>{
    const diff=Number(r.odds)-mean;
    return `<div class="spread">${escapeText(bookName(r.book))} ${num(r.odds)} · μ.ό. sharp ${num(mean)} · διαφορά ${diff>=0?'+':''}${diff.toFixed(2)}</div>`;
  }).join('');
  const quoteRows=rows.map(r=>`<tr><th scope="row"><i style="background:${bookColor(r.book)}"></i>${escapeText(bookName(r.book))}</th>
      <td>${num(r.odds)}</td><td>${clockTime(r.ts)}</td><td class="${freshQuote(r)?'':'old-quote'}">${r.seen_at ? clockTime(r.source_at || r.seen_at)+(freshQuote(r)?'':' · παλιά'):'—'}</td></tr>`).join('');
  el.innerHTML=`<label class="contract-select">Αγορά · περίοδος · επιλογή · γραμμή
    <select id="desk-contract">${options.map(([k,rs])=>`<option value="${escapeText(k)}" ${k===desk.key?'selected':''}>${escapeText(contractLabel([...rs.values()][0]))} (${rs.size})</option>`).join('')}</select></label>
    <div class="desk-summary"><h3>Τελευταίες τιμές</h3><span>${rows.length} στοιχηματικές</span></div>
    <table class="desk-table"><thead><tr><th>Στοιχηματική</th><th>Απόδοση</th><th>Αλλαγή</th><th>Πηγή / έλεγχος</th></tr></thead><tbody>${quoteRows}</tbody></table>${spreads}
    <div class="desk-summary"><h3>Ιστορικό αποδόσεων</h3>
      <label><select id="desk-range" aria-label="Χρονικό παράθυρο">${[15,60,180,720].map(m=>`<option value="${m}" ${m===desk.minutes?'selected':''}>${m<60?m+' λεπτά':m/60+' ώρ.'}</option>`).join('')}</select></label></div>
    <div id="desk-history" aria-live="polite"></div>`;
  el.querySelector('#desk-contract').onchange=e=>{desk.key=e.target.value; desk.book=''; renderDeskControls();};
  el.querySelector('#desk-range').onchange=e=>{desk.minutes=Number(e.target.value); loadHistory();};
  loadHistory();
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

async function loadHistory() {
  const area=document.getElementById('desk-history');
  if (!area || !desk.key) return;
  const rev=++desk.history;
  const [phase,period,mtype,selection,line]=JSON.parse(desk.key);
  const scope=desk.rows.filter(r=>contract(r)===desk.key);
  // Query each source separately. Kickoff times may differ across providers.
  const sources=new Map(scope.map(r=>[r.event_id,r]));
  const end=Date.now(), start=end-desk.minutes*60000;
  area.textContent='Φόρτωση ιστορικού…';
  try {
    const batches=await Promise.all([...sources.values()].map(source=>paged(()=>{
      let q=sb.from('ticks').select('id,book,ts,odds').eq('event_id',source.event_id)
        .eq('period',period).eq('mtype',mtype).eq('selection',selection)
        .gte('ts',new Date(start).toISOString()).lte('ts',new Date(end).toISOString());
      if (source.kickoff) {
        q=phase==='Pre-match' ? q.lt('ts',source.kickoff) : q.gte('ts',source.kickoff);
      }
      q=line==null ? q.is('line',null) : q.eq('line',source.rawLine);
      return q.order('ts',{ascending:false}).order('id',{ascending:false});
    })));
    const ticks=batches.flat().sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts) || b.id-a.id);
    if (rev!==desk.history || !area.isConnected) return;
    if (!ticks.length) { area.textContent='Καμία καταγραφή στο επιλεγμένο διάστημα.'; return; }
    const books=[...new Set(ticks.map(t=>t.book))].sort();
    if (!books.includes(desk.book)) desk.book='';
    function draw() {
      const shown=ticks.filter(t=>!desk.book || t.book===desk.book);
      const points=shown.filter(t=>Number.isFinite(Number(t.odds)) && t.odds>1);
      area.innerHTML=`<label class="history-book">Στοιχηματική <select id="history-book"><option value="">Όλες</option>
        ${books.map(b=>`<option value="${escapeText(b)}" ${b===desk.book?'selected':''}>${escapeText(bookName(b))}</option>`).join('')}</select></label>
        <canvas aria-label="Καταγεγραμμένες αποδόσεις στον χρόνο"></canvas>
        <div class="chart-key">${books.filter(b=>!desk.book||desk.book===b).map(b=>`<span><i style="background:${bookColor(b)}"></i>${escapeText(bookName(b))}</span>`).join('')}</div>
        <details><summary>Καταγραφές (${shown.length})</summary><div class="hist-scroll"><table class="desk-table"><thead><tr><th>Ώρα</th><th>Στοιχηματική</th><th>Απόδοση</th></tr></thead><tbody>${shown.map(t=>`<tr><td>${clockTime(t.ts)}</td><td>${escapeText(bookName(t.book))}</td><td>${num(t.odds)}</td></tr>`).join('')}</tbody></table></div></details>`;
      area.querySelector('#history-book').onchange=e=>{desk.book=e.target.value; draw();};
      const canvas=area.querySelector('canvas');
      const paint=()=>paintTicks(canvas,points,start,end);
      paint();
      if (desk.observer) desk.observer.disconnect();
      desk.observer=new ResizeObserver(paint); desk.observer.observe(canvas);
    }
    draw();
  } catch { if(rev===desk.history && area.isConnected) area.textContent='Δεν φορτώθηκε το ιστορικό. Δοκίμασε ξανά αλλάζοντας διάστημα.'; }
}

function paintTicks(canvas, ticks, start, end) {
  const w=Math.round(canvas.clientWidth), h=160, ratio=window.devicePixelRatio || 1;
  if (!w) return;
  canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext('2d'); ctx.scale(ratio,ratio);
  const style=getComputedStyle(canvas);
  const color=k=>style.getPropertyValue(k);
  const low=Math.min(...ticks.map(t=>Number(t.odds)),Infinity);
  const high=Math.max(...ticks.map(t=>Number(t.odds)),-Infinity);
  if (!Number.isFinite(low)||!Number.isFinite(high)) return;
  const pad=Math.max((high-low)*0.1,0.015), min=low-pad, max=high+pad;
  const left=44,right=w-12,top=11,bottom=h-27;
  ctx.font='11px system-ui'; ctx.textAlign='left';
  for(let i=0;i<4;i++){
    const y=top+(bottom-top)*i/3;
    ctx.fillStyle=color('--muted'); ctx.fillText((max-(max-min)*i/3).toFixed(2),2,y+4);
    ctx.strokeStyle=color('--line'); ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(right,y); ctx.stroke();
  }
  ctx.fillText(hhmm(start),left,h-4); ctx.textAlign='right'; ctx.fillText(hhmm(end),right,h-4);
  for(const t of ticks) {
    const x=left+(Date.parse(t.ts)-start)/(end-start)*(right-left);
    const y=bottom-(Number(t.odds)-min)/(max-min)*(bottom-top);
    ctx.fillStyle=bookColor(t.book); ctx.beginPath(); ctx.arc(x,y,3.8,0,Math.PI*2); ctx.fill();
  }
}

function eventIds(id) { return pairedEvents.has(id)?[id,pairedEvents.get(id)]:[id]; }

async function openDesk(e, refresh=false) {
  const el=document.getElementById('market-desk');
  if (!el) return;
  const ids=eventIds(e.id), sourceKey=ids.join(',');
  if (desk.id===e.id && desk.sourceKey===sourceKey && !refresh && el.dataset.ready) return;
  if (desk.id!==e.id || desk.sourceKey!==sourceKey) {desk.rows=[]; desk.key=null; desk.book='';}
  desk.id=e.id; desk.sourceKey=sourceKey;
  const rev=++desk.revision;
  ++desk.history;
  if (desk.observer) desk.observer.disconnect();
  try {
    const [quotes,metadata]=await Promise.all([paged(()=>sb.from('latest').select('event_id,book,period,mtype,selection,line,odds,ts,seen_at,source_at')
      .in('event_id',ids).order('event_id').order('book').order('period').order('mtype').order('selection')), sb.from('events').select('id,start_ts,status').in('id',ids)]);
    if(metadata.error) throw metadata.error;
    const sources=new Map(metadata.data.map(source=>[source.id,source]));
    const rows=quotes.map(row=>{
      const source=sources.get(row.event_id);
      const kickoff=source?.start_ts;
      let phase='Άγνωστη φάση · '+bookName(row.book);
      if(kickoff && Date.parse(row.source_at||row.seen_at||row.ts)<Date.parse(kickoff)) phase='Pre-match';
      else if(kickoff && source?.status==='live') phase='Live';
      return {...row,phase,kickoff,rawLine:row.line,line:selectionLine(row.book,row.mtype,row.selection,row.line)};
    });
    if (rev!==desk.revision || !el.isConnected) return;
    desk.rows=rows; el.dataset.ready='true'; renderDeskControls();
    document.getElementById('all-quotes').innerHTML=compareCard(rows);
  } catch {if (rev===desk.revision && el.isConnected) el.textContent='Δεν φορτώθηκαν οι τιμές του αγώνα.';}
}
