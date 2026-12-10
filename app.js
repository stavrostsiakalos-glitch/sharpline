// SharpLine — live frontend. Reads the `sharp` schema in Supabase (read-only, anon key).
const SUPABASE_URL  = 'https://ezuuuypfwlsrywgrbfqf.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6dXV1eXBmd2xzcnl3Z3JiZnFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NTM2MTYsImV4cCI6MjEwODIyOTYxNn0.ZO37gBUPbQpemnN-OLKToVOtK47GC2XSVdWgkQoEd34';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON, { db: { schema: 'sharp' } });

const BOOKS = { PINNACLE:{name:'Pinnacle',sharp:true}, SBOBET:{name:'SBOBET',sharp:true},
  CROWN:{name:'Crown',sharp:true}, M8BET:{name:'M8bet',sharp:true}, NOVA88:{name:'Nova88',sharp:true},
  '1XBET':{name:'1xBet',you:true}, '22BET':{name:'22Bet',you:true}, STOIXIMAN:{name:'Stoiximan'}, NOVIBET:{name:'Novibet'} };
const MKT = { '1X2':'1Χ2', HDP:'Χάντικαπ', TOT:'Over/Under' };
const SEL = { HOME:'1', DRAW:'X', AWAY:'2', OVER:'Over', UNDER:'Under' };

let events=[], latestBy={}, movesBy={}, signalsBy={}, cur=null, filter='signals';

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
function visible(){
  if(filter==='signals'){
    return events.filter(e=>signalsBy[e.id]&&signalsBy[e.id].length)
      .sort((a,b)=>(+topSignal(a.id).pct)-(+topSignal(b.id).pct));
  }
  return events.filter(e=> filter==='all'?true : filter==='live'?e.status==='live' : e.sport===filter);
}

function rowSpark(mv){
  if(!mv) return '';
  const a=+mv.odds_from, b=+mv.odds_to, up=b>a; const c=up?'var(--rise)':'var(--drop)';
  return `<svg class="spark" viewBox="0 0 70 28" preserveAspectRatio="none"><path d="M0 ${up?22:6} L70 ${up?6:22}" fill="none" stroke="${c}" stroke-width="1.6"/><circle cx="70" cy="${up?6:22}" r="2.3" fill="${c}"/></svg>`;
}

