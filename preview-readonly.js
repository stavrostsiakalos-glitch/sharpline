// Preview-only Supabase client policy. The public board keeps the same queries,
// pagination and cadence. Production access controls still belong on the server.
(() => {
  'use strict';
  const tables = new Set([
    'board_fixture_history', 'events', 'latest', 'line_moves',
    'market_incidents', 'ticks', 'v_board_signals', 'v_match'
  ]);
  // PostgREST invokes these STABLE projections with POST as well as GET.
  // Never infer that an arbitrary RPC is safe from its name or HTTP method.
  const projections = new Set([
    'analysis_coverage', 'board_line_paths', 'board_signal_archive', 'book_updates',
    'feed_book_list', 'league_directory', 'market_drop_options', 'market_prices',
    'match_exchange_trades', 'match_pinnfeed_history', 'match_turnover',
    'oddslink_compare', 'oddslink_stamp', 'pause_board', 'price_paths',
    'trace_index', 'trace_menu', 'world_drop_heads', 'world_fixtures', 'world_line_heads'
  ]);

  async function readOnlyFetch(input, init) {
    // Normalize Requests as well as URLs, including any method override in init.
    const request = new Request(input, {...init, redirect:'error', credentials:'omit'});
    const url = new URL(request.url);
    const route = /^\/rest\/v1\/(rpc\/)?([a-z][a-z0-9_]*)$/.exec(url.pathname);
    const read = request.method === 'GET' || request.method === 'HEAD';
    const allowed = route && (route[1]
      ? (read || request.method === 'POST') && projections.has(route[2])
      : read && tables.has(route[2]));
    // SUPABASE_URL is defined by app.js before the client makes a request.
    const headers = request.headers;
    if (!allowed || url.origin !== new URL(SUPABASE_URL).origin ||
        headers.has('X-HTTP-Method-Override') ||
        ['Accept-Profile','Content-Profile'].some(k => headers.has(k) && headers.get(k) !== 'sharp')) {
      throw new TypeError('SharpLine preview permits public reads only');
    }
    headers.set(read ? 'Accept-Profile' : 'Content-Profile', 'sharp');
    return fetch(request);
  }

  globalThis.previewReadonly = {
    options: {
      db: {schema:'sharp'},
      auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false},
      global: {fetch:readOnlyFetch}
    }
  };

  if (typeof document === 'undefined') return;
  const byId = id => document.getElementById(id);
  // Device-local league choices, pins and filters stay available. Keep the
  // private forms out of the preview, including on direct #statistics links.
  for (const id of ['lmAdmin','lmPass','lmUpload','lmRestore','password','save']) {
    const field = byId(id);
    if (field) field.disabled = true;
  }
  for (const id of ['lmAdmin','lmCloud','unlock']) {
    const field = byId(id);
    if (field) field.hidden = true;
  }
  // The preview loads analytics.js without the private statistics.js module.
  globalThis.refreshLeagueStats = () => {
    byId('message').textContent = globalThis.slEnglish
      ? 'Private signal results are available on the main site. You can explore coverage and market history in this preview.'
      : 'Τα ιδιωτικά στατιστικά σημάτων είναι διαθέσιμα στο κύριο site. Στην προεπισκόπηση μπορείς να δεις την κάλυψη και το ιστορικό αγοράς.';
  };
  if (byId('exit')) byId('exit').onclick = () => byId('slStats').close();
})();
