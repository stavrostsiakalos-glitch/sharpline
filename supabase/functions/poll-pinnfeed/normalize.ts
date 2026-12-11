const sports = new Set(['soccer','basketball','tennis','hockey','american-football','baseball','mma','boxing','esports','cricket']);
const markets = new Map([['moneyline','ml'],['spread','ah'],['total','ou']]);
const picks: Record<string, string[]> = { ml:['home','away','draw'], ah:['home','away'], ou:['over','under'] };

function timestamp(value: unknown) {
  return typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
}
function isName(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 256;
}
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeDrop(raw: unknown, now: number, delaySeconds: number) {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(r.eventId) || Number(r.eventId) <= 0 || !isName(r.marketId) ||
      !isName(r.home) || !isName(r.away) || r.home.trim() === r.away.trim() ||
      typeof r.sport !== 'string' || !sports.has(r.sport) || typeof r.live !== 'boolean' ||
      typeof r.market !== 'string' || typeof r.outcome !== 'string') return;
  const period = r.period === 0 ? 'FT' : r.period === 1 && r.sport === 'soccer' ? '1H' : null;
  const mtype = markets.get(r.market);
  if (!mtype || !period || !picks[mtype].includes(r.outcome)) return;
  const moved = timestamp(r.movedAt);
  const started = timestamp(r.startTime);
  const age = now - moved;
  if (!Number.isFinite(moved) || !Number.isFinite(started) || age < 0 || age > 1000 * (210 + delaySeconds)) return;
  // Do not attribute a rolling window spanning kickoff to live price movement.
  if (r.live ? moved - started < 180000 : moved >= started || now >= started) return;
  let line: number | null = null;
  if (mtype !== 'ml') {
    if (!isNumber(r.line) || (mtype === 'ou' && r.line < 0)) return;
    line = mtype === 'ah' && r.outcome === 'away' ? -r.line : r.line;
    if (r.points != null && (!isNumber(r.points) || r.points !== line)) return;
  } else if (r.line != null || r.points != null) return;
  if (!isNumber(r.from) || !isNumber(r.to) || r.from <= 1 || r.to <= 1 || r.to >= r.from) return;
  const drop = Math.round(((r.from - r.to) / r.from) * 10000) / 100;
  if (drop < 3 || drop >= 100) return;
  return { provider_event: r.eventId, market_id: r.marketId, sport: r.sport, home: r.home.trim(), away: r.away.trim(),
    starts_at: new Date(started).toISOString(), stage: r.live ? 'live' : 'pre', period, mtype, selection: r.outcome, line,
    drop_pct: drop, moved_at: new Date(moved).toISOString(), delay_seconds: delaySeconds };
}

export function normalizeResponse(raw: unknown, now: number, delaySeconds: number) {
  if (!raw || typeof raw !== 'object' || !Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 600) throw Error('invalid response');
  const body = raw as Record<string, unknown>;
  if (body.minutes !== 3 || !Array.isArray(body.drops) || body.drops.length > 200) throw Error('invalid response');
  return body.drops.map(row => normalizeDrop(row, now, delaySeconds)).filter(row => row != null);
}
