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

let events=[], latestBy={}, movesBy={}, signalsBy={}, cur=null, filter='pre';
let soundOn=false, audioCtx=null, seenConfirmed=new Set(), firstLoad=true;

// ── Filters (pre-set to AsianHub's recommended values, fully editable, saved locally) ──
const BOOK_UNIVERSE=['PINNACLE','CROWN','PANDA','SABA','FB','M8BET','SBOBET','IMSPORTS','TSPORTS','BTI','CMD368','WBET','UG','FONBET','BET365','1XBET','22BET','NOVA88','HKJC','MACAU','STOIXIMAN','NOVIBET'];
const BOOKLABEL={M8BET:'M88',IMSPORTS:'IM Sports',TSPORTS:'T-Sports',WBET:'Wbet',FONBET:'Fonbet',BET365:'Bet365','1XBET':'1xBet','22BET':'22Bet',PANDA:'Panda',SABA:'SABA',FB:'FB',BTI:'BTI',CMD368:'CMD368',UG:'UG'};
const bookName=b=>(BOOKS[b]&&BOOKS[b].name)||BOOKLABEL[b]||b;
const FDEF={books:null, markets:['HDP','TOT','1X2','COR','CRD'], lineTypes:['Q','H','W'], oddsMin:1.6, oddsMax:2.0, minDrop:8, lineMin:0.25, lineMax:0.75, hoursMin:0, hoursMax:72, minLimit:0};
function loadF(){ try{ return Object.assign({},FDEF,JSON.parse(localStorage.getItem('sl-filters'))||{}); }catch(_){ return {...FDEF}; } }
let F=loadF(); const saveF=()=>localStorage.setItem('sl-filters',JSON.stringify(F));
const bookOn=b=> !F.books || F.books.includes(b);
function lineKind(x){ const f=Math.abs(+x)%1; if(f<0.12||f>0.88) return 'W'; if(f>0.38&&f<0.62) return 'H'; return 'Q'; }
function normSig(r){ return {book:r.book,mtype:r.mtype,selection:r.selection,
  line:(r.line!=null?r.line:(r.line_to!=null?r.line_to:r.line_from)),odds_from:r.odds_from,pct:r.pct}; }
function passSig(o){
  if(!bookOn(o.book)) return false;
  if(!F.markets.includes(o.mtype)) return false;
  const of=+o.odds_from; if(of && (of<F.oddsMin-1e-9||of>F.oddsMax+1e-9)) return false;
  if(Math.abs(+o.pct||0) < F.minDrop-1e-9) return false;
  if(o.mtype==='HDP' && o.line!=null){ const al=Math.abs(+o.line);
    if(!F.lineTypes.includes(lineKind(o.line))) return false;
    if(al<F.lineMin-1e-9||al>F.lineMax+1e-9) return false; }
  return true;
}
const sigPass=id=>(signalsBy[id]||[]).some(s=>passSig(normSig(s)));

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

function mainLine(id){ // current main HDP home line for an event, else 1X2 home
  const rows=latestBy[id]||[];
  const h=rows.find(r=>r.mtype==='HDP'&&r.selection==='HOME');
  if(h) return {txt:'HC '+sline(h.line), odds:num(h.odds)};
  const t=rows.find(r=>r.mtype==='TOT'&&r.selection==='OVER');
  if(t) return {txt:'O '+(+t.line), odds:num(t.odds)};
  const m=rows.find(r=>r.mtype==='1X2'&&r.selection==='HOME');
  if(m) return {txt:'1', odds:num(m.odds)};
  return {txt:'—',odds:''};
}

