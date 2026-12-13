// One saved contract filter per sport. It applies before bookmaker windows and
// card ranking, identically in worldwide and personal Drops.
(()=>{
  const text=v=>typeof v==='string'?v:'';
  const period=value=>value==='H1'?'1H':value==='H2'?'2H':value;
  const empty={market:'',period:'',selection:'',line:null,quick:''};
  const presets={
    '1X2':{...empty,market:'1X2',period:'1H',quick:'1X2'},
    OVER15:{market:'TOT',period:'1H',selection:'OVER',line:1.5,quick:'OVER15'}
  };
  function normalize(value){
    if(value&&Object.hasOwn(presets,value.quick))return presets[value.quick];
    return {market:text(value?.market),period:period(text(value?.period)),
      selection:text(value?.selection),line:Number.isFinite(value?.line)?value.line:null,quick:''};
  }
  let saved=null,current=empty;
  const enabled=()=>moveMode==='drops'&&!!sportFilter;
  function criteria(){
    if(!enabled())return empty;
    if(saved!==F.dropMarket){saved=F.dropMarket;current=normalize(saved)}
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
    return (!c.market||c.market===(row.mtype??row.market))&&
      (!c.period||c.period===period(row.period))&&(!c.selection||c.selection===row.selection)&&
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
  function label(key,code){
    if(key==='market'){
      if(code==='1X2')return playerSports.has(sportFilter)?slText('Νικητής αγώνα'):'1X2';
      if(Object.hasOwn(MKT,code))return code+' · '+marketLabel(code,sportFilter);
      return /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(code)?code[0].toUpperCase()+code.slice(1).replaceAll('_',' '):code;
    }
    if(key==='period'){
      if(code==='UNSPECIFIED')return slText('Άγνωστη περίοδος');
      return Object.hasOwn(PERIOD,code)&&PERIOD[code]!==code?code+' · '+PERIOD[code]:code;
    }
    return Object.hasOwn(selectNames,code)?selectionLabel(code,{sport:sportFilter}):code;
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
  function draw(key,options,choice){
    const selector=controls[key],signature=JSON.stringify([sportFilter,...options]);
    if(selector.dataset.options!==signature){
      selector.replaceChildren(new Option(labels[key],''));
      for(const code of options)selector.add(new Option(label(key,code),code));
      selector.dataset.options=signature;
    }
    selector.value=choice;
  }
  function findMarket(){
    const query=folded(search.value),choice=criteria().market;
    const options=query?marketCodes.filter(code=>code===choice||folded(code+' '+label('market',code)).includes(query)):marketCodes;
    draw('market',options,choice);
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
          add('market',r.mtype);
          if(extras.hidden||c.market&&r.mtype!==c.market)continue;
          add('period',r.period);add('selection',r.selection);
        }
      }
    }
    for(const key of fields){
      if(extras.hidden&&key!=='market')continue;
      for(const value of supplement?.[key]||[])add(key,value);
      add(key,c[key]); // Allow a saved choice to be seen and cleared between polls.
    }
    const priority=['1X2','HDP','TOT','COR','CRD','HTFT'];
    marketCodes=[...priority.filter(k=>values.market.has(k)),
      ...[...values.market].filter(k=>!priority.includes(k)).sort()];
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
    if(document.activeElement!==line)line.value=c.line??'';
  }
  function expand(show){
    extras.hidden=!show;
    toggle.setAttribute('aria-expanded',String(show));
    if(!show)search.value=pickSearch.value='';
  }
  function sync(){
    if(lastSport!==sportFilter||!enabled()){
      expand(false);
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
    const description=[c.period,c.selection?label('selection',c.selection):'',c.line==null?'':slText('Γραμμή')+' '+c.line]
      .filter(Boolean).join(' · ');
    toggle.textContent=c.quick==='1X2'?'1H 1X2':c.quick==='OVER15'?'1H Over 1.5':description||slText('Περίοδος & σημείο');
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
    if(event?.target===controls.market){
      apply(controls.market.value?{...empty,market:controls.market.value}:null);
      return;
    }
    if(extras.hidden||!line.reportValidity())return;
    const next=Object.fromEntries(fields.map(key=>[key,controls[key].value]));
    next.line=line.value===''?null:Number(line.value);
    apply(next);
  }
  for(const control of Object.values(controls))control.onchange=change;
  line.onchange=change;
  search.oninput=findMarket;
  pickSearch.oninput=findPick;
  globalThis.dropMarketFilter={criteria,active,matches,sync};
})();
