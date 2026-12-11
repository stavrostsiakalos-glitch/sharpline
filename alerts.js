// Confirm a price drop only when observations refer to the same contract.
function groupPriceMoves(moves, windowMinutes) {
  const groups = new Map();
  const alerts = [];
  for (const move of moves) {
    const changedLine = move.lf !== move.lt;
    const movement = changedLine ? 'line' : 'price';
    if ((!changedLine && move.ot >= move.of) || !move.period || (changedLine && (move.lf == null || move.lt == null)) ||
        (move.mtype !== '1X2' && move.lt == null)) {
      alerts.push({...move, type: movement, books: [move.book]});
      continue;
    }
    const key = JSON.stringify([move.period, move.mtype, move.selection, move.lf, move.lt, move.stage]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(move);
  }
  for (const rows of groups.values()) {
    // Anchor to the newest observation so all members fit one bounded window.
    rows.sort((a,b) => Date.parse(b.ts) - Date.parse(a.ts));
    let index = 0;
    while (index < rows.length) {
      const first = rows[index++];
      const batch = [first];
      while (index < rows.length && Date.parse(first.ts) - Date.parse(rows[index].ts) <= windowMinutes * 60000) {
        batch.push(rows[index++]);
      }
      const books = [...new Set(batch.map(row => row.book))];
      if (books.length > 1) alerts.push({...first, type:'confirmed', lineChanged:first.lf!==first.lt, books});
      else for (const row of batch) alerts.push({...row, type:row.lf!==row.lt?'line':'price', books:[row.book]});
    }
  }
  return alerts.sort((a,b) => Date.parse(b.ts) - Date.parse(a.ts));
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

// The Asian feed stores both handicap prices on a home-relative line; 1xBet stores the selection's line.
function selectionLine(book,market,side,line) {
  if(line==null) return null;
  const homeLineBooks=['PINNACLE','CROWN','M8BET','NOVA88','HKJC','MACAU','SBOBET'];
  return market==='HDP' && side==='AWAY' && homeLineBooks.includes(book) ? -Number(line) : Number(line);
}
