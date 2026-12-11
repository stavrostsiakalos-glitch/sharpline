// SharpLine — live frontend. Reads the `sharp` schema in Supabase (read-only, anon key).
const SUPABASE_URL  = 'https://ezuuuypfwlsrywgrbfqf.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6dXV1eXBmd2xzcnl3Z3JiZnFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NTM2MTYsImV4cCI6MjEwODIyOTYxNn0.ZO37gBUPbQpemnN-OLKToVOtK47GC2XSVdWgkQoEd34';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON, { db: { schema: 'sharp' } });

const BOOKS = { PINNACLE:{name:'Pinnacle',sharp:true}, SBOBET:{name:'SBOBET',sharp:true},
  CROWN:{name:'Crown',sharp:true}, M8BET:{name:'M8bet',sharp:true}, NOVA88:{name:'Nova88',sharp:true},
  HKJC:{name:'HKJC',sharp:true}, MACAU:{name:'Macau',sharp:true},
  '1XBET':{name:'1xBet',you:true}, '22BET':{name:'22Bet',you:true}, STOIXIMAN:{name:'Stoiximan'}, NOVIBET:{name:'Novibet'} };
const MKT = {'1X2':'Τελικό αποτέλεσμα', HDP:'Χάντικαπ', TOT:'Σύνολο', COR:'Κόρνερ', CRD:'Κάρτες'};
const PERIOD = {FT:'Αγώνας', '1H':'1ο ημίχρονο', '2H':'2ο ημίχρονο', H1:'1ο ημίχρονο', H2:'2ο ημίχρονο'};
const footballSports=new Set(['futbol','football','soccer']);
const playerSports=new Set(['tennis','tenis','table_tennis','badminton','squash','snooker','darts','boxing','mma']);
function marketLabel(mtype,sport) {
  if(mtype==='HDP' && footballSports.has(sport)) return 'Ασιατικό χάντικαπ';
  if(mtype==='TOT' && footballSports.has(sport)) return 'Σύνολο γκολ';
  if(mtype==='TOT' && ['basket','basketball'].includes(sport)) return 'Σύνολο πόντων';
  if(mtype==='1X2' && playerSports.has(sport)) return 'Νικητής αγώνα';
  return MKT[mtype] || mtype;
}
function selectionLabel(sel,fixture={}) {
  if(sel==='DRAW') return 'Ισοπαλία';
  if(sel==='OVER') return 'Over';
  if(sel==='UNDER') return 'Under';
  if(sel!=='HOME' && sel!=='AWAY') return sel;
  const home=sel==='HOME';
  if(playerSports.has(fixture.sport)) return (home?fixture.home:fixture.away) || (home?'Παίκτης 1':'Παίκτης 2');
  if(fixture.sport==='esports') return (home?fixture.home:fixture.away) || (home?'Ομάδα 1':'Ομάδα 2');
  return home?'Γηπεδούχος':'Φιλοξενούμενη';
}
function marketText(row,fixture={}) {
  const numericLine=row.line!=null && !row.lineChanged ? Number(row.line) : null;
  const line=numericLine==null?'':row.mtype==='HDP'?sline(numericLine):String(numericLine);
  const pick=[selectionLabel(row.selection,fixture),line].filter(Boolean).join(' ');
  return [PERIOD[row.period]||row.period, marketLabel(row.mtype,fixture.sport),pick].filter(Boolean).join(' · ');
}

const phases=['pre','live','signals','all'], movementModes=['drops','patterns','lines','any'];
function loadBoardPrefs() {
  try {
    const saved=JSON.parse(localStorage.getItem('sl-board')||'{}');
    if(saved && typeof saved==='object' && !Array.isArray(saved)) return saved;
  } catch {}
  return {};
}
const boardPrefs=loadBoardPrefs();
if(!boardPrefs.tabs || typeof boardPrefs.tabs!=='object' || Array.isArray(boardPrefs.tabs)) boardPrefs.tabs={};
let filter=phases.includes(boardPrefs.phase)?boardPrefs.phase:'pre';
let searchText=typeof boardPrefs.search==='string'?boardPrefs.search:'';
let sportFilter=typeof boardPrefs.sport==='string'?boardPrefs.sport:'';
let favoritesOnly=boardPrefs.favoritesOnly===true, confirmedOnly=boardPrefs.confirmedOnly===true;
let imminent=boardPrefs.imminent!==false, moveMode, includeQuiet;
function restoreTabOptions(){
  const tab=boardPrefs.tabs[filter];
  moveMode=movementModes.includes(tab?.mode)?tab.mode:(filter==='signals'||filter==='all'?'any':'drops');
  includeQuiet=typeof tab?.quiet==='boolean'?tab.quiet:filter==='all';
}
restoreTabOptions();
function saveBoardPrefs(){
  Object.assign(boardPrefs,{phase:filter,search:searchText,sport:sportFilter,favoritesOnly,confirmedOnly,imminent});
  boardPrefs.tabs[filter]={mode:moveMode,quiet:includeQuiet};
  try{localStorage.setItem('sl-board',JSON.stringify(boardPrefs));}catch{}
}

