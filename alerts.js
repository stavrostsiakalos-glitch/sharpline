// Decimal odds and Asian lines may arrive as numbers or numeric strings.
function quoteNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return NaN;
  return Number(value);
}

function groupPriceMoves(moves, windowMinutes = 3, {acceptMove = () => true} = {}) {
  const streams = new Map(), groups = new Map(), alerts = [];
  const windowMs = Math.max(0, windowMinutes) * 60000;
  for (const raw of moves) {
    if (!raw.book || !raw.period || !raw.mtype || !raw.selection || !Number.isFinite(Date.parse(raw.ts))) continue;
    const lf = raw.lf == null ? null : quoteNumber(raw.lf);
    const lt = raw.lt == null ? null : quoteNumber(raw.lt);
    const of = quoteNumber(raw.of), ot = quoteNumber(raw.ot);
    const lineChanged = lf !== lt;
    const pct = !lineChanged && of > 1 && ot > 1 ? 100 * (ot - of) / of : null;
    const eventId = raw.eventId ?? raw.event_id ?? null;
    const row = {...raw, eventId, lf, lt, line:lt, of, ot, lineChanged, pct};
    const streamKey = JSON.stringify([eventId, row.book, row.period, row.mtype, row.selection]);
    if (!streams.has(streamKey)) streams.set(streamKey, new Map());
    // Replayed snapshots have the same endpoints and observation time.
    const observationKey = JSON.stringify([Date.parse(row.ts), lf, lt, of, ot, row.stage]);
    streams.get(streamKey).set(observationKey, row);
  }

  function makeAlert(type, evidence) {
    const row = evidence[0]; // newest observation, including its own book and quote
    const books = [...new Set(evidence.map(r => r.book))];
    const patterns = [];
    if (type === 'confirmed') patterns.push('multi-book');
    if (row.lineChanged) patterns.push('line-shift');
    const largestDrop = type !== 'reversal' && !row.lineChanged
      ? evidence.reduce((best, r) => r.pct < best.pct ? r : best) : null;
    if (largestDrop && largestDrop.pct <= -15 + 1e-9) patterns.push('large-drop');
    if (type === 'reversal') patterns.push('reversal');
    const identity = [row.eventId, row.period, row.mtype, row.selection, row.stage, type, row.lf, row.lt, row.ts];
    if (type !== 'confirmed') identity.push(row.book, row.of, row.ot);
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
      const validLines = row.mtype === '1X2'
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

      if (!acceptMove(row)) continue;
      if (!row.lineChanged) previousDrop = row;
      if (!knownStage) {
        alerts.push(makeAlert(row.lineChanged ? 'line' : 'price', [row]));
        continue;
      }
      const contract = JSON.stringify([row.eventId, row.stage, row.period, row.mtype, row.selection, row.lf, row.lt]);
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
        while (nextBook < rows.length && rows[nextBook].book === first.book) nextBook++;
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
  const knownHomeBooks = ['PINNACLE','CROWN','M8BET','NOVA88','HKJC','MACAU','SBOBET'];
  const homeRelative = extKey?.startsWith('is:') || (!extKey?.startsWith('1xbet:') && knownHomeBooks.includes(book));
  return market === 'HDP' && side === 'AWAY' && homeRelative ? -value : value;
}
