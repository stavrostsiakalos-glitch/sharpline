// SharpLine — live frontend. Reads the `sharp` schema in Supabase (read-only, anon key).
const SUPABASE_URL  = 'https://ezuuuypfwlsrywgrbfqf.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV6dXV1eXBmd2xzcnl3Z3JiZnFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2NTM2MTYsImV4cCI6MjEwODIyOTYxNn0.ZO37gBUPbQpemnN-OLKToVOtK47GC2XSVdWgkQoEd34';
const sb = window.supabase?.createClient(SUPABASE_URL, SUPABASE_ANON, { db: { schema: 'sharp' } });

const BOOKS = { PINNACLE:{name:'Pinnacle',sharp:true}, SBOBET:{name:'SBOBET',sharp:true},
  CROWN:{name:'Crown',sharp:true}, M8BET:{name:'M8bet',sharp:true}, NOVA88:{name:'Nova88',sharp:true},
  HKJC:{name:'HKJC',sharp:true}, MACAU:{name:'Macau',sharp:true}, BET365_MOVI:{name:'bet365 AU · MoviOdds',freshMs:600000},
  '1XBET':{name:'1xBet',you:true}, '22BET':{name:'22Bet',you:true},
  STOIXIMAN:{name:'Stoiximan',freshMs:600000,via:'PropLine'}, NOVIBET:{name:'Novibet',freshMs:600000,via:'PropLine'},
  PINNACLE_PL:{name:'Pinnacle · PropLine',freshMs:600000,via:'PropLine World'},
  PINNACLE_OL:{name:'Pinnacle · OddsLink',freshMs:75*60000,via:'OddsLink'},
  UNIBET:{name:'Unibet',freshMs:600000,via:'PropLine World'}, SAZKA:{name:'Sazka',freshMs:600000,via:'PropLine World'},
  BETMGM:{name:'BetMGM',freshMs:600000,via:'PropLine World'},
  BET365_5D:{name:'bet365 · 5DollarFootballAPI',freshMs:600000,via:'5DollarFootballAPI'},
  BOVADA:{name:'Bovada',freshMs:600000,via:'PropLine World'},
  PAMESTOIXIMA:{name:'Pame Stoixima',freshMs:600000,via:'PropLine'} };
// A feed can introduce a bookmaker between catalogue refreshes. The feed
// prefix determines its quote policy even if the optional catalogue is offline.
// Legacy feeds can also use free-form names, including spaces, dots and accents.
const validBookCode=book=>typeof book==='string' && !!book.trim() && !Object.hasOwn(Object.prototype,book) && !/[\x00-\x1f<>]/.test(book);
const isOddFeedsBook=book=>typeof book==='string'&&book.startsWith('OF_');
const isOddsLinkBook=book=>book==='PINNACLE_OL'||(typeof book==='string'&&book.startsWith('OL_'));
const isPropLineBook=book=>book==='PINNACLE_PL'||(typeof book==='string'&&book.startsWith('PL_'))||!!BOOKS[book]?.via?.startsWith('PropLine');
function bookFeed(book){
  if(isOddFeedsBook(book))return 'OddFeeds';
  if(isOddsLinkBook(book))return 'OddsLink';
  if(isPropLineBook(book))return 'PropLine';
  if(BOOKS[book]?.via)return BOOKS[book].via;
  if(book==='BET365_MOVI')return 'MoviOdds';
  if(book==='1XBET'||book==='22BET')return '1xBet';
  if(book==='PINNACLE')return 'PinnFeed';
  return 'InferSports';
}
function bookInfo(book){
  if(Object.hasOwn(BOOKS,book))return BOOKS[book];
  if(validBookCode(book) && (isOddFeedsBook(book)||isOddsLinkBook(book)||isPropLineBook(book))){
    const feed=bookFeed(book), label=book.slice(3).replaceAll('_',' ');
    BOOKS[book]={name:label+' · '+feed,via:feed==='PropLine'?'PropLine World':feed,
      freshMs:feed==='OddFeeds'?90*60000:feed==='OddsLink'?75*60000:600000};
    return BOOKS[book];
  }
}
const MKT = {HTFT:slText('Ημίχρονο / Τελικό'), '1X2':slText('Τελικό αποτέλεσμα'), HDP:slText('Χάντικαπ'), TOT:slText('Σύνολο'), COR:slText('Κόρνερ'), CRD:slText('Κάρτες')};
const PERIOD = {FT:slText('Αγώνας'),B365_GAME:slText('Αγώνας · bet365'),GR_GAME:slText('Αγώνας · PropLine'), '1H':slText('1ο ημίχρονο'), '2H':slText('2ο ημίχρονο'), H1:slText('1ο ημίχρονο'), H2:slText('2ο ημίχρονο')};
const footballSports=new Set(['futbol','football','soccer']);
const playerSports=new Set(['tennis','tenis','table_tennis','badminton','squash','snooker','darts','boxing','mma']);
function marketLabel(mtype,sport) {
  if(mtype==='HDP' && footballSports.has(sport)) return slText('Ασιατικό χάντικαπ');
  if(mtype==='TOT' && footballSports.has(sport)) return slText('Σύνολο γκολ');
  if(mtype==='TOT' && ['basket','basketball'].includes(sport)) return slText('Σύνολο πόντων');
  if(mtype==='1X2' && playerSports.has(sport)) return slText('Νικητής αγώνα');
  return MKT[mtype] || mtype;
}
function selectionLabel(sel,fixture={}) {
  if(sel==='DRAW') return slText('Ισοπαλία');
  if(sel==='OVER') return 'Over';
  if(sel==='UNDER') return 'Under';
  if(sel!=='HOME' && sel!=='AWAY') return sel;
  const home=sel==='HOME';
  if(playerSports.has(fixture.sport)) return (home?fixture.home:fixture.away) || (home?slText('Παίκτης 1'):slText('Παίκτης 2'));
  if(fixture.sport==='esports') return (home?fixture.home:fixture.away) || (home?slText('Ομάδα 1'):slText('Ομάδα 2'));
  return home?slText('Γηπεδούχος'):slText('Φιλοξενούμενη');
}
// Keep the native period for matching and filters. Only show a known period in the caption.
function marketPeriodText(period){
  if(!period||period==='UNSPECIFIED')return '';
  return globalThis.marketCatalogue?.periodLabel(period)??PERIOD[period]??period;
}
function marketText(row,fixture={}) {
  const detail=row.wide===true?(globalThis.wideDropRows?.description?.(row)??[row.subject,row.variant].filter(Boolean).join(' · ')):'';
  if(row.mtype==='HTFT') return [MKT.HTFT,row.selection,detail].filter(Boolean).join(' · ');
  const cat=globalThis.marketCatalogue,sport=fixture.sport??row.sport;
  const market=cat?.key(row.mtype,sport)??row.mtype;
  const side=cat?.pick(row.selection,row.mtype,sport)??row.selection;
  const numericLine=row.line!=null&&!row.lineChanged?Number(row.line):null;
  const handicap=['HDP','GAME_HANDICAP','COR_HDP','CRD_HDP','HANDICAP_TWO_WAY','Handicap','european_handicap'].includes(market);
  const line=numericLine==null?'':handicap?sline(numericLine):String(numericLine);
  const choice=cat&&['YES','NO'].includes(side)?cat.pickLabel(side,sport):selectionLabel(side,fixture);
  const pick=[choice,line].filter(Boolean).join(' ');
  if(cat?.family?.(row.mtype,row.period,sport)==='HALF_WINNER')
    return [cat.label('HALF_WINNER',sport),pick,detail].filter(Boolean).join(' · ');
  const name=market==='1X2'&&['1H','H1','2H','H2'].includes(row.period)?'1X2':
    cat?.unknown(row.mtype,sport)?slText('Μη ταυτοποιημένη αγορά'):
    cat?.label(market,sport)??marketLabel(market,sport);
  return [marketPeriodText(row.period),name,pick,detail].filter(Boolean).join(' · ');
}

const phases=['pre','live','history','signals','all'], movementModes=['drops','patterns','any'];
function readSettings(key) {
  try {
    const saved=JSON.parse(localStorage.getItem(key)||'{}');
    if(saved && typeof saved==='object' && !Array.isArray(saved)) return saved;
  } catch {}
  return {};
}
const boardPrefs=readSettings('sl-board');
let filter=phases.includes(boardPrefs.phase)?boardPrefs.phase:'pre';
let searchText=typeof boardPrefs.search==='string'?boardPrefs.search:'';
// Empty selection means all sports. Keep the single-sport key for the market
// catalogue and RPCs that accept exactly one sport.
function normalizeSports(values){
  return [...new Set((Array.isArray(values)?values:[]).filter(s=>typeof s==='string'&&s.trim()&&!s.startsWith(':')))].sort();
}
let selectedSports=normalizeSports(Array.isArray(boardPrefs.sports)?boardPrefs.sports:
  typeof boardPrefs.sport==='string'?[boardPrefs.sport.replace(/^:+/,'')]:[]);
let sportFilter=selectedSports.length===1?selectedSports[0]:'';
function setSportSelection(values){
  selectedSports=normalizeSports(values);
  sportFilter=selectedSports.length===1?selectedSports[0]:'';
}
const sportAllowed=sport=>!selectedSports.length||selectedSports.includes(sport);
const sportScope=()=>selectedSports.length>1?'group:'+JSON.stringify(selectedSports):sportFilter;
let favoritesOnly=boardPrefs.favoritesOnly===true;
let confirmedOnly, imminent, moveMode, includeQuiet, sportTabs, F;
const sportKey=sport=>'sport:'+sport;
const allSportsKey=sportKey('');
const activeSportKey=()=>selectedSports.length>1?'sports:'+JSON.stringify(selectedSports):sportKey(sportFilter);
// Decode saved keys, skipping the all-sports profile and malformed legacy entries.
function savedSportNames(profiles){
  return Object.keys(profiles).filter(k=>k.startsWith(allSportsKey))
    .map(k=>k.slice(allSportsKey.length)).filter(s=>s && !s.startsWith(':'));
}
if(!boardPrefs.sportProfiles?.[allSportsKey]){
  const legacy={filters:readSettings('sl-filters'),tabs:boardPrefs.tabs||{},
    confirmedOnly:boardPrefs.confirmedOnly===true,imminent:boardPrefs.imminent!==false};
  boardPrefs.sportProfiles={[allSportsKey]:legacy};
  if(sportFilter)boardPrefs.sportProfiles[sportKey(sportFilter)]=legacy;
}
function restoreSportProfile(){
  const saved=boardPrefs.sportProfiles[activeSportKey()];
  const profile=saved||boardPrefs.sportProfiles[allSportsKey];
  F={...FDEF,...profile.filters,lowerLeagues:saved?.filters?.lowerLeagues===true};
  F.worldRules={books:null,excludedBooks:[],oddsMin:1,oddsMax:0,...F.worldRules};
  if(!Number.isFinite(F.maxDrop)||F.maxDrop<F.minDrop||F.maxDrop>100)F.maxDrop=null;
  F.dropBasis=F.dropBasis==='signal'?'signal':'total';
  for(const key of ['cardOddsMin','cardOddsMax']){
    if(!Number.isFinite(F[key])||F[key]<1)F[key]=null;
  }
  if(F.cardOddsMax && F.cardOddsMin>F.cardOddsMax)F.cardOddsMin=F.cardOddsMax=null;
  // The all-sports view has no market picker. Ignore legacy choices in that
  // profile and never inherit one when visiting a sport for the first time.
  F.dropMarket=sportFilter?saved?.filters?.dropMarket??null:null;
  if(F.dropMarket?.quick&&!footballSports.has(sportFilter))F.dropMarket=null;
  // Expand old all-market profiles once. Respect intentionally narrower selections.
  if(!profile.filters?.marketVersion && Array.isArray(F.markets) && F.markets.length===5 &&
    ['HDP','TOT','1X2','COR','CRD'].every(k=>F.markets.includes(k))) F.markets=[...F.markets,'HTFT'];
  oddsMemory.restore();
  sportTabs={...profile.tabs};
  confirmedOnly=(!saved && sportFilter==='table_tennis')?false:profile.confirmedOnly===true;
  imminent=profile.imminent!==false;
  restoreTabOptions();
}
function restoreTabOptions(){
  const tab=sportTabs[filter];
  includeLineOnly=tab?.includeLineOnly===true||tab?.mode==='lines';
  moveMode=tab?.mode==='lines'?'drops':movementModes.includes(tab?.mode)?tab.mode:(filter==='signals'||filter==='all'?'any':'drops');
  includeQuiet=typeof tab?.quiet==='boolean'?tab.quiet:filter==='all';
}
function saveBoardPrefs(){
  Object.assign(boardPrefs,{phase:filter,search:searchText,sport:sportFilter,sports:[...selectedSports],favoritesOnly});
  sportTabs[filter]={...sportTabs[filter],mode:moveMode,quiet:includeQuiet,includeLineOnly};
  const key=activeSportKey();
  const latest=readSettings('sl-board').sportProfiles;
  const filters=oddsMemory.save(latest?.[key]?.filters);
  boardPrefs.sportProfiles={...boardPrefs.sportProfiles,...latest,
    [key]:{filters,confirmedOnly,imminent,tabs:{...latest?.[key]?.tabs,...sportTabs}}};
  try{
    localStorage.setItem('sl-board',JSON.stringify(boardPrefs));
    globalThis.classicFilters?.storageStatus?.(oddsMemory.unsaved);
  }catch{globalThis.classicFilters?.storageStatus?.(true)}
}

// Named presets and old sport-specific limits remain intact when prices are
// shared. Book lists, markets, drop percentages and phase settings stay local
// to their sport profiles. Worldwide and personal before-prices stay distinct.
const oddsMemory=(()=>{
  const key='sl-odds-v1';
  const ranges=f=>({
    before:[f.oddsMin??1,f.oddsMax??0],
    world:[f.worldRules?.oddsMin??1,f.worldRules?.oddsMax??0],
    card:[f.cardOddsMin??null,f.cardOddsMax??null]
  });
  const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
  function valid(pair,card){
    if(!Array.isArray(pair)||pair.length!==2)return false;
    const [min,max]=pair;
    const value=n=>Number.isFinite(n)&&n>=1;
    return (value(min)||card&&min===null)&&(value(max)||max===(card?null:0))&&(!min||!max||min<=max);
  }
  function apply(f,r){
    [f.oddsMin,f.oddsMax]=r.before;
    [f.cardOddsMin,f.cardOddsMax]=r.card;
    f.worldRules={...f.worldRules,oddsMin:r.world[0],oddsMax:r.world[1]};
    return f;
  }
  let linked=true,local=null,shared=null,seen=null,pending=false;
  function read(){
    if(pending)return {linked,shared};
    const data=readSettings(key),r=data.shared;
    if(r&&valid(r.before,false)&&valid(r.world,false)&&valid(r.card,true))
      return {linked:data.linked!==false,shared:r};
    return {linked,shared};
  }
  function restore(){
    local=ranges(F);
    const data=read();
    linked=data.linked;
    shared=data.shared||local;
    seen=linked?shared:local;
    apply(F,seen);
  }
  function link(value){
    if(value===linked)return;
    // Enabling the switch carries the visible prices, even if an earlier
    // shared selection was empty. Never copy them into the saved profiles.
    shared=value?ranges(F):read().shared||shared;
    linked=value;pending=true;
    seen=linked?shared:local;
    apply(F,seen);
  }
  function save(latestFilters){
    const data=read(),now=ranges(F),old=seen||now;
    const latest=latestFilters?ranges(latestFilters):local||now;
    const changed=Object.keys(now).filter(k=>!same(old[k],now[k]));
    if(!changed.length)linked=data.linked;
    local=latest;shared=data.shared||shared||now;
    // Merge at the range level. A tab editing a search or a checkbox must
    // not write its stale odds over a newer change from another tab.
    const next={...(linked?shared:local)};
    for(const k of changed)next[k]=now[k];
    if(linked)shared=next;else local=next;
    seen=next;
    apply(F,next);
    const value=JSON.stringify({linked,shared});
    try{
      if(localStorage.getItem(key)!==value)localStorage.setItem(key,value);
      pending=false;
    }catch{pending=true}
    return apply({...F},local);
  }
  return {get linked(){return linked},get unsaved(){return pending},restore,link,save};
})();

