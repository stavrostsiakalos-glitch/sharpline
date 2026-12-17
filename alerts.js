// Decimal odds and Asian lines may arrive as numbers or numeric strings.
function quoteNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return NaN;
  return Number(value);
}

function bookmakerIdentity(book) {
  // A feed identifier distinguishes selectable prices, not independent confirmations.
  const code = String(book || '').trim().toUpperCase().replace(/^(?:PL|OL|OF)_/, '');
  // Keep the original code on every price and filter. Only the count of
  // corroborating books uses these equivalent vendor keys across the feeds.
  switch(code){
    case 'BET365_MOVI': case 'BET365_5D': return 'BET365';
    case 'PINNACLE_PL': case 'PINNACLE_OL': return 'PINNACLE';
    case 'ONEXBET': return '1XBET';
    case 'BETONLINEAG': return 'BETONLINE';
    case 'SPORT888': return '888SPORT';
    case 'BETFAIR_EX': return 'BETFAIR';
    case 'THESCOREBET': return 'THESCORE';
    default: return code;
  }
}

// A lower quote can corroborate another book from its observation until it
// rebounds, changes line/phase, or loses continuity with the next observation.
function comparableUntil(history, index, windowMs, floorPct) {
  const row = history[index], previous = history[index-1], stamp = Date.parse(row.ts);
  const continuous = previous?.stage === row.stage && previous.sourceId === row.sourceId &&
    previous.lt === row.lf && previous.ot === row.of;
  const phase = row.baselineStage ?? row.baseline_stage ?? (continuous ? previous.stage : null);
  const baseline = Date.parse(row.baselineAt ?? row.baseline_at ?? (continuous ? previous.ts : null));
  if (phase !== row.stage || !Number.isFinite(baseline) || baseline >= stamp || stamp - baseline > windowMs ||
      (previous && previous.sourceId === row.sourceId && !continuous)) return null;
  for (let j=index+1; j<history.length; j++) {
    const next = history[j], nextTime = Date.parse(next.ts);
    if (nextTime > stamp + windowMs) break;
    if (next.sourceId !== row.sourceId || next.stage !== row.stage || next.lf !== row.lt || next.lt !== row.lt ||
        next.of !== history[j-1].ot || nextTime === Date.parse(history[j+1]?.ts) ||
        !(next.ot > 1) || next.ot > row.of * (1 - floorPct / 100) + 1e-9) return nextTime;
  }
  return Infinity;
}

