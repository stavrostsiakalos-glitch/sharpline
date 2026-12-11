// SharpLine — live frontend. Reads the `sharp` schema in Supabase (read-only, anon key).
const SUPABASE_URL  = 'https://ezuuuypfwlsrywgrbfqf.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6dXV1eXBmd2xzcnl3Z3JiZnFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NTM2MTYsImV4cCI6MjEwODIyOTYxNn0.ZO37gBUPbQpemnN-OLKToVOtK47GC2XSVdWgkQoEd34';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON, { db: { schema: 'sharp' } });

const BOOKS = { PINNACLE:{name:'Pinnacle',sharp:true}, SBOBET:{name:'SBOBET',sharp:true},
  CROWN:{name:'Crown',sharp:true}, M8BET:{name:'M8bet',sharp:true}, NOVA88:{name:'Nova88',sharp:true},
  HKJC:{name:'HKJC',sharp:true}, MACAU:{name:'Macau',sharp:true},
  '1XBET':{name:'1xBet',you:true}, '22BET':{name:'22Bet',you:true}, STOIXIMAN:{name:'Stoiximan'}, NOVIBET:{name:'Novibet'} };
const MKT = { '1X2':'1Χ2', HDP:'Χάντικαπ', TOT:'Over/Under' };
const SEL = { HOME:'1', DRAW:'X', AWAY:'2', OVER:'Over', UNDER:'Under' };
// market-aware label: handicap shows the team side (not 1/2), totals Over/Under, 1X2 keeps 1/X/2
function selLabel(mtype,sel){
  if(mtype==='HDP') return sel==='HOME'?'Τοπική':'Φιλοξ.';
  if(mtype==='TOT') return sel==='OVER'?'Over':'Under';
  return SEL[sel]||sel;
}

