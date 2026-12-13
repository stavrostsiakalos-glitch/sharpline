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
  function criteria(){
    if(moveMode!=='drops')return empty;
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
  const summary=panel.querySelector('summary'),buttons=panel.querySelectorAll('button');
  const line=document.getElementById('dm-line');
  const search=document.getElementById('dm-search');
  const pickSearch=document.getElementById('dm-pick-search');
  const labels={market:slText('Όλες οι αγορές'),period:slText('Όλες οι περίοδοι'),selection:slText('Όλα τα σημεία')};
  const fields=Object.keys(labels);
  const controls=Object.fromEntries(fields.map(key=>[key,document.getElementById('dm-'+key)]));
  const selectNames={HOME:slText('Γηπεδούχος'),DRAW:slText('Ισοπαλία'),AWAY:slText('Φιλοξενούμενη'),OVER:'Over',UNDER:'Under'};
  function label(key,code){
    const labels=key==='market'?MKT:key==='period'?PERIOD:selectNames;
    if(code==='1X2'||!Object.hasOwn(labels,code))return code;
    const name=labels[code];
    return key==='selection'||name===code?name:code+' · '+name;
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
    const selector=controls[key],signature=JSON.stringify(options);
    if(selector.dataset.options!==signature){
      selector.replaceChildren(new Option(labels[key],''));
      for(const code of options)selector.add(new Option(label(key,code),code));
      selector.dataset.options=signature;
    }
    selector.value=choice;
  }
  function findMarket(){
    const query=folded(search.value),choice=criteria().market;
    const options=query?marketCodes.filter(code=>code===choice||folded(label('market',code)).includes(query)):marketCodes;
    draw('market',options,choice);
  }
  function populate(supplement,c){
    const sides=new Map([['1X2',['HOME','DRAW','AWAY']],['HDP',['HOME','AWAY']],
      ...['TOT','COR','CRD'].map(key=>[key,['OVER','UNDER']])]);
    const values={market:new Set(Object.keys(MKT)),period:new Set(['FT','1H','2H']),
      selection:new Set(c.market?sides.get(c.market):Object.keys(selectNames))};
    const add=(key,value)=>{if(text(value))values[key].add(key==='period'?period(value):value)};
    for(const source of [movesBy,signalsBy]){
      for(const [id,rows] of Object.entries(source)){
        if(sportFilter&&eventById.get(Number(id))?.sport!==sportFilter)continue;
        for(const r of rows){
          add('market',r.mtype);
          if(c.market&&r.mtype!==c.market)continue;
          add('period',r.period);add('selection',r.selection);
        }
      }
    }
    for(const key of fields){
      for(const value of supplement?.[key]||[])add(key,value);
      add(key,c[key]); // Keep a saved choice available during empty or offline intervals.
      if(key==='period')draw(key,[...values[key]],c[key]);
    }
    selectionCodes=[...values.selection];
    pickSearch.hidden=selectionCodes.length<30;
    if(pickSearch.hidden||lastSport!==sportFilter||lastMarket!==c.market)pickSearch.value='';
    lastMarket=c.market;
    findPick();
    marketCodes=[...values.market];
    search.hidden=marketCodes.length<12;
    if(search.hidden||lastSport!==sportFilter)search.value='';
    lastSport=sportFilter;
    findMarket();
    if(document.activeElement!==line)line.value=c.line??'';
  }
  function sync(){
    panel.hidden=moveMode!=='drops';
    if(panel.hidden)return;
    const supplement=globalThis.wideDropRows?.facets?.();
    if(supplement?.sport?.length){
      const sports=document.getElementById('sport-filter');
      const known=new Set([...sports.options].map(o=>o.value));
      for(const sport of supplement.sport)if(text(sport)&&!known.has(sport)){
        sports.add(new Option(sportOptionLabel(sport),sport));known.add(sport);
      }
    }
    const c=criteria(),on=active();
    panel.classList.toggle('dm-active',on);
    const description=[c.period,c.market,c.selection?label('selection',c.selection):'',c.line==null?'':slText('Γραμμή')+' '+c.line]
      .filter(Boolean).join(' · ');
    summary.textContent=c.quick==='1X2'?'1H 1X2':c.quick==='OVER15'?'1H Over 1.5':description||labels.market;
    for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.quick?button.dataset.quick===c.quick:!on));
    if(panel.open)populate(supplement,c);
  }
  function apply(next){
    search.value=pickSearch.value='';
    F.dropMarket=next;
    lastDropQuery='';
    document.querySelector('.board').scrollTop=0;
    applyBoardPrefs();
  }
  for(const button of buttons)button.onclick=()=>{
    const choice=presets[button.dataset.quick]??null;
    panel.open=false;
    apply(choice);
  };
  function change(event){
    if(!line.reportValidity())return;
    const next=Object.fromEntries(fields.map(key=>[key,controls[key].value]));
    next.line=line.value===''?null:Number(line.value);
    // A previous contract's side or line can make a new market impossible.
    if(event?.target===controls.market&&next.market&&criteria().market){
      next.selection='';next.line=null;next.period='';
    }
    apply(next);
  }
  for(const control of Object.values(controls))control.onchange=change;
  line.onchange=change;
  search.oninput=findMarket;
  pickSearch.oninput=findPick;
  panel.ontoggle=()=>{if(panel.open)sync();else search.value=pickSearch.value=''};
  globalThis.dropMarketFilter={criteria,active,matches,sync};
})();
