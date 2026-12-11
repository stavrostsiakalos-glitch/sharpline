// Display derived Pinnacle movements only on a fixture matched by the server.
(() => {
  const cache = new Map();
  const prices = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 1 });
  const times = new Intl.DateTimeFormat('el-GR', {
    timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const markets = { ml: '1X2', ah: 'HDP', ou: 'TOT' };
  const maxAge = 600000;

  function draw(panel, event, data) {
    const now = Date.now();
    const rows = data.filter(row => {
      const elapsed = now - Date.parse(row.moved_at);
      return row.stage === event.status && elapsed >= 0 && elapsed <= maxAge &&
        Number(row.drop_pct) >= 3 && Number(row.drop_pct) < 100 && Number.isInteger(row.delay_seconds) &&
        row.delay_seconds >= 0 && markets[row.mtype] && ['FT','1H'].includes(row.period) &&
        ['home','away','draw','over','under'].includes(row.selection);
    }).slice(0, 3);
    const signature = JSON.stringify([event.id, rows]);
    if (panel.dataset.pinnacleContent === signature) return;
    panel.dataset.pinnacleContent = signature;
    panel.replaceChildren();
    panel.hidden = !rows.length;
    if (!rows.length) return;
    const heading = document.createElement('h3');
    heading.className = 'chart-key';
    heading.textContent = 'Pinnacle · Πτώσεις από την υψηλότερη απόδοση του 3λέπτου';
    panel.append(heading);
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'desk-summary';
      const market = marketText({ mtype: markets[row.mtype], period: row.period, selection: row.selection.toUpperCase(), line: row.line }, event);
      const time = times.format(Date.parse(row.moved_at));
      line.textContent = '−' + prices.format(row.drop_pct) + '% · ' + market + ' · ' + time + ' Αθήνας · ' +
        (row.stage === 'live' ? 'Live' : 'Pre-match') + ' · PinnFeed · καθυστέρηση πηγής ' + row.delay_seconds + '″';
      panel.append(line);
    }
  }

  globalThis.renderPinnacleDrops = async function (event) {
    const panel = document.getElementById('pinnacle-drops');
    if (!panel || !event?.id || document.hidden) return;
    const key = String(event.id) + '/' + event.status;
    panel.dataset.pinnacleEvent = key;
    if (!['live','pre'].includes(event.status)) { draw(panel,event,[]); return; }
    let entry = cache.get(key);
    if (!entry) {
      entry = { rows: [], expires: 0 };
      cache.set(key, entry);
      if (cache.size > 40) cache.delete(cache.keys().next().value);
    }
    draw(panel,event,entry.rows);
    if (entry.expires > Date.now()) return;
    entry.pending ||= (async () => {
      try {
        const { data, error } = await sb.rpc('match_pinnfeed_drops', { p_event_id: event.id });
        entry.rows = !error && Array.isArray(data) ? data : [];
      } catch {
        entry.rows = [];
      } finally {
        entry.expires = Date.now() + 60000;
        entry.pending = null;
      }
    })();
    await entry.pending;
    if (panel.isConnected && panel.dataset.pinnacleEvent === key && !document.hidden) draw(panel,event,entry.rows);
  };
})();