function groupPriceMoves(moves, windowMinutes = 3, {acceptMove = () => true, acceptSyncMove, syncFloorPct = 1} = {}) {
  const streams = new Map(), groups = new Map(), syncGroups = new Map(), alerts = [];
  const windowMs = Math.max(0, windowMinutes) * 60000;
  for (const raw of moves) {
    if (typeof raw.book !== 'string' || !raw.book.trim() || !raw.period || !raw.mtype || !raw.selection || !Number.isFinite(Date.parse(raw.ts))) continue;
    const lf = raw.lf == null ? null : quoteNumber(raw.lf);
    const lt = raw.lt == null ? null : quoteNumber(raw.lt);
    const of = quoteNumber(raw.of), ot = quoteNumber(raw.ot);
    const lineChanged = lf !== lt;
    const pct = !lineChanged && of > 1 && ot > 1 ? 100 * (ot - of) / of : null;
    const eventId = raw.eventId ?? raw.event_id ?? null;
    const row = {...raw, eventId, lf, lt, line:lt, of, ot, lineChanged, pct};
    const streamKey = JSON.stringify([eventId, row.sourceId, row.book, row.period, row.mtype, row.selection]);
    if (!streams.has(streamKey)) streams.set(streamKey, new Map());
    // Replayed snapshots have the same endpoints and observation time.
    const observationKey = JSON.stringify([Date.parse(row.ts), lf, lt, of, ot, row.stage]);
    streams.get(streamKey).set(observationKey, row);
  }

  function makeAlert(type, evidence) {
    const row = evidence[0]; // newest observation, including its own book and quote
    const sources = new Map();
    for (const r of evidence) {
      const family = bookmakerIdentity(r.book);
      if (!sources.has(family)) sources.set(family,r.book);
    }
    const books = [...sources.values()];
    const patterns = [];
    if (type === 'confirmed' || type === 'synchronized') patterns.push('multi-book');
    if (type === 'synchronized') patterns.push('synchronized-drop');
    if (row.lineChanged) patterns.push('line-shift');
    const largestDrop = type !== 'reversal' && !row.lineChanged
      ? evidence.reduce((best, r) => r.pct < best.pct ? r : best) : null;
    if (largestDrop && largestDrop.pct <= -15 + 1e-9) patterns.push('large-drop');
    if (type === 'reversal') patterns.push('reversal');
    const identity = [row.eventId, row.period, row.mtype, row.selection, row.stage, type, row.lf, row.lt, row.ts];
    if (type !== 'confirmed' && type !== 'synchronized') identity.push(row.book, row.of, row.ot);
    const id = JSON.stringify(identity);
    return {...row, id, type, evidence, books, firstTs:evidence[evidence.length - 1].ts, patterns, largestDrop};
  }

  for (const stream of streams.values()) {
    const history = [...stream.values()].sort((a,b) => Date.parse(a.ts) - Date.parse(b.ts));
    let previousDrop = null;
    for (let i = 0; i < history.length; i++) {
      const row = history[i], time = Date.parse(row.ts);
      const drop = previousDrop;
      previousDrop = null;
      // Two different observations at the same instant have no reliable sequence.
      if (time === Date.parse(history[i-1]?.ts) || time === Date.parse(history[i+1]?.ts)) continue;
      if (!Number.isFinite(row.of) || !Number.isFinite(row.ot) || row.of <= 1 || row.ot <= 1) continue;
      if (row.mtype === 'HTFT' && (row.period!=='FT' || !['1/2','2/1'].includes(row.selection))) continue;
      const validLines = row.mtype === '1X2' || row.mtype === 'HTFT'
        ? row.lf === null && row.lt === null : Number.isFinite(row.lf) && Number.isFinite(row.lt);
      if (!validLines) continue;
      const knownStage = row.stage === 'pre' || row.stage === 'live';
      // A quote last seen in another stage is an uncertain baseline for this stage.
      const baselineStage = row.baselineStage ?? row.baseline_stage ?? history[i-1]?.stage;
      if (baselineStage && baselineStage !== row.stage) continue;
      if (!row.lineChanged && row.ot >= row.of) {
        if (drop && knownStage && drop.stage === row.stage && drop.lt === row.lf && drop.ot === row.of &&
            time - Date.parse(drop.ts) <= 10 * 60000 && drop.pct <= -8 + 1e-9) {
          const recoveredPct = 100 * (row.ot - drop.ot) / (drop.of - drop.ot);
          if (recoveredPct >= 50 - 1e-9) {
            const alert = makeAlert('reversal', [row, drop]);
            alert.reversal = {from:drop.of, low:drop.ot, to:row.ot, recoveredPct, dropTs:drop.ts};
            alerts.push(alert);
          }
        }
        continue;
      }

      const accepted = acceptMove(row);
      if (accepted && !row.lineChanged) previousDrop = row;
      if (!knownStage) {
        if (accepted) alerts.push(makeAlert(row.lineChanged ? 'line' : 'price', [row]));
        continue;
      }
      const contract = JSON.stringify([row.eventId, row.stage, row.period, row.mtype, row.selection, row.lf, row.lt]);
      if (acceptSyncMove && row.eventId != null && !row.lineChanged && syncFloorPct > 0 &&
          row.pct <= -syncFloorPct + 1e-9 && acceptSyncMove(row)) {
        const validUntil = comparableUntil(history,i,windowMs,syncFloorPct);
        if (validUntil !== null) {
          if (!syncGroups.has(contract)) syncGroups.set(contract, []);
          syncGroups.get(contract).push({row, accepted, validUntil});
        }
      }
      if (!accepted) continue;
      if (!groups.has(contract)) groups.set(contract, []);
      groups.get(contract).push(row);
    }
  }

  for (const rows of groups.values()) {
    rows.sort((a,b) => Date.parse(b.ts) - Date.parse(a.ts) || a.book.localeCompare(b.book));
    // Advance one row when there is no confirmation. An older move from the same
    // book can still overlap another book outside the newest observation's window.
    let nextBook = 0;
    for (let start = 0; start < rows.length;) {
      const first = rows[start];
      if (nextBook <= start) {
        nextBook = start + 1;
        while (nextBook < rows.length && bookmakerIdentity(rows[nextBook].book) === bookmakerIdentity(first.book)) nextBook++;
      }
      const time = Date.parse(first.ts);
      if (nextBook < rows.length && time - Date.parse(rows[nextBook].ts) <= windowMs) {
        let end = nextBook + 1;
        while (end < rows.length && time - Date.parse(rows[end].ts) <= windowMs) end++;
        alerts.push(makeAlert('confirmed', rows.slice(start, end)));
        start = end;
      } else {
        alerts.push(makeAlert(first.lineChanged ? 'line' : 'price', [first]));
        start++;
      }
    }
  }
  // Ordinary two-book confirmations already present the same evidence. Track
  // individual moves as well so a combined feed can replace a covered single.
  const ordinary = new Map();
  for (const alert of alerts) {
    if (alert.type === 'price' || alert.type === 'confirmed') {
      for (const row of alert.evidence) ordinary.set(row, alert);
    }
  }
  for (const candidates of syncGroups.values()) {
    candidates.sort((a,b) => Date.parse(b.row.ts) - Date.parse(a.row.ts) || a.row.book.localeCompare(b.row.book));
    for (let start=0; start<candidates.length; start++) {
      const stamp = Date.parse(candidates[start].row.ts);
      let end = start;
      const books = new Map(), confirmedBooks = new Map();
      while (end<candidates.length && stamp - Date.parse(candidates[end].row.ts) <= windowMs) {
        const candidate = candidates[end++];
        if (candidate.validUntil <= stamp) continue;
        const code = bookmakerIdentity(candidate.row.book);
        if (!books.has(code)) books.set(code, candidate);
        const existing = ordinary.get(candidate.row);
        if (existing?.type === 'confirmed') {
          if (!confirmedBooks.has(existing.id)) confirmedBooks.set(existing.id,new Set());
          confirmedBooks.get(existing.id).add(code);
        }
      }
      if (books.size < 3 || [...confirmedBooks.values()].some(set => set.size >= 2)) continue;
      const participants = [...books.values()];
      if (participants.every(c => c.accepted)) continue;
      const evidence = participants.map(c => c.row);
      const alert = makeAlert('synchronized', evidence);
      alert.coveredAlertIds = evidence.map(row => ordinary.get(row)).filter(a => a?.type === 'price').map(a => a.id);
      alerts.push(alert);
      start = end - 1;
    }
  }
  return alerts.sort((a,b) => Date.parse(b.ts) - Date.parse(a.ts) || a.id.localeCompare(b.id));
}

function matchingPairs(rows) {
  const peers = new Map();
  for (const {is_id, xbet_id} of rows) {
    for (const [a,b] of [[is_id,xbet_id],[xbet_id,is_id]]) {
      if (!peers.has(a)) peers.set(a,new Set());
      peers.get(a).add(b);
    }
  }
  const pairs = new Map();
  for (const [id, options] of peers) {
    const [other] = options;
    if (options.size === 1 && peers.get(other).size === 1) pairs.set(id,other);
  }
  return pairs;
}

// InferSports uses home-relative handicap lines; 1xBet uses selection-relative lines.
// Older event records may only identify the book.
function selectionLine(book,market,side,line,extKey) {
  if (line == null) return null;
  const value = quoteNumber(line);
  if (book === 'BET365_MOVI') return value;
  const knownHomeBooks = ['PINNACLE','CROWN','M8BET','NOVA88','HKJC','MACAU','SBOBET'];
  const homeRelative = extKey?.startsWith('is:') || (!extKey?.startsWith('1xbet:') && knownHomeBooks.includes(book));
  return market === 'HDP' && side === 'AWAY' && homeRelative ? -value : value;
}
