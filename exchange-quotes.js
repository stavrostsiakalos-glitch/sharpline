// Exchange prices describe different observations from sportsbook quotes.
// Fetch them only while the selected fixture's exchange section is open.
(() => {
  const minute = 60000;
  const cache = new Map();
  const sports = {futbol:'soccer',football:'soccer',soccer:'soccer',basket:'basketball',basketball:'basketball',tenis:'tennis',tennis:'tennis'};
  const labels = {HOME:slText('Γηπεδούχος'),DRAW:slText('Ισοπαλία'),AWAY:slText('Φιλοξενούμενη')};
  const time = new Intl.DateTimeFormat(slLocale,{timeZone:'Europe/Athens',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const cents = new Intl.NumberFormat(slLocale,{maximumFractionDigits:2});
  let timer;

  function venueTime(value) {
    // Gamma and PostgreSQL can return an ISO timestamp or a SQL timestamp
    // with an hours-only UTC offset. Normalize before parsing on mobile.
    return Date.parse(String(value || '').replace(' ','T').replace(/([+-]\d\d)$/,'$1:00'));
  }
  function teamName(value) {
    // Keep gender, age, reserve designations and all identifying words.
    return String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu,' ').trim()
      .replace(/^(?:(?:fc|afc) )+|(?: (?:fc|afc|calcio))+$/g,'').trim();
  }
  function sameParticipants(entry,fixture) {
    const teams = String(entry.title || '').split(/\s+vs\.?\s+/i).map(teamName);
    const home = teamName(fixture.home), away = teamName(fixture.away);
    if (!home || !away || home===away || teams.length!==2) return false;
    return teams[0]===home && teams[1]===away || teams[0]===away && teams[1]===home;
  }
  function sameGame(entry, fixture, sport) {
    if (!entry?.active || entry.closed || entry.ended || entry.archived || !entry.tags?.some(tag=>tag.slug===sport)) return false;
    const gap=Math.abs(venueTime(entry.startTime)-venueTime(fixture.start_ts));
    if (!(gap<=15*minute) || !sameParticipants(entry,fixture)) return false;
    // The women's qualifier sometimes lives only in a league or event tag.
    const categories = text => {
      const age = text.match(/\b(?:u|under)[ -]?(\d{2})\b/i)?.[1] || '';
      const women=/(?:\bwomen\b|\bwomens\b|\bladies\b|\bfemenin\w*|\bfemmin\w*|\bw\b|γυναικ)/i.test(text);
      const reserves=/\breserv(?:e|es|a|as)\b/i.test(text);
      return [age,women,reserves].join('/');
    };
    return categories([fixture.home,fixture.away,fixture.league].join(' ')) ===
      categories([entry.title,entry.seriesSlug,...entry.tags.map(tag=>tag.slug)].join(' '));
  }
  function outcomes(market) {
    try {const values=typeof market.outcomes==='string'?JSON.parse(market.outcomes):market.outcomes; return Array.isArray(values)?values:[];}
    catch {return [];}
  }
  function venueQuotes(entry, fixture, now) {
    const quotes = new Map(), duplicates = new Set();
    const home = teamName(fixture.home), away = teamName(fixture.away);
    for (const market of entry.markets || []) {
      if (market.sportsMarketType!=='moneyline' || !market.active || market.closed || market.archived ||
          !market.enableOrderBook || !market.acceptingOrders) continue;
      const gap=Math.abs(venueTime(market.gameStartTime)-venueTime(fixture.start_ts));
      if (!(gap<=15*minute)) continue;
      const ask=Number(market.bestAsk), bid=Number(market.bestBid);
      if (market.bestAsk==null || !(ask>0 && ask<1) || (Number.isFinite(bid) && bid>ask)) continue;
      // Gamma bestAsk is the buy cost for the FIRST token. The other token's
      // ask is a separate observation and is never inferred as a complement.
      const names=outcomes(market);
      if (names.length!==2 || !names[0]) continue;
      const yesNo=names[0]==='Yes' && names[1]==='No';
      const sideName=teamName(yesNo ? market.groupItemTitle : names[0]);
      const draw=yesNo && (market.groupItemTitle==='Draw' || market.groupItemTitle==='Draw ('+entry.title+')');
      const side=draw?'DRAW':sideName===home?'HOME':sideName===away?'AWAY':null;
      const at=venueTime(market.updatedAt), maxAge=fixture.status==='live'?3*minute:10*minute;
      if (!side || !Number.isFinite(at) || at>now+5000 || now-at>maxAge) continue;
      if (quotes.has(side)) duplicates.add(side);
      quotes.set(side,{side,ask,at});
    }
    return ['HOME','DRAW','AWAY'].filter(side=>quotes.has(side) && !duplicates.has(side)).map(side=>quotes.get(side));
  }
  async function gamma(path) {
    const response=await fetch('https://gamma-api.polymarket.com/'+path, {
      credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('market search failed');
    return response.json();
  }
  async function getPolymarket(fixture, state) {
    const sport=sports[fixture.sport];
    if (!sport || !Number.isFinite(venueTime(fixture.start_ts))) return [];
    let ids;
    if (state.venueId && state.identifiedUntil>Date.now()) ids=[state.venueId];
    else {
      // The optimized search omits timestamps and tags; obtain those from the
      // event itself before accepting a match or displaying any quote.
      const params=new URLSearchParams({q:fixture.home+' '+fixture.away,events_status:'active',
        limit_per_type:'8',optimized:'true',search_tags:'false',search_profiles:'false'});
      const result=await gamma('public-search?'+params);
      ids=[...new Set((result.events || []).filter(e=>sameParticipants(e,fixture))
        .map(e=>String(e.id)).filter(id=>/^\d+$/.test(id)))];
    }
    if (!ids.length || ids.length>3) return [];
    const detail=await Promise.all(ids.map(id=>gamma('events/'+id)));
    const matches=detail.filter(e=>sameGame(e,fixture,sport));
    if (matches.length!==1) {state.venueId=null;return [];}
    if (state.venueId!==String(matches[0].id) || !(state.identifiedUntil>Date.now())) {
      state.venueId=String(matches[0].id);state.identifiedUntil=Date.now()+10*minute;
    }
    return venueQuotes(matches[0],fixture,Date.now());
  }
  async function getSmarkets(fixture) {
    const {data,error}=await sb.rpc('match_exchange_trades',{p_event_id:fixture.id});
    if (error || !Array.isArray(data)) throw new Error('trade reference unavailable');
    return data.filter(r=>Object.hasOwn(labels,r.selection) && Number.isFinite(Number(r.price)) && Number(r.price)>1);
  }
  function table(head, rows) {
    return '<div class="hist-scroll"><table class="desk-table"><thead><tr>'+head.map(s=>'<th scope="col">'+escapeText(s)+'</th>').join('')+
      '</tr></thead><tbody>'+rows.map(c=>'<tr><th scope="row">'+escapeText(c[0])+'</th>'+c.slice(1).map(s=>'<td>'+escapeText(s)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  function sideText(side,fixture) {return side==='DRAW'?labels.DRAW:side==='HOME'?fixture.home:fixture.away;}
  function draw(panel, state, fixture) {
    const target=panel.querySelector('[data-exchange-body]');
    if (!target) return;
    const stamp=Date.now();
    const pm=(state.pm?.rows || []).filter(q=>stamp-q.at<=(fixture.status==='live'?3:10)*minute);
    const sideOrder={HOME:0,DRAW:1,AWAY:2};
    const sm=(state.sm?.rows || []).filter(q=>{
      const t=venueTime(q.observed_at);return Number.isFinite(t) && t<=stamp+5000 && stamp-t<=30*minute;
    }).sort((a,b)=>sideOrder[a.selection]-sideOrder[b.selection]);
    const html=[];
    if (pm.length) {
      html.push('<h4>Polymarket · '+(sports[fixture.sport]==='soccer'?slText('Τελικό αποτέλεσμα'):slText('Νικητής αγώνα'))+`</h4><p class="chart-key">${slText('Τιμή αγοράς συμβολαίου σε σεντ για πληρωμή 1 δολαρίου αν επαληθευτεί η επιλογή. Ισοδύναμη απόδοση πριν από προμήθειες.')}</p>`,
        table([slText('Επιλογή'),slText('Τιμή αγοράς'),slText('Ισοδύναμη απόδοση'),slText('Ενημέρωση αγοράς (Αθήνα)')],
          pm.map(q=>[sideText(q.side,fixture),cents.format(q.ask*100)+'¢',(1/q.ask).toFixed(2),time.format(q.at)])));
    }
    if (sm.length) {
      html.push(`<h4>${slText('Smarkets · Τελικό αποτέλεσμα')}</h4><p class="chart-key">${slText('Τελευταία τιμή συναλλαγής. Η ώρα δείχνει πότε διαβάστηκε από την πηγή.')}</p>`,
        table([slText('Επιλογή'),slText('Τιμή συναλλαγής'),slText('Ανάγνωση (Αθήνα)')],sm.map(q=>[sideText(q.selection,fixture),Number(q.price).toFixed(2),time.format(venueTime(q.observed_at))])));
    }
    if (!state.pm || !state.sm) html.push(`<p class="chart-key">${slText('Φόρτωση στοιχείων ανταλλακτηρίων…')}</p>`);
    else if (!html.length && !state.pm.error && !state.sm.error) html.push(`<p class="chart-key">${slText('Δεν βρέθηκε πρόσφατη ένδειξη σε αντιστοιχισμένη αγορά.')}</p>`);
    const failed=[state.pm?.error?'Polymarket':'',state.sm?.error?'Smarkets':''].filter(Boolean);
    if (failed.length) html.push(`<p class="chart-key">${slText('Προσωρινά μη διαθέσιμη ενημέρωση από')} `+failed.join(', ')+'.</p>');
    const result=html.join('');
    if (result!==target.exchangeHtml) {target.innerHTML=result;target.exchangeHtml=result;}
  }
  async function refresh(panel, fixture, state) {
    clearTimeout(timer);
    if (!panel.isConnected || !panel.open || document.hidden || !panel.getClientRects().length) return;
    const now=Date.now();
    draw(panel,state,fixture);
    const tasks=[['pm',getPolymarket],['sm',getSmarkets]].map(([key,read])=>{
      if (state[key]?.next>now) return;
      state[key] ??= {};
      const item=state[key];
      item.pending ??= read(fixture,item).then(rows=>{
        item.rows=rows;item.error=false;item.next=Date.now()+(rows.length?minute:3*minute);
      }).catch(()=>{item.error=true;item.next=Date.now()+minute;}).finally(()=>{item.pending=null;});
      return item.pending;
    });
    await Promise.all(tasks);
    if (!panel.isConnected || !panel.open || document.hidden || panel.exchangeKey!==state.key) return;
    draw(panel,state,fixture);
    clearTimeout(timer);
    timer=setTimeout(()=>refresh(panel,fixture,state),Math.max(1000,Math.min(state.pm.next,state.sm.next)-Date.now()));
  }
  globalThis.renderExchangeQuotes = fixture => {
    const panel=document.getElementById('match-exchanges');
    if (!panel || !fixture?.id) return;
    const key=JSON.stringify([fixture.id,fixture.home,fixture.away,fixture.sport,fixture.start_ts,fixture.status]);
    if (panel.exchangeKey!==key) {
      panel.exchangeKey=key;
      let state=cache.get(key);
      if (!state) {state={key};cache.set(key,state);if(cache.size>40)cache.delete(cache.keys().next().value);}
      panel.ontoggle=()=>refresh(panel,fixture,state);
    }
    if (panel.open) refresh(panel,fixture,cache.get(key));
  };
})();
