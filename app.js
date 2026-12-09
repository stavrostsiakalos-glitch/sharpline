// SharpLine — frontend. Reads the `sharp` schema in Supabase (read-only, anon key).
// Until the poller writes live rows, the board shows demo data captured from a real board.
const SUPABASE_URL  = 'https://ezuuuypfwlsrywgrbfqf.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6dXV1eXBmd2xzcnl3Z3JiZnFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NTM2MTYsImV4cCI6MjEwODIyOTYxNn0.ZO37gBUPbQpemnN-OLKToVOtK47GC2XSVdWgkQoEd34';
const sb = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON, { db: { schema: 'sharp' } }) : null;

const books = {
  PINNACLE:{name:'Pinnacle',sharp:true}, SBOBET:{name:'SBOBET',sharp:true},
  BET365:{name:'Bet365'}, BTI:{name:'BTi'},
  '1XBET':{name:'1xBet',you:true}, '22BET':{name:'22Bet',you:true},
  STOIXIMAN:{name:'Stoiximan'}, NOVIBET:{name:'Novibet'}
};

const demo = [
 {id:1,dep:'futbol',kick:'σε 19′',live:false,home:'Sevilla (Γ)',away:'Granada (Γ)',lg:'Spain · Primera División Women',
  mover:'SBOBET',mkt:'Τοπ. HC',lf:'−0.5',lt:'−0.75',pf:'1.62',pt:'1.69',drop:-4.3,spark:[0,0,0,1,1,2,3,3],dir:'d',
  sel:'Τοπική HC · Sevilla −0.75',chartTitle:'Τοπ. handicap',chartSub:'τελευταία 90′',
  series:[{b:'PINNACLE',pts:[[-0.5,1.64],[-0.5,1.66],[-0.75,1.72],[-0.75,1.71]]},
          {b:'SBOBET',pts:[[-0.5,1.62],[-0.5,1.63],[-0.75,1.69],[-0.75,1.69]]},
          {b:'1XBET',pts:[[-0.5,1.60],[-0.5,1.61],[-0.5,1.63],[-0.75,1.70]]}],
  ladder:[{b:'PINNACLE',line:'−0.75',odds:1.71,age:'τώρα'},{b:'SBOBET',line:'−0.75',odds:1.69,age:'18δ'},
          {b:'1XBET',line:'−0.5',odds:1.63,age:'1′'},{b:'22BET',line:'−0.5',odds:1.63,age:'1′'},
          {b:'STOIXIMAN',line:'−0.5',odds:1.57,age:'3′'},{b:'NOVIBET',line:'−0.5',odds:1.55,age:'4′'}],
  note:'Όλα τα sharp ανέβασαν το τοπικό handicap −0.5 → −0.75. 1xbet & 22bet κρατάνε ακόμα −0.5 — η παλιά, πιο χαλαρή γραμμή, πριν προσαρμοστούν.'},
 {id:2,dep:'futbol',kick:'σε 4′',live:false,home:'HB Køge (Γ)',away:'Copenhagen (Γ)',lg:'Denmark · Elitedivisionen Women',
  mover:'PINNACLE',mkt:'Over',lf:'3.75',lt:'4.0',pf:'1.81',pt:'1.74',drop:-4.3,spark:[0,0,1,1,2,2,3,3],dir:'d',
  sel:'Over 3.75 γκολ',chartTitle:'Σύνολο γκολ',chartSub:'τελευταία 60′',
  series:[{b:'PINNACLE',pts:[[3.75,1.81],[3.75,1.80],[4.0,1.74],[4.0,1.735]]},
          {b:'SBOBET',pts:[[3.75,1.94],[3.75,1.94],[4.0,1.80],[4.0,1.80]]},
          {b:'1XBET',pts:[[3.75,1.83],[3.75,1.82],[3.75,1.80],[4.0,1.79]]}],
  ladder:[{b:'PINNACLE',line:'O 4.0',odds:1.735,age:'τώρα'},{b:'SBOBET',line:'O 4.0',odds:1.80,age:'22δ'},
          {b:'1XBET',line:'O 3.75',odds:1.79,age:'1′'},{b:'22BET',line:'O 3.75',odds:1.78,age:'1′'},
          {b:'STOIXIMAN',line:'O 3.75',odds:1.72,age:'2′'},{b:'NOVIBET',line:'O 3.5',odds:1.55,age:'5′'}],
  note:'Η Pinnacle ανέβασε το σύνολο 3.75 → 4 — σήμα για γκολ, επιβεβαιωμένο από sharp. Οι soft κρατάνε 3.75.'},
 {id:3,dep:'futbol',kick:'σε 24′',live:false,home:'SC Ell (Γ)',away:'Y. Boys Diekirch (Γ)',lg:'Luxembourg · Ligue 1 Women',
  mover:'BET365',mkt:'Τοπ. HC',lf:'−2.0',lt:'−2.75',pf:'1.90',pt:'1.79',drop:-5.8,spark:[0,1,1,2,3,4,4,5],dir:'d',
  sel:'Τοπική HC · SC Ell −2.75',chartTitle:'Τοπ. handicap',chartSub:'τελευταία 45′',
  series:[{b:'PINNACLE',pts:[[-2.0,1.92],[-2.25,1.86],[-2.5,1.82],[-2.75,1.79]]},
          {b:'1XBET',pts:[[-2.0,1.88],[-2.0,1.88],[-2.25,1.84],[-2.5,1.81]]}],
  ladder:[{b:'PINNACLE',line:'−2.75',odds:1.79,age:'τώρα'},{b:'SBOBET',line:'−2.5',odds:1.84,age:'40δ'},
          {b:'1XBET',line:'−2.5',odds:1.81,age:'2′'},{b:'22BET',line:'−2.5',odds:1.80,age:'2′'},
          {b:'STOIXIMAN',line:'−2.0',odds:1.70,age:'6′'},{b:'NOVIBET',line:'−2.0',odds:1.68,age:'7′'}],
  note:'Δυνατό steam προς το φαβορί: −2.0 → −2.75 μέσα σε λίγα λεπτά σε Pinnacle/Bet365.'},
 {id:4,dep:'basket',kick:'Q1 9′',live:true,home:'Indep. Oliva',away:'Argentino Junín',lg:'Argentina · La Liga (μπάσκετ)',
  mover:'BET365',mkt:'Τοπ. HC',lf:'−6.5',lt:'−5.0',pf:'1.83',pt:'1.89',drop:3.0,spark:[5,4,3,3,2,1,1,0],dir:'u',
  sel:'Τοπική HC · Oliva −5.0',chartTitle:'Τοπ. handicap · live',chartSub:'από το tip-off',
  series:[{b:'PINNACLE',pts:[[-6.5,1.83],[-5.5,1.87],[-5.0,1.89],[-5.0,1.89]]},
          {b:'BET365',pts:[[-6.5,1.82],[-4.5,1.83],[-3.5,1.83],[-3.5,1.83]]}],
  ladder:[{b:'PINNACLE',line:'−5.0',odds:1.89,age:'τώρα'},{b:'SBOBET',line:'−5.0',odds:1.89,age:'1′'},
          {b:'1XBET',line:'−5.5',odds:1.87,age:'1′'},{b:'22BET',line:'−5.5',odds:1.87,age:'1′'},
          {b:'STOIXIMAN',line:'−5.5',odds:1.83,age:'2′'},{b:'NOVIBET',line:'−4.5',odds:1.80,age:'3′'}],
  note:'Live: η γραμμή μαζεύεται −6.5 → −5.0 καθώς μπαίνει χρήμα στο αουτσάιντερ.'},
 {id:5,dep:'futbol',kick:'σε 2′',live:false,home:'FC Kehlen (Γ)',away:'Differdange (Γ)',lg:'Luxembourg · Ligue 1 Women',
  mover:'BTI',mkt:'Over',lf:'3.75',lt:'4.0',pf:'1.77',pt:'1.84',drop:-4.0,spark:[0,0,1,2,2,3,3,4],dir:'d',
  sel:'Over 3.75 γκολ',chartTitle:'Σύνολο γκολ',chartSub:'τελευταία 40′',
  series:[{b:'PINNACLE',pts:[[3.75,1.80],[3.75,1.80],[4.0,1.76],[4.0,1.75]]},
          {b:'1XBET',pts:[[3.75,1.82],[3.75,1.81],[3.75,1.80],[4.0,1.84]]}],
  ladder:[{b:'PINNACLE',line:'O 4.0',odds:1.75,age:'τώρα'},{b:'1XBET',line:'O 3.75',odds:1.80,age:'1′'},
          {b:'22BET',line:'O 3.75',odds:1.80,age:'1′'},{b:'STOIXIMAN',line:'O 3.5',odds:1.62,age:'4′'}],
  note:'Ξεκινά άμεσα — στενό παράθυρο.'}
];