function renderRows(){
  const list=visible();
  if(list.length && !list.find(e=>e.id===cur)) cur=list[0].id;
  const el=document.getElementById('rows');
  if(!list.length){ el.innerHTML='<div class="empty">'+(filter==='signals'?'Κανένα σήμα αυτή τη στιγμή. Πάτα «Όλα» για όλα τα ματς.':'Δεν υπάρχουν ακόμα δεδομένα — ο poller μαζεύει αγώνες.')+'</div>'; document.getElementById('dpad').innerHTML=''; return; }
  el.innerHTML=list.map(e=>{
    const sig = filter==='signals' ? topSignal(e.id) : null;
    const mv = sig || (movesBy[e.id]||[])[0];
    const b=BOOKS[(mv&&mv.book)||'1XBET']||{name:(mv&&mv.book)||'1xBet'};
    const ml=mainLine(e.id);
    let moveCell, shiftCell, pill, dir='';
    if(mv){
      const of=+mv.odds_from, ot=+mv.odds_to, drop=ot<of; dir=drop?'d':(ot>of?'u':'');
      const pct=mv.pct!=null? (mv.pct>0?'+':'')+(+mv.pct).toFixed(1)+'%' : '';
      moveCell=`<span class="chip ${b.sharp?'sharp':''}">${b.name}</span><span class="mkt">${MKT[mv.mtype]} ${SEL[mv.selection]||''}</span>`;
      const lnHtml = sig
        ? (mv.line!=null ? `${MKT[mv.mtype]} ${sline(mv.line)}` : MKT[mv.mtype])
        : `<span class="a">${sline(mv.line_from)||'—'}</span><span class="arw">→</span>${sline(mv.line_to)||'—'}`;
      shiftCell=`<span class="ln">${lnHtml}</span><span class="a">${num(of)}</span><span class="arw">→</span>${num(ot)}`;
      pill=`<div class="pill ${drop?'d':'u'}">${pct}</div>`;
    } else {
      moveCell=`<span class="chip">1xBet</span><span class="mkt">τρέχον</span>`;
      shiftCell=`<span class="ln">${ml.txt}</span><span class="a">${ml.odds}</span>`;
      pill=`<div class="pill flat">—</div>`;
    }
    return `<div class="row ${e.id===cur?'sel':''}" data-id="${e.id}">
      <div class="kick ${e.status==='live'?'livei':''}">${fmtKick(e)}</div>
      <div><div class="teams">${e.home} — ${e.away}</div><div class="lg">${e.league||''}</div></div>
      <div class="mv">${moveCell}</div>
      <div class="shift mono ${dir}">${shiftCell}</div>
      ${pill}
      <div>${rowSpark(mv)}</div></div>`;
  }).join('');
  el.querySelectorAll('.row').forEach(r=>r.onclick=()=>{cur=+r.dataset.id;renderRows();renderDetail();});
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
        <td class="r">${SEL[r.selection]||r.selection}</td><td class="r num">${sline(r.line)||'—'}</td><td class="r num">${num(r.odds)}</td></tr>`;}).join('');
  }
  if(!body) body='<tr><td colspan="4" class="age">χωρίς γραμμές</td></tr>';
  return `<div class="card"><div class="ch"><h4>Τρέχουσες γραμμές</h4><span class="sub">${new Set(rows.map(r=>r.book)).size} βιβλία</span></div>
    <table class="ladder"><thead><tr><th>Βιβλίο</th><th class="r">Επιλ.</th><th class="r">Γραμμή</th><th class="r">Τιμή</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function signalsCard(id){
  const ss=(signalsBy[id]||[]).slice().sort((a,b)=>(+a.pct)-(+b.pct));
  if(!ss.length) return '';
  const body=`<table class="ladder"><tbody>${ss.map(s=>{const b=BOOKS[s.book]||{name:s.book};
    return `<tr><td><span class="bk ${b.sharp?'sharp':''}"><span class="tag"></span><b>${b.name}</b></span></td>
      <td>${MKT[s.mtype]} ${SEL[s.selection]||''}${s.line!=null?' '+sline(s.line):''}</td>
      <td class="r num">${num(s.odds_from)}<span style="color:var(--drop)"> → </span>${num(s.odds_to)}</td>
      <td class="r"><span class="edge d">${(+s.pct).toFixed(1)}%</span></td></tr>`;}).join('')}</tbody></table>`;
  return `<div class="card" style="border-color:var(--drop)"><div class="ch"><h4 style="color:var(--drop)">⚡ Σήματα — απότομη πτώση</h4><span class="sub">${ss.length}</span></div><div class="body" style="padding:8px 6px">${body}</div></div>`;
}
function movesCard(id){
  const ms=(movesBy[id]||[]).slice(0,10);
  let body;
  if(!ms.length) body='<div class="age" style="padding:6px 2px">Καμία κίνηση ακόμα — μόλις αλλάξει γραμμή θα εμφανιστεί εδώ.</div>';
  else body=`<table class="ladder"><tbody>${ms.map(m=>{const drop=(+m.odds_to)<(+m.odds_from);
    return `<tr><td>${MKT[m.mtype]} ${SEL[m.selection]||''}</td>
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
   ${needSharp?`<div class="card"><div class="body" style="color:var(--muted);font-size:12.5px;line-height:1.55">Μόνο <b style="color:var(--you)">1xBet</b> σε αυτό το ματς — δεν ταιριάχτηκε ακόμα με sharp feed.</div></div>`:''}
   ${movesCard(e.id)}
   ${ladderCard(e.id)}`;
}

async function load(){
  try{
    const { data: ev } = await sb.from('events').select('id,home,away,league,start_ts,status,sport,last_move_ts')
      .order('last_move_ts',{ascending:false,nullsFirst:false}).order('start_ts',{ascending:true}).limit(80);
    events = ev||[];
    if(events.length){ const t=document.getElementById('src'); t.textContent='live'; t.classList.add('live'); }
    const ids = events.map(e=>e.id);
    latestBy={}; movesBy={}; signalsBy={};
    const { data: sg } = await sb.from('v_signals').select('*');
    (sg||[]).forEach(r=>{(signalsBy[r.event_id]=signalsBy[r.event_id]||[]).push(r);});
    if(ids.length){
      const { data: lat } = await sb.from('latest').select('*').in('event_id', ids);
      (lat||[]).forEach(r=>{(latestBy[r.event_id]=latestBy[r.event_id]||[]).push(r);});
      const { data: mv } = await sb.from('line_moves').select('*').in('event_id', ids).order('ts',{ascending:false}).limit(400);
      (mv||[]).forEach(r=>{(movesBy[r.event_id]=movesBy[r.event_id]||[]).push(r);});
      // header stats
      const now=Date.now(); const recent=(mv||[]).filter(m=>now-new Date(m.ts)<600000);
      document.getElementById('st-moves').textContent=recent.length;
      document.getElementById('st-steams').textContent=(sg||[]).length;
      document.getElementById('st-last').textContent=(mv&&mv[0])?timeago(mv[0].ts):'—';
    }
    renderRows(); renderDetail();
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