function topSignal(id){ const s=signalsBy[id]; if(!s||!s.length) return null; return s.slice().sort((a,b)=>(+a.pct)-(+b.pct))[0]; }
function latestSigTs(id){ const s=signalsBy[id]; return s&&s.length? Math.max(...s.map(x=>new Date(x.ts_now).getTime())) : 0; }
function visible(){
  if(filter==='all') return events;                 // all matches, by last move
  let evs=events.filter(e=>sigPass(e.id));           // only events with a signal that passes the filters
  if(filter==='pre'){ evs=evs.filter(e=>e.status==='pre');
    evs=evs.filter(e=>{ if(e.start_ts==null) return true; const h=(new Date(e.start_ts)-Date.now())/3600000;
      return h>=F.hoursMin-0.02 && h<=F.hoursMax+0.02; }); }   // "hours before kickoff" window
  else if(filter==='live') evs=evs.filter(e=>e.status==='live');
  return evs.sort((a,b)=>latestSigTs(b.id)-latestSigTs(a.id));   // newest signal on top, older stay below
}

// ping: beep when a NEW Confirmed move appears (user keeps the tab open)
function confirmedKeys(){
  const keys=new Set();
  for(const id in signalsBy){
    const g={}; signalsBy[id].forEach(s=>{(g[s.mtype+'|'+s.selection]=g[s.mtype+'|'+s.selection]||[]).push(s);});
    for(const k in g){ if(g[k].filter(x=>+x.odds_to<+x.odds_from).length>=2) keys.add(id+'|'+k); }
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

function rowSpark(mv){
  if(!mv) return '';
  const a=+mv.odds_from, b=+mv.odds_to, up=b>a; const c=up?'var(--rise)':'var(--drop)';
  return `<svg class="spark" viewBox="0 0 70 28" preserveAspectRatio="none"><path d="M0 ${up?22:6} L70 ${up?6:22}" fill="none" stroke="${c}" stroke-width="1.6"/><circle cx="70" cy="${up?6:22}" r="2.3" fill="${c}"/></svg>`;
}

const BOOKCOLOR={PINNACLE:'#E9BC63',SBOBET:'#4A90D9',CROWN:'#C94FA0',M8BET:'#E0732F',NOVA88:'#3FA66A',HKJC:'#9B6FE0',MACAU:'#D14B4B','1XBET':'#2E74C6','22BET':'#2E74C6',BET365:'#7B4FB0',PANDA:'#E24AA0',FB:'#E0732F',BTI:'#6B7280',TSPORTS:'#2E74C6',SABA:'#2AA198',UG:'#B58900',WBET:'#859900',STOIXIMAN:'#1F9D64',NOVIBET:'#C0392B'};
const bookColor=b=>BOOKCOLOR[b]||'#8A98A6';
const hhmm=ts=>ts?new Date(ts).toTimeString().slice(0,5):'';

// AsianHub-style alerts per event: group same market+selection drops into "Confirmed move" (≥2 books), else "Line move".
function buildAlerts(e){
  const id=e.id; let raw;
  if(filter==='signals') raw=(signalsBy[id]||[]).filter(s=>passSig(normSig(s))).map(s=>({book:s.book,mtype:s.mtype,selection:s.selection,line:s.line,of:+s.odds_from,ot:+s.odds_to,pct:+s.pct,ts:s.ts_now}));
  else raw=(movesBy[id]||[]).filter(m=>passSig(normSig(m))).map(m=>({book:m.book,mtype:m.mtype,selection:m.selection,line:(m.line_to!=null?m.line_to:m.line_from),lf:m.line_from,lt:m.line_to,of:+m.odds_from,ot:+m.odds_to,pct:+m.pct,ts:m.ts}));
  const groups={}; raw.forEach(r=>{(groups[r.mtype+'|'+r.selection]=groups[r.mtype+'|'+r.selection]||[]).push(r);});
  const alerts=[];
  for(const k in groups){
    const g=groups[k].sort((a,b)=>a.pct-b.pct);
    const drops=g.filter(x=>x.ot<x.of);
    if(drops.length>=2){ const r=drops[0];
      alerts.push({type:'confirmed',books:[...new Set(drops.map(d=>d.book))],mtype:r.mtype,selection:r.selection,line:r.line,of:r.of,ot:r.ot,pct:r.pct,ts:r.ts}); }
    else g.forEach(r=>alerts.push({type:'move',books:[r.book],mtype:r.mtype,selection:r.selection,line:r.line,lf:r.lf,lt:r.lt,of:r.of,ot:r.ot,pct:r.pct,ts:r.ts}));
  }
  return alerts.sort((a,b)=>a.pct-b.pct);
}

function alertLine(a){
  const dir=a.ot<a.of?'d':(a.ot>a.of?'u':'');
  const dots=a.books.map(b=>`<span class="dot2" style="background:${bookColor(b)}"></span>`).join('');
  const names=a.books.map(b=>(BOOKS[b]||{name:b}).name).join(', ');
  const icon=a.type==='confirmed'?'✔✔':'↱';
  const mkt=`${MKT[a.mtype]} ${selLabel(a.mtype,a.selection)}${a.line!=null?' '+sline(a.line):''}`;
  const linepart=(a.lf!=null&&a.lt!=null&&a.lf!==a.lt)?`<span class="a">${sline(a.lf)}</span> → ${sline(a.lt)} · `:'';
  const pct=a.pct!=null?`<span class="apct ${dir}">${(a.pct>0?'+':'')+a.pct.toFixed(1)}%</span>`:'';
  return `<div class="alert">
    <div class="atime mono">${hhmm(a.ts)}</div>
    <div class="abody">
      <div class="atype ${a.type}">${icon} ${a.type==='confirmed'?'Confirmed move':'Line move'}</div>
      <div class="abooks">${dots}<span>${names}</span></div>
      <div class="amkt">${mkt}</div>
      <div class="amove mono">${linepart}<span class="a">${num(a.of)}</span> → <b>${num(a.ot)}</b> ${pct}</div>
    </div></div>`;
}

function renderRows(){
  const list=visible();
  if(list.length && !list.find(e=>e.id===cur)) cur=list[0].id;
  const el=document.getElementById('rows');
  if(!list.length){ el.innerHTML='<div class="empty">'+(filter==='all'?'Δεν υπάρχουν ακόμα δεδομένα — ο poller μαζεύει αγώνες.':'Κανένα '+(filter==='pre'?'pre-match ':filter==='live'?'live ':'')+'σήμα με τα τρέχοντα φίλτρα. Χαλάρωσε τα ⚙ Φίλτρα ή δες «Όλα τα ματς».')+'</div>'; document.getElementById('dpad').innerHTML=''; return; }
  el.innerHTML=list.map(e=>{
    const alerts=buildAlerts(e);
    const nbooks=new Set((latestBy[e.id]||[]).map(r=>r.book)).size;
    const shown=alerts.slice(0,3), more=alerts.length-shown.length;
    const status=e.status==='live'?`<span class="st live2">● LIVE</span>`:`<span class="st pre2">${fmtKick(e)}</span>`;
    return `<div class="mcard ${e.id===cur?'sel':''}" data-id="${e.id}">
      <div class="mhead">
        <div class="mtop">${status}<span class="mcount">${alerts.length?alerts.length+' σήματα':nbooks+' βιβλία'}</span></div>
        <div class="mteams">${e.home} — ${e.away}</div>
        <div class="mmeta">${e.league||''} · ${nbooks} βιβλία</div>
      </div>
      <div class="alist">${shown.map(alertLine).join('')||'<div class="amore">χωρίς σήμα ακόμα</div>'}${more>0?`<div class="amore">+${more} ακόμα</div>`:''}</div>
    </div>`;
  }).join('');
  el.querySelectorAll('.mcard').forEach(c=>c.onclick=()=>{cur=+c.dataset.id;renderRows();renderDetail();});
}

function ladderCard(id){
  const rows=(latestBy[id]||[]).slice().sort((a,b)=> (a.mtype>b.mtype?1:-1));
  const groups={};
  rows.forEach(r=>{(groups[r.mtype]=groups[r.mtype]||[]).push(r);});
  const order=['HDP','TOT','1X2'];
  let body='';
  for(const mt of order){ if(!groups[mt]) continue;
    body+=`<tr><td colspan="4" style="color:var(--faint);font-size:11px;padding-top:14px">${MKT[mt]}</td></tr>`;
    body+=groups[mt].sort((a,b)=>(a.selection>b.selection?1:-1)).map(r=>{const b=BOOKS[r.book]||{name:r.book};const cls=b.sharp?'sharp':b.you?'you':'';
      return `<tr><td><span class="bk ${cls}"><span class="tag"></span><b>${b.name}</b>${b.sharp?'<s>sharp</s>':b.you?'<s>εσύ</s>':''}</span></td>
        <td class="r">${selLabel(r.mtype,r.selection)}</td><td class="r num">${sline(r.line)||'—'}</td><td class="r num">${num(r.odds)}</td></tr>`;}).join('');
  }
  if(!body) body='<tr><td colspan="4" class="age">χωρίς γραμμές</td></tr>';
  return `<div class="card"><div class="ch"><h4>Τρέχουσες γραμμές</h4><span class="sub">${new Set(rows.map(r=>r.book)).size} βιβλία</span></div>
    <table class="ladder"><thead><tr><th>Βιβλίο</th><th class="r">Επιλ.</th><th class="r">Γραμμή</th><th class="r">Τιμή</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

// odds comparison grid: for each market+selection+line, every book's price side by side (green = best price)
function compareCard(id){
  const rows=latestBy[id]||[];
  if(!rows.length) return '';
  const rank=b=>{const m=BOOKS[b]||{}; return m.sharp?0:(m.you?1:2);};
  const bookset=[...new Set(rows.map(r=>r.book))].sort((a,b)=>(rank(a)-rank(b))||(a>b?1:-1));
  const key=r=>r.mtype+'|'+r.selection+'|'+(r.line==null?'':r.line);
  const groups={}; rows.forEach(r=>{(groups[key(r)]=groups[key(r)]||{})[r.book]=r;});
  const order={HDP:0,TOT:1,'1X2':2};
  const keys=Object.keys(groups).sort((a,b)=>{const A=a.split('|'),B=b.split('|');
    return (order[A[0]]-order[B[0]])||(A[1]>B[1]?1:A[1]<B[1]?-1:0)||((+A[2]||0)-(+B[2]||0));});
  const head='<th class="mkcol">Αγορά</th>'+bookset.map(b=>{const m=BOOKS[b]||{name:b};const cls=m.sharp?'sharp':m.you?'you':'';
    return `<th class="r bc ${cls}"><span class="dot2" style="background:${bookColor(b)}"></span>${m.name}</th>`;}).join('');
  const body=keys.map(k=>{const A=k.split('|'),mt=A[0],sel=A[1],ln=A[2];
    const cells=bookset.map(b=>groups[k][b]);
    const odds=cells.filter(Boolean).map(c=>+c.odds);
    const best=odds.length>1?Math.max(...odds):null;
    const label=`${MKT[mt]} ${selLabel(mt,sel)}${ln!==''?' '+sline(+ln):''}`;
    const tds=cells.map(c=>{ if(!c) return '<td class="r num faint">—</td>';
      const o=+c.odds; return `<td class="r num${o===best?' best':''}">${o.toFixed(2)}</td>`;}).join('');
    return `<tr><td class="mkcol">${label}</td>${tds}</tr>`;}).join('');
  return `<div class="card"><div class="ch"><h4>Σύγκριση αποδόσεων</h4><span class="sub">${bookset.length} βιβλία · <span style="color:var(--rise)">πράσινο</span> = καλύτερη τιμή</span></div>
    <div class="cmpwrap"><table class="cmp"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
}

function edgeCard(id){
  const rows=latestBy[id]||[];
  const you=rows.filter(r=>BOOKS[r.book]&&BOOKS[r.book].you);
  const sharps=rows.filter(r=>BOOKS[r.book]&&BOOKS[r.book].sharp);
  if(!you.length || !sharps.length) return '';
  const out=[];
  you.forEach(y=>{
    const sh=sharps.filter(s=>s.mtype===y.mtype && s.selection===y.selection && (y.mtype==='1X2' || (''+s.line)===(''+y.line)));
    if(!sh.length) return;
    const avgSharp=sh.reduce((a,s)=>a+ +s.odds,0)/sh.length;
    out.push({mtype:y.mtype,selection:y.selection,line:y.line,you:+y.odds,sharp:avgSharp,gap:(+y.odds-avgSharp)});
  });
  if(!out.length) return '';
  const body=out.sort((a,b)=>b.gap-a.gap).map(o=>`<tr>
    <td>${MKT[o.mtype]} ${selLabel(o.mtype,o.selection)}${o.line!=null?' '+sline(o.line):''}</td>
    <td class="r num" style="color:var(--you)">${o.you.toFixed(2)}</td>
    <td class="r num" style="color:var(--gold)">${o.sharp.toFixed(2)}</td>
    <td class="r"><span class="edge ${o.gap>=0?'u':'d'}">${o.gap>=0?'+':''}${o.gap.toFixed(2)}</span></td></tr>`).join('');
  return `<div class="card"><div class="ch"><h4>Edge · 1xBet vs sharp</h4><span class="sub">+ = καλύτερη τιμή στη 1xBet</span></div>
    <table class="ladder"><thead><tr><th>Αγορά</th><th class="r">1xBet</th><th class="r">sharp</th><th class="r">edge</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function signalsCard(id){
  const ss=(signalsBy[id]||[]).slice().sort((a,b)=>(+a.pct)-(+b.pct));
  if(!ss.length) return '';
  const body=`<table class="ladder"><tbody>${ss.map(s=>{const b=BOOKS[s.book]||{name:s.book};
    return `<tr><td><span class="bk ${b.sharp?'sharp':''}"><span class="tag"></span><b>${b.name}</b></span></td>
      <td>${MKT[s.mtype]} ${selLabel(s.mtype,s.selection)}${s.line!=null?' '+sline(s.line):''}</td>
      <td class="r num">${num(s.odds_from)}<span style="color:var(--drop)"> → </span>${num(s.odds_to)}</td>
      <td class="r"><span class="edge d">${(+s.pct).toFixed(1)}%</span></td></tr>`;}).join('')}</tbody></table>`;
  return `<div class="card" style="border-color:var(--drop)"><div class="ch"><h4 style="color:var(--drop)">⚡ Σήματα — απότομη πτώση</h4><span class="sub">${ss.length}</span></div><div class="body" style="padding:8px 6px">${body}</div></div>`;
}
function movesCard(id){
  const ms=(movesBy[id]||[]).slice(0,10);
  let body;
  if(!ms.length) body='<div class="age" style="padding:6px 2px">Καμία κίνηση ακόμα — μόλις αλλάξει γραμμή θα εμφανιστεί εδώ.</div>';
  else body=`<table class="ladder"><tbody>${ms.map(m=>{const drop=(+m.odds_to)<(+m.odds_from);
    return `<tr><td>${MKT[m.mtype]} ${selLabel(m.mtype,m.selection)}</td>
      <td class="r num">${sline(m.line_from)||'—'}<span style="color:var(--faint)"> → </span>${sline(m.line_to)||'—'}</td>
      <td class="r num">${num(m.odds_from)} → ${num(m.odds_to)}</td>
      <td class="r"><span class="edge ${drop?'d':'u'}">${m.pct!=null?(m.pct>0?'+':'')+(+m.pct).toFixed(1)+'%':''}</span></td>
      <td class="r age">${timeago(m.ts)}</td></tr>`;}).join('')}</tbody></table>`;
  return `<div class="card"><div class="ch"><h4>Πρόσφατες κινήσεις</h4><span class="sub">line moves</span></div><div class="body" style="padding:10px 6px">${body}</div></div>`;
}

function timeago(ts){ const s=(Date.now()-new Date(ts))/1000; if(s<60)return Math.round(s)+'δ'; if(s<3600)return Math.round(s/60)+'′'; return Math.round(s/3600)+'ω'; }

function renderDetail(){
  const e=events.find(x=>x.id===cur);
  const pad=document.getElementById('dpad');
  if(!e){ pad.innerHTML=''; return; }
  const books=new Set((latestBy[e.id]||[]).map(r=>r.book));
  const needSharp = books.size<2;
  pad.innerHTML=`
   <div class="dhead"><div><div class="dteams">${e.home} — ${e.away}</div><div class="dlg">${e.league||''}</div></div>
     <div class="dsc"><div class="s">${e.status==='live'?'LIVE':'·'}</div><div class="c ${e.status==='live'?'':'pre'}">${e.status==='live'?'':'ξεκινά '+fmtKick(e)}</div></div></div>
   ${signalsCard(e.id)}
   ${edgeCard(e.id)}
   ${needSharp?`<div class="card"><div class="body" style="color:var(--muted);font-size:12.5px;line-height:1.55">Μόνο <b style="color:var(--you)">1xBet</b> σε αυτό το ματς — δεν ταιριάχτηκε με sharp feed.</div></div>`:''}
   ${compareCard(e.id)}
   ${movesCard(e.id)}
   ${ladderCard(e.id)}`;
}

async function load(){
  try{
    const { data: ev } = await sb.from('events').select('id,home,away,league,start_ts,status,sport,last_move_ts')
      .order('last_move_ts',{ascending:false,nullsFirst:false}).order('start_ts',{ascending:true}).limit(500);
    events = ev||[];
    if(events.length){ const t=document.getElementById('src'); t.textContent='live'; t.classList.add('live'); }
    latestBy={}; movesBy={}; signalsBy={};
    // persistent signals log — they stay until the match ends, newest on top
    const { data: sg } = await sb.from('v_board_signals').select('*').order('ts_now',{ascending:false}).limit(1500);
    const seenEv=new Set(events.map(e=>e.id));
    (sg||[]).forEach(r=>{
      (signalsBy[r.event_id]=signalsBy[r.event_id]||[]).push(r);
      if(!seenEv.has(r.event_id)){ seenEv.add(r.event_id);
        events.push({id:r.event_id,home:r.home,away:r.away,league:r.league,status:r.status,sport:r.sport,start_ts:r.start_ts,last_move_ts:r.ts_now}); }
    });
    const ids = events.map(e=>e.id);
    try{ const { data: clv } = await sb.from('v_clv_summary').select('*').single(); if(clv&&clv.ft_pct!=null) document.getElementById('clvb').textContent='CLV '+clv.ft_pct+'%'; }catch(_){}
    // matches: link 1xbet events to sharp (InferSports) events (exact normalized teams + ±10min)
    const { data: vm } = await sb.from('v_match').select('*');
    const matchMap={}; (vm||[]).forEach(r=>matchMap[r.is_id]=r.xbet_id);
    const extra = Object.values(matchMap).filter(x=>x && !ids.includes(x));
    const allIds = ids.concat(extra);
    if(allIds.length){
      const { data: lat } = await sb.from('latest').select('*').in('event_id', allIds);
      (lat||[]).forEach(r=>{(latestBy[r.event_id]=latestBy[r.event_id]||[]).push(r);});
      // merge the matched 1xbet lines into the sharp event → ladder/tape show sharp vs 1xbet
      Object.entries(matchMap).forEach(([isId,xId])=>{ if(latestBy[xId]) latestBy[isId]=(latestBy[isId]||[]).concat(latestBy[xId]); });
      const { data: mv } = await sb.from('line_moves').select('*').in('event_id', ids).order('ts',{ascending:false}).limit(400);
      (mv||[]).forEach(r=>{(movesBy[r.event_id]=movesBy[r.event_id]||[]).push(r);});
      const now=Date.now(); const recent=(mv||[]).filter(m=>now-new Date(m.ts)<600000);
      document.getElementById('st-moves').textContent=recent.length;
      document.getElementById('st-steams').textContent=(sg||[]).length;
      document.getElementById('st-last').textContent=(mv&&mv[0])?timeago(mv[0].ts):'—';
    }
    pingNew(); renderRows(); renderDetail();
  }catch(err){ document.getElementById('rows').innerHTML='<div class="empty">Σφάλμα σύνδεσης στη βάση.</div>'; console.error(err); }
}

document.getElementById('tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  filter=b.dataset.f;document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on',x===b));renderRows();renderDetail();});

setInterval(()=>{document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);},1000);
document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);

load();
setInterval(load, 30000); // refresh every 30s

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
  for(const id in latestBy) latestBy[id].forEach(s=>seen.add(s.book));
  const books=[...seen];
  const bk=books.map(b=>fchip('fbk',b,bookName(b),bookOn(b))).join('');
  const mk=[['HDP','Χάντικαπ'],['TOT','Over/Under'],['1X2','1Χ2'],['COR','Corners'],['CRD','Cards']].map(a=>fchip('fmk',a[0],a[1],F.markets.includes(a[0]))).join('');
  const lt=[['Q','Quarter (.25/.75)'],['H','Half (.5)'],['W','Whole (0,1,2…)']].map(a=>fchip('flt',a[0],a[1],F.lineTypes.includes(a[0]))).join('');
  const el=document.getElementById('fpanel');
  el.innerHTML=`
    <div class="ftitle">⚙ Φίλτρα ειδοποιήσεων <span>προ-ρυθμισμένα στις τιμές του AsianHub — άλλαξέ τα ελεύθερα</span></div>
    <div class="frow"><span class="flab">Στοιχηματικές</span><div class="fset">${bk}</div></div>
    <div class="frow"><span class="flab">Αγορές</span><div class="fset">${mk}</div></div>
    <div class="frow"><span class="flab">Τύπος γραμμής</span><div class="fset">${lt}</div></div>
    <div class="frow"><span class="flab">Αρχική απόδοση</span><div class="fset">${fnum('foMin',F.oddsMin)}<span class="fdash">–</span>${fnum('foMax',F.oddsMax)}</div></div>
    <div class="frow"><span class="flab">Ελάχ. πτώση</span><div class="fset">${fnum('fdrop',F.minDrop)}<span class="funit">%</span></div></div>
    <div class="frow"><span class="flab">Χάντικαπ (γραμμή)</span><div class="fset">${fnum('flMin',F.lineMin)}<span class="fdash">–</span>${fnum('flMax',F.lineMax)}<span class="funit">goals</span></div></div>
    <div class="frow"><span class="flab">Ώρες πριν (pre)</span><div class="fset">${fnum('fhMin',F.hoursMin)}<span class="fdash">–</span>${fnum('fhMax',F.hoursMax)}<span class="funit">h · μόνο ματς που ξεκινούν σε αυτό το παράθυρο (βάλε 0–1 για τα επικείμενα)</span></div></div>
    <div class="frow"><span class="flab">Min. Pinnacle limit</span><div class="fset">${fnum('flim',F.minLimit)}<span class="funit">$ · ανενεργό μέχρι να τραβήξουμε τα limits από το feed</span></div></div>
    <div class="frow ffoot"><button class="fbtn" id="fReset">↺ Προτεινόμενα (AsianHub)</button><button class="fbtn prim" id="fClose">Εφαρμογή & κλείσιμο</button></div>`;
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
  if(!isNaN(g('fdrop'))) F.minDrop=g('fdrop');
  if(!isNaN(g('flMin'))) F.lineMin=g('flMin'); if(!isNaN(g('flMax'))) F.lineMax=g('flMax');
  if(!isNaN(g('fhMin'))) F.hoursMin=g('fhMin'); if(!isNaN(g('fhMax'))) F.hoursMax=g('fhMax');
  if(!isNaN(g('flim'))) F.minLimit=g('flim');
  saveF(); renderRows(); renderDetail();
}
(function(){ const b=document.getElementById('filt'); if(!b) return;
  b.onclick=()=>{ const el=document.getElementById('fpanel'), show=el.hidden; if(show) buildFilterPanel(); el.hidden=!show; b.classList.toggle('on',show); };
})();
