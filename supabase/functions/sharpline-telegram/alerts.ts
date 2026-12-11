interface Evidence {
  book: string;
  odds_from: number;
  odds_to: number;
  drop_pct: number;
  moved_at: string;
}
export interface Alert {
  signal_id: string; key: string; event_id: number; sport: string; league: string; home: string; away: string; stage: string;
  period: string; mtype: string; selection: string; line: number | null; tier: string; books: number; moved_at: string;
  evidence: Evidence[]; target_book: string; target_odds: number; target_seen_at: string; start_ts: string;
  score_home: number | null; score_away: number | null; score_verified?: boolean;
  confirmation?: 'multi_book' | 'held_quote' | 'independent_quote'; confirmation_at?: string;
  odds_min?: number; odds_max?: number;
}
const time = new Intl.DateTimeFormat('el-GR', {timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
const icons: Record<string, string> = {futbol:'⚽', football:'⚽', soccer:'⚽', basket:'🏀', basketball:'🏀', tennis:'🎾', table_tennis:'🏓', hockey:'🏒', ice_hockey:'🏒', handball:'🤾', volleyball:'🏐', baseball:'⚾', rugby:'🏉', cricket:'🏏', esports:'🎮'};
const books: Record<string, string> = {M8BET:'M88', BET365_MOVI:'bet365 AU (MoviOdds)', BET365:'bet365', '1XBET':'1xBet', CROWN:'Crown', NOVA88:'Nova88', MACAU:'Macau', PINNACLE:'Pinnacle'};
const safe = (value: unknown, max = 85) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, max).trim();
const book = (v: string) => books[v] || safe(v, 20);
const price = (v: number) => Number(v).toFixed(2).replace('.', ',');
const clock = (stamp: string) => time.format(new Date(stamp));
const observed = (stamp: string) => Date.parse(stamp) <= Date.now() + 5000;
const score = (n: unknown) => Number.isInteger(n) && Number(n) >= 0;

export function validAlert(a: Alert) {
  if (!a || !Number.isSafeInteger(a.event_id) || a.event_id <= 0 || !a.key || !a.signal_id || !a.target_book) return false;
  if (a.stage === 'live') {
    if (a.score_verified === false) {
      if (a.sport !== 'table_tennis') return false;
    } else if (!score(a.score_home) || !score(a.score_away)) return false;
  } else if (a.stage !== 'pre' || !(Date.parse(a.start_ts) > Date.now())) return false;
  const min = a.odds_min ?? 1.60, max = a.odds_max ?? 3;
  return observed(a.moved_at) && observed(a.target_seen_at) && (!a.confirmation_at || observed(a.confirmation_at)) &&
    min > 1 && max <= 100 && a.target_odds >= min && a.target_odds <= max &&
    Array.isArray(a.evidence) && a.evidence.length > 0 && a.evidence.every(e => e?.book &&
      observed(e.moved_at) && e.odds_from > e.odds_to && e.odds_to > 1 && Number.isFinite(e.drop_pct));
}

export function format(a: Alert) {
  const home = safe(a.home, 58), away = safe(a.away, 58);
  const selections: Record<string, string> = {HOME: home, AWAY: away, DRAW:'Ισοπαλία', OVER:'Over', UNDER:'Under'};
  const periods: Record<string, string> = {FT:'Αγώνας', '1H':'1ο ημίχρονο', B365_GAME:'Αγώνας · bet365'};
  const pick = selections[a.selection] || safe(a.selection, 22);
  const period = periods[a.period] || safe(a.period, 24);
  const market = a.mtype === 'TOT' ? 'Σύνολο' : a.mtype === 'HDP' ? 'Χάντικαπ' : 'Νικητής';
  const line = a.line == null ? '' : ` ${a.mtype === 'HDP' && a.line > 0 ? '+' : ''}${String(a.line).replace('.', ',')}`;
  let stage: string;
  if (a.stage === 'pre') stage = `Πριν την έναρξη · ${clock(a.start_ts).slice(0, 5)}`;
  else if (a.score_verified === false) stage = 'Live · Παρατήρηση χωρίς επιβεβαιωμένο σκορ';
  else stage = `Live · σκορ ${a.score_home}–${a.score_away}`;
  const level = a.books === 1 ? '1 στοιχηματική' : `${a.books} στοιχηματικές`;
  const evidence = a.evidence.slice(0, 3).map(e => `${book(e.book)} ${price(e.odds_from)} → ${price(e.odds_to)} (−${Math.abs(e.drop_pct).toFixed(1).replace('.', ',')}%) · ${clock(e.moved_at)}`);
  const target = `Διαθέσιμη τιμή · ${book(a.target_book)} ${price(a.target_odds)} · ${clock(a.target_seen_at)}`;
  let confirmation = '';
  if (a.confirmation && a.confirmation_at) {
    const source = a.confirmation === 'held_quote' ? `επανέλεγχος στην ίδια, ${book(a.evidence[0].book)}` :
      a.confirmation === 'independent_quote' ? `τιμή σε άλλη, ${book(a.target_book)}` : `${a.books} στοιχηματικές`;
    confirmation = `Τελευταία επιβεβαίωση · ${clock(a.confirmation_at)} · ${source}`;
  }
  return [`${icons[a.sport] || '🏅'} ${home} — ${away}`, `${safe(a.league,72)} · ${stage}`, `${period} · ${market} · ${pick}${line}`,
    `Πτώση · ${level} · ${clock(a.moved_at)}`, ...evidence, confirmation, target,
    `https://sharpline-virid-sigma.vercel.app/#match/${a.event_id}`].filter(Boolean).join('\n');
}