let events=[], movesBy={}, signalsBy={}, incidentsBy={}, pairedEvents=new Map(), cur=null;
const hashMatch=()=>{const hit=location.hash.match(/^#match\/(\d+)$/); return hit ? Number(hit[1]) : null;};
let linkedMatch=hashMatch(), transientMatch=null, loading=false;
function closeMatch(){
  linkedMatch=null; transientMatch=null;
  document.body.classList.remove('match-open');
  if(hashMatch()!=null){
    const state={...history.state}; delete state.slBoardMatch;delete state.slBoardStamp;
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

// The all-sports profile supplies starting settings for a sport's first visit.
const BOOK_UNIVERSE=['PINNACLE','CROWN','PANDA','SABA','FB','M8BET','SBOBET','IMSPORTS','TSPORTS','BTI','CMD368','WBET','UG','FONBET','BET365','1XBET','22BET','NOVA88','HKJC','MACAU','STOIXIMAN','NOVIBET','PAMESTOIXIMA','PINNACLE_PL','BOVADA','UNIBET','SAZKA','BETMGM','BET365_5D'];
const BOOKLABEL={M8BET:'M88',IMSPORTS:'IM Sports',TSPORTS:'T-Sports',WBET:'Wbet',FONBET:'Fonbet',BET365:'Bet365','1XBET':'1xBet','22BET':'22Bet',PANDA:'Panda',SABA:'SABA',FB:'FB',BTI:'BTI',CMD368:'CMD368',UG:'UG'};
const bookName=b=>(bookInfo(b)?.name||BOOKLABEL[b]||b)+(isOddsLinkBook(b)?' · '+slText('ανά ώρα'):'');
const quoteFreshMs=book=>bookInfo(book)?.freshMs??(BOOKS[book]?.you?90000:180000);
const bookmakerCount=books=>new Set(books.map(bookmakerIdentity)).size;
const FDEF={books:null, excludedBooks:[], lowerLeagues:false, marketVersion:2, markets:['HDP','TOT','1X2','COR','CRD','HTFT'], lineTypes:['Q','H','W'], oddsMin:1, oddsMax:0, minDrop:3, dropBasis:'total', lineMin:0, lineMax:0, hoursMin:0, hoursMax:72, minLimit:0, basketLineMax:0};
restoreSportProfile();
// All mode tracks exclusions so newly discovered operators stay enabled.
const bookOn=(b,scope=F)=>Array.isArray(scope.books)?scope.books.includes(b):!scope.excludedBooks?.includes(b);
function pickerScope(){
  if(!worldOn())return F;
  if(!F.worldRules)F.worldRules={books:null,excludedBooks:[],oddsMin:1,oddsMax:0};
  return F.worldRules;
}
function lineKind(x){ const f=Math.abs(+x)%1; if(f<0.12||f>0.88) return 'W'; if(f>0.38&&f<0.62) return 'H'; return 'Q'; }
function normSig(r){ return {book:r.book,mtype:r.mtype,selection:r.selection,stage:r.stage,period:r.period,odds_to:r.odds_to,
  line:(r.line!=null?r.line:(r.line_to!=null?r.line_to:r.line_from)),odds_from:r.odds_from,pct:r.pct, lineChanged:r.line_from!=null && r.line_to!=null && +r.line_from!==+r.line_to}; }
// Previous profiles with every standard market selected are open to new codes.
// Explicitly narrower profiles retain their scope until the user opts in.
function otherMarketsOn(){
  return F.otherMarkets??FDEF.markets.every(key=>F.markets.includes(key));
}
function passMarket(o,sport){
  const scope=pickerScope();
  if(!bookOn(o.book,scope))return false;
  const of=+o.odds_from;
  if(!o.lineChanged && of && (of<scope.oddsMin-1e-9 || (scope.oddsMax>0 && of>scope.oddsMax+1e-9)))return false;
  if(worldOn())return true;
  if(!F.markets.includes(o.mtype) &&
    !(o.wide===true && !FDEF.markets.includes(o.mtype) && otherMarketsOn()))return false;
  if(o.mtype==='HDP' && o.line!=null){ const al=Math.abs(+o.line);
    if(!F.lineTypes.includes(lineKind(o.line))) return false;
    if(sport==='basket' || sport==='basketball'){
      if(F.basketLineMax>0 && al>F.basketLineMax) return false;
    }else if(['futbol','football','soccer'].includes(sport) && (al<F.lineMin-1e-9 || (F.lineMax>0 && al>F.lineMax+1e-9))) return false; }
  return true;
}

function passSig(o,sport,minDrop=F.minDrop){
  // A single hourly snapshot is a baseline. Only a recorded same-market
  // change can enter alerts, never an isolated quote from the comparison RPC.
  if(isOddsLinkBook(o.book) && (o.stage!=='pre'||o.period!=='FT'||o.mtype!=='1X2'||
      o.line!=null||o.lineChanged||!(+o.odds_from>+o.odds_to&&+o.odds_to>1)))return false;
  return passMarket(o,sport) && (o.lineChanged || (+o.pct<0 && -Number(o.pct)>=minDrop-1e-9));
}

function fmtKick(e){
  if(e.status==='live') return 'LIVE';
  if(!e.start_ts) return '—';
  return athens.kickoff(e.start_ts,Date.now(),slText('σε'));
}
const num=v=> v==null?'':(+v).toFixed(2);
const sline=v=> v==null?'':(v>0?'+':'')+(+v);

let eventById=new Map(), boardMatches=[], canonicalIds=new Map(),hotEvents=new Map(),hotPairs=[];
let nextPhaseChange=Infinity;
function refreshEventIndex(){
  // Keep the last authoritative status even when a match ages out of the hot query.
  for(const [id,e] of hotEvents)if(retained.events.has(id))rememberEvent(e);
  events=[...new Map([...retained.events,...hotEvents]).values()];
  nextPhaseChange=fixturePhase.boundary(events);
  pairedEvents=matchingPairs([...retained.pairs.values(),...hotPairs]);indexMatches();
}
let matchMembers=new Map();
function indexMatches() {
  eventById=new Map(events.map(e=>[e.id,e]));
  globalThis.wideDropRows?.index?.(eventById);
  const grouped=fixtureGroups.index(events,pairedEvents,activeLive);
  canonicalIds=grouped.canonicalIds;
  matchMembers=grouped.members;
  boardMatches=events.filter(e=>(canonicalIds.get(e.id)??e.id)===e.id);
  if(cur!=null) cur=canonicalIds.get(cur)??cur;
  if(transientMatch!=null)transientMatch=canonicalIds.get(transientMatch)??transientMatch;
}
function sourcesFor(e){
  return matchMembers.get(canonicalIds.get(e.id)??e.id)||[e];
}
function displayFixture(e){
  return fixtureGroups.display(sourcesFor(e),e);
}
function beforeKickoff(e, ts) {
  return e.start_ts && Date.parse(ts) < Date.parse(e.start_ts);
}
function activeLive(e) {
  return fixturePhase.live(e);
}
function phaseLabel(e) {
  const phase=fixturePhase.phase(e);
  if(phase==='live')return '● LIVE';
  if(phase==='pre')return fmtKick(e);
  const state=fixturePhase.ended(e)?slText('Αρχείο αγώνα'):
    e.status==='live'||e.snapshotOnly?slText('Χωρίς πρόσφατη ενημέρωση'):slText('Χωρίς επιβεβαίωση live');
  return e.start_ts?state+' · '+athens.kickoff(e.start_ts,Date.now(),slText('σε')):state;
}
function moveStage(e,ts,stage) {
  if(stage==='pre' || stage==='live') return stage;
  if(beforeKickoff(e,ts)) return 'pre';
  if(!e.start_ts && e.status==='pre') return 'pre';
  if(e.start_ts && e.status==='live' && Date.parse(ts)>=Date.parse(e.start_ts)) return 'live';
  return 'unknown';
}
const sportNames={futbol:slText('Ποδόσφαιρο'),football:slText('Ποδόσφαιρο'),soccer:slText('Ποδόσφαιρο'),basket:slText('Μπάσκετ'),basketball:slText('Μπάσκετ'),tennis:slText('Τένις'),hockey:slText('Χόκεϊ'),ice_hockey:slText('Χόκεϊ επί πάγου'),volleyball:slText('Βόλεϊ'),handball:slText('Χάντμπολ'),baseball:slText('Μπέιζμπολ'),rugby:slText('Ράγκμπι'),cricket:slText('Κρίκετ'),table_tennis:slText('Πινγκ πονγκ'),esports:'Esports'};
const sportEmoji={futbol:'⚽',football:'⚽',soccer:'⚽',basket:'🏀',basketball:'🏀',tennis:'🎾',hockey:'🏒',ice_hockey:'🏒',volleyball:'🏐',handball:'🤾',baseball:'⚾',rugby:'🏉',cricket:'🏏',table_tennis:'🏓',esports:'🎮'};
Object.assign(sportNames,{
 american_football:slText('Αμερικανικό ποδόσφαιρο'), baseball:slText('Μπέιζμπολ'), badminton:slText('Μπάντμιντον'),
 rugby_union:'Rugby Union',rugby_league:'Rugby League',gaelic_sports:'Gaelic sports',australian_rules:'Aussie Rules',
 bandy:'Bandy',snooker:slText('Σνούκερ'),floorball:'Floorball',mma:'MMA',darts:'Darts',boxing:slText('Πυγμαχία')
});
Object.assign(sportEmoji,{american_football:'🏈',badminton:'🏸',rugby_union:'🏉',rugby_league:'🏉',boxing:'🥊',mma:'🥋',
 bandy:'🏑',snooker:'🎱',floorball:'🏑',darts:'🎯',australian_rules:'🏉',gaelic_sports:'🏐'});
const sportOptionLabel=sport=>sport?(sportEmoji[sport]||'🏅')+' '+(sportNames[sport]||sport):slText('Όλα τα αθλήματα');
const sportSelectionLabel=()=>selectedSports.length?selectedSports.map(sportOptionLabel).join(', '):sportOptionLabel('');
const sportSelectionSummary=()=>selectedSports.length>2?selectedSports.length+' '+(slEnglish?'sports':'αθλήματα'):sportSelectionLabel();
const sportIcon=sport=>`<span aria-hidden="true" class="sport-icon">${sportEmoji[sport]||'🏅'}</span>`;
const leagueLists=leagueScope.lists;
const leagueKey=leagueScope.key,favorites=leagueLists.favorites;
function refreshLeagueLists(){
  alertCache.clear();
  renderRows();renderDetail();
  window.dispatchEvent(new Event('sl-list-change'));
}
window.addEventListener('storage',e=>{
  if(leagueLists.watches(e.key)){
    leagueLists.reload();
    refreshLeagueLists();
  }
});
let pinnedIds;
try{pinnedIds=new Set(JSON.parse(localStorage.getItem('sl-pins')||'[]').filter(Number.isSafeInteger));}catch{pinnedIds=new Set();}
function pinnedMatch(e){return sourcesFor(e).some(source=>pinnedIds.has(source.id));}
function toggleMatchPin(e){
  if(globalThis.pinnedBoard)return globalThis.pinnedBoard.toggle(e);
  const wasPinned=pinnedMatch(e);
  for(const source of sourcesFor(e)){
    if(wasPinned)pinnedIds.delete(source.id);else pinnedIds.add(source.id);
  }
  try{localStorage.setItem('sl-pins',JSON.stringify([...pinnedIds]));}catch{}
  renderRows();renderDetail();
}
const unusual=a=>a.patterns.some(p=>['large-drop','multi-book','reversal','market-status'].includes(p));
function boardAlerts(e,withLines=includeLineOnly,minimum=minimumDropBooks()) {
  // Rendering, sorting and pagination all inspect the same filtered results.
  // Limit reuse to a synchronous render so the next tick sees new observations.
  if(boardAlerts.cache){
    const key=e.id+':'+withLines+':'+minimum;
    if(!boardAlerts.cache.has(key))boardAlerts.cache.set(key,filterBoardAlerts(e,withLines,minimum));
    return boardAlerts.cache.get(key);
  }
  return filterBoardAlerts(e,withLines,minimum);
}
function totalDropMode(){return moveMode==='drops'&&F.dropBasis==='total'}
function cardOddsActive(){
  return moveMode==='drops'&&!!(F.cardOddsMin||F.cardOddsMax);
}
function matchesCardOdds(row){
  // Match the bold price, including the same two-decimal rounding as the card.
  // The personal pre-drop filter in passMarket has its own independent bounds.
  const end=Number(pricePaths.get(row)?.end??row.ot);
  const shown=Number(end.toFixed(2));
  return Number.isFinite(end)&&end>1&&(!F.cardOddsMin||shown>=F.cardOddsMin)&&
    (!F.cardOddsMax||shown<=F.cardOddsMax);
}
// A small last step can belong to a qualifying cumulative drop. The path
// threshold is applied later, independently for each bookmaker and line.
function candidateFloor(){return totalDropMode()?0:F.minDrop}
function filterBoardAlerts(e,withLines,minimum,log=false,allMarkets=false){
  const near=nextHourActive();
  if(near&&!startsWithinHour(e))return [];
  if(!inCurrentTab(e))return [];
  const existing=buildAlerts(e);
  const extra=moveMode==='drops'?globalThis.wideDropRows?.forEvent?.(e,existing,allMarkets):null;
  // Supplemental quotes have their own refresh cycle and must stay out of alertCache.
  const candidates=extra?.length?[...existing,...extra].sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts)):existing;
  const result=candidates.filter(a=>{
    if(near&&a.stage!=='pre')return false;
    if(filter==='pre' && a.stage!=='pre')return false;
    if(!withinSelection(a.fixtureSnapshot||e))return false;
    if(moveMode!=='drops' && confirmedOnly && bookmakerCount(a.books)<2) return false;
    if(moveMode==='patterns') return unusual(a);
    if(a.type==='synchronized') return false;
    if(moveMode==='drops') {
      if(!allMarkets&&globalThis.dropMarketFilter?.matches(a)===false)return false;
      if(worldOn()&&Date.parse(a.ts)<Date.now()-86400000&&!expandedDropHistory())return false;
      if(a.lineChanged)return withLines&&lineEntry(a);
      return a.type!=='reversal' && a.ot<a.of;
    }
    return true;
  });
  const totals=totalDropMode()&&!log;
  const range=!log&&cardOddsActive();
  const capped=!log&&moveMode==='drops'&&F.maxDrop!=null;
  if((minimum!==1||totals||range||capped)&&result.length){
    // Resolve each book's own path before testing the price. Filtering only
    // the lead could hide another book that passes or inflate a 2+ count.
    const accept=totals||range||capped?row=>{
      if(totals&&!pricePaths.meetsTotal(row,F.minDrop,e.id))return false;
      if(capped){
        const pct=totals?pricePaths.get(row)?.total:row.pct??100*(row.ot/row.of-1);
        if(!Number.isFinite(pct)||-pct>F.maxDrop+1e-9)return false;
      }
      if(!range)return true;
      if(!totals)pricePaths.trackPrice(row,F.minDrop,e.id);
      return matchesCardOdds(row);
    }:undefined;
    const groups=marketDrops(e,result,minimum,accept);
    const leads=groups.map(g=>g.lead);
    if(withLines&&(leads.length||minimum===1&&!range))for(const r of result)if(r.lineChanged)leads.push(r);
    groupedLeads.set(leads,groups);
    return leads;
  }
  // A line-only match can enter the board, but a price drop always stays on top of its own card.
  if(moveMode==='drops'&&withLines&&result[0]?.lineChanged){
    const first=result.findIndex(a=>!a.lineChanged);
    if(first>0)result.unshift(...result.splice(first,1));
  }
  return result;
}
// The old personal checkbox continues to apply to non-drop views.
// Migrate it as the initial minimum only for personal drops.
function dropBooksKey(){return worldOn()?'worldDropBooks':'dropBooks'}
function minimumDropBooks(){
  if(moveMode!=='drops')return 1;
  const n=sportTabs[filter]?.[dropBooksKey()];
  return [0,1,2,3].includes(n)?n:(!worldOn()&&confirmedOnly?2:1);
}
function setDropBooks(n){
  sportTabs[filter]={...sportTabs[filter],[dropBooksKey()]:n};
  lastDropQuery='';
}
function requireBooks(){return moveMode==='drops'?minimumDropBooks()!==1:confirmedOnly}
// Use today's fixture status and kickoff, never the number of minutes to kickoff at signal time.
function startsWithinHour(e,now=Date.now()){
  const remaining=Date.parse(e.start_ts)-now;
  return fixturePhase.phase(e,now)==='pre'&&remaining<=3600000;
}
function nextHourActive(){
  if(filter==='live'||filter==='history')return false;
  if(worldOn())return sportTabs[filter]?.nextHourWorld===true;
  return filter==='pre'?imminent:sportTabs[filter]?.nextHour===true;
}
function changeHourFilter(enabled){
  if(filter==='live'&&enabled){
    const mode=moveMode;
    closeMatch();filter='pre';restoreTabOptions();moveMode=mode;
  }
  if(!worldOn()&&filter==='pre')imminent=enabled;
  else sportTabs[filter]={...sportTabs[filter],[worldOn()?'nextHourWorld':'nextHour']:enabled};
  applyBoardPrefs();
}
function withinSelection(e) {
  if(!sportAllowed(e.sport)) return false;
  const fav=!worldOn()&&favoritesOnly, query=searchText.trim();
  if(!fav&&!F.lowerLeagues&&!query)return true;
  const members=e.id!=null&&typeof sourcesFor==='function'?sourcesFor(e):null;
  const own=members&&eventById.get(e.id);
  const aliases=members?.length>1&&(e===own||fixtureGroups.sameFixture(e,own))?members:[e];
  if(fav&&!aliases.some(x=>favorites.has(leagueKey(x))))return false;
  if(F.lowerLeagues&&!aliases.some(x=>leagueScope.matches(x,'lower')))return false;
  return !query||aliases.some(x=>leagueScope.search(x,query));
}
function withinPrematchWindow(ts,kickoff,nextHour){
  if(!kickoff)return !nextHour;
  const h=(Date.parse(kickoff)-Date.parse(ts))/3600000;
  if(!Number.isFinite(h))return !nextHour;
  if(h<0)return !nextHour && F.hoursMin===0;
  return h>=F.hoursMin && h<=Math.min(F.hoursMax,nextHour?1:Infinity);
}
function upcomingMatch(e) {
  if(nextHourActive())return startsWithinHour(e);
  if(fixturePhase.phase(e)!=='pre')return false;
  if(worldOn())return true;
  const hours=(Date.parse(e.start_ts)-Date.now())/3600000;
  return hours>0 && hours>=F.hoursMin && hours<=F.hoursMax;
}
function inCurrentTab(e){
  if(filter==='pre')return upcomingMatch(e);
  if(filter==='live'||filter==='history')return fixturePhase.phase(e)===filter;
  return true;
}
function historicalPre(e) {
  return fixturePhase.phase(e)!=='pre';
}
function visible(tally){
  const near=nextHourActive();
  const fixtures=moveMode==='drops'?(globalThis.wideDropRows?.withExtras?.(boardMatches,!!tally)??boardMatches):boardMatches;
  const narrowed=tally&&globalThis.dropMarketFilter.active();
  return fixtures.filter(e=>{
    if(!inCurrentTab(e))return false;
    if(near&&!startsWithinHour(e))return false;
    const alerts=boardAlerts(e);
    // A different menu option resets the local period, pick and exact line.
    // Reuse the board's filters and bookmaker windows before counting a match.
    if(tally&&e.sport===sportFilter){
      const minimum=minimumDropBooks();
      const available=narrowed?filterBoardAlerts(e,includeLineOnly,minimum,false,true):alerts;
      tally.add(e.id,available,alerts,minimum);
    }
    const showQuiet=!worldOn() && includeQuiet && !requireBooks() && filter!=='signals' && !globalThis.dropMarketFilter?.active() && !cardOddsActive();
    if(alerts.length)return true;
    if(!showQuiet)return false;
    if(near)return withinSelection(e);
    if(filter==='pre'||filter==='live')return withinSelection(e);
    if(filter==='history')return withinSelection(e) && (hotEvents.has(e.id)||!!historicFixture(e,null));
    if(filter==='all')return (withinSelection(e) && hotEvents.has(e.id)) || !!historicFixture(e,null);
    return showQuiet || alerts.length>0;
  });
}
function beep(){ try{ if(!audioCtx) return; const o=audioCtx.createOscillator(),gn=audioCtx.createGain();
  o.connect(gn); gn.connect(audioCtx.destination); o.type='sine'; o.frequency.value=880;
  const t=audioCtx.currentTime; gn.gain.setValueAtTime(0.0001,t); gn.gain.exponentialRampToValueAtTime(0.22,t+0.02);
  gn.gain.exponentialRampToValueAtTime(0.0001,t+0.35); o.start(t); o.stop(t+0.36); }catch(_){} }
// A real streaming update may arrive before its price path. Only that update
// can arm a later sound. Opening, changing filters and paging remain silent.
let lastSoundScope='',priorCandidates=new Set();
const awaitingSound=new Set();
function pingNew(list,notify){
  const totals=totalDropMode()&&soundOn&&!snapshotFailures;
  const scope=totals?boardScope():'';
  if(!totals||scope!==lastSoundScope)awaitingSound.clear();
  if(totals){
    const candidates=pricePaths.scanKeys();
    for(const id of awaitingSound)if(!candidates.has(id))awaitingSound.delete(id);
    if(notify&&!firstLoad&&scope===lastSoundScope){
      for(const id of candidates)if(!priorCandidates.has(id))awaitingSound.add(id);
    }
    priorCandidates=new Set(candidates);
  }
  lastSoundScope=scope;
  let verified=false;
  const keys=new Set();
  for(const e of list)for(const a of boardAlerts(e)){
    const age=Date.now()-Date.parse(a.ts);
    if(!a.archived && unusual(a) && age>=-5000 && age<180000 && a.stage===fixturePhase.phase(e)){
      keys.add(a.id);
      if(totals&&awaitingSound.delete(pricePaths.key(a))&&!seenPatterns.has(a.id))verified=true;
    }
  }
  if(verified || (notify && !totals && !firstLoad && soundOn && [...keys].some(key=>!seenPatterns.has(key))))beep();
  seenPatterns=keys;
  if(notify)firstLoad=false;
}

const BOOKCOLOR={PINNACLE:'#E9BC63',SBOBET:'#4A90D9',CROWN:'#C94FA0',M8BET:'#E0732F',NOVA88:'#3FA66A',HKJC:'#9B6FE0',MACAU:'#D14B4B','1XBET':'#2E74C6','22BET':'#2E74C6',BET365:'#7B4FB0',BET365_MOVI:'#A27CE5',PANDA:'#E24AA0',FB:'#E0732F',BTI:'#6B7280',TSPORTS:'#2E74C6',SABA:'#2AA198',UG:'#B58900',WBET:'#859900',STOIXIMAN:'#1F9D64',NOVIBET:'#C0392B',PAMESTOIXIMA:'#CE8321',PINNACLE_PL:'#E9BC63',BET365_5D:'#B093EE',BETMGM:'#BFA567',BOVADA:'#D1676D',UNIBET:'#56B773',SAZKA:'#DCB542'};
const bookColor=b=>BOOKCOLOR[b]||BOOKCOLOR[bookmakerIdentity(b)]||'#8A98A6';
const hhmm=ts=>ts?athens.hhmm(ts):'';

function recordedStage(source,ts,row){
  if(row.archived || row.stageBasis)return ['pre','live'].includes(row.stage)?row.stage:'unknown';
  return moveStage(source,ts,row.stage);
}
function observationRows(e){
  return sourcesFor(e).flatMap(source=>recordsFor('move',source.id,movesBy).map(m=>{
    const lf=selectionLine(m.book,m.mtype,m.selection,m.line_from,source.ext_key);
    const lt=selectionLine(m.book,m.mtype,m.selection,m.line_to,source.ext_key);
    return {eventId:e.id,sourceId:source.id,rawId:m.id,fixtureSnapshot:m.fixtureSnapshot,archiveContext:m.archiveContext,archived:m.archived,kickoffAt:m.kickoffAt??m.kickoff_at??source.start_ts,book:m.book,period:m.period,mtype:m.mtype,selection:m.selection,line:lt,
      lf,lt,of:m.odds_from,ot:m.odds_to,ts:m.source_at || m.ts,collectedAt:m.ts,observedAt:m.observed_at,quoteAt:m.quote_at,sourceAt:m.source_at,baselineStage:m.baseline_stage,baselineAt:m.baseline_at,stage:recordedStage(source,m.source_at || m.ts,m),
      score_home:m.score_home,score_away:m.score_away,score_as_of:m.score_as_of,clock:m.clock};
  }));
}
function observedAlerts(e){
  const rows=observationRows(e);
  const accept=(r,minDrop)=>passSig({book:r.book,mtype:r.mtype,line:r.lt,
    stage:r.stage,period:r.period,odds_from:r.of,odds_to:r.ot,pct:r.pct,lineChanged:r.lf!==r.lt},e.sport,minDrop);
  return groupPriceMoves(rows,3,{acceptMove:r=>accept(r,candidateFloor()),acceptSyncMove:r=>accept(r,0),syncFloorPct:1}).filter(a=>!a.archiveContext);
}
function incidentAlerts(e){
  const found=[];
  for(const source of sourcesFor(e))for(const r of recordsFor('incident',source.id,incidentsBy)){
    if(!['suspended','reopened'].includes(r.kind) || !['pre','live'].includes(r.stage) || !r.period || !r.book)continue;
    const line=r.line==null?null:Number(r.line);
    if((r.mtype!=='1X2' && (line===null || !Number.isFinite(line))) || (r.mtype==='1X2' && line!==null))continue;
    if(!passSig({book:r.book,mtype:r.mtype,line,lineChanged:true},e.sport))continue;
    found.push({...r,rawId:r.id,id:'incident-'+r.id,type:r.kind,incident:true,sourceId:source.id,line,books:[r.book],
      lineChanged:false,patterns:['market-status'],evidence:[]});
  }
  return found;
}
function buildAlerts(e){
  if(alertCache.has(e.id)) return alertCache.get(e.id);
  const observed=observedAlerts(e);
  const identity=(book,period,mtype,selection,line,ts,of,ot)=>JSON.stringify([book,period,mtype,selection,line,Date.parse(ts),Number(of),Number(ot)]);
  const seen=new Set(observed.flatMap(a=>a.evidence.map(r=>identity(r.book,r.period,r.mtype,r.selection,r.lt,r.collectedAt||r.ts,r.of,r.ot))));
  const history=[];
  for(const source of sourcesFor(e)) for(const s of recordsFor('logged',source.id,signalsBy)){
    if(!passSig(normSig(s),source.sport,candidateFloor())) continue;
    const line=selectionLine(s.book,s.mtype,s.selection,s.line,source.ext_key), of=Number(s.odds_from), ot=Number(s.odds_to);
    if(!(ot>1 && ot<of) || (!['1X2','HTFT'].includes(s.mtype) && line==null)) continue;
    const id=identity(s.book,s.period,s.mtype,s.selection,line,s.ts_now,of,ot);
    if(seen.has(id)) continue;
    seen.add(id);
    const pct=100*(ot-of)/of;
    history.push({id:JSON.stringify([e.id,id]),type:'logged',rawId:s.id,fixtureSnapshot:s.fixtureSnapshot,sourceId:source.id,book:s.book,books:[s.book],period:s.period,mtype:s.mtype,selection:s.selection,
      line,of,ot,pct,ts:s.ts_now,archived:s.archived,kickoffAt:s.kickoffAt??s.kickoff_at??source.start_ts,baselineAt:s.baseline_at,baselineKind:s.baseline_kind,stage:recordedStage(source,s.ts_now,s),lineChanged:false,patterns:pct<=-15?['large-drop']:[],evidence:[]});
  }
  const all=new Map();
  for(const a of [...shelfAlerts(e),...observed,...history,...incidentAlerts(e)]){
    const category=a.type==='synchronized' || a.type==='reversal' || a.incident || a.type==='logged'?a.type:'change';
    const key=JSON.stringify([a.sourceId,a.rawId??a.id,category]);
    const old=all.get(key);
    if(!old || a.books.length>=old.books.length)all.set(key,a);
  }
  const combined=[...all.values()].sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts));
  alertCache.set(e.id,combined);
  return combined;
}
function movementName(a) {
  if(a.type==='suspended')return slText('Έκλεισε η αγορά');
  if(a.type==='reopened')return slText('Επαναλειτουργία αγοράς');
  if(a.type==='synchronized') return slText('Συγχρονισμένη πτώση');
  if(a.lineChanged) return slText('Αλλαγή γραμμής');
  if(a.type==='reversal') return slText('Ανάκαμψη απόδοσης');
  if(a.baselineKind==='opening') return slText('Πτώση από το άνοιγμα');
  if(a.baselineKind==='window') return slText('Πτώση εντός 3 λεπτών');
  return slText('Πτώση απόδοσης');
}
function miniTrend(a){
  if(a.wide===true)return '';
  const source=eventById.get(a.sourceId);
  if(!source || a.incident || a.type==='logged' || a.lineChanged || !['pre','live'].includes(a.stage)) return '';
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
  return `<svg class="price-trend" role="img" aria-label="${slText('Πρόσφατες αποδόσεις στη')} ${escapeText(bookName(a.book))} · ${prices.map(num).join(' → ')}" viewBox="0 0 70 24" width="70" height="24"><polyline points="${path}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function incidentMarket(a,e){
  const line=a.line==null?'':a.mtype==='HDP'?`${slText('Γραμμή γηπεδούχου')} `+sline(a.line):String(a.line);
  return [marketPeriodText(a.period),marketLabel(a.mtype,e.sport),line].filter(Boolean).join(' · ');
}
function reportedPrices(a,e){
  if(a.type!=='reopened' || !a.prices || typeof a.prices!=='object')return '';
  const allowed=a.mtype==='1X2'?['HOME','DRAW','AWAY']:a.mtype==='HDP'?['HOME','AWAY']:['OVER','UNDER'];
  return allowed.filter(side=>Number.isFinite(Number(a.prices[side])) && Number(a.prices[side])>1).map(side=>{
    const pick=selectionLabel(side,e), n=a.mtype==='HDP' && a.line!=null?' '+sline(side==='AWAY'?-a.line:a.line):'';
    return pick+n+' '+num(a.prices[side]);
  }).join(' · ');
}
function scoreAtMove(a){
  const age=Date.parse(a.ts)-Date.parse(a.score_as_of);
  if(a.stage!=='live' || !Number.isFinite(age) || age<0 || age>120000 || a.score_home==null || a.score_away==null)return '';
  return `${slText('Σκορ')} `+a.score_home+'–'+a.score_away+(a.clock?' · '+a.clock:'')+` ${slText('στις')} `+clockTime(a.score_as_of);
}
function archivedSignal(a){return !!a && (Date.now()-Date.parse(a.ts)>RAW_WINDOW || a.archived===true);}
function shownTime(ts){const d=new Date(ts);return athens.today(d)?clockTime(ts):d.toLocaleString(slLocale,{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});}
function alertLine(a,compact=false,fixture){
  const carried=fixture?.status==='live' && a.stage==='pre' && !a.incident && !a.lineChanged && a.type!=='reversal' && a.ot<a.of;
  fixture=a.fixtureSnapshot||fixture;
  const isLine=a.lineChanged, isReversal=a.type==='reversal';
  const desc=movementName(a), market=escapeText(a.incident?incidentMarket(a,fixture):marketText(a,fixture));
  const primary=a.incident?escapeText(reportedPrices(a,fixture)):isLine?compact?linePaths.fragment(a):`${lineNumber(a.mtype,a.lf)} → <b>${lineNumber(a.mtype,a.lt)}</b>`:isReversal?`${num(a.reversal.from)} → ${num(a.reversal.low)} → <b>${num(a.reversal.to)}</b>`:`${num(a.of)} → <b>${num(a.ot)}</b> <span class="apct d">${a.pct.toFixed(1)}%</span>`;
  const tags=[];
  if(a.patterns.includes('large-drop')) tags.push(a.largestDrop && a.largestDrop.book!==a.book ? `${slText('Πτώση ≥15% ·')} `+bookName(a.largestDrop.book) : slText('Πτώση ≥15%'));
  if(a.patterns.includes('multi-book')) tags.push(a.books.length+` ${slText('στοιχηματικές σε 3′')}`);
  if(isReversal) tags.push(`${slText('Ανάκτηση')} `+Math.round(a.reversal.recoveredPct)+slText('% της πτώσης'));
  const stage=carried?slText('Πτώση πριν την έναρξη'):({pre:'Pre-match',live:'Live'}[a.stage]||slText('Άγνωστη φάση'));
  const value=scoreAtMove(a), score=value?' · '+escapeText(value):'';
  const book=escapeText(bookName(a.book));
  const baselineKind={opening:slText('Απόδοση ανοίγματος'),window:slText('Απόδοση αναφοράς στο τρίλεπτο')}[a.baselineKind] || slText('Προηγούμενη απόδοση');
  const baseTime=a.baselineAt?new Date(a.baselineAt):null;
  const baseline=baseTime && Number.isFinite(baseTime.getTime()) ? `<div class="book-evidence">${baselineKind} · ${baseTime.toLocaleString(slLocale,{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})}</div>`:'';
  const evidence=a.books.length>1 ? a.evidence.filter((r,i,rows)=>rows.findIndex(o=>bookmakerIdentity(o.book)===bookmakerIdentity(r.book))===i).map(r=>`${escapeText(bookName(r.book))} · ${clockTime(r.ts)} · ${r.lf!==r.lt?lineNumber(r.mtype,r.lf)+' → '+lineNumber(r.mtype,r.lt):num(r.of)+' → '+num(r.ot)}`).join('<br>'):'';
  return `<div class="alert"><div class="atime mono"><time datetime="${escapeText(a.ts)}">${shownTime(a.ts)}</time><span class="alert-age">${archivedSignal(a)?archiveStamp(a.ts):`${slEnglish?'':'πριν '}<span data-age="`+escapeText(a.ts)+'">'+timeago(a.ts)+'</span>'+slAgo}</span></div><div class="abody">
    <div class="alert-title"><span class="atype">${desc}</span><span class="amove mono${isLine?' shift-price':''}">${compact&&isLine?'<span class="shift-type">'+(a.mtype==='TOT'?'O/U':a.mtype==='HDP'&&footballSports.has(fixture.sport)?'AH':escapeText(a.mtype))+'</span> ':''}${compact?pricePaths.compact(a,primary):primary}</span>${compact?miniTrend(a):''}</div>
    <div class="amkt">${market}</div><div class="abooks"><i class="dot2" style="background:${bookColor(a.book)}"></i>${compact?a.books.map(b=>escapeText(bookName(b))).join(' · '):book} · ${stage}${score}</div>
    ${tags.length?'<div class="pattern-tags">'+tags.map(t=>'<span>'+escapeText(t)+'</span>').join('')+'</div>':''}
    ${!compact && evidence?'<div class="book-evidence">'+evidence+'</div>':''}${compact?'':baseline}</div></div>`;
}

const modeNames={drops:slText('πτώσεις αποδόσεων'),patterns:slText('ασυνήθιστες κινήσεις'),lines:slText('αλλαγές γραμμής'),any:slText('κινήσεις')};
function monitorNotice(count,historicOnly=false) {
  if(globalThis.dropMarketFilter?.active()||cardOddsActive())count=0;
  const subject=filter==='live'?'live':slText('επερχόμενοι');
  const info=count===1?`1 ${filter==='live'?'live':slText('επερχόμενος')} ${slText('αγώνας στα φίλτρα σου')}`:`${count} ${subject} ${slText('αγώνες στα φίλτρα σου')}`;
  return `<div class="empty"><strong>${slText('Δεν βρέθηκαν')} ${modeNames[moveMode]}${historicOnly?` ${slText('σε επερχόμενους αγώνες')}`:''} ${slText('με αυτά τα φίλτρα.')}</strong><p>${info}.</p>
    ${count && (!includeQuiet || requireBooks())?`<button type="button" class="fbtn show-quiet">${slText('Δες τους αγώνες')}</button>`:''}</div>`;
}
function attachQuietAction(el){
  const button=el.querySelector('.show-quiet');
  if(button) button.onclick=()=>{
    if(worldOn())selectWorldMode(false);
    includeQuiet=true;confirmedOnly=false;
    if(moveMode==='drops')setDropBooks(1);
    applyBoardPrefs();
  };
}
function syncRowNodes(el,entries){
  const existing=new Map([...el.children].map(node=>[node.boardKey,node]));
  const focused=document.activeElement;
  const panel=focused?.closest?.('#rows details');
  const pick=focused?.dataset?.pickId;
  const focusedRow=(pick?focused:panel)?.closest('.match-row')?.boardKey;
  let restoreFocus=null;
  let previous=null;
  for(const [key,markup] of entries){
    let node=existing.get(key);
    if(!node || node.boardMarkup!==markup){
      const template=document.createElement('template');template.innerHTML=markup;
      const replacement=template.content.firstElementChild;
      replacement.boardKey=key;replacement.boardMarkup=markup;
      if(node){
        const meta=replacement.querySelector('.pm-context');
        if(meta&&meta.dataset.pmKey===node.querySelector('.pm-context[open]')?.dataset.pmKey)meta.open=true;
        const extra=replacement.querySelector('.drop-extra');
        if(extra&&node.querySelector('.drop-extra[open]'))extra.open=true;
        // A price update can change the order of markets, or which one leads.
        // Restore only the same market on the same match, never by position.
        const open=new Map([...node.querySelectorAll('.book-more[open]')].map(d=>
          [d.dataset.market,d.querySelector('.book-list').scrollTop]));
        node.replaceWith(replacement);
        if(open.size)for(const d of replacement.querySelectorAll('.book-more')){
          if(!open.has(d.dataset.market))continue;
          d.open=true;
          d.querySelector('.book-list').scrollTop=open.get(d.dataset.market);
        }
      }
      node=replacement;
    }
    const place=previous?previous.nextElementSibling:el.firstElementChild;
    if(node!==place)el.insertBefore(node,place);
    if(key===focusedRow&&pick){
      restoreFocus=[...node.querySelectorAll('[data-pick-id]')].find(btn=>btn.dataset.pickId===pick);
    }else if(key===focusedRow){
      const target=panel.dataset.pmKey?node.querySelector('.pm-context'):panel.dataset.market?
        [...node.querySelectorAll('.book-more')].find(d=>d.dataset.market===panel.dataset.market):
        node.querySelector('.drop-extra');
      restoreFocus=target?.querySelector(focused.classList.contains('book-list')?'.book-list':'summary');
    }
    previous=node;
  }
  while(previous?previous.nextElementSibling:el.firstElementChild)(previous?previous.nextElementSibling:el.firstElementChild).remove();
  restoreFocus?.focus({preventScroll:true});
}
function renderRows(notify=false,keepPosition=notify){
  globalThis.pinnedBoard?.sync();
  try{return renderBoardPage(notify,keepPosition)}
  finally{globalThis.classicFilters?.sync()}
}
function renderBoardPage(notify,keepPosition){
  globalThis.prematchBoard?.sync();
  globalThis.wideDropRows?.refresh?.();
  globalThis.dropMarketFilter?.sync();
  if(minimumDropBooks()===1&&!totalDropMode()&&!cardOddsActive())return paintRows(notify,keepPosition);
  boardAlerts.cache=new Map();
  try{return paintRows(notify,keepPosition)}finally{boardAlerts.cache=null}
}
function paintRows(notify,keepPosition){
  if(!archiveSnapshotReady){
    document.getElementById('board-count').textContent='—';
    if(snapshotFailures)boardFallback.show(document.getElementById('board-fallback'),boardScope(),retryBoard);
    const message=snapshotFailures?slText('Η φόρτωση καθυστερεί. Γίνεται νέα προσπάθεια…'):slText('Φόρτωση αγώνων και αποδόσεων…');
    syncRowNodes(document.getElementById('rows'),[['pending','<div class="empty" role="status">'+message+'</div>']]);
    return;
  }
  scheduleArchive();fetchDropHeads();loadLineHeads();
  const arrivalFrame=globalThis.pauseView?.active?null:globalThis.boardArrivals?.capture(boardScope(true));
  const focusedCard=document.activeElement?.closest?.('#rows .mcard')?.dataset.id;
  const focusedPin=document.activeElement?.dataset.pinId;
  const top=globalThis.prematchBoard;
  const eligible=visible();
  const list=(top?.active()?eligible.filter(e=>top.accepts(e,featuredDrop(e,boardAlerts(e)))):eligible).map(e=>{
    const lead=boardAlerts(e)[0], quiet=lead?null:historicFixture(e,filter==='pre'?'pre':null);
    return {e,signal:!!lead,ts:Date.parse(lead?.ts||quiet?.ts)||0};
  }).sort((a,b)=>Number(pinnedMatch(b.e))-Number(pinnedMatch(a.e)) ||
    Number(b.signal)-Number(a.signal) || b.ts-a.ts || Date.parse(a.e.start_ts)-Date.parse(b.e.start_ts) || a.e.id-b.e.id).map(x=>x.e);
  arrivalFrame?.track(list);
  countDropLeagues(list);pingNew(list,notify&&!snapshotFailures);
  const awaitingFirst=!list.length && document.getElementById('pace-status').dataset.pending==='true';
  document.getElementById('board-count').textContent=awaitingFirst?'—':list.length+(list.length===1?` ${slText('αγώνας')}`:` ${slText('αγώνες')}`);
  const el=document.getElementById('rows');
  const scoped=filter==='pre' || filter==='live';
  const monitored=scoped?boardMatches.filter(e=>withinSelection(e) && (filter==='pre'?upcomingMatch(e):activeLive(e))).length:0;
  const verifying=totalDropMode()&&cur!=null&&hashMatch()!=null&&eventById.has(cur)&&pricePaths.checkingTotal(cur);
  if(transientMatch!=null&&list.some(e=>e.id===transientMatch))transientMatch=null;
  const showTransient=transientMatch!=null && eventById.has(transientMatch);
  if(!verifying && !showTransient && !list.some(e=>e.id===cur)){
    if(cur!=null && linkedMatch==null && hashMatch()!=null)closeMatch();
    cur=list[0]?.id??null;
  }
  if(showTransient)cur=transientMatch;
  if(!list.length){
    if(!showTransient&&!verifying)document.body.classList.remove('match-open');
    if(awaitingFirst){
      syncRowNodes(el,[['pending',`<div class="scan-pending" role="status"><span class="sr-only">${slText('Φόρτωση…')}</span></div>`]]);
      arrivalFrame?.restore();
      return;
    }
    syncRowNodes(el,[['notice',scoped&&!top?.active()?monitorNotice(monitored):`<div class="empty"><strong>${slText('Δεν βρέθηκαν αγώνες με αυτά τα φίλτρα.')}</strong></div>`]]);
    attachQuietAction(el);arrivalFrame?.restore();
    return;
  }
  const entries=[],page=listPage(list);
  let lastSection=null;
  for(const e of page){
    const alerts=boardAlerts(e);
    const preview=dropPreview(e,alerts);
    const {line:relatedLine,books,moves:motionCount}=cardData(e,alerts);
    const priceDrop=moveMode==='drops'&&alerts.length>0&&!alerts[0].lineChanged;
    arrivalFrame?.observe(e.id,priceDrop&&alerts[0]);
    const nbooks=priceDrop?(preview?.leadBooks??bookmakerCount(alerts[0].books)):books;
    const countLabel=preview?preview.markets+' '+(preview.markets===1?slText('αγορά'):slText('αγορές')):
      motionCount?motionCount+' '+(motionCount===1?slText('κίνηση'):slText('κινήσεις')):slText('Σε παρακολούθηση');
    const shown=alerts.slice(0,1), more=alerts.length-shown.length;
    const primary=preview?.primary??alerts[0];
    const compact=preview?.summary??shown.map(a=>alertLine(a,true,e)).join('');
    const decorated=priceDrop&&top?top.decorate(e,primary,compact):compact;
    const context=priceDrop&&top?top.extra(e,primary):'';
    const display=displayFixture(alerts[0]?.fixtureSnapshot||(!alerts.length && historicFixture(e,filter==='pre'?'pre':null)?.fixtureSnapshot)||e);
    const pinned=pinnedMatch(e);
    const section=pinned?slText('Καρφιτσωμένοι αγώνες'):'';
    const title=section && section!==lastSection?`<h3 class="board-section">${section}</h3>`:'';lastSection=section;
    const status=activeLive(e)?`<span class="st live2">● LIVE <b data-score-id="${e.id}">${escapeText(scoreLabel(e))}</b></span>`:`<span class="st pre2" title="${slText('Ώρα Ελλάδας')}">${phaseLabel(e)}</span>`;
    if(title)entries.push(['heading-'+section,title]);
    entries.push([e.id,`<div class="match-row"><div tabindex="0" role="button" class="mcard ${e.id===cur?'sel':''}" data-id="${e.id}" data-sport="${escapeText(e.sport)}">
      <div class="mhead">
        <div class="mtop">${status}<span class="mcount">${countLabel}</span></div>
        <div class="mteams">${sportIcon(display.sport)}${escapeText(display.home)} — ${escapeText(display.away)}</div>
        <div class="mmeta"><span class="sr-only">${escapeText(sportNames[display.sport]||display.sport)} · </span>${escapeText(display.league)} ${nbooks?' · '+nbooks+(nbooks===1?` ${slText('στοιχηματική')}`:` ${slText('στοιχηματικές')}`)+` ${priceDrop?slText('με πτώση'):slText('με κίνηση')}`:''}</div>
      </div>
      <div class="alist">${decorated}${lineSummary(e,relatedLine)}${!preview&&more>0?`<div class="amore">+${more} ${slText('ακόμα')}</div>`:''}</div>
    </div><button type="button" class="match-pin" data-pin-id="${e.id}" aria-pressed="${pinned}" title="${pinned?slText('Ξεκαρφίτσωμα'):slText('Καρφίτσωμα')} ${slText('αγώνα')}"
      aria-label="${slText('Καρφίτσωμα αγώνα')} ${escapeText(e.home)} — ${escapeText(e.away)}"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="m15 3 6 6-3 1-3 4v3l-2 2-4-4-5 5-1-1 5-5-4-4 2-2h3l4-3z"/></svg></button>${context}${preview?.extra||''}</div>`]);
  }
  if(worldOn()&&list.length>dropLimit)entries.push(['more-drops',`<button class="fbtn" id="showMoreDrops">${slText('Περισσότερες πτώσεις')} · +${Math.min(90,list.length-dropLimit)}</button>`]);
  syncRowNodes(el,entries);attachQuietAction(el);connectDropPages(el);pricePaths.watch(el);linePaths.watch(el);
  if(!snapshotFailures)boardFallback.remember(page,lastBoardRead,boardScope(),totalDropMode()&&pricePaths.checkingTotal(),totalDropMode());
  arrivalFrame?.restore();
  if(!el.boundCards){
    el.boundCards=true;
    el.addEventListener('click',click=>{
      const pin=click.target.closest('.match-pin');
      if(pin){const event=eventById.get(Number(pin.dataset.pinId));if(event)toggleMatchPin(event);return;}
      const card=click.target.closest('.mcard');
      if(!card)return;
      cur=Number(card.dataset.id);linkedMatch=null;transientMatch=null;
      const event=eventById.get(cur);
      const stamp=boardAlerts(event)[0]?.ts || historicFixture(event,filter==='pre'?'pre':null)?.ts;
      history.replaceState({...history.state,slBoardMatch:cur,slBoardStamp:stamp??null},'','#match/'+cur);
      document.body.classList.add('match-open');renderRows();renderDetail();
    });
    el.addEventListener('keydown',key=>{
      const card=key.target.closest('.mcard');
      if(card && (key.key==='Enter'||key.key===' ')){key.preventDefault();card.click();}
    });
  }
  if(focusedPin)el.querySelector(`.match-pin[data-pin-id="${focusedPin}"]`)?.focus({preventScroll:true});
  if(focusedCard && !document.body.classList.contains('match-open'))el.querySelector(`.mcard[data-id="${focusedCard}"]`)?.focus({preventScroll:true});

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
  const head=`<th class="mkcol">${slText('Αγορά')}</th>`+bookset.map(b=>{const m=BOOKS[b]||{name:bookName(b)};const cls=m.sharp?'sharp':m.you?'you':'';
    return `<th class="r bc ${cls}"><span class="dot2" style="background:${bookColor(b)}"></span>${escapeText(bookName(b))}</th>`;}).join('');
  const body=keys.map(k=>{const A=k.split('|'),mt=A[0],sel=A[1],ln=A[2];
    const cells=bookset.map(b=>groups[k][b]);
    const label=escapeText(A[4]+' · '+marketText({period:A[3],mtype:mt,selection:sel,line:ln===''?null:ln},fixture));
    const tds=cells.map(c=>{ if(!c) return '<td class="r num faint">—</td>';
      if(isOddsLinkBook(c.book))return `<td class="r num" title="${slText('Ώρα καταγραφής')} ${shownTime(c.seen_at)}">${num(c.odds)}<br><small>${slText('Πηγή')} ${shownTime(c.source_at)}</small></td>`;
      const o=+c.odds, observed=isOddFeedsBook(c.book)?c.seen_at:c.source_at; return `<td title="${slText('Τελευταία αλλαγή')} ${clockTime(c.quote_at||c.ts)}${observed?' · '+slText('Ώρα καταγραφής')+' '+clockTime(observed):''}" class="r num${freshQuote(c)?'':' faint'}">${o.toFixed(2)}</td>`;}).join('');
    return `<tr><td class="mkcol">${label}</td>${tds}</tr>`;}).join('');
  return `<details class="card comparison"><summary>${slText('Πίνακας ανά στοιχηματική (')}${bookmakerCount(bookset)})</summary>
    <div class="cmpwrap"><table class="cmp"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></details>`;
}

function timeago(ts){ const seconds=Math.max(0,Math.floor((Date.now()-new Date(ts))/1000)); if(seconds<60)return seconds+'″'; if(seconds<3600)return Math.floor(seconds/60)+'′'; return Math.floor(seconds/3600)+` ${slText('ωρ.')}`; }

const checkedScores=new Map(), scoreCache=new Map();
function scoreData(e) {
  const sources=eventIds(e.id).flatMap(id=>[scoreCache.get(id),eventById.get(id)]);
  return sources.filter(v=>v?.score_as_of && v.score_home!=null && v.score_away!=null)
    .sort((a,b)=>Date.parse(b.score_as_of)-Date.parse(a.score_as_of))[0];
}
function scoreLabel(e){
  if(e.status!=='live') return '';
  const row=scoreData(e);
  if(!row) return slText('Σκορ —');
  const stale=Date.now()-Date.parse(row.score_as_of)>180000;
  return row.score_home+'–'+row.score_away+(row.clock?' · '+row.clock:'')+' · '+(stale?`${slText('τελευταίο')} `:'')+clockTime(row.score_as_of);
}
function showScores(e){
  for(const node of document.querySelectorAll('[data-score-id]')) if(eventIds(e.id).includes(Number(node.dataset.scoreId))){
    const row=eventById.get(Number(node.dataset.scoreId));
    if(row) node.textContent=scoreLabel(row);
  }
  if(cur===e.id){const phase=document.getElementById('phase');if(phase) phase.textContent=[phaseLabel(e),scoreLabel(e)].filter(Boolean).join(' · ');}
}
async function refreshScore(e){
  if(!activeLive(e) || document.hidden) return;
  const ids=eventIds(e.id);
  const source=ids.find(id=>eventById.get(id)?.ext_key?.startsWith('is:'));
  if(!source || Date.now()-(checkedScores.get(source)||0)<60000) return;
  checkedScores.set(source,Date.now());
  try{
    const {data,error}=await sb.functions.invoke('poll-infersports',{body:{action:'score',id:source}});
    if(!error && data?.ok && data.score?.score_as_of){scoreCache.set(source,data.score);showScores(e);}
  }catch{}
}

function leadMove(a,fixture){
  if(!a)return '';
  if(a.incident){
    const prices=reportedPrices(a,fixture);
    const previous=a.type==='reopened' && Date.parse(a.suspended_at)<Date.parse(a.ts)
      ? ` ${slText('· καταγράφηκε κλειστή στις')} `+clockTime(a.suspended_at):'';
    return `<div class="lead-label">${movementName(a)}</div><div class="lead-market">${escapeText(incidentMarket(a,fixture))}</div>
      ${prices?'<div class="incident-prices">'+escapeText(prices)+'</div>':''}
      <div class="lead-meta"><span class="lead-source">${escapeText(bookName(a.book))} · ${a.stage==='pre'?'Pre-match':'Live'}</span>
      <span class="lead-age">${slText('Παρατήρηση')} ${clockTime(a.ts)}${previous}</span></div>`;
  }
  const reversal=a.type==='reversal';
  const path=pricePaths.get(a,true),overall=path&&(a.stage==='pre'||a.wide)&&path.total<0;
  const from=overall?num(path.first):a.lineChanged?lineNumber(a.mtype,a.lf):num(reversal?a.reversal.from:a.of), to=a.lineChanged?lineNumber(a.mtype,a.lt):num(a.ot);
  const bookRows=a.books.length>1 ? a.evidence.filter((r,i,rows)=>rows.findIndex(o=>bookmakerIdentity(o.book)===bookmakerIdentity(r.book))===i) : [];
  const trail=bookRows.length ? `<div class="lead-books">${bookRows.map(r=>
    `<div class="lead-book"><span>${escapeText(bookName(r.book))}</span><b>${r.lineChanged?lineNumber(r.mtype,r.lf)+' → '+lineNumber(r.mtype,r.lt):num(r.of)+' → '+num(r.ot)}</b></div>`).join('')}</div>` : miniTrend(a);
  const step=overall&&path.middle?`<span class="lead-low">${num(path.previous)}</span><span class="lead-arrow" aria-hidden="true">→</span>`:reversal?`<span class="lead-low">${num(a.reversal.low)}</span><span class="lead-arrow" aria-hidden="true">→</span>`:'';
  const change=overall?pricePaths.signed(path.total):a.lineChanged?'':reversal?`${slText('Ανάκτηση')} `+Math.round(a.reversal.recoveredPct)+'%':a.pct.toFixed(1)+'%';
  return `<div class="lead-label">${overall?slText('Πτώση από την πρώτη καταγραφή'):movementName(a)}</div><div class="lead-market">${escapeText(marketText(a,fixture))}</div>
    <div class="lead-numbers"><span class="lead-from">${from}</span><span class="lead-arrow" aria-hidden="true">→</span>${step}<strong class="lead-to">${to}</strong>
    ${change?`<span class="lead-change">${change}</span>`:''}</div>
    ${pricePaths.detail(path,overall)}
    <div class="lead-meta"><span class="lead-source">${escapeText(bookName(a.book))}${a.books.length>1?' · '+a.books.length+` ${slText('στοιχηματικές')}`:''}</span>
    <span class="lead-age"><time datetime="${escapeText(a.ts)}">${shownTime(a.ts)}</time> ${slText('· πριν')} <span data-age="${escapeText(a.ts)}">${timeago(a.ts)}</span>${slAgo}</span></div>
    ${bookRows.length?trail:trail?'<div class="lead-trend">'+trail+'</div>':''}<div id="lead-latest" hidden></div>`;
}
function movementSequence(e,lead){
  // The legacy sequence has no subject or provider-variant identity.
  if(!lead || lead.wide===true || !['pre','live'].includes(lead.stage))return '';
  const byObservation=new Map();
  function add(row){
    const key=JSON.stringify([row.sourceId,row.book,row.period,row.mtype,row.selection,row.line,row.lf,row.lt,row.ts,row.of,row.ot,row.incident?row.type:null]);
    byObservation.set(key,row);
  }
  for(const r of observationRows(e)){
    if(globalThis.dropMarketFilter?.matches(r)===false)continue;
    if(r.archiveContext || r.stage!==lead.stage || r.lf!==r.lt || !r.period || !r.book || !r.selection ||
      (['1X2','HTFT'].includes(r.mtype)?r.lt!==null:!Number.isFinite(r.lt)))continue;
    const of=Number(r.of), ot=Number(r.ot), pct=100*(ot-of)/of;
    if(!(Number.isFinite(ot) && Number.isFinite(of) && of>1 && ot>of && pct>=F.minDrop-1e-9))continue;
    const source=eventById.get(r.sourceId);
    const baseline=r.baselineStage || (source && r.baselineAt?moveStage(source,r.baselineAt):null);
    if(baseline!==r.stage || !passMarket({book:r.book,mtype:r.mtype,line:r.lt,odds_from:of},e.sport))continue;
    add({...r,of,ot});
  }
  for(const alert of buildAlerts(e)){
    if(globalThis.dropMarketFilter?.matches(alert)===false)continue;
    if(alert.stage!==lead.stage || (alert.type==='synchronized' && moveMode!=='patterns'))continue;
    const observations=alert.evidence.length?alert.evidence:[alert];
    for(const row of observations)add(row);
  }
  const rows=[...byObservation.values()].sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts) || String(a.book).localeCompare(String(b.book))).slice(0,3).reverse();
  if(rows.length<2)return '';
  const items=rows.map(r=>{
    const score=scoreAtMove(r);
    const value=r.incident?[movementName(r),reportedPrices(r,e)].filter(Boolean).join(' · '):r.lineChanged?
      [lineNumber(r.mtype,r.lf),'→',lineNumber(r.mtype,r.lt)].join(' '):(r.ot>r.of?`${slText('Άνοδος ·')} `:'')+num(r.of)+' → '+num(r.ot);
    const market=r.incident?incidentMarket(r,e):marketText(r,e);
    return `<li><time datetime="${escapeText(r.ts)}">${clockTime(r.ts)}</time><div>
      <span class="seq-source">${escapeText(bookName(r.book))}</span> <b class="seq-value">${escapeText(value)}</b>
      <small class="seq-market">${escapeText(market)}${score?' · <span class="seq-score">'+escapeText(score)+'</span>':''}</small></div></li>`;
  }).join('');
  return `<h3>${slText('Τελευταίες παρατηρήσεις ·')} ${lead.stage==='live'?'Live':'Pre-match'}</h3><ol>${items}</ol>`;
}
function detailAlerts(e,{summary=false}={}){
 const transitory=transientMatch===e.id;
 const list=transitory?buildAlerts(e).filter(a=>a.type!=='synchronized'):boardAlerts(e);
 if(!list.length||moveMode!=='drops')return list;
 if(summary){
   // A window can start at the second quote inside a confirmed alert. Keep
   // the actual anchor and its price key, even though the alert ID is shared.
   const group=!transitory&&!list[0].lineChanged&&marketDrops(e,list)[0];
   if(!group)return list;
   return [{...group.lead,books:group.rows.map(r=>r.book),evidence:group.rows}];
 }
 // Keep the original, chronological log regardless of the count filter.
 return transitory?list:totalDropMode()||cardOddsActive()||F.maxDrop!=null?filterBoardAlerts(e,true,1,true):boardAlerts(e,true,1);
}
function renderLeadQuote(e,alert=detailAlerts(e,{summary:true})[0]){
  globalThis.moveTimeline?.refresh(e);
  const target=document.getElementById('lead-latest');
  if(!target)return;
  if(alert?.wide===true){target.hidden=true;target.textContent='';return;}
  if((alert?.book&&!bookOn(alert.book,pickerScope())) || archivedSignal(alert) || (alert?.stage==='pre' && historicalPre(e)) || (alert?.stage==='live' && !activeLive(e))){target.hidden=true;target.textContent='';return;}
  const phase={pre:'Pre-match',live:'Live'}[alert?.stage];
  const firstObservation=Date.parse(alert?.observedAt || alert?.collectedAt || alert?.ts);
  const source=eventById.get(alert?.sourceId);
  const state=source && (incidentsBy[source.id]||[]).filter(r=>r.book===alert.book && r.stage===alert.stage && r.period===alert.period &&
    r.mtype===alert.mtype && selectionLine(r.book,r.mtype,alert.selection,r.line,source.ext_key)===alert.line)
    .sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts) || Number(b.id)-Number(a.id))[0];
  const earliest=Math.max(firstObservation,state?Date.parse(state.ts):0);
  const quote=desk.id===e.id && phase && state?.kind!=='suspended' && !alert.lineChanged && alert.type!=='reversal' && desk.rows.find(r=>
    r.seen_at && r.event_id===alert.sourceId && r.book===alert.book && r.phase===phase && r.period===alert.period && r.mtype===alert.mtype &&
    r.selection===alert.selection && r.line===alert.line && Number.isFinite(Number(r.odds)) && Number(r.odds)>1 &&
    Date.parse(deskObservedAt(r))>=earliest && Date.parse(deskObservedAt(r))<=Date.now()+5000);
  target.hidden=!quote;
  if(!quote){target.textContent='';return;}
  const ts=deskObservedAt(quote), stale=isOddFeedsBook(quote.book)?!freshQuote(quote):Date.now()-Date.parse(ts)>quoteFreshMs(quote.book);
  const equalTime=Date.parse(ts)===firstObservation;
  if(equalTime && Number(quote.odds)!==alert.ot){target.hidden=true;target.textContent='';return;}
  const label=equalTime?slText('Καταγραφή σήματος'):stale?slText('Παλιά ένδειξη'):Number(quote.odds)===alert.ot?slText('Ίδια απόδοση'):slText('Νέα απόδοση');
  target.textContent=label+' · '+num(quote.odds)+' · '+bookName(quote.book)+' · '+clockTime(ts);
}
function renderDetail(refresh=false){
  const current=eventById.get(cur);
  const e=current&&displayFixture(current);
  const pad=document.getElementById('dpad');
  if(!e){ if(typeof softWatch!=='undefined')softWatch.cancel(); pad.innerHTML=''; pad.removeAttribute('data-event'); return; }
  const groupKey=e.id+'-'+sourcesFor(e).map(x=>x.id).join('-');
  if(pad.dataset.event!==String(e.id) || pad.dataset.group!==groupKey || !pad.querySelector('#market-desk')){
    pad.dataset.group=groupKey;
    pad.innerHTML=`<button id="back-board" class="fbtn">${slText('← Αγώνες')}</button>
       <div class="dhead"><div><div class="dlg">${escapeText(sportNames[e.sport]||e.sport)} · ${escapeText(e.league)} <button id="pin-league" class="pin-league" aria-label="${slText('Αγαπημένη διοργάνωση')}"></button> <button type="button" class="league-edit" id="edit-league" aria-haspopup="dialog"></button></div>
       <h2 class="dteams">${sportIcon(e.sport)}${escapeText(e.home)} — ${escapeText(e.away)}</h2></div><div class="dsc" id="phase"></div></div>
       <section id="lead-move" aria-label="${slText('Τελευταία κίνηση')}"></section>
       <details id="soft-watch" hidden><summary></summary><div class="soft-watch-body" aria-live="polite"></div></details>
       <details id="move-timeline" hidden><summary></summary><div class="mtl-body"></div></details>
       <details id="signal-info"><summary>${slText('Στοιχεία σήματος και πηγές')}</summary>
         <div class="insight-body">
           <div id="signal-timing" aria-live="polite"></div>
           <button type="button" class="fbtn" id="source-status" aria-haspopup="dialog" aria-controls="feedInfo">${slText('Κατάσταση πηγών')}</button>
         </div>
       </details>
       <details id="line-history" hidden><summary></summary><div class="mono"></div></details>
       <div id="pinnacle-drops" hidden aria-live="polite"></div>
       <section id="move-sequence" aria-label="${slText('Ακολουθία παρατηρήσεων')}"></section>
       <details class="card move-log"><summary id="log-title">${slText('Κινήσεις αγώνα')}</summary><div id="match-alerts"></div><button type="button" class="fbtn" id="match-history-more">${slText('Παλαιότερες κινήσεις αγώνα')}</button></details>
       <section class="card desk-card"><div class="ch"><h4>${slText('Αποδόσεις και ιστορικό αγοράς')}</h4></div><div id="market-desk">${slText('Φόρτωση αποδόσεων…')}</div></section>
       <div id="all-quotes"></div><details class="card comparison" id="match-exchanges"><summary>${slText('Αποδόσεις ανταλλακτηρίων')}</summary><div class="body" data-exchange-body></div></details><section id="match-turnover" class="card desk-card" aria-label="${slText('Τζίρος ανταλλακτηρίων')}"></section>`;
    pad.dataset.event=String(e.id);
    document.getElementById('back-board').onclick=()=>{closeMatch();renderRows();renderDetail();};
  }
  const pin=document.getElementById('pin-league');
  const starred=sourcesFor(e).filter(x=>favorites.has(leagueKey(x)));
  pin.textContent=starred.length?'★':'☆';pin.setAttribute('aria-pressed',String(!!starred.length));
  const editLeague=document.getElementById('edit-league');
  pin.hidden=editLeague.hidden=!leagueScope.named(e);
  pin.onclick=()=>{leagueLists.edit(starred.length?starred:[e],'favorite',!starred.length);refreshLeagueLists();};
  editLeague.textContent=leagueLists.lower(e)?slText('Μικρές λίγκες')+' ⚙':slText('Λίστες')+' ⚙';
  editLeague.title=slText('Διαχείριση λίστας για τη διοργάνωση');
  editLeague.onclick=()=>window.openLeagueManager('all',e);
  showScores(e); if(!e.wideOnly)refreshScore(e);
  const selectedAlerts=detailAlerts(e);
  const primary=detailAlerts(e,{summary:true})[0];
  const legacy=primary?[primary,...selectedAlerts]:selectedAlerts;
  linePaths.detail(e,primary?.wide?[]:legacy.filter(row=>row.wide!==true));
  const lead=document.getElementById('lead-move');lead.hidden=!primary;lead.innerHTML=leadMove(primary,e);renderLeadQuote(e,primary);
  globalThis.moveTimeline?.attach(e,primary);
  matchInsights.attach(e,legacy.some(row=>row.wide===true)?null:primary);
  if(typeof softWatch!=='undefined')softWatch.attach(e,primary?.wide?null:primary);
  document.getElementById('move-sequence').innerHTML=movementSequence(e,primary);
  document.getElementById('log-title').textContent=slText('Κινήσεις αγώνα (')+selectedAlerts.length+')';
  document.getElementById('match-alerts').innerHTML=selectedAlerts.map(a=>alertLine(a,false,e)).join('') || `<div class="amore">${slText('Δεν υπάρχουν κινήσεις με τα επιλεγμένα φίλτρα.')}</div>`;
  if(e.wideOnly){
    // The local fixture ID has no counterpart in the legacy event tables.
    // Keep the provider-scoped Markets launcher, never request unrelated history.
    for(const id of ['market-desk','match-history-more','pinnacle-drops','all-quotes','match-exchanges','match-turnover']){
      document.getElementById(id).hidden=true;
    }
    return;
  }
  updateMatchArchiveControl();
  globalThis.renderPinnacleDrops?.(e);
  globalThis.renderExchangeQuotes?.(e);
  globalThis.renderMatchTurnover?.(e);
  openDesk(e,refresh);
}

const EVENT_FIELDS='id,ext_key,home,away,league,start_ts,status,sport,updated_at,last_move_ts,score_home,score_away,clock,score_as_of';
const RAW_WINDOW=10*60000;
let cursor=null,incidentCursor=null,incidentsReadable=true,checking=false,lastSnapshot=0,lastDeskRefresh=0;
let nextStatExpiry=Infinity;
function refreshStats(){
  const now=Date.now(),cutoff=now-RAW_WINDOW;
  let count=0,last=0;
  nextStatExpiry=Infinity;
  for(const rows of Object.values(movesBy))for(const m of rows){
    const ts=Date.parse(m.source_at||m.ts);
    if(!Number.isFinite(ts)||ts>now+5000)continue;
    last=Math.max(last,ts);
    if(ts>cutoff){count++;nextStatExpiry=Math.min(nextStatExpiry,ts+RAW_WINDOW);}
  }
  document.getElementById('st-moves').textContent=count;
  const latest=document.getElementById('st-last');
  latest.textContent=last?timeago(last):'—';
  if(last)latest.dataset.age=new Date(last).toISOString();else delete latest.dataset.age;
}
function syncBoardControls(){
  syncDropMode();alertCache.clear();
  globalThis.dropMarketFilter?.sync();
  document.getElementById('match-search').value=searchText;
  document.getElementById('imminent').checked=nextHourActive();
  document.getElementById('lower-only').checked=F.lowerLeagues;
  document.getElementById('only-confirmed').checked=confirmedOnly;
  document.getElementById('confirmed-label').hidden=moveMode==='drops';
  const dropBooks=document.getElementById('drop-books');
  dropBooks.hidden=moveMode!=='drops';
  dropBooks.value=String(minimumDropBooks());
  document.getElementById('favorites-filter').checked=favoritesOnly;
  const sports=document.getElementById('sport-filter');
  for(const sport of selectedSports)if(![...sports.options].some(o=>o.value===sport))
    sports.add(new Option(sportOptionLabel(sport),sport));
  sports.value=sportFilter;
  document.getElementById('filt').title=`${slText('Φίλτρα σημάτων ·')} `+sportSelectionLabel();
  document.getElementById('drop-basis').value=F.dropBasis;
  document.getElementById('quick-drop').value=F.minDrop;
  document.getElementById('quick-drop-label').hidden=moveMode!=='drops';
  document.getElementById('board-title').textContent={pre:slText('Πριν από την έναρξη'),live:slText('Σε εξέλιξη'),history:slText('Ιστορικό'),signals:slText('Όλα τα σήματα'),all:slText('Όλοι οι αγώνες')}[filter];
  document.getElementById('imminent-label').hidden=filter==='history';
  document.getElementById('imminent-label').title=slText('Μόνο αγώνες που ξεκινούν στα επόμενα 60 λεπτά');
  document.getElementById('quiet-label').hidden=filter==='signals';
  document.getElementById('quiet').checked=includeQuiet;
  for(const button of document.querySelectorAll('#tabs button[data-f]')){
    const active=button.dataset.f===filter; button.classList.toggle('on',active); button.setAttribute('aria-pressed',String(active));
  }
  for(const button of document.querySelectorAll('.move-modes button')) button.setAttribute('aria-pressed',String(button.dataset.mode===moveMode));
}
function updateBoard(refreshDesk=false) {
  refreshStats(); renderRows(true); renderDetail(refreshDesk);
  if(refreshDesk) lastDeskRefresh=Date.now();
}
function boardScope(forScroll=false){
  // Match the exact board settings without copying search text or personal lists into the snapshot.
  const settings=JSON.stringify([filter,sportScope(),searchText,moveMode,worldOn(),F,minimumDropBooks(),
    confirmedOnly,includeQuiet,includeLineOnly,nextHourActive(),favoritesOnly,forScroll?null:[...pinnedIds],
    (favoritesOnly||F.lowerLeagues)&&leagueLists.snapshot(),document.getElementById('sudden-only').checked,
    document.getElementById('drop-order').value,globalThis.prematchBoard?.active()?document.getElementById('sl-top-filter')?.value:'']);
  let hash=2166136261;
  for(let i=0;i<settings.length;i++)hash=Math.imul(hash^settings.charCodeAt(i),16777619);
  return String(hash);
}
// Only race reads, never state updates. Some clients can stay pending even after abort().
async function boardRead(read,timeout=12000,maxTime=timeout){
  const controller=new AbortController();
  const until=Date.now()+maxTime;
  let timer,progress;
  const deadline=new Promise((_,reject)=>{
    progress=()=>{
      if(controller.signal.aborted)return;
      clearTimeout(timer);
      timer=setTimeout(()=>reject(new Error('Board read timed out')),Math.min(timeout,Math.max(0,until-Date.now())));
    };
    progress();
  });
  try{return await Promise.race([read(controller.signal,progress),deadline]);}
  catch(error){controller.abort();throw error;}
  finally{clearTimeout(timer);}
}
function boardPages(signal,build){
  return paged(()=>{
    if(signal.aborted)throw new Error('Board read cancelled');
    return build().abortSignal(signal);
  });
}
async function missingEvents(rows,known,signal){
  const ids=[...new Set(rows.map(r=>r.event_id).filter(id=>!known.has(id)))];
  const found=[];
  for(let i=0;i<ids.length;i+=100){
    if(signal.aborted)throw new Error('Board read cancelled');
    const {data,error}=await sb.from('events').select(EVENT_FIELDS).in('id',ids.slice(i,i+100)).abortSignal(signal);
    if(error) throw error;
    found.push(...data);
  }
  return found;
}
function rawQuery(cutoff){
  return sb.from('line_moves').select('*').gte('ts',cutoff);
}
async function readIncidents(cutoff,{after=null,until=null}={}){
  try{
    return await boardRead(signal=>boardPages(signal,()=>{
      let q=sb.from('market_incidents').select('id,event_id,book,period,mtype,line,stage,kind,ts,suspended_at,prices,score_home,score_away,score_as_of,clock').gte('ts',cutoff);
      if(after!=null)q=q.gt('id',after);
      if(until)q=q.lte('ts',until);
      return q.order('id');
    }),4000);
  }catch{return null;}
}
let pairBusy=false, nextPairRead=0, snapshotFailures=0, retryAt=0,lastBoardRead=0,boardRevision=0;
function retryBoard(){
  if(!sb)return location.reload();
  if(!loading&&!checking)return load();
}
document.getElementById('board-retry').onclick=retryBoard;
function boardFailure(){
  snapshotFailures++;
  retryAt=Date.now()+Math.min(30000,4000*2**(snapshotFailures-1));
  const src=document.getElementById('src');
  src.textContent=archiveSnapshotReady?slText('καθυστέρηση ενημέρωσης'):slText('αναμονή σύνδεσης');
  src.classList.remove('live');
  document.documentElement.classList.add('board-delayed');
  if(!archiveSnapshotReady){renderRows();return;}
  document.getElementById('board-warning-label').textContent=[
    slText('Οι τιμές μπορεί να έχουν αλλάξει.'),slText('Τελευταία ενημέρωση'),clockTime(lastBoardRead)
  ].join(' ');
  document.getElementById('board-warning').hidden=false;
}
function boardSuccess(incidentPage,full=false){
  lastBoardRead=Date.now();
  const lostIncidents=incidentsReadable&&incidentPage===null;
  incidentsReadable=incidentPage!==null;
  if(lostIncidents&&!full)desk.updateBest?.();
  document.getElementById('incident-health').hidden=incidentsReadable;
  if(full){
    lastSnapshot=lastBoardRead;snapshotFailures=0;retryAt=0;
    document.documentElement.classList.remove('board-delayed');
    document.getElementById('board-warning').hidden=true;
    boardFallback.clear(document.getElementById('board-fallback'));
    const src=document.getElementById('src');
    src.textContent=slText('συνδεδεμένο');src.classList.add('live');
  }
  document.getElementById('snapshot-time').textContent=slText('ανάγνωση')+' '+clockTime(lastBoardRead);
}
// Cross-book grouping is optional. Only replace a complete, sorted set of pairs.
async function refreshPairs(){
  if(pairBusy || !archiveSnapshotReady || Date.now()<nextPairRead)return;
  pairBusy=true;
  const status=document.getElementById('pair-health');
  try{
    const pairs=await boardRead(signal=>boardPages(signal,()=>sb.from('v_match').select('is_id,xbet_id').order('is_id').order('xbet_id')));
    nextPairRead=Date.now()+90000;
    status.hidden=true;
    if(pairs.length===hotPairs.length && pairs.every((p,i)=>p.is_id===hotPairs[i].is_id && p.xbet_id===hotPairs[i].xbet_id))return;
    hotPairs=pairs;
    refreshEventIndex();alertCache.clear();renderRows(false,true);renderDetail();
  }catch{
    nextPairRead=Date.now()+30000;
    status.hidden=false;
  }finally{pairBusy=false;}
}
// The full schedule can contain source IDs outside the board window.
// Only load the group the user opens, and re-check its identity in indexMatches.
const scheduleIds=new Map();
// On busy evenings the 12 h view exceeds 20,000 signals. Keep a single
// time ceiling across pages, and publish only after every page succeeds.
async function readBoardSignals(signal,progress){
  const query=(options)=>sb.from('v_board_signals').select('*',options)
    .order('ts_now',{ascending:false}).order('id').abortSignal(signal);
  const {data:first,count,error}=await query({count:'exact'}).range(0,999);
  if(error)throw error;
  if(signal.aborted)throw new Error('Board read cancelled');
  // Some proxies omit Content-Range. Keep the existing uncapped pager if
  // we cannot determine the total or the server's actual page size.
  if(!Number.isSafeInteger(count)){
    if(first.length<500)return first;
    return boardPages(signal,()=>sb.from('v_board_signals').select('*')
      .order('ts_now',{ascending:false}).order('id'));
  }
  if(first.length>=count)return first;
  if(!first.length)throw new Error('Missing first signal page');
  const size=first.length,pages=[first],ceiling=first[0].ts_now;
  let offset=size;
  async function worker(){
    while(offset<count){
      if(signal.aborted)throw new Error('Board read cancelled');
      const start=offset;
      offset+=size;
      const {data,error}=await query().lte('ts_now',ceiling).range(start,start+size-1);
      if(error)throw error;
      pages[start/size]=data;
      progress?.();
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  // Signals can leave the rolling view while we read it. Keep the newest
  // occurrence of each ID even if the offset shifted between requests.
  const unique=new Map();
  for(const rows of pages)for(const row of rows)if(!unique.has(row.id))unique.set(row.id,row);
  return [...unique.values()];
}
async function readWholeBoard(signal,now,cutoff,target,progress){
  const [ev,sg,mv,linkEvent,upcoming,incidentRows]=await Promise.all([
    boardPages(signal,()=>sb.from('events').select(EVENT_FIELDS).in('status',['pre','live','ended'])
      .gte('updated_at',new Date(now-15*60000).toISOString()).order('id')),
    readBoardSignals(signal,progress),
    boardPages(signal,()=>rawQuery(cutoff).lte('ts',new Date(now).toISOString()).order('id')),
    target?boardRead(s=>sb.from('events').select(EVENT_FIELDS).eq('id',target).abortSignal(s).maybeSingle(),4000).catch(()=>null):null,
    boardPages(signal,()=>sb.from('events').select(EVENT_FIELDS).eq('status','pre')
      .gte('start_ts',new Date(now).toISOString()).lte('start_ts',new Date(now+Math.max(1,F.hoursMax)*3600000).toISOString()).order('id')),
    readIncidents(cutoff,{until:new Date(now).toISOString()})
  ]);
  const nextEvents=new Map([...upcoming,...ev].map(e=>[e.id,e]));
  if(linkEvent?.data)nextEvents.set(linkEvent.data.id,linkEvent.data);
  const statuses=incidentRows??Object.values(incidentsBy).flat().filter(r=>Date.parse(r.ts)>=Date.parse(cutoff));
  const linked=(scheduleIds.get(target)||[]).map(event_id=>({event_id}));
  for(const e of await missingEvents(mv.concat(statuses,sg,linked),nextEvents,signal))nextEvents.set(e.id,e);
  return {nextEvents,sg,mv,incidentRows,statuses};
}
async function load(){
  if(loading)return;
  loading=true;
  boardRevision++;
  document.getElementById('board-retry').disabled=true;
  if(archiveSnapshotReady && Date.now()-lastSnapshot>RAW_WINDOW)activeArchiveKey='';
  const target=linkedMatch || hashMatch();
  try{
    const now=Date.now(), cutoff=new Date(now-RAW_WINDOW).toISOString();
    const {nextEvents,sg,mv,incidentRows,statuses}=await boardRead(
      (signal,progress)=>readWholeBoard(signal,now,cutoff,target,progress),12000,30000);
    const nextSignals={}, nextMoves={}, nextIncidents={};
    for(const r of statuses)(nextIncidents[r.event_id]??=[]).push(r);
    for(const r of sg){
      (nextSignals[r.event_id]??=[]).push(r);
      if(!nextEvents.has(r.event_id)) nextEvents.set(r.event_id,{id:r.event_id,home:r.home,away:r.away,league:r.league,
        status:r.status,sport:r.sport,start_ts:r.start_ts,last_move_ts:r.ts_now});
    }
    for(const r of mv) (nextMoves[r.event_id]??=[]).push(r);
    retainExpired(movesBy,'move',cutoff);retainExpired(incidentsBy,'incident',cutoff);
    const removedLogs={};
    for(const [id,rows] of Object.entries(signalsBy)){
      const current=new Set((nextSignals[id]||[]).map(r=>r.id));
      const removed=rows.filter(r=>!current.has(r.id));
      if(removed.length)removedLogs[id]=removed;
    }
    retainExpired(removedLogs,'logged',new Date(now+60000).toISOString());
    hotEvents=nextEvents;signalsBy=nextSignals;movesBy=nextMoves;incidentsBy=nextIncidents;
    refreshEventIndex();alertCache.clear();archiveSnapshotReady=true;
    cursor=mv.length?mv[mv.length-1].id:null;
    if(incidentRows)incidentCursor=incidentRows.at(-1)?.id??null;
    document.getElementById('st-steams').textContent=sg.length;
    const sportList=document.getElementById('sport-filter');
    const savedSports=savedSportNames(boardPrefs.sportProfiles);
    const types=[...new Set(['futbol','basket','table_tennis',...selectedSports,...events.map(e=>e.sport),...savedSports].filter(Boolean))];
    sportList.replaceChildren(...['',...types].map(sport=>new Option(sportOptionLabel(sport),sport)));
    sportList.value=sportFilter;
    if(linkedMatch!=null && linkedMatch===target)await resolveMatchLink();
    boardSuccess(incidentRows,true);
    updateBoard(true);
    void refreshPairs();
  }catch{
    boardFailure();
  }finally{
    loading=false;
    document.getElementById('board-retry').disabled=false;
    if(linkedMatch!=null && linkedMatch!==target)load();
  }
}
async function resolveMatchLink(){
  const requested=linkedMatch;
  if(requested==null)return;
  let id=canonicalIds.get(requested)??requested;
  const marked=history.state?.slBoardMatch===requested;
  let listed=visible().some(e=>e.id===id);
  if(!listed || (marked && history.state?.slBoardStamp && !boardAlerts(eventById.get(id)||{id}).length)){
    const state=archiveScope(eventById.get(id)||{id});
    const times=[new Date().toISOString()];
    if(marked && history.state?.slBoardStamp)times.push(history.state.slBoardStamp);
    for(const before of times){
      try{
        const {data,error}=await boardRead(signal=>sb.rpc('board_signal_archive',{...state.params,
          p_event_ids:eventIds(id),p_stage:marked?state.params.p_stage:null,p_mode:marked?state.params.p_mode:'any',
          p_include_quiet:marked?includeQuiet:true,p_before_ts:before,p_before_id:null,p_limit:180}).abortSignal(signal),4000);
        if(!error && Array.isArray(data?.rows)){
          unpackArchive(data);refreshEventIndex();alertCache.clear();id=canonicalIds.get(requested)??requested;
          if(!marked || visible().some(e=>e.id===id))break;
        }
      }catch{break;}
    }
    if(linkedMatch!==requested || hashMatch()!==requested)return;
    listed=visible().some(e=>e.id===id);
  }
  linkedMatch=null;
  if(!eventById.has(id) || (marked && !listed && !(totalDropMode()&&pricePaths.checkingTotal(id)))){closeMatch();return;}
  cur=id;transientMatch=listed||marked?null:id;
  document.body.classList.add('match-open');
}
window.addEventListener('hashchange',async ()=>{
  transientMatch=null; linkedMatch=hashMatch();
  if(linkedMatch==null){closeMatch();renderRows();renderDetail();return;}
  if(eventById.has(linkedMatch)&&!scheduleIds.get(linkedMatch)?.some(id=>!eventById.has(id))){await resolveMatchLink();renderRows();renderDetail();}
  else load();
});
document.getElementById('tabs').addEventListener('click',e=>{
  const button=e.target.closest('button[data-f]');
  if(button&&globalThis.pauseView?.navigate(button.dataset.f))return;
  if(!button || button.dataset.f===filter) return;
  closeMatch();filter=button.dataset.f;restoreTabOptions();
  document.querySelector('.board').scrollTop=0;
  applyBoardPrefs();
});
document.querySelector('.move-modes').onclick=e=>{
  const button=e.target.closest('button');
  if(!button)return;
  moveMode=button.dataset.mode;applyBoardPrefs();
};
setInterval(()=>{
  if(document.hidden)return;
  const now=new Date();
  document.getElementById('clk').textContent=athens.clock(now);
  if(now.getTime()>=nextPhaseChange){
    refreshEventIndex();alertCache.clear();renderRows(false,true);renderDetail();
  }
  if(now.getSeconds()%5===0)for(const age of document.querySelectorAll('[data-age]'))age.textContent=timeago(age.dataset.age);
},1000);
document.getElementById('clk').textContent=athens.clock(Date.now());
syncBoardControls();
load();
async function readBoardChanges(signal,cutoff){
  const [fresh,incidentPage]=await Promise.all([boardPages(signal,()=>{
    let q=rawQuery(cutoff);
    if(cursor!=null)q=q.gt('id',cursor);
    return q.order('id');
  }),incidentsReadable?readIncidents(cutoff,{after:incidentCursor}):null]);
  const newStatuses=incidentPage??[];
  if(!fresh.length && !newStatuses.length)return {fresh,incidentPage,newStatuses};
  const known=new Map(events.map(e=>[e.id,e]));
  // A first live observation can precede the next schedule refresh.
  for(const row of fresh)if(row.stage==='live' && known.get(row.event_id)?.status==='pre')known.delete(row.event_id);
  const more=await missingEvents(fresh.concat(newStatuses),known,signal);
  return {fresh,incidentPage,newStatuses,more};
}
async function checkUpdates(){
  if(document.hidden||checking||loading)return;
  checking=true;
  const revision=boardRevision;
  try{
    if(retryAt && Date.now()<retryAt)return;
    if(retryAt || !archiveSnapshotReady || Date.now()-lastSnapshot>=30000){await load(); return;}
    void refreshPairs();
    const cutoff=new Date(Date.now()-RAW_WINDOW).toISOString();
    const {fresh,incidentPage,newStatuses,more}=await boardRead(signal=>readBoardChanges(signal,cutoff),8000);
    // Opening a linked fixture can start a full reload while this request is in flight.
    if(revision!==boardRevision)return;
    boardSuccess(incidentPage);
    if(!fresh.length && !newStatuses.length){if(Date.now()>=nextStatExpiry)refreshStats();return;}
    if(more.length){for(const e of more)hotEvents.set(e.id,e);refreshEventIndex();alertCache.clear();}
    for(const r of fresh){
      (movesBy[r.event_id]??=[]).push(r);
      alertCache.delete(canonicalIds.get(r.event_id)??r.event_id);
    }
    for(const r of newStatuses){
      (incidentsBy[r.event_id]??=[]).push(r);alertCache.delete(canonicalIds.get(r.event_id)??r.event_id);
    }
    retainExpired(movesBy,'move',cutoff);retainExpired(incidentsBy,'incident',cutoff);
    const minTs=Date.parse(cutoff);
    for(const records of [movesBy,incidentsBy])for(const [id,rows] of Object.entries(records))if(rows.some(r=>Date.parse(r.ts)<minTs)){
      records[id]=rows.filter(r=>Date.parse(r.ts)>=minTs);alertCache.delete(canonicalIds.get(Number(id))??Number(id));
    }
    if(fresh.length)cursor=fresh.at(-1).id;
    if(newStatuses.length)incidentCursor=newStatuses.at(-1).id;
    const refreshDesk=fresh.concat(newStatuses).some(r=>cur!=null && eventIds(cur).includes(r.event_id)) && Date.now()-lastDeskRefresh>10000;
    updateBoard(refreshDesk);
  }catch{
    if(revision===boardRevision)boardFailure();
  }finally{checking=false;}
}
setInterval(checkUpdates,2000);
window.addEventListener('online',()=>{if(snapshotFailures&&!document.hidden)retryBoard();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){retryAt=Date.now();checkUpdates();}});

// Preserve the saved theme on this device.
(function(){
  try{if(localStorage.getItem('sl-theme')==='light')document.documentElement.removeAttribute('data-theme');}catch{}
  const btn=document.getElementById('theme');
  if(btn) btn.onclick=()=>{ const dark=document.documentElement.getAttribute('data-theme')==='dark';
    if(dark)document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme','dark');
    try{localStorage.setItem('sl-theme',dark?'light':'dark');}catch{}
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
const feedBooks=new Set();
let fetchingBooks=false, lastBookFetch=0;
function registerFeedBooks(rows){
  for(const row of rows){
    const code=row?.book;
    if(!validBookCode(code))continue;
    const existing=bookInfo(code), prefixed=/^(OF|OL|PL)_/.test(code);
    const feed=!prefixed && typeof row.feed==='string' && row.feed.trim()?row.feed.trim():bookFeed(code);
    const label=feedLabels[code]||(typeof row.label==='string'?row.label.trim():'');
    const name=prefixed&&label?label+' · '+feed:existing?.name||label||bookName(code);
    BOOKS[code]={...existing,name,via:existing?.via||feed};
    feedBooks.add(code);
  }
}
async function loadFeedBooks(){
  if(!sb?.rpc || fetchingBooks || Date.now()-lastBookFetch<60000)return;
  fetchingBooks=true;
  try {
    const signal=globalThis.AbortSignal?.timeout?.(6000);
    const data=await paged(()=>{
      const request=sb.rpc('feed_book_list');
      return signal?request.abortSignal(signal):request;
    });
    if(!data.length)return;
    registerFeedBooks(data);
    lastBookFetch=Date.now();
    const picker=document.querySelector('#fpanel:not([hidden]) .book-filter');
    if(picker)renderBookOptions(picker);
  } catch {
    // Older servers can still use the built-in list and observed prices.
  } finally { fetchingBooks=false; }
}
function filterBooks(){
  const seen=new Set(feedBooks.size?feedBooks:[...BOOK_UNIVERSE,...Object.keys(BOOKS)]);
  const scope=pickerScope();
  for(const code of scope.books||scope.excludedBooks||[])seen.add(code);
  for(const rows of Object.values(signalsBy))rows.forEach(s=>seen.add(s.book));
  for(const rows of Object.values(movesBy))rows.forEach(s=>seen.add(s.book));
  desk.rows.forEach(s=>seen.add(s.book));
  return [...seen].filter(validBookCode).sort((a,b)=>bookName(a).localeCompare(bookName(b)));
}
function bookOption(code){
  const name=bookName(code).split(' · ')[0], feed=bookFeed(code);
  const suffix=isOddsLinkBook(code)?' · '+slText('ανά ώρα'):'';
  const checked=bookOn(code,pickerScope());
  return `<label class="fchip${checked?' on':''}" data-feed="${escapeText(feed)}">
    <input class="fbk" type="checkbox" value="${escapeText(code)}"${checked?' checked':''}>
    <span>${escapeText(name)}<small>${escapeText(feed+suffix)}</small></span></label>`;
}
function bookPicker(){
  const search=slEnglish?'Bookmaker or feed':'Εταιρεία ή πηγή';
  return `<div class="book-filter">
    <div class="book-search">
      <input type="search" aria-label="${search}" placeholder="${search}">
      <select aria-label="${slEnglish?'Feed':'Πηγή'}"></select>
    </div>
    <div class="book-actions">
      <button type="button" class="fbtn" data-check="all"></button>
      <button type="button" class="fbtn" data-check="none"></button>
      <span role="status"></span>
    </div>
    <div class="book-choices"></div>
  </div>`;
}
function renderBookOptions(picker){
  const books=filterBooks(), select=picker.querySelector('select'), prev=select.value;
  const feeds=[...new Set(books.map(bookFeed))].sort();
  select.innerHTML=`<option value="">${slEnglish?'All feeds':'Όλες οι πηγές'}</option>`+
    feeds.map(feed=>`<option${feed===prev?' selected':''}>${escapeText(feed)}</option>`).join('');
  const list=picker.querySelector('.book-choices');
  const focused=list.contains(document.activeElement)?document.activeElement.value:null;
  list.innerHTML=books.map(bookOption).join('');
  updateBookSearch(picker);
  if(focused)[...list.querySelectorAll('input')].find(input=>input.value===focused)?.focus({preventScroll:true});
}
function updateBookSearch(picker){
  const q=picker.querySelector('input[type="search"]').value.trim().toLowerCase();
  const feed=picker.querySelector('select').value, scoped=!!(q||feed);
  let count=0, selected=0;
  for(const chip of picker.querySelectorAll('.fchip')){
    const input=chip.querySelector('input');
    chip.hidden=(feed!==''&&chip.dataset.feed!==feed) ||
      !(bookName(input.value)+' '+bookFeed(input.value)+' '+input.value).toLowerCase().includes(q);
    if(!chip.hidden){count++;if(input.checked)selected++;}
  }
  const [all,none]=picker.querySelectorAll('button');
  all.textContent=scoped?(slEnglish?'Select results':'Επιλογή όλων'):(slEnglish?'All':'Όλες');
  none.textContent=scoped?(slEnglish?'Clear results':'Αποεπιλογή'):(slEnglish?'None':'Καμία');
  all.disabled=none.disabled=!count;
  globalThis.classicFilters?.bookSummary(picker);
  picker.querySelector('[role=status]').textContent=count?selected+' / '+count:(slEnglish?'No matches':'Χωρίς αποτέλεσμα');
  return scoped;
}
// Preserve old explicit allowlists. “All” includes future companies, while
// “None” starts an explicit list. Narrowing a search never resets hidden rows.
function selectBooks(codes,checked,entireList){
  const scope=pickerScope();
  if(entireList){
    scope.books=checked?null:[];
    scope.excludedBooks=[];
    return;
  }
  const explicit=Array.isArray(scope.books), keys=new Set(explicit?scope.books:scope.excludedBooks);
  for(const code of codes)if(explicit===checked)keys.add(code);else keys.delete(code);
  if(explicit)scope.books=[...keys];else scope.excludedBooks=[...keys];
}
function bindBookPicker(el){
  const picker=el.querySelector('.book-filter');
  renderBookOptions(picker);
  picker.oninput=picker.onchange=e=>{
    e.stopPropagation();
    if(e.target.classList.contains('fbk')){
      if(e.type!=='change')return;
      selectBooks([e.target.value],e.target.checked,false);
      e.target.closest('.fchip').classList.toggle('on',e.target.checked);
      refreshPanel();
    }else picker.querySelector('.book-choices').scrollTop=0;
    updateBookSearch(picker);
  };
  picker.onclick=e=>{
    const action=e.target.dataset.check;
    if(!action)return;
    const scoped=updateBookSearch(picker), checked=action==='all';
    const rows=[...picker.querySelectorAll('.fchip:not([hidden]) input')];
    selectBooks(rows.map(r=>r.value),checked,!scoped);
    for(const input of rows){
      input.checked=checked;
      input.closest('.fchip').classList.toggle('on',checked);
    }
    updateBookSearch(picker);
    refreshPanel();
  };
  loadFeedBooks();
}
const feedLabels={PL_ONEXBET:'1xBet',PL_SPORT888:'888sport',PL_BETONLINEAG:'BetOnline.ag',
  PL_BETFAIR_EX:'Betfair Exchange',PL_THESCOREBET:'theScore Bet',PL_MERKURXBET:'MerkurXtip',
  OL_THESCORE:'theScore Bet',OL_BETFAIR:'Betfair Exchange',OL_BETONLINE:'BetOnline',
  OL_888SPORT:'888sport',OL_1XBET:'1xBet'};
loadFeedBooks();
function buildFilterPanel(){
  const additional=moveMode==='drops'?fchip('fmk-other','other',slText('Άλλες αγορές'),otherMarketsOn()):'';
  const mk=[['HDP',slText('Χάντικαπ')],['TOT',slText('Σύνολα (Over/Under)')],['1X2',slText('Τελικό αποτέλεσμα (1Χ2)')],['HTFT',slText('Ημίχρονο / Τελικό')+' (1/2 · 2/1)'],['COR',slText('Κόρνερ')],['CRD',slText('Κάρτες')]].map(a=>fchip('fmk',a[0],a[1],F.markets.includes(a[0]))).join('');
  const lt=[['Q',slText('Τέταρτα (0.25, 0.75)')],['H',slText('Μισές (0.5, 1.5)')],['W',slText('Ακέραιες (0, 1, 2)')]].map(a=>fchip('flt',a[0],a[1],F.lineTypes.includes(a[0]))).join('');
  const el=document.getElementById('fpanel');
  // Replacing a focused number input can emit a final change from the previous sport.
  el.oninput=el.onchange=null;
  el.innerHTML=`
    <details class="cf-fold" id="cf-books"><summary>${slText('Στοιχηματικές')}<span id="cf-books-count"></span></summary>${bookPicker()}</details>
    <details class="cf-fold" id="cf-more"${worldOn()?' hidden':''}><summary>${slEnglish?'Markets, handicaps & kickoff':'Αγορές, χάντικαπ & ώρα έναρξης'}</summary>
    <div class="frow"><span class="flab">${slText('Αγορές')}</span><div class="fset">${mk}${additional}</div></div>
    <div class="frow"><span class="flab">${slText('Τύπος γραμμής')}</span><div class="fset">${lt}</div></div>
    <div class="frow"><span class="flab">${slText('Χάντικαπ ποδοσφαίρου')}</span><div class="fset">${fnum('flMin',F.lineMin)}<span class="fdash">–</span>${fnum('flMax',F.lineMax)}<span class="funit">${slText('γκολ · 0 στο μέγιστο = χωρίς όριο')}</span></div></div>
    <div class="frow"><span class="flab">${slText('Χάντικαπ μπάσκετ')}</span><div class="fset">${fnum('fbasketMax',F.basketLineMax)}<span class="funit">${slText('μέγιστοι πόντοι · 0 = όλες οι γραμμές')}</span></div></div>
    <div class="frow"><span class="flab">${slText('Ώρες έως την έναρξη')}</span><div class="fset">${fnum('fhMin',F.hoursMin)}<span class="fdash">–</span>${fnum('fhMax',F.hoursMax)}<span class="funit">${slText('ώρες · για την επόμενη ώρα επίλεξε 0–1')}</span></div></div>
    </details>`;
  el.oninput=el.onchange=readPanel;
  el.querySelectorAll('.fchip input').forEach(cb=>cb.addEventListener('change',()=>cb.closest('.fchip').classList.toggle('on',cb.checked)));
  bindBookPicker(el);

}
function readPanel(){
  const el=document.getElementById('fpanel');
  const other=el.querySelector('.fmk-other');
  if(other)F.otherMarkets=other.checked;
  F.markets=[...el.querySelectorAll('.fmk:checked')].map(x=>x.value);
  F.lineTypes=[...el.querySelectorAll('.flt:checked')].map(x=>x.value);
  const g=id=>parseFloat((document.getElementById(id)||{}).value);
  if(!isNaN(g('fbasketMax'))) F.basketLineMax=Math.max(0,g('fbasketMax'));
  if(!isNaN(g('flMin'))) F.lineMin=g('flMin'); if(!isNaN(g('flMax'))) F.lineMax=g('flMax');
  if(!isNaN(g('fhMin'))) F.hoursMin=g('fhMin'); if(!isNaN(g('fhMax'))) F.hoursMax=g('fhMax');

  refreshPanel();
}
function refreshPanel(){
  if(transientMatch!=null)closeMatch();
  saveBoardPrefs(); alertCache.clear(); renderRows(); renderDetail();
}
document.getElementById('drop-basis').onchange=e=>{
  F.dropBasis=e.target.value==='signal'?'signal':'total';
  lastDropQuery='';
  document.querySelector('.board').scrollTop=0;
  applyBoardPrefs();
};
const quickDrop=document.getElementById('quick-drop');
quickDrop.oninput=quickDrop.onchange=e=>{
  const input=e.target;
  if(!input.value || !input.validity.valid){if(e.type==='change')input.value=F.minDrop;return;}
  if(F.minDrop===input.valueAsNumber)return;
  F.minDrop=input.valueAsNumber;
  if(F.maxDrop!=null&&F.minDrop>F.maxDrop)F.maxDrop=null;
  if(transientMatch!=null)closeMatch();
  saveBoardPrefs();alertCache.clear();renderRows();renderDetail();
};
document.getElementById('match-search').oninput=e=>{searchText=e.target.value;applyBoardPrefs();};
document.getElementById('imminent').onchange=e=>changeHourFilter(e.target.checked);
document.getElementById('lower-only').onchange=e=>{F.lowerLeagues=e.target.checked;applyBoardPrefs();};
document.getElementById('drop-books').onchange=e=>{
  setDropBooks(Number(e.target.value));
  document.querySelector('.board').scrollTop=0;
  applyBoardPrefs();
};
document.getElementById('only-confirmed').onchange=e=>{confirmedOnly=e.target.checked;applyBoardPrefs();};
document.getElementById('quiet').onchange=e=>{includeQuiet=e.target.checked;applyBoardPrefs();};
document.getElementById('favorites-filter').onchange=e=>{favoritesOnly=e.target.checked;applyBoardPrefs();};
function changeSports(values){
  const next=normalizeSports(values);
  if(JSON.stringify(next)===JSON.stringify(selectedSports))return;
  if(globalThis.classicFilters?.beforeSportChange?.()===false)return;
  const viewingDrops=moveMode==='drops';
  saveBoardPrefs();
  Object.assign(boardPrefs.sportProfiles,readSettings('sl-board').sportProfiles);
  setSportSelection(next);
  restoreSportProfile();
  // An old "All moves" tab would hide and disable the card price filter.
  if(viewingDrops&&oddsMemory.linked)moveMode='drops';
  alertCache.clear();
  applyBoardPrefs();
}
document.getElementById('sport-filter').onchange=e=>changeSports(e.target.value?[e.target.value]:[]);