let events=[], movesBy={}, signalsBy={}, pairedEvents=new Map(), cur=null;
const hashMatch=()=>{const hit=location.hash.match(/^#match\/(\d+)$/); return hit ? Number(hit[1]) : null;};
let linkedMatch=hashMatch(), transientMatch=null, loading=false;
function closeMatch(){
  linkedMatch=null; transientMatch=null;
  document.body.classList.remove('match-open');
  if(hashMatch()!=null){
    const state={...history.state}; delete state.slBoardMatch;
    history.replaceState(state,'',location.pathname+location.search);
  }
}
function applyBoardPrefs(){
  saveBoardPrefs();
  if(transientMatch!=null)closeMatch();
  syncBoardControls();renderRows();renderDetail();
}
let soundOn=false, audioCtx=null, seenPatterns=new Set(), firstLoad=true;
const alertCache=new Map();

// Shared alert filters are saved on this device.
const BOOK_UNIVERSE=['PINNACLE','CROWN','PANDA','SABA','FB','M8BET','SBOBET','IMSPORTS','TSPORTS','BTI','CMD368','WBET','UG','FONBET','BET365','1XBET','22BET','NOVA88','HKJC','MACAU','STOIXIMAN','NOVIBET'];
const BOOKLABEL={M8BET:'M88',IMSPORTS:'IM Sports',TSPORTS:'T-Sports',WBET:'Wbet',FONBET:'Fonbet',BET365:'Bet365','1XBET':'1xBet','22BET':'22Bet',PANDA:'Panda',SABA:'SABA',FB:'FB',BTI:'BTI',CMD368:'CMD368',UG:'UG'};
const bookName=b=>(BOOKS[b]&&BOOKS[b].name)||BOOKLABEL[b]||b;
const FDEF={books:null, markets:['HDP','TOT','1X2','COR','CRD'], lineTypes:['Q','H','W'], oddsMin:1, oddsMax:0, minDrop:3, lineMin:0, lineMax:0, hoursMin:0, hoursMax:72, minLimit:0, basketLineMax:0};
function loadF(){ try{ return Object.assign({},FDEF,JSON.parse(localStorage.getItem('sl-filters'))||{}); }catch(_){ return {...FDEF}; } }
let F=loadF(); const saveF=()=>localStorage.setItem('sl-filters',JSON.stringify(F));
const bookOn=b=> !F.books || F.books.includes(b);
function lineKind(x){ const f=Math.abs(+x)%1; if(f<0.12||f>0.88) return 'W'; if(f>0.38&&f<0.62) return 'H'; return 'Q'; }
function normSig(r){ return {book:r.book,mtype:r.mtype,selection:r.selection,
  line:(r.line!=null?r.line:(r.line_to!=null?r.line_to:r.line_from)),odds_from:r.odds_from,pct:r.pct, lineChanged:r.line_from!=null && r.line_to!=null && +r.line_from!==+r.line_to}; }
function passSig(o,sport){
  if(!bookOn(o.book)) return false;
  if(!F.markets.includes(o.mtype)) return false;
  const of=+o.odds_from; if(!o.lineChanged && of && (of<F.oddsMin-1e-9 || (F.oddsMax>0 && of>F.oddsMax+1e-9))) return false;
  if(!o.lineChanged && (+o.pct >= 0 || -(+o.pct || 0) < F.minDrop-1e-9)) return false;
  if(o.mtype==='HDP' && o.line!=null){ const al=Math.abs(+o.line);
    if(!F.lineTypes.includes(lineKind(o.line))) return false;
    if(sport==='basket' || sport==='basketball'){
      if(F.basketLineMax>0 && al>F.basketLineMax) return false;
    }else if(['futbol','football','soccer'].includes(sport) && (al<F.lineMin-1e-9 || (F.lineMax>0 && al>F.lineMax+1e-9))) return false; }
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

let eventById=new Map(), boardMatches=[], canonicalIds=new Map();
function indexMatches() {
  eventById=new Map(events.map(e=>[e.id,e]));
  canonicalIds=new Map();
  for(const event of events){
    const peer=eventById.get(pairedEvents.get(event.id));
    if(!peer || peer.sport!==event.sport) continue;
    const asian=event.ext_key?.startsWith('is:')?event:peer.ext_key?.startsWith('is:')?peer:null;
    const preferred=activeLive(peer)!==activeLive(event)?(activeLive(peer)?peer:event):asian;
    const id=preferred?.id ?? Math.min(peer.id,event.id);
    canonicalIds.set(event.id,id);
  }
  boardMatches=events.filter(e=>(canonicalIds.get(e.id)??e.id)===e.id);
  if(cur!=null) cur=canonicalIds.get(cur)??cur;
  if(transientMatch!=null)transientMatch=canonicalIds.get(transientMatch)??transientMatch;
}
function sourcesFor(e){
  const peer=eventById.get(pairedEvents.get(e.id));
  return peer && canonicalIds.get(peer.id)===e.id && peer.id!==e.id?[e,peer]:[e];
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
function moveStage(e,ts,stage) {
  if(stage==='pre' || stage==='live') return stage;
  if(beforeKickoff(e,ts)) return 'pre';
  if(!e.start_ts && e.status==='pre') return 'pre';
  if(e.start_ts && e.status==='live' && Date.parse(ts)>=Date.parse(e.start_ts)) return 'live';
  return 'unknown';
}
const sportNames={futbol:'Ποδόσφαιρο',football:'Ποδόσφαιρο',soccer:'Ποδόσφαιρο',basket:'Μπάσκετ',basketball:'Μπάσκετ',tennis:'Τένις',hockey:'Χόκεϊ',ice_hockey:'Χόκεϊ επί πάγου',volleyball:'Βόλεϊ',handball:'Χάντμπολ',baseball:'Μπέιζμπολ',rugby:'Ράγκμπι',cricket:'Κρίκετ',table_tennis:'Πινγκ πονγκ',esports:'Esports'};
const sportEmoji={futbol:'⚽',football:'⚽',soccer:'⚽',basket:'🏀',basketball:'🏀',tennis:'🎾',hockey:'🏒',ice_hockey:'🏒',volleyball:'🏐',handball:'🤾',baseball:'⚾',rugby:'🏉',cricket:'🏏',table_tennis:'🏓',esports:'🎮'};
const sportIcon=sport=>`<span aria-hidden="true" class="sport-icon">${sportEmoji[sport]||'🏅'}</span>`;
const leagueKey=e=>JSON.stringify([e.sport,e.league||'']);
let favorites; try{favorites=new Set(JSON.parse(localStorage.getItem('sl-leagues')||'[]'));}catch{favorites=new Set();}
const unusual=a=>a.patterns.some(p=>['large-drop','multi-book','reversal'].includes(p));
function boardAlerts(e) {
  return buildAlerts(e).filter(a=>{
    if((filter==='pre' || filter==='live') && a.stage!==filter) return false;
    if(confirmedOnly && a.books.length<2) return false;
    if(moveMode==='patterns') return unusual(a);
    if(moveMode==='lines') return a.lineChanged;
    if(moveMode==='drops') return !a.lineChanged && a.type!=='reversal' && a.ot<a.of;
    return true;
  });
}
function withinSelection(e) {
  if(sportFilter && e.sport!==sportFilter) return false;
  if(favoritesOnly && !favorites.has(leagueKey(e))) return false;
  const q=searchText.trim().toLocaleLowerCase('el');
  return !q || [e.home,e.away,e.league].join(' ').toLocaleLowerCase('el').includes(q);
}
function upcomingMatch(e) {
  if(e.status!=='pre') return false;
  if(!e.start_ts) return !imminent;
  const hours=(Date.parse(e.start_ts)-Date.now())/3600000;
  return hours>0 && hours>=F.hoursMin && hours<=Math.min(F.hoursMax,imminent?1:Infinity);
}
function historicalPre(e) {
  return e.status==='live' || (e.start_ts && Date.parse(e.start_ts)<=Date.now());
}
function visible() {
  return boardMatches.filter(e=>{
    if(!withinSelection(e)) return false;
    const alerts=boardAlerts(e);
    const showQuiet=includeQuiet && !confirmedOnly && filter!=='signals';
    if(filter==='pre'){
      if(historicalPre(e)) return !imminent && alerts.length>0;
      return upcomingMatch(e) && (showQuiet || alerts.length>0);
    }
    if(filter==='live') return activeLive(e) && (showQuiet || alerts.length>0);
    return showQuiet || alerts.length>0;
  });
}
function beep(){ try{ if(!audioCtx) return; const o=audioCtx.createOscillator(),gn=audioCtx.createGain();
  o.connect(gn); gn.connect(audioCtx.destination); o.type='sine'; o.frequency.value=880;
  const t=audioCtx.currentTime; gn.gain.setValueAtTime(0.0001,t); gn.gain.exponentialRampToValueAtTime(0.22,t+0.02);
  gn.gain.exponentialRampToValueAtTime(0.0001,t+0.35); o.start(t); o.stop(t+0.36); }catch(_){} }
function pingNew(list,notify){
  const keys=new Set();
  for(const e of list)for(const a of boardAlerts(e)){
    const age=Date.now()-Date.parse(a.ts);
    if(unusual(a) && age>=-5000 && age<180000 && !(filter==='pre' && historicalPre(e)))keys.add(a.id);
  }
  if(notify && !firstLoad && soundOn && [...keys].some(key=>!seenPatterns.has(key)))beep();
  seenPatterns=keys;
  if(notify)firstLoad=false;
}

const BOOKCOLOR={PINNACLE:'#E9BC63',SBOBET:'#4A90D9',CROWN:'#C94FA0',M8BET:'#E0732F',NOVA88:'#3FA66A',HKJC:'#9B6FE0',MACAU:'#D14B4B','1XBET':'#2E74C6','22BET':'#2E74C6',BET365:'#7B4FB0',PANDA:'#E24AA0',FB:'#E0732F',BTI:'#6B7280',TSPORTS:'#2E74C6',SABA:'#2AA198',UG:'#B58900',WBET:'#859900',STOIXIMAN:'#1F9D64',NOVIBET:'#C0392B'};
const bookColor=b=>BOOKCOLOR[b]||'#8A98A6';
const hhmm=ts=>ts?new Date(ts).toTimeString().slice(0,5):'';

function observedAlerts(e){
  const rows=sourcesFor(e).flatMap(source=>(movesBy[source.id]||[]).map(m=>{
    const lf=selectionLine(m.book,m.mtype,m.selection,m.line_from,source.ext_key);
    const lt=selectionLine(m.book,m.mtype,m.selection,m.line_to,source.ext_key);
    return {eventId:e.id,sourceId:source.id,book:m.book,period:m.period,mtype:m.mtype,selection:m.selection,line:lt,
      lf,lt,of:m.odds_from,ot:m.odds_to,ts:m.source_at || m.ts,collectedAt:m.ts,sourceAt:m.source_at,baselineStage:m.baseline_stage,baselineAt:m.baseline_at,stage:moveStage(source,m.source_at || m.ts,m.stage),
      score_home:m.score_home,score_away:m.score_away,score_as_of:m.score_as_of};
  }));
  return groupPriceMoves(rows,3,{acceptMove:r=>passSig({book:r.book,mtype:r.mtype,line:r.lt,
    odds_from:r.of,pct:r.pct,lineChanged:r.lf!==r.lt},e.sport)});
}
function buildAlerts(e){
  if(alertCache.has(e.id)) return alertCache.get(e.id);
  const observed=observedAlerts(e);
  const identity=(book,period,mtype,selection,line,ts,of,ot)=>JSON.stringify([book,period,mtype,selection,line,Date.parse(ts),Number(of),Number(ot)]);
  const seen=new Set(observed.flatMap(a=>a.evidence.map(r=>identity(r.book,r.period,r.mtype,r.selection,r.lt,r.collectedAt||r.ts,r.of,r.ot))));
  const history=[];
  for(const source of sourcesFor(e)) for(const s of signalsBy[source.id]||[]){
    if(!passSig(normSig(s),source.sport)) continue;
    const line=selectionLine(s.book,s.mtype,s.selection,s.line,source.ext_key), of=Number(s.odds_from), ot=Number(s.odds_to);
    if(!(ot>1 && ot<of) || (s.mtype!=='1X2' && line==null)) continue;
    const id=identity(s.book,s.period,s.mtype,s.selection,line,s.ts_now,of,ot);
    if(seen.has(id)) continue;
    seen.add(id);
    const pct=100*(ot-of)/of;
    history.push({id:JSON.stringify([e.id,id]),type:'logged',sourceId:source.id,book:s.book,books:[s.book],period:s.period,mtype:s.mtype,selection:s.selection,
      line,of,ot,pct,ts:s.ts_now,baselineAt:s.baseline_at,baselineKind:s.baseline_kind,stage:moveStage(source,s.ts_now,s.stage),lineChanged:false,patterns:pct<=-15?['large-drop']:[],evidence:[]});
  }
  const combined=observed.concat(history).sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
  alertCache.set(e.id,combined);
  return combined;
}
function movementName(a) {
  if(a.lineChanged) return 'Αλλαγή γραμμής';
  if(a.type==='reversal') return 'Ανάκαμψη απόδοσης';
  if(a.baselineKind==='opening') return 'Πτώση από το άνοιγμα';
  if(a.baselineKind==='window') return 'Πτώση εντός 3 λεπτών';
  return 'Πτώση απόδοσης';
}
function miniTrend(a){
  const source=eventById.get(a.sourceId);
  if(!source || a.type==='logged' || a.lineChanged || !['pre','live'].includes(a.stage)) return '';
  const stream=(movesBy[source.id]||[]).filter(r=>r.book===a.book && r.period===a.period && r.mtype===a.mtype && r.selection===a.selection &&
    Date.parse(r.source_at||r.ts)<=Date.parse(a.ts)).sort((r,s)=>Date.parse(s.source_at||s.ts)-Date.parse(r.source_at||r.ts));
  if(!stream.length || Date.parse(stream[0].source_at||stream[0].ts)!==Date.parse(a.ts))return '';
  const points=[];
  let expected=a.ot;
  for(let i=0;i<stream.length && points.length<8;i++){
    const r=stream[i], ts=Date.parse(r.source_at||r.ts), ot=Number(r.odds_to);
    if(moveStage(source,r.source_at||r.ts,r.stage)!==a.stage || (r.baseline_stage && r.baseline_stage!==a.stage) ||
      selectionLine(r.book,r.mtype,r.selection,r.line_to,source.ext_key)!==a.line ||
      selectionLine(r.book,r.mtype,r.selection,r.line_from,source.ext_key)!==a.line || ot!==expected || ot<=1 ||
      (points.length && ts>=points[points.length-1][0])) break;
    points.push([ts,ot]);expected=Number(r.odds_from);
    const baseline=Date.parse(r.baseline_at), prior=stream[i+1];
    if(Number.isFinite(baseline) && baseline<ts && expected>1 && (!prior || Date.parse(prior.source_at||prior.ts)<baseline)){
      points.push([baseline,expected]);
    }
  }
  if(points.length<3)return '';
  points.reverse();
  const prices=points.map(p=>p[1]), low=Math.min(...prices), high=Math.max(...prices);
  if(!(high>low)) return '';
  const first=points[0][0], span=points[points.length-1][0]-first;
  const path=points.map(([t,v])=>(2+66*(t-first)/span).toFixed(1)+','+(22-20*(v-low)/(high-low)).toFixed(1)).join(' ');
  return `<svg class="price-trend" role="img" aria-label="Πρόσφατες αποδόσεις στη ${escapeText(bookName(a.book))} · ${prices.map(num).join(' → ')}" viewBox="0 0 70 24" width="70" height="24"><polyline points="${path}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function alertLine(a,compact=false,fixture){
  const isLine=a.lineChanged, isReversal=a.type==='reversal';
  const desc=movementName(a), market=escapeText(marketText(a,fixture));
  const primary=isLine?`${sline(a.lf)} → <b>${sline(a.lt)}</b>`:isReversal?`${num(a.reversal.from)} → ${num(a.reversal.low)} → <b>${num(a.reversal.to)}</b>`:`${num(a.of)} → <b>${num(a.ot)}</b> <span class="apct d">${a.pct.toFixed(1)}%</span>`;
  const tags=[];
  if(a.patterns.includes('large-drop')) tags.push(a.largestDrop && a.largestDrop.book!==a.book ? 'Πτώση ≥15% · '+bookName(a.largestDrop.book) : 'Πτώση ≥15%');
  if(a.patterns.includes('multi-book')) tags.push(a.books.length+' στοιχηματικές σε 3′');
  if(isReversal) tags.push('Ανάκτηση '+Math.round(a.reversal.recoveredPct)+'% της πτώσης');
  const stage={pre:'Pre-match',live:'Live'}[a.stage]||'Άγνωστη φάση';
  const score=a.stage==='live' && a.score_as_of && a.score_home!=null && a.score_away!=null
    ? ` · Σκορ ${escapeText(a.score_home)}–${escapeText(a.score_away)} στις ${clockTime(a.score_as_of)}`:'';
  const book=escapeText(bookName(a.book));
  const baselineKind={opening:'Απόδοση ανοίγματος',window:'Απόδοση αναφοράς στο τρίλεπτο'}[a.baselineKind] || 'Προηγούμενη απόδοση';
  const baseTime=a.baselineAt?new Date(a.baselineAt):null;
  const baseline=baseTime && Number.isFinite(baseTime.getTime()) ? `<div class="book-evidence">${baselineKind} · ${baseTime.toLocaleString('el-GR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})}</div>`:'';
  const evidence=a.books.length>1 ? a.evidence.filter((r,i,rows)=>rows.findIndex(o=>o.book===r.book)===i).map(r=>`${escapeText(bookName(r.book))} · ${clockTime(r.ts)} · ${r.lf!==r.lt?sline(r.lf)+' → '+sline(r.lt):num(r.of)+' → '+num(r.ot)}`).join('<br>'):'';
  return `<div class="alert"><div class="atime mono"><time datetime="${escapeText(a.ts)}">${clockTime(a.ts)}</time><span class="alert-age">πριν <span data-age="${escapeText(a.ts)}">${timeago(a.ts)}</span></span></div><div class="abody">
    <div class="alert-title"><span class="atype">${desc}</span><span class="amove mono">${primary}</span>${compact?miniTrend(a):''}</div>
    <div class="amkt">${market}</div><div class="abooks"><i class="dot2" style="background:${bookColor(a.book)}"></i>${compact?a.books.map(b=>escapeText(bookName(b))).join(' · '):book} · ${stage}${score}</div>
    ${tags.length?'<div class="pattern-tags">'+tags.map(t=>'<span>'+escapeText(t)+'</span>').join('')+'</div>':''}
    ${!compact && evidence?'<div class="book-evidence">'+evidence+'</div>':''}${compact?'':baseline}</div></div>`;
}

const modeNames={drops:'πτώσεις αποδόσεων',patterns:'ασυνήθιστες κινήσεις',lines:'αλλαγές γραμμής',any:'κινήσεις'};
function monitorNotice(count) {
  const subject=filter==='live'?'live':'επερχόμενοι';
  const info=count===1?`1 ${filter==='live'?'live':'επερχόμενος'} αγώνας στα φίλτρα σου`:`${count} ${subject} αγώνες στα φίλτρα σου`;
  return `<div class="empty"><strong>Δεν βρέθηκαν ${modeNames[moveMode]} με αυτά τα φίλτρα.</strong><p>${info}.</p>
    ${count && (!includeQuiet || confirmedOnly)?'<button type="button" class="fbtn show-quiet">Δες τους αγώνες</button>':''}</div>`;
}
function attachQuietAction(el){
  const button=el.querySelector('.show-quiet');
  if(button) button.onclick=()=>{
    includeQuiet=true;confirmedOnly=false;
    applyBoardPrefs();
  };
}
function renderRows(notify=false){
  const focusedCard=document.activeElement?.closest?.('#rows .mcard')?.dataset.id;
  const historical=e=>filter==='pre' && historicalPre(e);
  const list=visible().map(e=>({e,ts:Date.parse(boardAlerts(e)[0]?.ts)||0})).sort((a,b)=>
    Number(!!historical(a.e))-Number(!!historical(b.e)) || Number(!!b.ts)-Number(!!a.ts) || Number(favorites.has(leagueKey(b.e)))-Number(favorites.has(leagueKey(a.e))) || b.ts-a.ts || Date.parse(a.e.start_ts)-Date.parse(b.e.start_ts)).map(x=>x.e);
  pingNew(list,notify);
  document.getElementById('board-count').textContent=list.length+(list.length===1?' αγώνας':' αγώνες');
  const el=document.getElementById('rows');
  const scoped=filter==='pre' || filter==='live';
  const monitored=scoped?boardMatches.filter(e=>withinSelection(e) && (filter==='pre'?upcomingMatch(e):activeLive(e))).length:0;
  const showTransient=transientMatch!=null && eventById.has(transientMatch);
  if(!showTransient && !list.some(e=>e.id===cur)){
    if(cur!=null && linkedMatch==null && hashMatch()!=null)closeMatch();
    cur=list[0]?.id??null;
  }
  if(showTransient)cur=transientMatch;
  if(!list.length){
    if(!showTransient)document.body.classList.remove('match-open');
    el.innerHTML=scoped?monitorNotice(monitored):'<div class="empty"><strong>Δεν βρέθηκαν αγώνες με αυτά τα φίλτρα.</strong></div>';
    attachQuietAction(el);
    return;
  }
  const notice=filter==='pre' && list.every(historical)?monitorNotice(monitored):'';
  let lastSection=null;
  el.innerHTML=notice+list.map(e=>{
    const alerts=boardAlerts(e);
    const nbooks=new Set(alerts.flatMap(a=>a.books)).size;
    const shown=alerts.slice(0,1), more=alerts.length-shown.length;
    const section=historical(e)?'Πριν από την έναρξη · αγώνες που ξεκίνησαν':'Επερχόμενοι αγώνες';
    const title=filter==='pre' && section!==lastSection?`<h3 class="board-section">${section}</h3>`:''; lastSection=section;
    const status=activeLive(e)?`<span class="st live2">● LIVE <b data-score-id="${e.id}">${escapeText(scoreLabel(e))}</b></span>`:`<span class="st pre2">${phaseLabel(e)}</span>`;
    return `${title}<div tabindex="0" role="button" class="mcard ${e.id===cur?'sel':''}" data-id="${e.id}" data-sport="${escapeText(e.sport)}">
      <div class="mhead">
        <div class="mtop">${status}<span class="mcount">${alerts.length?alerts.length+(alerts.length===1?' κίνηση':' κινήσεις'):'Σε παρακολούθηση'}</span></div>
        <div class="mteams">${sportIcon(e.sport)}${escapeText(e.home)} — ${escapeText(e.away)}</div>
        <div class="mmeta"><span class="sr-only">${escapeText(sportNames[e.sport]||e.sport)} · </span>${escapeText(e.league)} ${nbooks?' · '+nbooks+(nbooks===1?' στοιχηματική':' στοιχηματικές'):''}</div>
      </div>
      <div class="alist">${shown.map(a=>alertLine(a,true,e)).join('')}${more>0?`<div class="amore">+${more} ακόμα</div>`:''}</div>
    </div>`;
  }).join('');
  attachQuietAction(el);
  for(const card of el.querySelectorAll('.mcard')) {
    card.onclick=()=>{
      cur=Number(card.dataset.id);linkedMatch=null;transientMatch=null;history.replaceState({...history.state,slBoardMatch:cur},'','#match/'+cur); document.body.classList.add('match-open');
      renderRows(); renderDetail();
    };
    card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault(); card.click();}};
    if(card.dataset.id===focusedCard && !document.body.classList.contains('match-open'))card.focus({preventScroll:true});
  }
}

function compareCard(rows,fixture){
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
    const label=escapeText(A[4]+' · '+marketText({period:A[3],mtype:mt,selection:sel,line:ln===''?null:ln},fixture));
    const tds=cells.map(c=>{ if(!c) return '<td class="r num faint">—</td>';
      const o=+c.odds; return `<td title="Τελευταία αλλαγή ${clockTime(c.ts)}" class="r num${freshQuote(c)?'':' faint'}">${o.toFixed(2)}</td>`;}).join('');
    return `<tr><td class="mkcol">${label}</td>${tds}</tr>`;}).join('');
  return `<details class="card comparison"><summary>Πίνακας ανά στοιχηματική (${bookset.length})</summary>
    <div class="cmpwrap"><table class="cmp"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></details>`;
}

function timeago(ts){ const seconds=Math.max(0,Math.floor((Date.now()-new Date(ts))/1000)); if(seconds<60)return seconds+'″'; if(seconds<3600)return Math.floor(seconds/60)+'′'; return Math.floor(seconds/3600)+' ωρ.'; }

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

function leadMove(a,fixture){
  if(!a)return '';
  const reversal=a.type==='reversal';
  const from=a.lineChanged?sline(a.lf):num(reversal?a.reversal.from:a.of), to=a.lineChanged?sline(a.lt):num(a.ot);
  const bookRows=a.books.length>1 ? a.evidence.filter((r,i,rows)=>rows.findIndex(o=>o.book===r.book)===i).slice(0,3) : [];
  const trail=bookRows.length ? `<div class="lead-books">${bookRows.map(r=>
    `<div class="lead-book"><span>${escapeText(bookName(r.book))}</span><b>${r.lineChanged?sline(r.lf)+' → '+sline(r.lt):num(r.of)+' → '+num(r.ot)}</b></div>`).join('')}</div>` : miniTrend(a);
  const step=reversal?`<span class="lead-low">${num(a.reversal.low)}</span><span class="lead-arrow" aria-hidden="true">→</span>`:'';
  const change=a.lineChanged?'':reversal?'Ανάκτηση '+Math.round(a.reversal.recoveredPct)+'%':a.pct.toFixed(1)+'%';
  return `<div class="lead-label">${movementName(a)}</div><div class="lead-market">${escapeText(marketText(a,fixture))}</div>
    <div class="lead-numbers"><span class="lead-from">${from}</span><span class="lead-arrow" aria-hidden="true">→</span>${step}<strong class="lead-to">${to}</strong>
    ${change?`<span class="lead-change">${change}</span>`:''}</div>
    <div class="lead-meta"><span class="lead-source">${escapeText(bookName(a.book))}${a.books.length>1?' · '+a.books.length+' στοιχηματικές':''}</span>
    <span class="lead-age"><time datetime="${escapeText(a.ts)}">${clockTime(a.ts)}</time> · πριν <span data-age="${escapeText(a.ts)}">${timeago(a.ts)}</span></span></div>
    ${bookRows.length?trail:trail?'<div class="lead-trend">'+trail+'</div>':''}<div id="lead-latest" hidden></div>`;
}
function detailAlerts(e){return transientMatch===e.id?buildAlerts(e):boardAlerts(e);}
function renderLeadQuote(e,alert=detailAlerts(e)[0]){
  const target=document.getElementById('lead-latest');
  if(!target)return;
  const phase={pre:'Pre-match',live:'Live'}[alert?.stage];
  const quote=desk.id===e.id && phase && !alert.lineChanged && alert.type!=='reversal' && desk.rows.find(r=>
    r.event_id===alert.sourceId && r.book===alert.book && r.phase===phase && r.period===alert.period && r.mtype===alert.mtype &&
    r.selection===alert.selection && r.line===alert.line && Number.isFinite(Number(r.odds)) && Number(r.odds)>1 &&
    Date.parse(r.source_at || r.seen_at)>=Date.parse(alert.ts) && Date.parse(r.source_at || r.seen_at)<=Date.now()+5000);
  target.hidden=!quote;
  if(!quote){target.textContent='';return;}
  const ts=quote.source_at || quote.seen_at, stale=Date.now()-Date.parse(ts)>(BOOKS[quote.book]?.you?90000:180000);
  const label=stale?'Παλιά ένδειξη':Number(quote.odds)===alert.ot?'Ίδια απόδοση':'Νέα απόδοση';
  target.textContent=label+' · '+num(quote.odds)+' · '+bookName(quote.book)+' · '+clockTime(ts);
}
function renderDetail(refresh=false){
  const e=events.find(x=>x.id===cur);
  const pad=document.getElementById('dpad');
  if(!e){ pad.innerHTML=''; pad.removeAttribute('data-event'); return; }
  if(pad.dataset.event!==String(e.id) || !pad.querySelector('#market-desk')){
    pad.innerHTML=`<button id="back-board" class="fbtn">← Αγώνες</button>
       <div class="dhead"><div><div class="dlg">${escapeText(sportNames[e.sport]||e.sport)} · ${escapeText(e.league)} <button id="pin-league" class="pin-league" aria-label="Αγαπημένη διοργάνωση"></button></div>
       <h2 class="dteams">${sportIcon(e.sport)}${escapeText(e.home)} — ${escapeText(e.away)}</h2></div><div class="dsc" id="phase"></div></div>
       <section id="lead-move" aria-label="Τελευταία κίνηση"></section>
       <details class="card move-log"><summary id="log-title">Κινήσεις αγώνα</summary><div id="match-alerts"></div></details>
       <section class="card desk-card"><div class="ch"><h4>Αποδόσεις και ιστορικό αγοράς</h4></div><div id="market-desk">Φόρτωση αποδόσεων…</div></section>
       <div id="all-quotes"></div><section id="match-turnover" class="card desk-card" aria-label="Τζίρος ανταλλακτηρίων"></section>`;
    pad.dataset.event=String(e.id);
    document.getElementById('back-board').onclick=()=>{closeMatch();renderRows();renderDetail();};
  }
  const pin=document.getElementById('pin-league');
  pin.textContent=favorites.has(leagueKey(e))?'★':'☆';pin.setAttribute('aria-pressed',String(favorites.has(leagueKey(e))));
  pin.hidden=!e.league;pin.onclick=()=>{const key=leagueKey(e); if(favorites.has(key)) favorites.delete(key);else favorites.add(key);
    localStorage.setItem('sl-leagues',JSON.stringify([...favorites]));renderRows();renderDetail();};
  showScores(e); refreshScore(e);
  const selectedAlerts=detailAlerts(e);
  const lead=document.getElementById('lead-move');lead.hidden=!selectedAlerts.length;lead.innerHTML=leadMove(selectedAlerts[0],e);renderLeadQuote(e,selectedAlerts[0]);
  document.getElementById('log-title').textContent='Κινήσεις αγώνα ('+selectedAlerts.length+')';
  document.getElementById('match-alerts').innerHTML=selectedAlerts.map(a=>alertLine(a,false,e)).join('') || '<div class="amore">Δεν υπάρχουν κινήσεις με τα επιλεγμένα φίλτρα.</div>';
  globalThis.renderMatchTurnover?.(e);
  openDesk(e,refresh);
}

const EVENT_FIELDS='id,ext_key,home,away,league,start_ts,status,sport,updated_at,last_move_ts,score_home,score_away,clock,score_as_of';
const RAW_WINDOW=10*60000;
let cursor=null,checking=false,lastSnapshot=0,lastDeskRefresh=0;
function refreshStats(){
  const raw=Object.values(movesBy).flat();
  document.getElementById('st-moves').textContent=raw.length;
  const last=raw.reduce((stamp,m)=>Math.max(stamp,Date.parse(m.source_at || m.ts)||0),0);
  document.getElementById('st-last').textContent=last?timeago(last):'—';
}
function syncBoardControls(){
  document.getElementById('match-search').value=searchText;
  document.getElementById('imminent').checked=imminent;
  document.getElementById('only-confirmed').checked=confirmedOnly;
  document.getElementById('favorites-filter').checked=favoritesOnly;
  const sports=document.getElementById('sport-filter');
  if(sportFilter && ![...sports.options].some(o=>o.value===sportFilter))
    sports.add(new Option(sportNames[sportFilter]||sportFilter,sportFilter));
  sports.value=sportFilter;
  document.getElementById('quick-drop').value=F.minDrop;
  document.getElementById('quick-drop-label').hidden=moveMode!=='drops';
  document.getElementById('board-title').textContent={pre:'Πριν από την έναρξη',live:'Σε εξέλιξη',signals:'Όλα τα σήματα',all:'Όλοι οι αγώνες'}[filter];
  document.getElementById('imminent-label').hidden=filter!=='pre';
  document.getElementById('quiet-label').hidden=filter==='signals';
  document.getElementById('quiet').checked=includeQuiet;
  for(const button of document.querySelectorAll('#tabs button')){
    const active=button.dataset.f===filter; button.classList.toggle('on',active); button.setAttribute('aria-pressed',String(active));
  }
  for(const button of document.querySelectorAll('.move-modes button')) button.setAttribute('aria-pressed',String(button.dataset.mode===moveMode));
}
function updateBoard(refreshDesk=false) {
  refreshStats(); renderRows(true); renderDetail(refreshDesk);
  if(refreshDesk) lastDeskRefresh=Date.now();
}
async function missingEvents(rows,known){
  const ids=[...new Set(rows.map(r=>r.event_id).filter(id=>!known.has(id)))];
  const found=[];
  for(let i=0;i<ids.length;i+=100){
    const {data,error}=await sb.from('events').select(EVENT_FIELDS).in('id',ids.slice(i,i+100));
    if(error) throw error;
    found.push(...data);
  }
  return found;
}
function rawQuery(cutoff){
  return sb.from('line_moves').select('*').gte('ts',cutoff);
}
async function load(){
  if(loading) return;
  loading=true;
  const src=document.getElementById('src');
  const target=linkedMatch || hashMatch();
  try{
    const now=Date.now(), cutoff=new Date(now-RAW_WINDOW).toISOString();
    const [ev,sg,vm,mv,linkEvent,upcoming]=await Promise.all([
      sb.from('events').select(EVENT_FIELDS)
        .in('status',['pre','live']).order('last_move_ts',{ascending:false,nullsFirst:false}).order('id').limit(500),
      paged(()=>sb.from('v_board_signals').select('*').order('ts_now',{ascending:false}).order('id')),
      paged(()=>sb.from('v_match').select('is_id,xbet_id').order('is_id').order('xbet_id')),
      paged(()=>rawQuery(cutoff).lte('ts',new Date(now).toISOString()).order('id')),
      target ? sb.from('events').select(EVENT_FIELDS).eq('id',target).maybeSingle() : null,
      paged(()=>sb.from('events').select(EVENT_FIELDS).eq('status','pre')
        .gte('start_ts',new Date(now).toISOString()).lte('start_ts',new Date(now+Math.max(1,F.hoursMax)*3600000).toISOString()).order('id'))
    ]);
    if(ev.error) throw ev.error;
    const nextEvents=new Map([...ev.data,...upcoming].map(e=>[e.id,e]));
    if(linkEvent?.data) nextEvents.set(linkEvent.data.id,linkEvent.data);
    for(const e of await missingEvents(mv,nextEvents)) nextEvents.set(e.id,e);
    const nextSignals={}, nextMoves={};
    for(const r of sg){
      (nextSignals[r.event_id]??=[]).push(r);
      if(!nextEvents.has(r.event_id)) nextEvents.set(r.event_id,{id:r.event_id,home:r.home,away:r.away,league:r.league,
        status:r.status,sport:r.sport,start_ts:r.start_ts,last_move_ts:r.ts_now});
    }
    for(const r of mv) (nextMoves[r.event_id]??=[]).push(r);
    pairedEvents=matchingPairs(vm); events=[...nextEvents.values()]; signalsBy=nextSignals; movesBy=nextMoves; indexMatches(); alertCache.clear();
    cursor=mv.length?mv[mv.length-1].id:null;
    document.getElementById('st-steams').textContent=sg.length;
    src.textContent='συνδεδεμένο';src.classList.add('live');
    document.getElementById('snapshot-time').textContent='ανάγνωση '+clockTime(Date.now());
    const sportList=document.getElementById('sport-filter');
    const types=[...new Set(['futbol','basket',sportFilter,...events.map(e=>e.sport)].filter(Boolean))];
    sportList.innerHTML='<option value="">Όλα τα αθλήματα</option>'+types.map(t=>`<option value="${escapeText(t)}">${escapeText(sportNames[t]||t)}</option>`).join('');
    sportList.value=sportFilter;
    if(linkedMatch!=null && linkedMatch===target)resolveMatchLink();
    updateBoard(true);
  }catch(err){
    src.textContent='εκτός σύνδεσης';src.classList.remove('live');
    if(!events.length) document.getElementById('rows').textContent='Δεν φορτώθηκε ο πίνακας. Αυτόματη επανάληψη σε 30″.';
  }finally{
    loading=false;lastSnapshot=Date.now();
    if(linkedMatch!=null && linkedMatch!==target)load();
  }
}
function resolveMatchLink(){
  const requested=linkedMatch;
  if(requested==null)return;
  linkedMatch=null;
  const id=canonicalIds.get(requested)??requested;
  const listed=visible().some(e=>e.id===id);
  if(!eventById.has(id) || (history.state?.slBoardMatch===requested && !listed)){closeMatch();return;}
  cur=id;
  transientMatch=listed?null:id;
  document.body.classList.add('match-open');
}
window.addEventListener('hashchange',()=>{
  transientMatch=null; linkedMatch=hashMatch();
  if(linkedMatch==null){closeMatch();renderRows();renderDetail();return;}
  if(eventById.has(linkedMatch)){resolveMatchLink();renderRows();renderDetail();}
  else load();
});
document.getElementById('tabs').addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button || button.dataset.f===filter) return;
  closeMatch();filter=button.dataset.f;restoreTabOptions();applyBoardPrefs();
});
document.querySelector('.move-modes').onclick=e=>{
  const button=e.target.closest('button');
  if(!button)return;
  moveMode=button.dataset.mode;applyBoardPrefs();
};
setInterval(()=>{
  if(document.hidden)return;
  const now=new Date();
  document.getElementById('clk').textContent=now.toTimeString().slice(0,8);
  if(now.getSeconds()%5===0)for(const age of document.querySelectorAll('[data-age]'))age.textContent=timeago(age.dataset.age);
},1000);
document.getElementById('clk').textContent=new Date().toTimeString().slice(0,8);
syncBoardControls();
load();
async function checkUpdates(){
  if(document.hidden||checking||loading) return;
  checking=true;
  try{
    if(Date.now()-lastSnapshot>=30000){await load(); return;}
    const cutoff=new Date(Date.now()-RAW_WINDOW).toISOString();
    const fresh=await paged(()=>{
      let q=rawQuery(cutoff);
      if(cursor!=null) q=q.gt('id',cursor);
      return q.order('id');
    });
    if(!fresh.length) return;
    const known=new Map(events.map(e=>[e.id,e]));
    const more=await missingEvents(fresh,known);
    if(more.length){events.push(...more);indexMatches();alertCache.clear();}
    for(const r of fresh){
      (movesBy[r.event_id]??=[]).push(r);
      alertCache.delete(canonicalIds.get(r.event_id)??r.event_id);
    }
    for(const [id,rows] of Object.entries(movesBy)) if(rows.some(r=>Date.parse(r.ts)<Date.parse(cutoff))){
      movesBy[id]=rows.filter(r=>Date.parse(r.ts)>=Date.parse(cutoff));alertCache.delete(canonicalIds.get(Number(id))??Number(id));
    }
    cursor=fresh[fresh.length-1].id;
    const refreshDesk=fresh.some(r=>cur!=null && eventIds(cur).includes(r.event_id)) && Date.now()-lastDeskRefresh>10000;
    document.getElementById('snapshot-time').textContent='ανάγνωση '+clockTime(Date.now());
    updateBoard(refreshDesk);
  }catch{
    document.getElementById('src').textContent='αναμονή σύνδεσης';document.getElementById('src').classList.remove('live');
  }finally{checking=false;}
}
setInterval(checkUpdates,2000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){lastSnapshot=0;checkUpdates();}});

