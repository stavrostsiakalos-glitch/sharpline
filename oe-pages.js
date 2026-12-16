// The existing page controllers own their data, cleanup and nested dialogs.
// Only primary views participate in navigation and normal document flow.
(() => {
  const page = () => location.hash.slice(1).split('/')[0];
  const matches = key => page() === key || (key === 'analytics' && page() === 'statistics');
  const closeOtherPages = key => {
    for (const other of document.querySelectorAll('dialog.oe-page[open]')) {
      if (other.dataset.route !== key) other.close();
    }
  };
  window.oePage = (panel, key) => {
    closeOtherPages(key);
    if (!matches(key)) history.pushState(history.state,'','#'+key);
    if (!panel.classList.contains('oe-page')) {
      panel.classList.add('oe-page');
      panel.dataset.route = key;
      panel.setAttribute('role','region');
      panel.addEventListener('close', () => {
        if (panel.open) return;
        // Allow the module-specific close handlers to restore their return URL.
        setTimeout(() => {
          if (!panel.open && matches(key)) history.replaceState(history.state,'',location.pathname+location.search);
          window.dispatchEvent(new Event('oe-view'));
        }, 0);
      });
    }
    if (!panel.open) panel.show();
    window.scrollTo(0,0);
    window.dispatchEvent(new Event('oe-view'));
  };
  window.addEventListener('hashchange', () => {
    const key = page();
    // Scores, prices and analytics already handle their own URL changes.
    for (const id of ['world','pinnedBoard','feedInfo']) {
      const current = document.getElementById(id);
      if (current?.open && !matches(current.dataset.route)) current.close();
    }
    if (key !== 'match') window.scrollTo(0,0);
  });
})();
