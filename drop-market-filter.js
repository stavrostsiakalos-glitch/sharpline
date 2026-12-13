// One saved contract filter per sport. It applies before bookmaker windows and
// card ranking, identically in worldwide and personal Drops.
(()=>{
  const cat=globalThis.marketCatalogue;
  const text=v=>typeof v==='string'?v:'';
  const period=value=>value==='H1'?'1H':value==='H2'?'2H':value;
  const empty={market:'',period:'',selection:'',line:null,quick:''};
  const presets={
    '1X2':{...empty,market:'1X2',period:'1H',quick:'1X2'},
    OVER15:{market:'TOT',period:'1H',selection:'OVER',line:1.5,quick:'OVER15'}
  };
  function normalize(value){
    if(value?.quick==='1X2'||value?.market==='HALF_WINNER')
      return {...presets['1X2'],selection:text(value.selection)};
    if(value&&Object.hasOwn(presets,value.quick))return presets[value.quick];
    const raw=text(value?.market),market=cat.key(raw,sportFilter);
    // Previous versions saved the native live score inside the market.
    const score=market!==raw&&raw.includes('|')?raw.split('|')[1]:'';
    return {market,period:period(text(value?.period)||score),
      selection:cat.pick(text(value?.selection),raw,sportFilter),
      line:Number.isFinite(value?.line)?value.line:null,quick:''};
  }
  let saved=null,current=empty,savedSport;
  const enabled=()=>moveMode==='drops'&&!!sportFilter;
  function criteria(){
    if(!enabled())return empty;
    if(saved!==F.dropMarket||savedSport!==sportFilter){
      saved=F.dropMarket;savedSport=sportFilter;current=normalize(saved);
    }
    return current;
  }
  function active(){
    const c=criteria();
    return !!(c.market||c.period||c.selection||c.line!=null);
  }
  function matches(row){
    const c=criteria();
    const fixedGoals=row.feed==='5Dollar'&&row.variant==='fixed'&&(row.mtype??row.market)==='TOT';
    if(c.quick&&(row.subject||row.variant&&!fixedGoals))return false;
    const raw=row.mtype??row.market;
    return (!c.market||c.market===cat.key(raw,sportFilter))&&
      (!c.period||c.period===period(row.period))&&
      (!c.selection||c.selection===cat.pick(row.selection,raw,sportFilter))&&
      (c.line==null||(row.line!=null&&row.line!==''&&Number(row.line)===c.line));
  }
  const panel=document.getElementById('drop-market-filter');
  const buttons=panel.querySelectorAll('[data-quick]');
  const toggle=document.getElementById('dm-toggle'),extras=document.getElementById('dm-extras');
  const line=document.getElementById('dm-line');
  const search=document.getElementById('dm-search');
  const pickSearch=document.getElementById('dm-pick-search');
  const labels={market:slText('Όλες οι αγορές'),period:slText('Όλες οι περίοδοι'),selection:slText('Όλα τα σημεία')};
  const fields=Object.keys(labels);
  const controls=Object.fromEntries(fields.map(key=>[key,document.getElementById('dm-'+key)]));
  const selectNames={HOME:slText('Γηπεδούχος'),DRAW:slText('Ισοπαλία'),AWAY:slText('Φιλοξενούμενη'),OVER:'Over',UNDER:'Under'};
  const rawMarket=document.getElementById('dm-raw');
  const rawTitle=slText('Αγορές χωρίς επιβεβαιωμένο όνομα');
  function label(key,code){
    if(key==='market')return cat.label(code,sportFilter);
    if(key==='period')return cat.periodLabel(code);
    return cat.pickLabel(code,sportFilter);
  }
  let marketCodes=[],selectionCodes=[],lastSport,lastMarket;
  const folded=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replaceAll('_',' ').trim();
  function findPick(){
    const c=criteria(),query=folded(pickSearch.value);
    // Keep the all-markets picker short. A search works across the entire
    // catalogue, and choosing a market exposes all its outcomes directly.
    const options=selectionCodes.filter(code=>code===c.selection||
      (query?folded(label('selection',code)).includes(query):
        c.market||selectionCodes.length<30||Object.hasOwn(selectNames,code)));
    draw('selection',options,c.selection);
  }
  // Count each board fixture once per option, after the exact-price and
  // bookmaker filters. The current option reflects any finer pick/line.
  // Other options match what selecting them would show (those fields reset).
  let totals=null,partial=false;
  function selectedMarket(c){
    return c.quick==='1X2'?'HALF_WINNER':c.market;
  }
  function countLabel(title,key){
    if(!totals)return title;
    const value=totals.get(key)||0;
    return title+' ('+(partial?(value?'≥'+value:'…'):value)+')';
  }
  function refreshNumbers(){
    // Updating option text in place keeps focus and the open menu intact.
    for(const field of [controls.market,rawMarket]){
      for(const option of field.options){
        const code=option.value;
        const title=field===rawMarket?code||rawTitle:
          !code?labels.market:cat.unknown(code,sportFilter)?rawTitle:label('market',code);
        const value=field===rawMarket&&!code?title:countLabel(title,code);
        if(option.text!==value)option.text=value;
      }
    }
  }
  function counter(sudden=false){
    if(!enabled())return null;
    const currentKey=selectedMarket(criteria());
    const counts=new Map(),seen=new Set(),probes=[];
    function increment(code){counts.set(code,(counts.get(code)||0)+1)}
    function add(id,available,selected,minimum){
      if(seen.has(id))return;
      seen.add(id);
      const leads=new Map();
      function keep(code,row){
        if(!leads.has(code)||leads.get(code).lineChanged&&!row.lineChanged)leads.set(code,row);
      }
      for(const row of available){
        // A line-only entry cannot satisfy a multi-book or one-only filter.
        if(row.lineChanged&&minimum!==1)continue;
        keep('',row);
        const raw=row.mtype??row.market;
        const code=cat.key(raw,sportFilter);
        if(code)keep(code,row);
        if(cat.family(raw,row.period,sportFilter)==='HALF_WINNER'&&!row.subject&&!row.variant)
          keep('HALF_WINNER',row);
      }
      if(selected.length)leads.set(currentKey,selected[0]);
      else leads.delete(currentKey);
      for(const [code,row] of leads){
        if(sudden)probes.push({code,marketLead:row});
        else increment(code);
      }
    }
    function publish(busy=false,accept=()=>true){
      for(const probe of probes)if(accept(probe))increment(probe.code);
      totals=counts;
      partial=!!busy||globalThis.wideDropRows?.ready?.()===false||
        (typeof snapshotFailures!=='undefined'&&!!snapshotFailures);
      refreshNumbers();
    }
    return {add,probes,publish};
  }
  function draw(key,options,choice){
    const selector=controls[key],isMarket=key==='market';
    const unverified=isMarket&&cat.unknown(choice,sportFilter);
    const signature=JSON.stringify([sportFilter,unverified?choice:'',...options]);
    if(selector.dataset.options!==signature){
      selector.replaceChildren(new Option(labels[key],''));
      const grouped=isMarket&&options.length>=8&&document.createElement;
      if(grouped){
        for(const {title,codes} of cat.groups(options,sportFilter)){
          const group=document.createElement('optgroup');
          group.label=title;
          for(const code of codes)group.append(new Option(label(key,code),code));
          selector.append(group);
        }
      }else for(const code of options)selector.add(new Option(label(key,code),code));
      if(unverified)selector.add(new Option(rawTitle,choice));
      selector.dataset.options=signature;
    }
    selector.value=choice;
  }
  function findMarket(){
    const query=folded(search.value),choice=selectedMarket(criteria());
    const options=query?marketCodes.filter(code=>{
      if(code===choice)return true;
      const aliases=cat.filters({market:code},sportFilter).markets||[];
      return folded([code,label('market',code),...aliases].join(' ')).includes(query);
    }):marketCodes;
    draw('market',options,choice);
    refreshNumbers();
  }
  function populate(supplement,c){
    const values={market:new Set(),period:new Set(),selection:new Set()};
    const add=(key,value)=>{if(text(value))values[key].add(key==='period'?period(value):value)};
    // Use observed contract codes only. A shared dictionary contains labels,
    // not evidence that a specific sport offers a market, period or outcome.
    for(const source of [movesBy,signalsBy]){
      for(const [id,rows] of Object.entries(source)){
        if(eventById.get(Number(id))?.sport!==sportFilter)continue;
        for(const r of rows){
          const code=cat.key(r.mtype,sportFilter);
          add('market',code);
          if(cat.family(r.mtype,r.period,sportFilter)==='HALF_WINNER')add('market','HALF_WINNER');
          if(extras.hidden||c.market&&code!==c.market)continue;
          add('period',r.period);add('selection',cat.pick(r.selection,r.mtype,sportFilter));
        }
      }
    }
    for(const key of fields){
      if(extras.hidden&&key!=='market')continue;
      for(const value of supplement?.[key]||[])add(key,key==='market'?cat.key(value,sportFilter):value);
      add(key,c[key]); // Allow a saved choice to be seen and cleared between polls.
    }
    if(c.quick==='1X2')add('market','HALF_WINNER');
    const unknown=[...values.market].filter(k=>cat.unknown(k,sportFilter)).sort();
    for(const k of unknown)values.market.delete(k);
    rawMarket.hidden=!unknown.length;
    if(!extras.hidden){
      const fingerprint=JSON.stringify(unknown);
      if(rawMarket.dataset.options!==fingerprint){
        rawMarket.replaceChildren(new Option(rawTitle,''));
        for(const code of unknown)rawMarket.add(new Option(code,code));
        rawMarket.dataset.options=fingerprint;
      }
      rawMarket.value=unknown.includes(c.market)?c.market:'';
    }
    marketCodes=cat.groups([...values.market],sportFilter).flatMap(group=>group.codes);
    search.hidden=marketCodes.length<12;
    if(search.hidden)search.value='';
    findMarket();
    if(extras.hidden)return;
    draw('period',[...values.period],c.period);
    selectionCodes=[...values.selection];
    pickSearch.hidden=selectionCodes.length<30;
    if(pickSearch.hidden||lastMarket!==c.market)pickSearch.value='';
    lastMarket=c.market;
    findPick();
    line.disabled=c.quick==='1X2';
    if(document.activeElement!==line||line.disabled)line.value=c.line??'';
  }
  function expand(show){
    extras.hidden=!show;
    toggle.setAttribute('aria-expanded',String(show));
    if(!show)search.value=pickSearch.value='';
  }
  function sync(){
    if(lastSport!==sportFilter||!enabled()){
      expand(false);
      totals=null;
      lastSport=sportFilter;
      lastMarket=null;
    }
    panel.hidden=!enabled();
    if(moveMode!=='drops')return;
    const supplement=globalThis.wideDropRows?.facets?.(!extras.hidden);
    if(supplement?.sport?.length){
      const sports=document.getElementById('sport-filter');
      const known=new Set([...sports.options].map(o=>o.value));
      for(const sport of supplement.sport)if(text(sport)&&!known.has(sport)){
        sports.add(new Option(sportOptionLabel(sport),sport));known.add(sport);
      }
    }
    if(panel.hidden)return;
    const c=criteria();
    const description=[c.quick==='1X2'?'':cat.periodLabel(c.period),c.selection?label('selection',c.selection):'',c.line==null?'':slText('Γραμμή')+' '+c.line]
      .filter(Boolean).join(' · ');
    toggle.textContent=c.quick==='OVER15'?'1H Over 1.5':description||slText('Περίοδος & σημείο');
    toggle.title=toggle.textContent;
    toggle.classList.toggle('dm-active',!!description);
    controls.market.classList.toggle('dm-active',!!c.market);
    for(const button of buttons){
      const quick=button.dataset.quick;
      button.hidden=!!quick&&!footballSports.has(sportFilter);
      button.setAttribute('aria-pressed',String(!!quick&&quick===c.quick));
    }
    populate(supplement,c);
  }
  function apply(next){
    if(!enabled())return;
    search.value=pickSearch.value='';
    F.dropMarket=next;
    lastDropQuery='';
    document.querySelector('.board').scrollTop=0;
    applyBoardPrefs();
  }
  toggle.onclick=()=>{
    if(!enabled())return;
    expand(extras.hidden);
    sync();
  };
  for(const button of buttons)button.onclick=()=>{
    if(!enabled()||button.hidden)return;
    const choice=presets[button.dataset.quick]??null;
    expand(false);
    apply(choice);
  };
  function change(event){
    if(!enabled())return;
    // A changed market starts with all its periods, selections and lines.
    // Never read stale controls from the previous sport's collapsed panel.
    if(event?.target===controls.market||event?.target===rawMarket){
      const market=event.target.value;
      apply(market==='HALF_WINNER'?presets['1X2']:market?{...empty,market}:null);
      return;
    }
    if(extras.hidden||!line.reportValidity())return;
    const next=Object.fromEntries(fields.map(key=>[key,controls[key].value]));
    if(next.market==='HALF_WINNER'&&next.period!=='1H')next.market='1X2';
    next.line=line.value===''?null:Number(line.value);
    apply(next);
  }
  for(const control of Object.values(controls))control.onchange=change;
  rawMarket.onchange=change;
  line.onchange=change;
  search.oninput=findMarket;
  pickSearch.oninput=findPick;
  globalThis.dropMarketFilter={criteria,active,matches,sync,counter};
})();
