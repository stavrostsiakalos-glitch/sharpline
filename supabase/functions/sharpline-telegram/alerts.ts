interface Evidence {
  book: string;
  odds_from: number;
  odds_to: number;
  drop_pct: number;
  moved_at: string;
  quote_at?: string | null;
}
export interface Alert {
  signal_id: string; key: string; event_id: number; sport: string; league: string; home: string; away: string; stage: string;
  period: string; mtype: string; selection: string; line: number | null; tier: string; books: number; moved_at: string;
  evidence: Evidence[]; target_book: string; target_odds: number; target_seen_at: string; start_ts: string;
  score_home: number | null; score_away: number | null; score_verified?: boolean;
  confirmation?: 'multi_book' | 'held_quote' | 'independent_quote'; confirmation_at?: string;
  odds_min?: number; odds_max?: number;
  large_drop_below_160?: boolean; large_drop_at?: string | null;
}
const time = new Intl.DateTimeFormat('el-GR', {timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
const sports: Record<string, string> = {futbol:'⚽ Ποδόσφαιρο', football:'⚽ Ποδόσφαιρο', soccer:'⚽ Ποδόσφαιρο', basket:'🏀 Μπάσκετ', basketball:'🏀 Μπάσκετ', tennis:'🎾 Τένις', table_tennis:'🏓 Πινγκ πονγκ', hockey:'🏒 Χόκεϊ', ice_hockey:'🏒 Χόκεϊ επί πάγου', handball:'🤾 Χάντμπολ', volleyball:'🏐 Βόλεϊ', baseball:'⚾ Μπέιζμπολ', rugby:'🏉 Ράγκμπι', cricket:'🏏 Κρίκετ', esports:'🎮 Esports'};
const books: Record<string, string> = {M8BET:'M88', BET365_MOVI:'bet365 AU (MoviOdds)', BET365:'bet365', '1XBET':'1xBet', CROWN:'Crown', NOVA88:'Nova88', MACAU:'Macau', PINNACLE:'Pinnacle'};
const startTime = new Intl.DateTimeFormat('el-GR', {timeZone:'Europe/Athens', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const odds = new Intl.NumberFormat('el-GR', {useGrouping:false, minimumFractionDigits:2, maximumFractionDigits:2});
const exactOdds = new Intl.NumberFormat('el-GR', {useGrouping:false, minimumFractionDigits:2, maximumFractionDigits:3});
// Clip feed fields before escaping without splitting a UTF-16 surrogate pair.
const safe = (value: unknown, max = 72) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const book = (v: string) => books[v] || safe(v, 21);
const price = (v: number) => (v === Math.round(v * 1000) / 1000 ? exactOdds : odds).format(v);
const clock = (stamp: string) => time.format(new Date(stamp));
const observed = (stamp: string) => Date.parse(stamp) <= Date.now() + 5000;
const score = (n: unknown) => Number.isInteger(n) && Number(n) >= 0;

// Compare each source's original decimal prices. Rounded percentages can make 19.999% look like 20%.
function droppedTwenty(e: Evidence) {
  const before = e?.odds_from, after = e?.odds_to;
  if (!Number.isFinite(before) || !Number.isFinite(after) || !(after > 1 && before > after)) return false;
  if (before >= 1e21) return after / before <= 0.8;
  const [wholeFrom, fractionFrom = ''] = String(before).split('.');
  const [wholeTo, fractionTo = ''] = String(after).split('.');
  const width = Math.max(fractionFrom.length, fractionTo.length);
  const from = BigInt(wholeFrom + fractionFrom.padEnd(width, '0'));
  const to = BigInt(wholeTo + fractionTo.padEnd(width, '0'));
  return 5n * to <= 4n * from;
}

function qualifiesLargeDrop(e: Evidence) {
  return e?.odds_to < 1.60 && droppedTwenty(e);
}

export function sportBatches(alerts: Alert[], topics: Record<string, number>) {
  const aliases: Record<string, string> = {football:'futbol', soccer:'futbol', basketball:'basket'};
  const batches = new Map<string, {thread?: number; silent: boolean; items: Alert[]}>();
  for (const alert of alerts) {
    const sport = aliases[alert.sport] ?? alert.sport;
    const silent = sport === 'table_tennis' && !alert.evidence.some(droppedTwenty);
    const key = sport + (silent ? ':silent' : ':normal');
    const thread = topics[sport];
    if (!batches.has(key)) {
      batches.set(key, {thread: Number.isSafeInteger(thread) && thread > 0 ? thread : undefined, silent, items: []});
    }
    batches.get(key)!.items.push(alert);
  }
  return [...batches.values()].sort((a,b) => Number(a.silent) - Number(b.silent));
}

function largeDropEvidence(a: Alert): Evidence | undefined {
  if (a.large_drop_below_160 !== true || !Array.isArray(a.evidence)) return;
  const matches = a.evidence.filter(qualifiesLargeDrop);
  // SQL retains microseconds when different movements occur in the same millisecond.
  return matches.find(e => e.moved_at === a.large_drop_at) ?? matches.sort((a,b) => Date.parse(b.moved_at) - Date.parse(a.moved_at))[0];
}

export function reservationItem(a: Alert) {
  const large = largeDropEvidence(a);
  return {key:a.key, signal_id:a.signal_id, moved_at:a.moved_at, ...(large ? {large_drop_at:large.moved_at} : {})};
}

export function validAlert(a: Alert) {
  if (!a || !Number.isSafeInteger(a.event_id) || a.event_id <= 0 || !a.key || !a.signal_id || !a.target_book) return false;
  if (a.stage === 'live') {
    if (a.score_verified === false) {
      if (a.sport !== 'table_tennis') return false;
    } else if (!score(a.score_home) || !score(a.score_away)) return false;
  } else if (a.stage !== 'pre' || !(Date.parse(a.start_ts) > Date.now())) return false;
  const min = a.odds_min ?? 1.60, max = a.odds_max ?? 3;
  return observed(a.moved_at) && observed(a.target_seen_at) && (!a.confirmation_at || observed(a.confirmation_at)) &&
    min > 1 && min <= max && max <= 100 && a.target_odds > 1 && a.target_odds <= max &&
    (a.target_odds >= min || (a.target_odds < 1.60 && Boolean(largeDropEvidence(a)))) &&
    Array.isArray(a.evidence) && a.evidence.length > 0 && a.evidence.every(e => e?.book &&
      observed(e.moved_at) && e.odds_from > e.odds_to && e.odds_to > 1 && Number.isFinite(e.drop_pct));
}

function stageLabel(a: Alert, now: number) {
  if (a.stage === 'live') return a.score_verified === false ? 'Live · χωρίς επιβεβαιωμένο σκορ' : `Live · σκορ ${a.score_home}–${a.score_away}`;
  const start = new Date(a.start_ts);
  const delta = start.getTime() - now;
  const minutes = Math.floor(delta / 60000);
  const hours = Math.floor(minutes / 60), remaining = minutes % 60;
  const wait = hours ? `${hours}ώ${remaining ? ` ${remaining}′` : ''}` : minutes ? `${minutes}′` : 'λιγότερο από 1′';
  return `Πριν την έναρξη · ${startTime.format(start)}${delta > 0 && delta <= 72 * 3600000 ? ` · σε ${wait}` : ''}`;
}

export function format(a: Alert, now = Date.now()) {
  const home = safe(a.home, 60), away = safe(a.away, 60);
  const selections: Record<string, string> = {HOME:home, AWAY:away, DRAW:'Ισοπαλία', OVER:'Over', UNDER:'Under'};
  const periods: Record<string, string> = {FT:'Αγώνας', '1H':'1ο ημίχρονο', B365_GAME:'Αγώνας'};
  const name = selections[a.selection] || safe(a.selection, 22);
  const period = periods[a.period] || safe(a.period, 24);
  const isFootball = ['futbol','football','soccer'].includes(a.sport);
  const market = a.mtype === 'TOT' ? 'Σύνολο' : a.mtype === 'HDP' ? 'Χάντικαπ' : isFootball ? 'Αποτέλεσμα' : 'Νικητής';
  const line = a.line == null ? '' : ` ${a.mtype === 'HDP' && a.line > 0 ? '+' : ''}${String(a.line).replace('.', ',')}`;
  const pick = a.mtype === '1X2' && ['HOME','AWAY'].includes(a.selection) ? `Νίκη ${name}` : `${name}${line}`;
  const top = [`<b>${sports[a.sport] || `🏅 ${safe(a.sport, 24)}`}</b> · ${safe(a.league)}`, `<b>${home} — ${away}</b>`, stageLabel(a, now)];
  const chosen = [`🎯 <b>Επιλογή · ${pick}</b>`, `${market} · ${period}`];
  const large = largeDropEvidence(a);
  const movement = [`<b>${large ? 'Μεγάλη πτώση' : 'Πτώση'} σε ${a.books === 1 ? '1 στοιχηματική' : `${a.books} στοιχηματικές`}</b>`];
  const shown = a.evidence.slice(0, 3);
  if (large && !shown.some(qualifiesLargeDrop)) shown[shown.length - 1] = large;
  for (const e of shown) {
    const stamp = e.quote_at && observed(e.quote_at) ? e.quote_at : e.moved_at;
    movement.push(`${book(e.book)} · −${Math.abs(e.drop_pct).toFixed(1).replace('.', ',')}% · κίνηση ${clock(stamp)}`,
      `Πριν ${price(e.odds_from)} → Μετά <b>${price(e.odds_to)}</b>`);
  }
  if (a.books > 3) movement.push(`+${a.books - 3} ακόμη`);
  const target = [`<b>Τελευταία τιμή · ${price(a.target_odds)}</b>`, `${book(a.target_book)} · έλεγχος ${clock(a.target_seen_at)}`];
  if (a.confirmation === 'held_quote' && a.confirmation_at) {
    const first = a.evidence[0];
    const sameTarget = first.book === a.target_book && Date.parse(a.confirmation_at) === Date.parse(a.target_seen_at);
    if (sameTarget) target[1] = `${book(a.target_book)} · επανέλεγχος ${clock(a.target_seen_at)}`;
    else target.push(`Επανέλεγχος πτώσης · ${book(first.book)} · ${clock(a.confirmation_at)}`);
  } else if (a.confirmation === 'independent_quote') target[1] = `Άλλη στοιχηματική · ${book(a.target_book)} · έλεγχος ${clock(a.target_seen_at)}`;
  const link = `<a href="https://sharpline-virid-sigma.vercel.app/#match/${a.event_id}">Άνοιγμα αγώνα στο SharpLine</a>`;
  return [top.join('\n'), chosen.join('\n'), movement.join('\n'), target.join('\n'), link].join('\n\n');
}

// Telegram's limit applies after HTML entity parsing. Three reserved cards share one atomic send.
export function fitsCard(html: string) {
  const visible = html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt);/g, 'x');
  return visible.length <= 1300;
}

export function digest(cards: string[]) {
  return cards.join('\n\n────────────\n\n') + '\n\n<i>Ώρες Αθήνας</i>';
}
