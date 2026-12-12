// The RPC returns one observed cumulative traded volume per exchange market.
(() => {
  const cache = new Map();
  const minute = 60000;
  const maxAge = 30 * minute;
  const sources = new Map([['smarkets', 'Smarkets'], ['polymarket', 'Polymarket']]);
  const marketNames = new Map([['Full-time result',slText('Τελικό αποτέλεσμα')], ['Double chance',slText('Διπλή ευκαιρία')]]);
  const amount = new Intl.NumberFormat(slLocale, { maximumFractionDigits: 2 });
  const observed = new Intl.DateTimeFormat(slLocale, {
    timeZone: 'Europe/Athens', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  let timer;

  function draw(panel, state) {
    const now = Date.now();
    const groups = new Map();
    for (const row of state.rows || []) {
      const ts = Date.parse(row.updated_at);
      if (!Number.isFinite(ts) || now - ts > maxAge || !sources.has(row.source)) continue;
      if (row.volume == null || String(row.volume).trim() === '' || !Number.isFinite(Number(row.volume)) ||
          Number(row.volume) < 0 || !row.currency || !row.market_name) continue;
      const key = row.source + '/' + row.currency;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }

    const status = state.error ? slText('Η ενημέρωση απέτυχε. Θα γίνει νέα προσπάθεια.') :
      !state.rows ? slText('Φόρτωση τζίρου…') : slText('Δεν υπάρχει πρόσφατος τζίρος από αντιστοιχισμένη αγορά για αυτόν τον αγώνα.');
    const sections = [];
    for (const rows of groups.values()) {
      rows.sort((a, b) => Number(b.volume) - Number(a.volume) || a.market_name.localeCompare(b.market_name));
      const first = rows[0];
      const lines = rows.map(r => `<tr><th scope="row">${escapeText(marketNames.get(r.market_name) || r.market_name)}</th>
        <td>${amount.format(Number(r.volume))}</td><td class="old-quote"><time datetime="${escapeText(r.updated_at)}">${observed.format(Date.parse(r.updated_at))}</time></td></tr>`).join('');
      sections.push(`<div class="desk-summary"><h3>${sources.get(first.source)}</h3></div>
        <div class="hist-scroll"><table class="desk-table"><thead><tr><th scope="col">${slText('Αγορά')}</th>
        <th scope="col">${slText('Τζίρος (')}${escapeText(first.currency)})</th><th scope="col">${slText('Ενημέρωση (Αθήνα)')}</th></tr></thead>
        <tbody>${lines}</tbody></table></div>`);
    }
    const html = `<div class="ch"><h4>${slText('Τζίρος ανταλλακτηρίων')}</h4></div><div class="body">
      ${sections.length ? `<div class="chart-key">${slText('Συνολικός όγκος συναλλαγών ανά αγορά, από το άνοιγμά της.')}</div>` : ''}
      ${sections.join('')}${!sections.length || state.error ? `<div class="chart-key">${status}</div>` : ''}</div>`;
    if (html !== panel.turnoverTemplate) {
      panel.innerHTML = html;
      panel.turnoverTemplate = html;
    }
  }

  async function getMarkets(id, state) {
    try {
      const { data, error } = await sb.rpc('match_turnover', { p_event_id: id });
      if (error || !Array.isArray(data)) throw error || new Error('Invalid volume response');
      state.rows = data;
      state.error = false;
      state.next = Date.now() + (data.length ? minute : 2 * minute);
    } catch {
      state.error = true;
      state.next = Date.now() + minute / 2;
    }
  }

  globalThis.renderMatchTurnover = async function renderMatchTurnover(event) {
    clearTimeout(timer);
    const panel = document.getElementById('match-turnover');
    if (!panel || !event?.id || document.hidden || !panel.getClientRects().length) return;
    const id = String(event.id);
    panel.dataset.turnoverEvent = id;
    let state = cache.get(id);
    if (!state) {
      state = { next: 0 };
      cache.set(id, state);
      if (cache.size > 40) cache.delete(cache.keys().next().value);
    }
    draw(panel, state);
    if (state.next <= Date.now()) {
      state.pending ||= getMarkets(id, state).finally(() => { state.pending = null; });
      await state.pending;
    }
    if (!panel.isConnected || panel.dataset.turnoverEvent !== id || document.hidden) return;
    draw(panel, state);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (panel.isConnected && panel.dataset.turnoverEvent === id) renderMatchTurnover(event);
    }, Math.max(1000, state.next - Date.now()));
  };
})();