let events=[], movesBy={}, signalsBy={}, pairedEvents=new Map(), cur=null, filter='pre';
const hashMatch=()=>{const hit=location.hash.match(/^#match\/(\d+)$/); return hit ? Number(hit[1]) : null;};
let linkedMatch=hashMatch(), loading=false, searchText='', imminent=false, confirmedOnly=false, includeQuiet=true;
let soundOn=false, audioCtx=null, seenConfirmed=new Set(), firstLoad=true;

// ── Filters (pre-set to AsianHub's recommended values, fully editable, saved locally) ──
const BOOK_UNIVERSE=['PINNACLE','CROWN','PANDA','SABA','FB','M8BET','SBOBET','IMSPORTS','TSPORTS','BTI','CMD368','WBET','UG','FONBET','BET365','1XBET','22BET','NOVA88','HKJC','MACAU','STOIXIMAN','NOVIBET'];
const BOOKLABEL={M8BET:'M88',IMSPORTS:'IM Sports',TSPORTS:'T-Sports',WBET:'Wbet',FONBET:'Fonbet',BET365:'Bet365','1XBET':'1xBet','22BET':'22Bet',PANDA:'Panda',SABA:'SABA',FB:'FB',BTI:'BTI',CMD368:'CMD368',UG:'UG'};
const bookName=b=>(BOOKS[b]&&BOOKS[b].name)||BOOKLABEL[b]||b;
const FDEF={books:null, markets:['HDP','TOT','1X2','COR','CRD'], lineTypes:['Q','H','W'], oddsMin:1.6, oddsMax:2.0, minDrop:8, lineMin:0.25, lineMax:0.75, hoursMin:0, hoursMax:72, minLimit:0, basketLineMax:0};
function loadF(){ try{ return Object.assign({},FDEF,JSON.parse(localStorage.getItem('sl-filters'))||{}); }catch(_){ return {...FDEF}; } }
let F=loadF(); const saveF=()=>localStorage.setItem('sl-filters',JSON.stringify(F));
const bookOn=b=> !F.books || F.books.includes(b);
function lineKind(x){ const f=Math.abs(+x)%1; if(f<0.12||f>0.88) return 'W'; if(f>0.38&&f<0.62) return 'H'; return 'Q'; }
function normSig(r){ return {book:r.book,mtype:r.mtype,selection:r.selection,
  line:(r.line!=null?r.line:(r.line_to!=null?r.line_to:r.line_from)),odds_from:r.odds_from,pct:r.pct, lineChanged:r.line_from!=null && r.line_to!=null && +r.line_from!==+r.line_to}; }
function passSig(o,sport){
  if(!bookOn(o.book)) return false;
  if(!F.markets.includes(o.mtype)) return false;
  const of=+o.odds_from; if(of && (of<F.oddsMin-1e-9||of>F.oddsMax+1e-9)) return false;
  if(!o.lineChanged && (+o.pct >= 0 || -(+o.pct || 0) < F.minDrop-1e-9)) return false;
  if(o.mtype==='HDP' && o.line!=null){ const al=Math.abs(+o.line);
    if(!F.lineTypes.includes(lineKind(o.line))) return false;
    if(sport==='basket'){
      if(F.basketLineMax>0 && al>F.basketLineMax) return false;
    }else if(al<F.lineMin-1e-9||al>F.lineMax+1e-9) return false; }
  return true;
}


function fmtKick(e){
  if(e.status==='live') return 'LIVE';
  if(!e.start_ts) return '—';
  const d=new Date(e.start_ts), now=new Date(), diff=(d-now)/60000;
  if(diff<0) return d.toTimeString().slice(0,5);
  if(diff<60) return 'σε '+Math.round(diff)+'′';
  if(diff<1440) return d.toTimeString().slice(0,5);
  return d.toLocaleDateString('el-GR',{day:'2-digit',month:'2-digit'})+' '+d.toTimeString().slice(0,5);
}
const num=v=> v==null?'':(+v).toFixed(2);
const sline=v=> v==null?'':(v>0?'+':'')+(+v);

function matchingSignals(id) {
  return (signalsBy[id]||[]).filter(s=>passSig(normSig(s),s.sport));
}
function beforeKickoff(e, ts) {
  return e.start_ts && Date.parse(ts) < Date.parse(e.start_ts);
}
function activeLive(e) {
  const age=Date.now()-Date.parse(e.updated_at || e.last_move_ts);
  return e.status==='live' && Number.isFinite(age) && age>=-5000 && age<15*60000;
}
function phaseLabel(e) {
  if(e.status==='live') return activeLive(e)?'● LIVE':'Τελευταία ένδειξη live';
  if(e.start_ts && Date.parse(e.start_ts)<=Date.now()) return 'Σε αναμονή ενημέρωσης';
  return fmtKick(e);
}
function boardAlerts(e) {
  const alerts=buildAlerts(e);
  if(filter!=='pre') return alerts;
  if(e.start_ts) return alerts.filter(a=>beforeKickoff(e,a.ts));
  return e.status==='pre'?alerts:[];
}
const sportNames={futbol:'Ποδόσφαιρο',basket:'Μπάσκετ',tennis:'Τένις'};
const sportEmoji={futbol:'⚽',football:'⚽',soccer:'⚽',basket:'🏀',basketball:'🏀',tennis:'🎾',hockey:'🏒',volleyball:'🏐',handball:'🤾',baseball:'⚾',rugby:'🏉',cricket:'🏏',table_tennis:'🏓',esports:'🎮'};
const sportIcon=sport=>`<span aria-hidden="true" class="sport-icon">${sportEmoji[sport]||'🏅'}</span>`;
const leagueKey=e=>JSON.stringify([e.sport,e.league||'']);
let favorites; try{favorites=new Set(JSON.parse(localStorage.getItem('sl-leagues')||'[]'));}catch{favorites=new Set();}
function visible(){
  const q=searchText.trim().toLocaleLowerCase('el');
  const now=Date.now();
  return events.filter(e=>{
    const sport=document.getElementById('sport-filter').value;
    if(sport && e.sport!==sport) return false;
    if(document.getElementById('favorites-filter').checked && !favorites.has(leagueKey(e))) return false;
    if(q && ![e.home,e.away,e.league].join(' ').toLocaleLowerCase('el').includes(q)) return false;
    const alerts=boardAlerts(e);
    if(confirmedOnly && !alerts.some(a=>a.type==='confirmed')) return false;
    if(filter==='pre'){
      const h=e.start_ts?(Date.parse(e.start_ts)-now)/3600000:null;
      if(h!==null && h<=0) return !imminent && alerts.length>0;
      if(e.status!=='pre' || (h===null && imminent)) return false;
      if(h!==null && (h<F.hoursMin || h>Math.min(F.hoursMax,imminent?1:Infinity))) return false;
      return includeQuiet || alerts.length>0;
    }
    if(filter==='live') return activeLive(e) && (alerts.length>0 || includeQuiet);
    return filter==='all' || alerts.length>0;
  });
}
function confirmedKeys(){
  const keys=new Set();
  for(const e of events) for(const a of observedAlerts(e)) {
    if(a.type==='confirmed') keys.add(JSON.stringify([e.id,a.period,a.mtype,a.selection,a.line,a.ts]));
  }
  return keys;
}
function beep(){ try{ if(!audioCtx) return; const o=audioCtx.createOscillator(),gn=audioCtx.createGain();
  o.connect(gn); gn.connect(audioCtx.destination); o.type='sine'; o.frequency.value=880;
  const t=audioCtx.currentTime; gn.gain.setValueAtTime(0.0001,t); gn.gain.exponentialRampToValueAtTime(0.22,t+0.02);
  gn.gain.exponentialRampToValueAtTime(0.0001,t+0.35); o.start(t); o.stop(t+0.36); }catch(_){} }
function pingNew(){
  const keys=confirmedKeys();
  if(firstLoad){ keys.forEach(k=>seenConfirmed.add(k)); firstLoad=false; return; }
  let isNew=false; keys.forEach(k=>{ if(!seenConfirmed.has(k)){ seenConfirmed.add(k); isNew=true; } });
  if(isNew && soundOn) beep();
}

const BOOKCOLOR={PINNACLE:'#E9BC63',SBOBET:'#4A90D9',CROWN:'#C94FA0',M8BET:'#E0732F',NOVA88:'#3FA66A',HKJC:'#9B6FE0',MACAU:'#D14B4B','1XBET':'#2E74C6','22BET':'#2E74C6',BET365:'#7B4FB0',PANDA:'#E24AA0',FB:'#E0732F',BTI:'#6B7280',TSPORTS:'#2E74C6',SABA:'#2AA198',UG:'#B58900',WBET:'#859900',STOIXIMAN:'#1F9D64',NOVIBET:'#C0392B'};
const bookColor=b=>BOOKCOLOR[b]||'#8A98A6';
const hhmm=ts=>ts?new Date(ts).toTimeString().slice(0,5):'';

function observedAlerts(e){
  const kickoff=Date.parse(e.start_ts);
  const rows=(movesBy[e.id]||[]).filter(m=>passSig(normSig(m),e.sport)).map(m=>({
    book:m.book,period:m.period,mtype:m.mtype,selection:m.selection,line:selectionLine(m.book,m.mtype,m.selection,m.line_to),
    lf:selectionLine(m.book,m.mtype,m.selection,m.line_from),lt:selectionLine(m.book,m.mtype,m.selection,m.line_to),of:+m.odds_from,ot:+m.odds_to,pct:+m.pct,ts:m.ts,
    stage:Number.isFinite(kickoff) && Date.parse(m.ts)<kickoff?'pre':'live'
  }));
  return groupPriceMoves(rows,3);
}

function buildAlerts(e){
  const observed=observedAlerts(e);
  const seen=new Set(observed.flatMap(a=>a.books.map(b=>JSON.stringify([b,a.period,a.mtype,a.selection,a.line,a.ts]))));
  const history=matchingSignals(e.id).filter(s=>!seen.has(JSON.stringify([s.book,s.period,s.mtype,s.selection,selectionLine(s.book,s.mtype,s.selection,s.line),s.ts_now])))
    .map(s=>({type:'logged',books:[s.book],period:s.period,mtype:s.mtype,selection:s.selection,
      line:selectionLine(s.book,s.mtype,s.selection,s.line),of:+s.odds_from,ot:+s.odds_to,pct:+s.pct,ts:s.ts_now}));
  return observed.concat(history).sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
}

function alertLine(a){
  const dir=a.ot<a.of?'d':(a.ot>a.of?'u':'');
  const dots=a.books.map(b=>`<span class="dot2" style="background:${bookColor(b)}"></span>`).join('');
  const names=a.books.map(b=>escapeText(bookName(b))).join(', ');
  const icon=a.type==='confirmed'?'✔✔':'↱';
  const mkt=`${escapeText(a.period)} · ${escapeText(MKT[a.mtype]||a.mtype)} ${escapeText(selLabel(a.mtype,a.selection))}${a.line!=null?' '+sline(a.line):''}`;
  const linepart=(a.lf!=null&&a.lt!=null&&a.lf!==a.lt)?`<span class="a">${sline(a.lf)}</span> → ${sline(a.lt)} · `:'';
  const pct=a.type!=='line' && !a.lineChanged && a.pct!=null?`<span class="apct ${dir}">${(a.pct>0?'+':'')+a.pct.toFixed(1)}%</span>`:'';
  return `<div class="alert">
    <div class="atime mono">${hhmm(a.ts)}</div>
    <div class="abody">
      <div class="atype ${a.type}">${icon} ${({confirmed:'Confirmed move',price:'Πτώση τιμής',line:'Αλλαγή γραμμής',logged:'Καταχώριση ανιχνευτή'})[a.type]}</div>
      <div class="abooks">${dots}<span>${names}</span></div>
      <div class="amkt">${mkt}</div>
      <div class="amove mono">${a.type==='confirmed'?escapeText(bookName(a.book))+' · ':''}${linepart}<span class="a">${num(a.of)}</span> → <b>${num(a.ot)}</b> ${pct}</div>
    </div></div>`;
}

function renderRows(){
  const historical=e=>filter==='pre' && e.start_ts && Date.parse(e.start_ts)<=Date.now();
  const list=visible().map(e=>({e,ts:Date.parse(boardAlerts(e)[0]?.ts)||0})).sort((a,b)=>
    Number(!!historical(a.e))-Number(!!historical(b.e)) || Number(favorites.has(leagueKey(b.e)))-Number(favorites.has(leagueKey(a.e))) || b.ts-a.ts || Date.parse(a.e.start_ts)-Date.parse(b.e.start_ts)).map(x=>x.e);
  document.getElementById('board-count').textContent=list.length+(list.length===1?' αγώνας':' αγώνες');
  if(list.length && !list.find(e=>e.id===cur)) cur=list[0].id;
  const el=document.getElementById('rows');
  if(!list.length){
    cur=null; document.body.classList.remove('match-open');
    const upcoming=events.filter(e=>e.status==='pre' && Date.parse(e.start_ts)>Date.now());
    const raw=upcoming.filter(e=>(signalsBy[e.id]||[]).length).length;
    el.innerHTML='<div class="empty">'+(filter==='pre' ? 'Κανένας αγώνας με τα επιλεγμένα φίλτρα.<br>'+upcoming.length+' επερχόμενοι στον πίνακα · '+raw+' με καταγεγραμμένο σήμα πριν τα φίλτρα.' : 'Κανένας αγώνας με αυτή την επιλογή.')+'</div>';
    document.getElementById('dpad').innerHTML=''; return;
  }
  let lastSection=null;
  el.innerHTML=list.map(e=>{
    const alerts=boardAlerts(e);
    const nbooks=new Set([...(movesBy[e.id]||[]), ...(signalsBy[e.id]||[])].map(r=>r.book)).size;
    const shown=alerts.slice(0,3), more=alerts.length-shown.length;
    const section=historical(e)?'Ιστορικό pre-match σημάτων':'Επερχόμενοι αγώνες';
    const title=filter==='pre' && section!==lastSection?`<h3 class="board-section">${section}</h3>`:''; lastSection=section;
    const status=activeLive(e)?`<span class="st live2">● LIVE <b data-score-id="${e.id}">${escapeText(scoreLabel(e))}</b></span>`:`<span class="st pre2">${phaseLabel(e)}</span>`;
    return `${title}<div tabindex="0" role="button" class="mcard ${e.id===cur?'sel':''}" data-id="${e.id}">
      <div class="mhead">
        <div class="mtop">${status}<span class="mcount">${alerts.length?alerts.length+' σήματα':'Χωρίς σήμα'}</span></div>
        <div class="mteams">${sportIcon(e.sport)}${escapeText(e.home)} — ${escapeText(e.away)}</div>
        <div class="mmeta">${escapeText(sportNames[e.sport]||e.sport)} · ${escapeText(e.league)} ${nbooks?' · '+nbooks+' στοιχ. με καταγραφή':''}</div>
      </div>
      <div class="alist">${shown.map(alertLine).join('')||'<div class="amore">χωρίς σήμα ακόμα</div>'}${more>0?`<div class="amore">+${more} ακόμα</div>`:''}</div>
    </div>`;
  }).join('');
  for(const card of el.querySelectorAll('.mcard')) {
    card.onclick=()=>{
      cur=Number(card.dataset.id); history.replaceState(null,'','#match/'+cur); document.body.classList.add('match-open');
      renderRows(); renderDetail();
    };
    card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault(); card.click();}};
  }
}