// Preserve the saved theme on this device.
(function(){
  if(localStorage.getItem('sl-theme')==='light') document.documentElement.removeAttribute('data-theme');
  const btn=document.getElementById('theme');
  if(btn) btn.onclick=()=>{ const dark=document.documentElement.getAttribute('data-theme')==='dark';
    if(dark){ document.documentElement.removeAttribute('data-theme'); localStorage.setItem('sl-theme','light'); }
    else { document.documentElement.setAttribute('data-theme','dark'); localStorage.setItem('sl-theme','dark'); }
    desk.repaint?.(); };
})();

// sound toggle: enable audio on click (user gesture), beep to confirm
(function(){
  const b=document.getElementById('snd'); if(!b) return;
  b.onclick=function(){ soundOn=!soundOn; this.textContent=soundOn?'🔔':'🔕'; this.setAttribute('aria-pressed',String(soundOn));
    if(soundOn){ try{ audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)(); audioCtx.resume(); beep(); }catch(_){} } };
})();

// Advanced filters.
function fchip(cls,val,label,on){ return `<label class="fchip${on?' on':''}"><input type="checkbox" class="${cls}" value="${escapeText(val)}"${on?' checked':''}>${escapeText(label)}</label>`; }
function fnum(id,val){ return `<input class="fnum" id="${id}" type="number" step="0.05" value="${val}">`; }
function buildFilterPanel(){
  const seen=new Set([...BOOK_UNIVERSE,...(F.books||[])]);
  for(const id in signalsBy) signalsBy[id].forEach(s=>seen.add(s.book));
  for(const rows of Object.values(movesBy)) rows.forEach(s=>seen.add(s.book));
  desk.rows.forEach(s=>seen.add(s.book));
  const books=[...seen];
  const bk=books.map(b=>fchip('fbk',b,bookName(b),bookOn(b))).join('');
  const mk=[['HDP','Χάντικαπ'],['TOT','Σύνολα (Over/Under)'],['1X2','Τελικό αποτέλεσμα (1Χ2)'],['COR','Κόρνερ'],['CRD','Κάρτες']].map(a=>fchip('fmk',a[0],a[1],F.markets.includes(a[0]))).join('');
  const lt=[['Q','Τέταρτα (0.25, 0.75)'],['H','Μισές (0.5, 1.5)'],['W','Ακέραιες (0, 1, 2)']].map(a=>fchip('flt',a[0],a[1],F.lineTypes.includes(a[0]))).join('');
  const el=document.getElementById('fpanel');
  el.innerHTML=`
    <div class="ftitle">⚙ Φίλτρα σημάτων <span>αποθήκευση σε αυτή τη συσκευή</span></div>
    <div class="frow"><span class="flab">Στοιχηματικές</span><div class="fset">${bk}</div></div>
    <div class="frow"><span class="flab">Αγορές</span><div class="fset">${mk}</div></div>
    <div class="frow"><span class="flab">Τύπος γραμμής</span><div class="fset">${lt}</div></div>
    <div class="frow"><span class="flab">Απόδοση πριν από την πτώση</span><div class="fset">${fnum('foMin',F.oddsMin)}<span class="fdash">–</span>${fnum('foMax',F.oddsMax)} <span class="funit">0 στο μέγιστο = χωρίς όριο</span></div></div>
    <div class="frow"><span class="flab">Ελάχιστη πτώση</span><div class="fset">${fnum('fdrop',F.minDrop)}<span class="funit">%</span></div></div>
    <div class="frow"><span class="flab">Χάντικαπ ποδοσφαίρου</span><div class="fset">${fnum('flMin',F.lineMin)}<span class="fdash">–</span>${fnum('flMax',F.lineMax)}<span class="funit">γκολ · 0 στο μέγιστο = χωρίς όριο</span></div></div>
    <div class="frow"><span class="flab">Χάντικαπ μπάσκετ</span><div class="fset">${fnum('fbasketMax',F.basketLineMax)}<span class="funit">μέγιστοι πόντοι · 0 = όλες οι γραμμές</span></div></div>
    <div class="frow"><span class="flab">Ώρες έως την έναρξη</span><div class="fset">${fnum('fhMin',F.hoursMin)}<span class="fdash">–</span>${fnum('fhMax',F.hoursMax)}<span class="funit">ώρες · για την επόμενη ώρα επίλεξε 0–1</span></div></div>
    <div class="frow ffoot"><button class="fbtn" id="fReset">↺ Επαναφορά προεπιλογών</button><button class="fbtn prim" id="fClose">Εφαρμογή & κλείσιμο</button></div>`;
  el.oninput=el.onchange=readPanel;
  el.querySelectorAll('.fchip input').forEach(cb=>cb.addEventListener('change',()=>cb.closest('.fchip').classList.toggle('on',cb.checked)));
  document.getElementById('fReset').onclick=()=>{ F={...FDEF}; document.getElementById('quick-drop').value=F.minDrop;saveF(); alertCache.clear(); buildFilterPanel(); renderRows(); renderDetail(); };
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
  if(!isNaN(g('fdrop'))){F.minDrop=Math.min(100,Math.max(0,g('fdrop')));document.getElementById('quick-drop').value=F.minDrop;}
  if(!isNaN(g('flMin'))) F.lineMin=g('flMin'); if(!isNaN(g('flMax'))) F.lineMax=g('flMax');
  if(!isNaN(g('fhMin'))) F.hoursMin=g('fhMin'); if(!isNaN(g('fhMax'))) F.hoursMax=g('fhMax');

  if(transientMatch!=null)closeMatch();
  saveF(); alertCache.clear(); renderRows(); renderDetail();
}
(function(){ const b=document.getElementById('filt'); if(!b) return;
  b.onclick=()=>{ const el=document.getElementById('fpanel'), show=el.hidden; if(show) buildFilterPanel(); el.hidden=!show; b.classList.toggle('on',show); };
})();


const quickDrop=document.getElementById('quick-drop');
quickDrop.oninput=quickDrop.onchange=e=>{
  const input=e.target;
  if(!input.value || !input.validity.valid){if(e.type==='change')input.value=F.minDrop;return;}
  if(F.minDrop===input.valueAsNumber)return;
  F.minDrop=input.valueAsNumber;
  const advanced=document.getElementById('fdrop');
  if(advanced)advanced.value=F.minDrop;
  if(transientMatch!=null)closeMatch();
  saveF();alertCache.clear();renderRows();renderDetail();
};
document.getElementById('match-search').oninput=e=>{searchText=e.target.value;applyBoardPrefs();};
document.getElementById('imminent').onchange=e=>{imminent=e.target.checked;applyBoardPrefs();};
document.getElementById('only-confirmed').onchange=e=>{confirmedOnly=e.target.checked;applyBoardPrefs();};
document.getElementById('quiet').onchange=e=>{includeQuiet=e.target.checked;applyBoardPrefs();};
document.getElementById('favorites-filter').onchange=e=>{favoritesOnly=e.target.checked;applyBoardPrefs();};
document.getElementById('sport-filter').onchange=e=>{sportFilter=e.target.value;applyBoardPrefs();};
