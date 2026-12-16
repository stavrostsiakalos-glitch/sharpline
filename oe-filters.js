// The board keeps its original controls and event handlers. Shortcuts point
// into the same inline editor for both worldwide and personal filters.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const panel = byId('cf-dialog'), quick = byId('cf-quick');
  if (!panel || !quick || panel.hasAttribute('data-oe-inline')) return;
  const toggle = byId('filt'), summary = byId('cf-summary');
  const modes = document.querySelector('.board-tools .move-modes');
  const sports = byId('cf-sports'), markets = byId('dm-market'), sort = byId('drop-order');
  const hour = byId('cf-next-hour'), search = byId('match-search');
  const make = (tag, cls) => {
    const node = document.createElement(tag);
    node.className = cls;
    return node;
  };

  panel.setAttribute('data-oe-inline', '');
  quick.after(panel);
  const groups = make('div', 'oe-fields');
  for (const fields of [['cf-scope'], ['cf-drop', 'cf-prices'], ['cf-companies', 'cf-flags']]) {
    const column = make('div', 'oe-field-group');
    column.append(...fields.map(byId));
    groups.append(column);
  }
  panel.querySelector('.cf-body').append(groups);
  modes.after(summary);
  panel.after(modes.parentElement);

  const sport = make('button', 'oe-sports'), market = make('button', 'oe-markets');
  sport.type = market.type = 'button';
  for (const btn of [sport, market]) btn.append(make('span', 'oe-choice'));
  const searchBox = make('div', 'oe-search');
  searchBox.append(search);
  // A native sort selector on the bar forwards changes to the saved setting.
  const order = sort.cloneNode(true);
  order.id = 'oe-drop-order';
  order.onchange = () => {
    sort.value = order.value;
    sort.dispatchEvent(new Event('change', {bubbles:true}));
  };
  quick.prepend(toggle, sport, market);
  quick.append(hour, searchBox, order);

  const triggers = [toggle, summary, sport, market];
  for (const btn of triggers) {
    btn.setAttribute('aria-controls', panel.id);
    btn.removeAttribute('aria-haspopup');
  }
  const tip = make('small', 'oe-market-tip');
  tip.textContent = slEnglish ? 'Select one sport to see its markets.' :
    'Επίλεξε ένα άθλημα για να δεις τις αγορές του.';
  tip.hidden = true;
  sports.querySelector('summary').after(tip);
  const expanded = () => {
    if (!panel.open) tip.hidden = true;
    for (const btn of triggers) {
      if (btn !== toggle || !globalThis.pauseView?.active)
        btn.setAttribute('aria-expanded', String(panel.open));
    }
  };
  expanded();
  new MutationObserver(expanded).observe(panel, {attributes:true, attributeFilter:['open']});
  const updateText = (node, text) => {
    if (node.firstChild.textContent !== text) {
      node.firstChild.textContent = text;
      node.title = text;
    }
  };
  const syncBar = () => {
    updateText(sport, sportSelectionSummary());
    const hasMarkets = !byId('drop-market-filter').hidden;
    if (hasMarkets) tip.hidden = true;
    market.hidden = sort.hidden;
    updateText(market, hasMarkets && markets.value ?
      markets.selectedOptions[0].textContent.replace(/ \([^()]+\)$/, '') : slText('Όλες οι αγορές'));
    if (order.value !== sort.value) order.value = sort.value;
    order.hidden = sort.hidden;
  };
  // classicFilters.sync updates the caption on sport, preset or tab changes.
  new MutationObserver(syncBar).observe(summary.firstChild, {childList:true});
  sort.addEventListener('change', syncBar);
  syncBar();

  const openSports = (forMarkets = false) => {
    tip.hidden = !forMarkets;
    sports.open = true;
    sports.querySelector('summary').focus();
  };
  sport.onclick = () => {
    if (!panel.open) toggle.click();
    if (panel.open) openSports();
  };
  market.onclick = () => {
    if (!panel.open) toggle.click();
    if (!panel.open) return;
    if (!byId('drop-market-filter').hidden) markets.focus();
    else if (!byId('cf-more').hidden) {
      byId('cf-more').open = true;
      byId('cf-more').querySelector('summary').focus();
    } else openSports(true);
  };
  for (const btn of [toggle, summary]) btn.addEventListener('click', event => {
    if (!panel.open || globalThis.pauseView?.active) return;
    event.stopImmediatePropagation();
    byId('cf-show').click();
  }, true);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      panel.close();
    }
  });
  // When the board is left, restore the normal closed state for next time.
  const screen = byId('dropScreen');
  new MutationObserver(() => {
    if (panel.open && screen.hidden) panel.close();
  }).observe(screen, {attributes:true, attributeFilter:['hidden']});
})();
