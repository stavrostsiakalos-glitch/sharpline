// A fixture's derived Pinnacle percentages keep their original market, phase and time.
(() => {
  const cache = new Map();
  const percent = new Intl.NumberFormat(slLocale, {maximumFractionDigits: 1});
  const time = new Intl.DateTimeFormat(slLocale, {timeZone:'Europe/Athens', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
  const markets = {ml:'1X2', ah:'HDP', ou:'TOT'};
  const stamp = row => Date.parse(row.moved_at);
  const keyOf = row => JSON.stringify([row.moved_at,row.market_id,row.selection]);
  const valid = row => row && stamp(row) <= Date.now() && Number(row.drop_pct) >= 3 && Number(row.drop_pct) < 100 &&
    Number.isInteger(row.delay_seconds) && row.delay_seconds >= 0 && row.delay_seconds <= 600 && markets[row.mtype] &&
    ['pre','live'].includes(row.stage) && ['FT','1H'].includes(row.period) && ['home','away','draw','over','under'].includes(row.selection);

  function draw(panel,event,entry) {
    if (!panel.isConnected || panel.dataset.pinnacleEvent !== String(event.id)) return;
    const rows = entry.rows.slice(0,entry.shown);
    const signature = JSON.stringify([event.id,rows,entry.shown,entry.more,entry.failed]);
    if (signature === panel.dataset.pinnacleContent) return;
    panel.dataset.pinnacleContent = signature;
    panel.replaceChildren();
    panel.hidden = !rows.length;
    if (!rows.length) return;
    const heading = document.createElement('h3');
    heading.className = 'chart-key';
    heading.textContent = slText('Pinnacle · Πτώσεις από την υψηλότερη απόδοση του 3λέπτου');
    panel.append(heading);
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'desk-summary';
      const market = marketText({mtype:markets[row.mtype],period:row.period,selection:row.selection.toUpperCase(),line:row.line},event);
      line.textContent = '−' + percent.format(row.drop_pct) + '% · ' + market + ' · ' + time.format(stamp(row)) + ` ${slText('Αθήνας ·')} ` +
        (row.stage === 'live' ? 'Live' : 'Pre-match') + ` ${slText('· PinnFeed · καθυστέρηση πηγής')} ` + row.delay_seconds + '″';
      panel.append(line);
    }
    if (entry.shown < entry.rows.length || entry.more || entry.failed) {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'fbtn';
      more.textContent = entry.failed ? slText('Επανάληψη φόρτωσης') : slText('Παλαιότερες πτώσεις Pinnacle');
      more.onclick = async () => {
        more.disabled = true;
        if (entry.failed || (entry.shown + 6 > entry.rows.length && entry.more)) await read(event,entry,Boolean(entry.more));
        if (!entry.failed) entry.shown += 6;
        draw(panel,event,entry);
        if (more.isConnected) more.disabled = false;
      };
      panel.append(more);
    }
  }

  async function read(event,entry,older) {
    if (entry.pending) { await entry.pending; return; }
    entry.pending = (async () => {
      try {
        const params = {p_event_id:event.id};
        const cursor = older ? entry.cursor : null;
        if (cursor) Object.assign(params,{p_before_at:cursor.moved_at,p_before_market:cursor.market_id,p_before_selection:cursor.selection});
        const {data,error} = await sb.rpc('match_pinnfeed_history',params);
        if (error || !Array.isArray(data)) throw Error('history unavailable');
        const recent = data.filter(valid);
        const merged = new Map(entry.rows.map(row => [keyOf(row),row]));
        const overlap = recent.some(row => merged.has(keyOf(row)));
        for (const row of recent) merged.set(keyOf(row),row);
        entry.rows = [...merged.values()].sort((a,b) => stamp(b)-stamp(a) || (a.market_id < b.market_id ? 1 : a.market_id > b.market_id ? -1 : 0) || (a.selection < b.selection ? 1 : a.selection > b.selection ? -1 : 0));
        if (older || !entry.loaded || (data.length === 9 && !overlap)) {
          entry.more = data.length === 9;
          entry.cursor = data.at(-1);
        }
        entry.loaded = true;
        entry.failed = false;
      } catch { entry.failed = true; }
      finally { entry.expires = Date.now()+60000; }
    })();
    try { await entry.pending; } finally { entry.pending = null; }
  }

  globalThis.renderPinnacleDrops = async function(event) {
    const panel = document.getElementById('pinnacle-drops');
    if (!panel || !event?.id || document.hidden) return;
    const key = String(event.id);
    panel.dataset.pinnacleEvent = key;
    let entry = cache.get(key);
    if (!entry) {
      entry = {rows:[],expires:0,shown:3,loaded:false,more:false,failed:false,pending:null};
      cache.set(key,entry);
      if (cache.size > 40) cache.delete(cache.keys().next().value);
    }
    draw(panel,event,entry);
    if (entry.expires > Date.now()) return;
    await read(event,entry,false);
    if (!document.hidden) draw(panel,event,entry);
  };
})();
