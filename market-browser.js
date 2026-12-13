// Independent, on-demand quote browser. No alert writes or board preference changes.
(()=>{
  const pageSize=50, facets=['sport','book','period','market','feed','selection'];
  const positiveId=id=>/^[1-9]\d*$/.test(String(id)) && (typeof id==='string'||Number.isSafeInteger(id));
  // Prices and available choices must refer to the same fixture. A synthetic
  // board ID never leaves the browser, even when the optional filters clear.
  function fixtureScope(fixture){
    const p_events=fixture.wideOnly?null:sourcesFor(fixture).map(e=>e.id).filter(positiveId);
    const p_filters={};
    if(fixture.wideFixture){
      for(const key of ['feed','scope','provider_id']){
        const value=fixture.wideFixture[key];
        if(typeof value!=='string'||!value.trim())throw Error('Missing fixture identity');
        p_filters[key]=value;
      }
    }else if(!p_events?.length)throw Error('Missing fixture');
    return {p_events,p_filters};
  }

  function priceQuery(client,state,cursor){
    const filters={};
    for(const key of [...facets,'stage']){
      if(state[key])filters[key]=state[key];
    }
    const {p_events,p_filters}=fixtureScope(state.fixture);
    if(state.line!=='')filters.line=Number(state.line);
    if(state.quick)filters.quick=state.quick;
    if(cursor!=null&&!positiveId(cursor))throw Error('Invalid cursor');
    // Apply filters and cursor before the SQL limit, including one lookahead row.
    return client.rpc('market_prices',{
      p_filters:{...filters,...p_filters},p_before:cursor??null,p_events,
      p_metric:state.drops?(state.basis==='signal'?'step':'total'):null,
      p_min:Math.max(0,Number(state.minimum)||0)
    }).order('id',{ascending:false});
  }

  const t=(el,en)=>slEnglish?en:el;
  const make=(tag,parent,text,cls)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    if(parent)parent.append(node);
    return node;
  };
  const button=(parent,text,action)=>{
    const b=make('button',parent,text);b.type='button';b.onclick=action;return b;
  };
  const select=(parent,label,options)=>{
    const s=make('select',parent);
    s.setAttribute('aria-label',label);
    for(const [key,name] of options)s.add(new Option(name,key));
    return s;
  };
  const title=t('Αγορές','Markets');
  const fields={
    sport:t('Άθλημα','Sport'),book:t('Εταιρεία','Bookmaker'),period:t('Περίοδος','Period'),
    market:t('Αγορά','Market'),feed:t('Πηγή','Feed'),selection:t('Σημείο','Selection'),stage:t('Φάση','Stage')
  };
  const shortBook=b=>Object.hasOwn(BOOKS,b)?BOOKS[b].name?.split(' · ')[0]||b:b;
  function optionLabel(key,code){
    const label=key==='sport'?sportOptionLabel(code):key==='book'?shortBook(code):
      key==='period'?PERIOD[code]:key==='market'?MKT[code]:null;
    return label && label!==code ? label+' · '+code : code;
  }
  const stamp=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const when=ts=>Number.isFinite(Date.parse(ts))?stamp.format(Date.parse(ts)):'—';
  const oddsFormat=new Intl.NumberFormat('en-GB',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:12});
  const price=n=>n==null?'—':oddsFormat.format(n);
  const delta=n=>n==null?'—':(+n>0?'+':'')+(+n).toFixed(2)+'%';
  function describe(value,feed){
    if(!value?.startsWith('['))return value;
    try{
      const tags=JSON.parse(value);
      // MoviOdds supplies a group ID and raw market key before its descriptors.
      // Keep that ID distinguishable from the actual line and odds.
      const group=feed==='MoviOdds'?tags.splice(0,2)[0]:null;
      const parts=tags.map(tag=>Array.isArray(tag)?tag.join(' ').replaceAll('_',' '):tag);
      if(group)parts.push(t('Ομάδα αγοράς ','Group ')+group);
      return parts.filter(Boolean).join(' · ');
    }catch{return value}
  }
  function quote(parent,row){
    const item=make('article',parent);
    const info=make('div',item);
    const start=row.starts_at?athens.kickoff(row.starts_at,Date.now(),t('σε','in')):'';
    const stage=row.stage==='pre'?'Pre-match':row.stage==='live'?'Live':row.stage;
    make('small',info,[sportOptionLabel(row.sport),row.league,stage,start].filter(Boolean).join(' · '));
    make('b',info,[row.home,row.away].filter(Boolean).join(' — '));
    const pick=marketText({...row,mtype:row.market},row);
    make('div',info,[pick,describe(row.subject),describe(row.variant,row.feed)].filter(Boolean).join(' · '),'mb-pick');
    make('small',info,[shortBook(row.book),row.feed,t('Καταγραφή ','Seen ')+when(row.seen_at)].join(' · '));
    const numbers=make('div',item,null,'mb-numbers');
    const path=make('div',numbers);
    if(row.changed_at){
      make('span',path,price(row.opening)+' → ');
      if(row.previous!=null && +row.previous!==+row.opening)make('span',path,price(row.previous)+' → ');
    }
    make('strong',path,price(row.odds));
    if(!row.changed_at)make('small',numbers,t('Πρώτη τιμή','First price'));
    else{
      for(const [value,name] of [[row.total_pct,t('Σύνολο','Total')],[row.step_pct,t('Τελευταία κίνηση','Last move')]]){
        const note=make('small',numbers,name+' ');
        make('b',note,delta(value),value<0?'mb-drop':'');
      }
    }
    const detail=make('details',item);
    make('summary',detail,t('Στοιχεία τιμής','Quote details'));
    make('div',detail,[row.feed,row.scope,row.provider_id,row.book,row.period,row.market,row.selection,row.line,row.subject,row.variant]
      .filter(v=>v!=null&&v!=='').join(' · '));
    if(row.source_at)make('div',detail,t('Ώρα πηγής ','Source time ')+when(row.source_at));
    if(row.changed_at)make('div',detail,t('Αλλαγή ','Changed ')+when(row.changed_at));
  }

  function open(fixture){
    const dialog=make('dialog',document.body);
    dialog.id='market-browser';
    dialog.setAttribute('aria-labelledby','mb-title');
    const head=make('div',dialog,null,'mb-bar'), caption=make('div',head);
    make('h2',caption,title).id='mb-title';
    make('small',caption,fixture.home+' — '+fixture.away);
    const refresh=button(head,'↻',()=>load());
    refresh.setAttribute('aria-label',t('Ανανέωση','Refresh'));
    const close=button(head,'×',()=>dialog.close());
    close.setAttribute('aria-label',t('Κλείσιμο','Close'));
    const mode=make('div',dialog,null,'mb-bar');
    const all=button(mode,t('Όλες οι τιμές','All prices'),()=>changeMode(false));
    const drops=button(mode,t('Πτώσεις','Drops'),()=>changeMode(true));
    const filtersText=t('Φίλτρα','Filters');
    const filterButton=button(mode,filtersText,()=>{
      panel.hidden=!panel.hidden;
      filterButton.setAttribute('aria-expanded',String(!panel.hidden));
      if(!panel.hidden)loadOptions();
    });
    filterButton.setAttribute('aria-expanded','false');
    filterButton.setAttribute('aria-controls','mb-fields');
    const dropPanel=make('div',dialog,null,'mb-bar');
    const basis=select(dropPanel,t('Υπολογισμός πτώσης','Drop basis'),[
      ['total',t('Από την πρώτη τιμή','From opening')],['signal',t('Τελευταία κίνηση','Last move')]
    ]);
    basis.value=F.dropBasis==='signal'?'signal':'total';
    const threshold=make('label',dropPanel,'≥ ');
    const minimum=make('input',threshold);
    minimum.type='number';minimum.inputMode='decimal';minimum.min=0;minimum.max=100;minimum.step='any';
    minimum.value=F.minDrop;minimum.required=true;
    minimum.setAttribute('aria-label',t('Ελάχιστη πτώση %','Minimum drop %'));
    threshold.append(' %');
    basis.onchange=minimum.onchange=()=>{if(!minimum.reportValidity())minimum.value=F.minDrop;load()};
    const quickPanel=make('div',dialog,null,'mb-bar mb-quick');
    const quickButtons=[['',t('Όλες οι αγορές','All markets')],['1X2','1H 1X2'],['OVER15','1H Over 1.5']]
      .map(([key,label])=>[key,button(quickPanel,label,()=>{
        quick=key;
        for(const f of ['market','period','selection','line'])controls[f].value='';
        load();
      })]);
    const panel=make('div',dialog,null,'mb-fields');
    panel.id='mb-fields';panel.hidden=true;
    const controls={};
    for(const key of [...facets,'stage']){
      const entries=[['',fields[key]]];
      if(key==='stage')entries.push(['pre','Pre-match'],['live','Live']);
      const s=controls[key]=select(panel,fields[key],entries);
      if(key==='feed'&&fixture.wideFixture)s.hidden=true;
      s.onchange=()=>{
        if(['market','period','selection'].includes(key))quick='';
        load();
      };
    }
    const line=controls.line=make('input',panel);
    line.type='number';line.step='any';line.placeholder=t('Γραμμή','Line');
    line.setAttribute('aria-label',line.placeholder);
    line.onchange=()=>{if(!line.reportValidity())line.value='';quick='';load()};
    button(panel,t('Καθαρισμός','Clear'),()=>{
      for(const s of Object.values(controls))s.value='';
      quick='';load();
    });
    const notice=make('small',panel);
    notice.setAttribute('role','status');
    make('small',dialog,t('Ώρα Ελλάδας · Αρχική → προηγούμενη → τελευταία τιμή','Athens time · Opening → previous → latest price'));
    const list=make('div',dialog,null,'mb-list');
    list.tabIndex=0;
    const footer=make('div',dialog,null,'mb-bar');
    const prev=button(footer,t('‹ Πίσω','‹ Previous'),()=>load(cursors.slice(0,-1)));
    const status=make('small',footer);
    status.setAttribute('role','status');
    const next=button(footer,t('Επόμενη ›','Next ›'),()=>load([...cursors,after]));
    let dropping=false,quick='',cursors=[],after=null,pending,optionsRequest;
    function changeMode(value){
      dropping=value;
      dropPanel.hidden=!dropping;
      drops.setAttribute('aria-pressed',String(dropping));
      all.setAttribute('aria-pressed',String(!dropping));
      load();
    }
    async function loadOptions(){
      if(optionsRequest)return;
      const request=optionsRequest=new AbortController();
      const timer=setTimeout(()=>request.abort(),20000);
      notice.textContent=t('Φόρτωση φίλτρων…','Loading filters…');
      const options=new Map(facets.map(key=>[key,new Set()]));
      try{
        const {data,error}=await sb.rpc('market_drop_options',fixtureScope(fixture)).abortSignal(request.signal);
        if(error||!Array.isArray(data))throw Error();
        for(const row of data){
          for(const key of ['sport','market'])if(row[key])options.get(key).add(row[key]);
          for(const key of ['selection','period','book','feed']){
            const values=row[key+'s'];
            if(Array.isArray(values))for(const value of values)if(value)options.get(key).add(value);
          }
        }
        for(const [key,values] of options){
          const choices=Array.from(values,v=>new Option(optionLabel(key,v),v));
          choices.sort((a,b)=>a.text.localeCompare(b.text,slLocale,{numeric:true}));
          for(const choice of choices)controls[key].add(choice);
        }
        notice.textContent='';
      }catch{
        notice.textContent=t('Δεν φορτώθηκαν όλα τα φίλτρα. Άνοιξέ τα ξανά.','Could not load filters. Reopen to retry.');
        optionsRequest=null;
      }finally{clearTimeout(timer)}
    }
    async function load(pages=[null]){
      pending?.abort();
      const request=pending=new AbortController();
      const timer=setTimeout(()=>request.abort(),15000);
      const values=Object.fromEntries(Object.entries(controls).map(([k,s])=>[k,s.value]));
      const active=Object.values(values).filter(Boolean).length;
      filterButton.textContent=filtersText+(active?' · '+active:'');
      const custom=values.period||values.market||values.selection||values.line;
      for(const [key,b] of quickButtons)b.setAttribute('aria-pressed',String(!custom&&key===quick));
      prev.disabled=next.disabled=true;
      list.replaceChildren();list.scrollTop=0;
      status.textContent=t('Φόρτωση…','Loading…');
      try{
        const state={...values,quick,drops:dropping,basis:basis.value,minimum:minimum.value,fixture};
        const {data,error}=await priceQuery(sb,state,pages.at(-1)).abortSignal(request.signal);
        if(pending!==request||!dialog.open)return;
        if(error||!Array.isArray(data))throw Error();
        const body=document.createDocumentFragment();
        for(const row of data.slice(0,pageSize))quote(body,row);
        list.append(body);
        if(!data.length)make('p',list,t('Δεν βρέθηκαν τιμές με αυτά τα φίλτρα.','No prices match these filters.'));
        cursors=pages;
        after=data.length>pageSize?data[pageSize-1].id:null;
        prev.disabled=pages.length===1;
        next.disabled=after==null;
        status.textContent=t('Σελίδα ','Page ')+pages.length;
      }catch{
        if(pending!==request||!dialog.open)return;
        make('p',list,t('Δεν φορτώθηκαν οι τιμές. Δοκίμασε ξανά με ↻.','Prices unavailable. Retry with ↻.'));
        status.textContent=t('Σφάλμα','Error');
      }finally{clearTimeout(timer)}
    }
    dialog.onclose=()=>{pending?.abort();optionsRequest?.abort();dialog.remove()};
    dialog.showModal();
    changeMode(false);
  }

  const pad=document.getElementById('dpad');
  function addMatchButton(){
    const heading=pad.querySelector('.desk-card .ch');
    if(!heading||heading.querySelector('.mb-open'))return;
    const entry=button(heading,title,()=>{
      const fixture=eventById.get(Number(pad.dataset.event));
      if(fixture)open(fixture);
    });
    entry.className='mb-open';
    entry.setAttribute('aria-haspopup','dialog');
  }
  new MutationObserver(addMatchButton).observe(pad,{childList:true});
  addMatchButton();
})();