function compareCard(rows){
  if(!rows.length) return '';
  const rank=b=>{const m=BOOKS[b]||{}; return m.sharp?0:(m.you?1:2);};
  const bookset=[...new Set(rows.map(r=>r.book))].sort((a,b)=>(rank(a)-rank(b))||(a>b?1:-1));
  const key=r=>r.mtype+'|'+r.selection+'|'+(r.line==null?'':r.line)+'|'+r.period+'|'+r.phase;
  const groups={}; rows.forEach(r=>{(groups[key(r)]=groups[key(r)]||{})[r.book]=r;});
  const order={HDP:0,TOT:1,'1X2':2};
  const keys=Object.keys(groups).sort((a,b)=>{const A=a.split('|'),B=b.split('|');
    return (order[A[0]]-order[B[0]])||(A[1]>B[1]?1:A[1]<B[1]?-1:0)||((+A[2]||0)-(+B[2]||0));});
  const head='<th class="mkcol">Αγορά</th>'+bookset.map(b=>{const m=BOOKS[b]||{name:b};const cls=m.sharp?'sharp':m.you?'you':'';
    return `<th class="r bc ${cls}"><span class="dot2" style="background:${bookColor(b)}"></span>${escapeText(m.name)}</th>`;}).join('');
  const body=keys.map(k=>{const A=k.split('|'),mt=A[0],sel=A[1],ln=A[2];
    const cells=bookset.map(b=>groups[k][b]);
    const odds=cells.filter(c=>c && freshQuote(c)).map(c=>+c.odds);
    const best=odds.length>1?Math.max(...odds):null;
    const label=`${escapeText(A[4])} · ${escapeText(A[3])} · ${escapeText(MKT[mt]||mt)} ${escapeText(selLabel(mt,sel))}${ln!==''?' '+sline(+ln):''}`;
    const tds=cells.map(c=>{ if(!c) return '<td class="r num faint">—</td>';
      const o=+c.odds; return `<td title="Τελευταία αλλαγή ${clockTime(c.ts)}" class="r num${o===best && freshQuote(c)?' best':''}">${o.toFixed(2)}</td>`;}).join('');
    return `<tr><td class="mkcol">${label}</td>${tds}</tr>`;}).join('');
  return `<div class="card"><div class="ch"><h4>Σύγκριση αποδόσεων</h4><span class="sub">${bookset.length} βιβλία · <span style="color:var(--rise)">πράσινο</span> = υψηλότερη πρόσφατη τιμή</span></div>
    <div class="cmpwrap"><table class="cmp"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}

function timeago(ts){ const s=(Date.now()-new Date(ts))/1000; if(s<60)return Math.round(s)+'δ'; if(s<3600)return Math.round(s/60)+'′'; return Math.round(s/3600)+'ω'; }

const checkedScores=new Map(), scoreCache=new Map();
function scoreData(e) {
  const sources=eventIds(e.id).flatMap(id=>[scoreCache.get(id),events.find(row=>row.id===id)]);
  return sources.filter(v=>v?.score_as_of && v.score_home!=null && v.score_away!=null)
    .sort((a,b)=>Date.parse(b.score_as_of)-Date.parse(a.score_as_of))[0];
}
function scoreLabel(e){
  if(e.status!=='live') return '';
  const row=scoreData(e);
  if(!row) return 'Σκορ —';
  const stale=Date.now()-Date.parse(row.score_as_of)>180000;
  return row.score_home+'–'+row.score_away+(row.clock?' · '+row.clock:'')+' · '+(stale?'τελευταίο ':'')+clockTime(row.score_as_of);
}
function showScores(e){
  for(const node of document.querySelectorAll('[data-score-id]')) if(eventIds(e.id).includes(Number(node.dataset.scoreId))){
    const row=events.find(item=>item.id===Number(node.dataset.scoreId));
    if(row) node.textContent=scoreLabel(row);
  }
  if(cur===e.id){const phase=document.getElementById('phase');if(phase) phase.textContent=[phaseLabel(e),scoreLabel(e)].filter(Boolean).join(' · ');}
}
async function refreshScore(e){
  if(!activeLive(e) || document.hidden) return;
  const ids=eventIds(e.id);
  const own=ids.find(id=>events.find(x=>x.id===id)?.ext_key?.startsWith('is:'));
  const source=own || (e.ext_key?.startsWith('1xbet:') ? pairedEvents.get(e.id) : e.id);
  if(!source || Date.now()-(checkedScores.get(source)||0)<60000) return;
  checkedScores.set(source,Date.now());
  try{
    const {data,error}=await sb.functions.invoke('poll-infersports',{body:{action:'score',id:source}});
    if(!error && data?.ok && data.score?.score_as_of){scoreCache.set(source,data.score);showScores(e);}
  }catch{}
}

function renderDetail(refresh=false){
  const e=events.find(x=>x.id===cur);
  const pad=document.getElementById('dpad');
  if(!e){ pad.innerHTML=''; pad.removeAttribute('data-event'); return; }
  if(pad.dataset.event!==String(e.id) || !pad.querySelector('#market-desk')){
    pad.innerHTML=`<button id="back-board" class="fbtn">← Αγώνες</button>
       <div class="dhead"><div><div class="dlg">${escapeText(sportNames[e.sport]||e.sport)} · ${escapeText(e.league)} <button id="pin-league" class="pin-league" aria-label="Αγαπημένη λίγκα"></button></div>
       <h2 class="dteams">${sportIcon(e.sport)}${escapeText(e.home)} — ${escapeText(e.away)}</h2></div><div class="dsc" id="phase"></div></div>
       <section class="card desk-card"><div class="ch"><h4>Ανάλυση αγοράς</h4></div><div id="market-desk">Φόρτωση τιμών…</div></section>
       <div id="all-quotes"></div><section class="card"><div class="ch"><h4>Κινήσεις αγώνα</h4></div><div id="match-alerts"></div></section>`;
    pad.dataset.event=String(e.id);
    document.getElementById('back-board').onclick=()=>{document.body.classList.remove('match-open');};
  }
  const pin=document.getElementById('pin-league');
  pin.textContent=favorites.has(leagueKey(e))?'★':'☆';pin.setAttribute('aria-pressed',String(favorites.has(leagueKey(e))));
  pin.hidden=!e.league;pin.onclick=()=>{const key=leagueKey(e); if(favorites.has(key)) favorites.delete(key);else favorites.add(key);
    localStorage.setItem('sl-leagues',JSON.stringify([...favorites]));renderRows();renderDetail();};
  if(linkedMatch===e.id){ document.body.classList.add('match-open'); linkedMatch=null; }
  showScores(e); refreshScore(e);
  document.getElementById('match-alerts').innerHTML=boardAlerts(e).map(alertLine).join('') || '<div class="amore">Δεν υπάρχουν κινήσεις με τα επιλεγμένα φίλτρα.</div>';
  openDesk(e,refresh);
}

async function load(){
  if(loading) return;
  loading=true;
  const src=document.getElementById('src');
  try{
    const fields='id,ext_key,home,away,league,start_ts,status,sport,updated_at,last_move_ts,score_home,score_away,clock,score_as_of';
    const target=linkedMatch || hashMatch();
    const [ev,sg,vm,mv,clv,linkEvent,upcoming]=await Promise.all([
      sb.from('events').select(fields)
        .in('status',['pre','live']).order('last_move_ts',{ascending:false,nullsFirst:false}).order('id').limit(500),
      paged(()=>sb.from('v_board_signals').select('*').order('ts_now',{ascending:false}).order('id')),
      paged(()=>sb.from('v_match').select('is_id,xbet_id').order('is_id').order('xbet_id')),
      sb.from('line_moves').select('*',{count:'exact'}).gte('ts',new Date(Date.now()-600000).toISOString())
        .order('ts',{ascending:false}).order('id',{ascending:false}).limit(1000),
      sb.from('v_clv_summary').select('*').maybeSingle(),
      target ? sb.from('events').select(fields).eq('id',target).maybeSingle() : null,
      paged(()=>sb.from('events').select(fields).eq('status','pre')
        .gte('start_ts',new Date().toISOString()).lte('start_ts',new Date(Date.now()+Math.max(1,F.hoursMax)*3600000).toISOString()).order('id'))
    ]);
    if(ev.error || mv.error) throw ev.error || mv.error;
    const nextEvents=new Map([...ev.data,...upcoming].map(e=>[e.id,e]));
    if(linkEvent?.data) nextEvents.set(linkEvent.data.id,linkEvent.data);
    if(linkedMatch && nextEvents.has(linkedMatch)){
      cur=linkedMatch; filter='all';
      document.querySelectorAll('#tabs button').forEach(button=>button.classList.toggle('on',button.dataset.f==='all'));
      document.getElementById('imminent-label').hidden=true;
      document.getElementById('quiet-label').hidden=true;
    }
    const nextSignals={}, nextMoves={};
    for(const r of sg){
      (nextSignals[r.event_id]??=[]).push(r);
      if(!nextEvents.has(r.event_id)) nextEvents.set(r.event_id,{id:r.event_id,home:r.home,away:r.away,league:r.league,
        status:r.status,sport:r.sport,start_ts:r.start_ts,last_move_ts:r.ts_now});
    }
    for(const r of mv.data) (nextMoves[r.event_id]??=[]).push(r);
    pairedEvents=matchingPairs(vm); events=[...nextEvents.values()]; signalsBy=nextSignals; movesBy=nextMoves;
    document.getElementById('st-moves').textContent=mv.count ?? mv.data.length;
    document.getElementById('st-steams').textContent=sg.length;
    document.getElementById('st-last').textContent=mv.data.length?timeago(mv.data[0].ts):'—';
    const badge=document.getElementById('clvb'); badge.textContent=clv.data?.ft_pct==null?'Συνέχεια —':'Συνέχεια '+clv.data.ft_pct+'%';
    badge.title='Ποσοστό συνέχειας pre-match κινήσεων · '+(clv.data?.n??0)+' καταγραφές';
    src.textContent='συνδεδεμένο'; src.classList.add('live');
    const sportList=document.getElementById('sport-filter'), selectedSport=sportList.value;
    const types=[...new Set(['futbol','basket',...events.map(e=>e.sport).filter(Boolean)])];
    sportList.innerHTML='<option value="">Όλα τα αθλήματα</option>'+types.map(t=>`<option value="${escapeText(t)}">${escapeText(sportNames[t]||t)}</option>`).join('');
    sportList.value=types.includes(selectedSport)?selectedSport:'';
    pingNew(); renderRows();renderDetail(true);
  }catch(err){
    src.textContent='εκτός σύνδεσης';src.classList.remove('live');
    if(!events.length) document.getElementById('rows').textContent='Δεν φορτώθηκε ο πίνακας. Αυτόματη επανάληψη σε 30″.';
  }finally{loading=false;}
}

document.getElementById('tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  linkedMatch=null; history.replaceState(null,'',location.pathname+location.search);filter=b.dataset.f; document.body.classList.remove('match-open');document.getElementById('imminent-label').hidden=filter!=='pre';document.getElementById('quiet-label').hidden=!['pre','live'].includes(filter);document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on',x===b));renderRows();renderDetail();});

setInterval(()=>{document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);},1000);
document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);

load();
// Only check the newest change while the tab is visible; fetch the board when it changes.
let cursor=null,checking=false,lastSnapshot=Date.now();
async function checkUpdates(){
  if(document.hidden||checking||loading) return;
  checking=true;
  try{
    const {data,error}=await sb.from('line_moves').select('id').order('id',{ascending:false}).limit(1);
    if(error) throw error;
    const id=data?.[0]?.id;
    if((cursor!==null && cursor!==id) || Date.now()-lastSnapshot>=30000){
      lastSnapshot=Date.now(); await load();
    }
    cursor=id;
  }catch{if(Date.now()-lastSnapshot>=30000){lastSnapshot=Date.now();await load();}}
  finally{checking=false;}
}
setInterval(checkUpdates,2000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){lastSnapshot=0;checkUpdates();}});

// theme toggle — default light (clean, colors pop); remembers choice
(function(){
  if(localStorage.getItem('sl-theme')==='dark') document.documentElement.setAttribute('data-theme','dark');
  const btn=document.getElementById('theme');
  if(btn) btn.onclick=()=>{ const dark=document.documentElement.getAttribute('data-theme')==='dark';
    if(dark){ document.documentElement.removeAttribute('data-theme'); localStorage.setItem('sl-theme','light'); }
    else { document.documentElement.setAttribute('data-theme','dark'); localStorage.setItem('sl-theme','dark'); } };
})();

// sound toggle: enable audio on click (user gesture), beep to confirm
(function(){
  const b=document.getElementById('snd'); if(!b) return;
  b.onclick=function(){ soundOn=!soundOn; this.textContent=soundOn?'🔔':'🔕';
    if(soundOn){ try{ audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)(); audioCtx.resume(); beep(); }catch(_){} } };
})();

// ── Filter panel (pre-set to AsianHub values; editable; persisted) ──
function fchip(cls,val,label,on){ return `<label class="fchip${on?' on':''}"><input type="checkbox" class="${cls}" value="${val}"${on?' checked':''}>${label}</label>`; }
function fnum(id,val){ return `<input class="fnum" id="${id}" type="number" step="0.05" value="${val}">`; }
function buildFilterPanel(){
  const seen=new Set(BOOK_UNIVERSE);
  for(const id in signalsBy) signalsBy[id].forEach(s=>seen.add(s.book));
  desk.rows.forEach(s=>seen.add(s.book));
  const books=[...seen];
  const bk=books.map(b=>fchip('fbk',b,bookName(b),bookOn(b))).join('');
  const mk=[['HDP','Χάντικαπ'],['TOT','Over/Under'],['1X2','1Χ2'],['COR','Corners'],['CRD','Cards']].map(a=>fchip('fmk',a[0],a[1],F.markets.includes(a[0]))).join('');
  const lt=[['Q','Quarter (.25/.75)'],['H','Half (.5)'],['W','Whole (0,1,2…)']].map(a=>fchip('flt',a[0],a[1],F.lineTypes.includes(a[0]))).join('');
  const el=document.getElementById('fpanel');
  el.innerHTML=`
    <div class="ftitle">⚙ Φίλτρα ειδοποιήσεων <span>αποθήκευση σε αυτή τη συσκευή</span></div>
    <div class="frow"><span class="flab">Στοιχηματικές</span><div class="fset">${bk}</div></div>
    <div class="frow"><span class="flab">Αγορές</span><div class="fset">${mk}</div></div>
    <div class="frow"><span class="flab">Τύπος γραμμής</span><div class="fset">${lt}</div></div>
    <div class="frow"><span class="flab">Αρχική απόδοση</span><div class="fset">${fnum('foMin',F.oddsMin)}<span class="fdash">–</span>${fnum('foMax',F.oddsMax)}</div></div>
    <div class="frow"><span class="flab">Ελάχ. πτώση</span><div class="fset">${fnum('fdrop',F.minDrop)}<span class="funit">%</span></div></div>
    <div class="frow"><span class="flab">Χάντικαπ ποδοσφαίρου</span><div class="fset">${fnum('flMin',F.lineMin)}<span class="fdash">–</span>${fnum('flMax',F.lineMax)}<span class="funit">goals</span></div></div>
    <div class="frow"><span class="flab">Χάντικαπ μπάσκετ</span><div class="fset">${fnum('fbasketMax',F.basketLineMax)}<span class="funit">μέγιστοι πόντοι · 0 = όλες οι γραμμές</span></div></div>
    <div class="frow"><span class="flab">Ώρες πριν (pre)</span><div class="fset">${fnum('fhMin',F.hoursMin)}<span class="fdash">–</span>${fnum('fhMax',F.hoursMax)}<span class="funit">h · μόνο ματς που ξεκινούν σε αυτό το παράθυρο (βάλε 0–1 για τα επικείμενα)</span></div></div>
    <div class="frow"><span class="flab">Min. Pinnacle limit</span><div class="fset"><input class="fnum" type="number" disabled aria-label="Μη διαθέσιμο όριο"><span class="funit">$ · ανενεργό μέχρι να τραβήξουμε τα limits από το feed</span></div></div>
    <div class="frow ffoot"><button class="fbtn" id="fReset">↺ Αρχικές τιμές SharpLine</button><button class="fbtn prim" id="fClose">Εφαρμογή & κλείσιμο</button></div>`;
  el.oninput=el.onchange=readPanel;
  el.querySelectorAll('.fchip input').forEach(cb=>cb.addEventListener('change',()=>cb.closest('.fchip').classList.toggle('on',cb.checked)));
  document.getElementById('fReset').onclick=()=>{ F={...FDEF}; saveF(); buildFilterPanel(); renderRows(); renderDetail(); };
  document.getElementById('fClose').onclick=()=>{ el.hidden=true; document.getElementById('filt').classList.remove('on'); };
}
function readPanel(){
  const el=document.getElementById('fpanel');
  const bks=[...el.querySelectorAll('.fbk')], onB=bks.filter(x=>x.checked).map(x=>x.value);
  F.books = onB.length===bks.length ? null : onB;
  F.markets=[...el.querySelectorAll('.fmk:checked')].map(x=>x.value);
  F.lineTypes=[...el.querySelectorAll('.flt:checked')].map(x=>x.value);
  const g=id=>parseFloat((document.getElementById(id)||{}).value);
  if(!isNaN(g('foMin'))) F.oddsMin=g('foMin'); if(!isNaN(g('foMax'))) F.oddsMax=g('foMax');
  if(!isNaN(g('fbasketMax'))) F.basketLineMax=Math.max(0,g('fbasketMax'));
  if(!isNaN(g('fdrop'))) F.minDrop=g('fdrop');
  if(!isNaN(g('flMin'))) F.lineMin=g('flMin'); if(!isNaN(g('flMax'))) F.lineMax=g('flMax');
  if(!isNaN(g('fhMin'))) F.hoursMin=g('fhMin'); if(!isNaN(g('fhMax'))) F.hoursMax=g('fhMax');

  saveF(); renderRows(); renderDetail();
}
(function(){ const b=document.getElementById('filt'); if(!b) return;
  b.onclick=()=>{ const el=document.getElementById('fpanel'), show=el.hidden; if(show) buildFilterPanel(); el.hidden=!show; b.classList.toggle('on',show); };
})();


document.getElementById('match-search').oninput=e=>{searchText=e.target.value; renderRows();renderDetail();};
document.getElementById('imminent').onchange=e=>{imminent=e.target.checked; renderRows();renderDetail();};
document.getElementById('only-confirmed').onchange=e=>{confirmedOnly=e.target.checked; renderRows();renderDetail();};

document.getElementById('quiet').onchange=e=>{includeQuiet=e.target.checked; renderRows();renderDetail();};

for(const id of ['favorites-filter','sport-filter'])document.getElementById(id).onchange=()=>{renderRows();renderDetail();};
