// OddFeeds tournament IDs, not ISO country codes.
export const countries = Object.freeze({
  104: 'Myanmar', 64: 'Honduras', 68: 'India', 69: 'Indonesia', 158: 'Vietnam',
  147: 'Thailand', 32: 'Brunei', 94: 'Malaysia', 65: 'Hong Kong', 23: 'Bangladesh',
  78: 'Japan', 144: 'Taiwan', 266: 'UAE', 131: 'Saudi Arabia', 72: 'Iraq',
  79: 'Jordan', 83: 'Kuwait', 22: 'Bahrain', 31: 'Brazil', 63: 'Guatemala',
  42: 'Costa Rica', 109: 'Nicaragua', 99: 'Mexico', 16: 'Argentina', 40: 'Colombia',
  50: 'El Salvador', 77: 'Jamaica', 148: 'Trinidad and Tobago', 60: 'Ghana',
  146: 'Tanzania', 255: 'Zanzibar', 152: 'Uganda', 53: 'Ethiopia', 36: 'Cameroon',
  12: 'Algeria', 138: 'South Africa', 219: 'Seychelles', 129: 'Rwanda'
});

const ofVirtual = /\b(?:virtual\w*|e[ -]?(?:sports?|soccer|football)|cyber\w*|simulat\w*|srl|fifa\s*\d{2}|ea sports|gt leagues?|short football)\b/i;
const ofLower = /\b(?:reserves?|reservas?|regional|state|amateur|segund[ao]|tercera|ascenso|metropolitana|liga de expansion|serie [bcd]|primera [bcd]|mumbai|goa|kerala|calcutta|delhi|(?:league|liga|division|div|tier|mnl|championship) (?:[2-9]|ii|iii|iv|two|three|four)|[2-9](?:nd|rd|th) division|j[23]|t[23])\b/;
const ofTop = /\b(?:premier league|premiership|primera division|serie a|liga mx|liga profesional|j1|super league|pro league|saudi professional league|liga 1|v league 1|thai league 1|national league|brasileirao|liga betplay)\b/;

function ofLeagueInfo({ name, countryId }) {
  const country = countries[countryId];
  // Keep the league key stable across season suffixes. Preserve stage and group labels.
  const prefix = new RegExp('^' + country + '(?:\\s+|[.:–—-]+)\\s*[.:–—-]*\\s*', 'i');
  const label = name.replace(/\s*[(\[]?\b(?:season\s+)?20\d\d(?:\s*[-–/]\s*(?:20)?\d\d)?\b[)\]]?/gi, ' ')
    .replace(/\s+/g, ' ').trim().replace(prefix, '').replace(/[.:–— -]+$/, '');
  const key = label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!label || ofVirtual.test(name)) return null;
  let rank;
  let league = country + ' ' + label;
  if (countryId === 104 && /\b(?:mnl|(?:national )?league|division) (?:2|ii|two)\b/.test(key)) {
    if (/^(?:mnl|(?:national )?league) (?:2|ii|two)$/.test(key)) league = 'Myanmar League 2';
    rank = 0;
  } else if (countryId === 64 && /\b(?:reserves?|reservas?)\b/.test(key)) {
    if (/^(?:reserves?(?: league)?|liga (?:de )?reservas?|reservas?)$/.test(key)) league = 'Honduras Reserve League';
    rank = 0;
  } else if (countryId === 68 && /\bmumbai\b/.test(key)) rank = 1;
  else if (ofLower.test(key)) rank = [158, 69, 68].includes(countryId) ? 2 : 3;
  else if (ofTop.test(key)) rank = 100;
  else rank = [158, 69, 68, 104, 64].includes(countryId) ? 4 : 5;
  return { league, country, rank };
}

function ofCandidates(rows) {
  // parseLeagues and parseMatches already validate fields. Reject ambiguous IDs
  // again here since callers can combine several parsed batches.
  const unique = new Map();
  for (const row of rows) {
    if (Number.isSafeInteger(row?.id) && row.id > 0) unique.set(row.id, unique.has(row.id) ? null : row);
  }
  return [...unique.values()].filter(Boolean);
}

function ofLeagueIndex(leagues) {
  const eligible = new Map();
  for (const row of ofCandidates(leagues)) {
    if (!Number.isSafeInteger(row.countryId) || !countries[row.countryId] ||
        !Number.isSafeInteger(row.count) || row.count < 1 || typeof row.name !== 'string') continue;
    const info = ofLeagueInfo(row);
    if (info) eligible.set(row.id, { ...info, row });
  }
  return eligible;
}

function ofDiverse(items, limit) {
  // The first fixture in each country and league costs less than repeat picks.
  // Stable tie breaks keep the same matches in consecutive polls.
  const countryCounts = new Map(), leagueCounts = new Map();
  const picked = [];
  while (items.length && picked.length < limit) {
    let best = 0, score = Infinity;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const cost = item.rank + 2 * (countryCounts.get(item.country) || 0) + 3 * (leagueCounts.get(item.league) || 0);
      if (cost < score) {
        best = i;
        score = cost;
      }
    }
    const [item] = items.splice(best, 1);
    countryCounts.set(item.country, (countryCounts.get(item.country) || 0) + 1);
    leagueCounts.set(item.league, (leagueCounts.get(item.league) || 0) + 1);
    picked.push(item.row);
  }
  return picked;
}

export function selectLeagues(leagues) {
  const items = [...ofLeagueIndex(leagues).values()];
  items.sort((a, b) => b.row.count - a.row.count || a.row.id - b.row.id);
  return ofDiverse(items, 100);
}

export function selectMatches(matches, leagues, nowMs = Date.now()) {
  if (!Number.isFinite(nowMs)) return [];
  const index = ofLeagueIndex(leagues);
  const items = [];
  for (const { id, leagueId, home, away, ko } of ofCandidates(matches)) {
    const info = index.get(leagueId);
    if (!info || typeof home !== 'string' || typeof away !== 'string' || typeof ko !== 'string' ||
        !home.trim() || !away.trim() || ofVirtual.test(home) || ofVirtual.test(away)) continue;
    const hours = (Date.parse(ko) - nowMs) / 3600000;
    if (!(hours > 0 && hours <= 48)) continue;
    const { league, country, rank } = info;
    items.push({ league, country, rank: rank + hours / 24, hours, row: { id, home, away, ko, league, country } });
  }
  items.sort((a, b) => a.hours - b.hours || a.row.id - b.row.id);
  return ofDiverse(items, 25);
}