let data = demo.slice();
let cur = 1, filter = 'all';

function sparkSVG(v,dir){const w=70,h=28,mx=Math.max(...v),mn=Math.min(...v),dx=w/(v.length-1);
  const p=v.map((x,i)=>[i*dx,h-3-((x-mn)/((mx-mn)||1))*(h-6)]);
  const d=p.map((q,i)=>(i?'L':'M')+q[0].toFixed(1)+' '+q[1].toFixed(1)).join(' ');
  const c=dir==='d'?'var(--down)':'var(--up)';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${p[p.length-1][0].toFixed(1)}" cy="${p[p.length-1][1].toFixed(1)}" r="2.3" fill="${c}"/></svg>`;}

function visible(){return data.filter(m=>filter==='all'?true:filter==='live'?m.live:m.dep===filter);}

function rows(){
  const list=visible();
  if(list.length && !list.find(m=>m.id===cur)) cur=list[0].id;
  document.getElementById('rows').innerHTML=list.map(m=>{
    const ms=books[m.mover]&&books[m.mover].sharp;
    return `<div class="row ${m.id===cur?'sel':''}" data-id="${m.id}">
      <div class="kick ${m.live?'livei':''}">${m.kick}</div>
      <div><div class="teams">${m.home} — ${m.away}</div><div class="lg">${m.lg}</div></div>
      <div class="mv"><span class="chip ${ms?'sharp':''}">${m.mover}</span><span class="mkt">${m.mkt}</span></div>
      <div class="shift mono"><span class="ln"><span class="a">${m.lf}</span><span class="arw">→</span>${m.lt}</span>
        <span class="a">${m.pf}</span><span class="arw">→</span>${m.pt}</div>
      <div class="pill ${m.drop<0?'d':'u'}">${m.drop>0?'+':''}${m.drop.toFixed(1)}%</div>
      <div>${sparkSVG(m.spark,m.dir)}</div></div>`;}).join('');
  document.querySelectorAll('.row').forEach(r=>r.onclick=()=>{cur=+r.dataset.id;rows();detail();});
}

function tape(m){
  const os=m.ladder.map(l=>l.odds),mn=Math.min(...os),mx=Math.max(...os),lo=mn-0.02,hi=mx+0.02;
  const X=o=>((o-lo)/(hi-lo))*100;
  const sharp=m.ladder.find(l=>books[l.b]&&books[l.b].sharp);
  const you=m.ladder.find(l=>books[l.b]&&books[l.b].you);
  let edge='';if(sharp&&you){const a=X(sharp.odds),b=X(you.odds);edge=`<div class="edge" style="left:${Math.min(a,b)}%;width:${Math.abs(b-a)}%"></div>`;}
  const ticks=m.ladder.map((l,i)=>{const b=books[l.b]||{};const cls=b.sharp?'sharp':b.you?'you':'';const top=i%2===0;
    return `<div class="tk ${cls}" style="left:${X(l.odds)}%"></div><div class="lab ${cls} ${top?'top':'bot'}" style="left:${X(l.odds)}%">${b.name||l.b}<br><span class="o">${l.odds.toFixed(2)}</span></div>`;}).join('');
  const gap=sharp&&you?(you.odds-sharp.odds):0;
  return `<div class="card"><div class="ch"><h4>Πού είναι η τιμή τώρα</h4><span class="sub">${m.sel}</span></div>
    <div class="body"><div class="tape"><div class="track"></div>${edge}${ticks}
      <div class="ax" style="left:0">${lo.toFixed(2)}</div><div class="ax" style="right:0">${hi.toFixed(2)}</div></div>
    ${sharp&&you?`<div class="edgenote">Διαφορά <b>${gap>0?'+':''}${gap.toFixed(2)}</b> μεταξύ ${books[you.b].name} και του sharp (${books[sharp.b].name}).</div>`:''}
    </div></div>`;
}

function chart(m){const W=460,H=180,pad={l:38,r:14,t:12,b:20};
  const cols={PINNACLE:'var(--gold)',SBOBET:'#6FA8DC',BET365:'#C58AF0','1XBET':'var(--you)'};
  const all=[].concat(...m.series.map(s=>s.pts.map(p=>p[1])));
  const mn=Math.min(...all)-0.02,mx=Math.max(...all)+0.02,n=m.series[0].pts.length;
  const X=i=>pad.l+(i/(n-1))*(W-pad.l-pad.r),Y=v=>pad.t+(1-(v-mn)/((mx-mn)||1))*(H-pad.t-pad.b);
  let g='';for(let k=0;k<=3;k++){const v=mn+(mx-mn)*k/3,y=Y(v);
    g+=`<line x1="${pad.l}" y1="${y}" x2="${W-pad.r}" y2="${y}" stroke="var(--line2)"/><text x="6" y="${y+3}" fill="var(--faint)" font-size="9" font-family="var(--mono)">${v.toFixed(2)}</text>`;}
  m.series.forEach(s=>{const c=cols[s.b]||'var(--muted)';
    const d=s.pts.map((p,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(p[1]).toFixed(1)).join(' ');
    g+=`<path d="${d}" fill="none" stroke="${c}" stroke-width="${s.b==='PINNACLE'?2.4:1.5}" stroke-linejoin="round"/><circle cx="${X(n-1).toFixed(1)}" cy="${Y(s.pts[n-1][1]).toFixed(1)}" r="2.6" fill="${c}"/>`;});
  const leg=m.series.map(s=>`<span class="mono" style="color:${cols[s.b]||'var(--muted)'};font-size:10.5px">● ${books[s.b]?books[s.b].name:s.b}</span>`).join(' ');
  return `<div class="card"><div class="ch"><h4>${m.chartTitle} · κίνηση</h4><span class="sub">${m.chartSub}</span></div>
    <div class="body"><div style="margin-bottom:8px">${leg}</div><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">${g}</svg></div></div>`;}

function detail(){const m=data.find(x=>x.id===cur);
  if(!m){document.getElementById('dpad').innerHTML='<div class="empty">Διάλεξε αγώνα από τη λίστα.</div>';return;}
  document.getElementById('dpad').innerHTML=`
   <div class="dhead"><div><div class="dteams">${m.home} — ${m.away}</div><div class="dlg">${m.lg}</div></div>
     <div class="dsc"><div class="s">${m.live?'0–0':'·'}</div><div class="c ${m.live?'':'pre'}">${m.live?m.kick:'ξεκινά '+m.kick}</div></div></div>
   ${tape(m)} ${chart(m)}
   <div class="card"><div class="ch"><h4>Όλα τα βιβλία</h4><span class="sub">sharp → soft</span></div>
    <table class="ladder"><thead><tr><th>Βιβλίο</th><th class="r">Γραμμή</th><th class="r">Τιμή</th><th class="r">Ηλικία</th></tr></thead>
    <tbody>${m.ladder.map(l=>{const b=books[l.b]||{};const cls=b.sharp?'sharp':b.you?'you':'';
      return `<tr><td><span class="bk ${cls}"><span class="tag"></span><b>${b.name||l.b}</b>${b.sharp?'<s>sharp</s>':b.you?'<s>εσύ</s>':''}</span></td>
       <td class="r num">${l.line}</td><td class="r num">${l.odds.toFixed(2)}</td><td class="r age">${l.age}</td></tr>`;}).join('')}</tbody></table></div>
   <div class="note">${m.note}</div>`;}

// tabs
document.getElementById('tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
  filter=b.dataset.f;document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on',x===b));rows();detail();});

// header stats (demo values until the poller fills the DB)
document.getElementById('st-moves').textContent='14';
document.getElementById('st-steams').textContent='4';
document.getElementById('st-last').textContent='8δ';

// clock
setInterval(()=>{document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);},1000);
document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);

rows();detail();

// Live-data health check: when the poller starts writing rows, flip the badge to "live".
// Full live rendering from events/ticks/line_moves is wired once the poller is in place.
async function health(){
  if(!sb) return;
  try{
    const {count,error}=await sb.from('events').select('id',{count:'exact',head:true});
    if(!error && count>0){const t=document.getElementById('src');t.textContent='live';t.classList.add('live');}
  }catch(e){/* stays demo */}
}
health();
