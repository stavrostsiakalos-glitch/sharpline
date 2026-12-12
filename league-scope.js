// Display filter only. Keep the global feed intact even when a provider adds an unfamiliar name.
const leagueScope = (() => {
  const clean = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[.\-/]+/g,' ').replace(/\s+/g,' ').trim();
  const football = new Set(['soccer','futbol','football']);
  const topFootball = /^(?:(?:england |english |eng )?premier league|epl|eng pl|(?:spain |spanish )?(?:la liga|laliga)|(?:italy |italian )serie a|(?:germany |german )?(?:1 )?bundesliga(?: i| 1)?|(?:france |french )ligue 1|(?:uefa )?(?:champions league|europa league|(?:europa )?conference league)|fifa world cup)$/;
  const youth = /\b(?:u ?(?:1[5-9]|2[0-3])|under (?:1[5-9]|2[0-3])|youth|reserves?|junior[s]?|primavera|espoirs|development league|premier league 2)\b/;
  // Division numbers vary by country. Never infer a tier from a team name or from a group letter.
  const tiers = [
    /^(?:(?:ecuador|chile|colombia) (?:2|segunda (?:division|profesional)|(?:categoria |liga |ligapro )?primera b)|colombia (?:torneo (?:betplay|aguila)|categoria b)|chile (?:ascenso|liga de ascenso)|argentina (?:torneo (?:federal )?a|federal a)|uruguay primera division amateur|singapore national football league div [12]|kenya super league|jordan first division|france national [23]|georgia first league|(?:england |efl )?league (?:one|two)|greece super league ii|spain laliga 2|japan j[23]|korea k league 2|germany regionalliga|(?:brasil|brazil) campeonato [a-z]+ a[234])\b/,
    /^(?:eng(?:land)? (?:d[234]|l[12]|cha)|ger(?:many)? d[234]|ita(?:ly)? [bcd]|spa(?:in)? [234]|fra(?:nce)? d[23]|gre(?:ece)? [23]|chileb|ecub|colb|jpn [23])$/,

    /\b(?:serie [bcd]|primera [bc]|primera nacional|nacional b|primera metro(?:politana)?|ascenso|segunda|tercera|primera (?:division rfef|federacion)|regional|amateur division|division [2345]|(?:second|third|fourth|2nd|3rd|4th) division|liga (?:[234]|ii|iii)|ligue [23]|[234] liga|(?:super )?league [234]|bundesliga (?:ii|2)|2 bundesliga|[234] lig|j[234] league|(?:eerste|tweede|derde) divisie|challenge league|championship (?:north|south)|superettan|ykkosliiga|obos ligaen|2 deild)\b/,
    /^(?:(?:england|scotland|northern ireland) (?:championship|league one|league two|league 1|national league|isthmian|northern (?:premier|league)|southern (?:league|premier)|lowland|highland)|france national|italy eccellenza|greece (?:gamma ethniki|football league)|belgium first division b|albania first division|andorra second division|japan football league|indonesia (?:championship|liga nusantara)|nigeria national league|hong kong 1st division|israel liga (?:alef|bet|gimel)|morocco gnf 2|poland (?:i|ii|iii) liga|portugal campeonato nacional|south africa national div 1|ethiopia higher league|turkiye 1 lig|turkey 1 lig|uae division 1|usa (?:usl (?:championship|league one|league two)|mls next pro)|mexico liga (?:de )?(?:expansion|tdp|premier)|brazil (?:paulista a[234]|carioca [ab][23])|chileb|eng l[12]|eng cha|ger d[23]|ita [bcd]|spa [23]|fra d[23])\b/
  ];
  const basketball = /\b(?:pro [ab]|proliga|lega 2|liga [23]|serie a2|serie [bc]|a2|elite league|div [23]|nationale [123]|ligue b|1st division|2nd division|2 liga|primera feb|segunda feb|tercera feb|lf challenge|superettan|division 2|nba g league|tb2l|tbl|tkbl|nkl|nlb|top division 1|national 2a)\b/;
  const smallTennis = /\b(?:itf|utr|challenger|m(?:15|25)|w(?:15|25|35|40|50|60|75|80|100|125))\b/;
  const smallTable = /\b(?:liga pro|setka cup|tt cup|tt elite series)\b/;
  function classify(sport,league){
    const l=clean(league);
    if(!l) return 'unknown';
    if(youth.test(l)||/^(?:england premier league 2|argentina la liga proximo)\b/.test(l))return 'youth';
    if(football.has(sport)){
      if(topFootball.test(l))return 'major';
      if(tiers.some(re=>re.test(l)))return 'lower';
    }else if(['basket','basketball'].includes(sport)){
      if(/^(?:usa )?(?:nba|wnba|euroleague|euroleague women)$/.test(l))return 'major';
      if(/^(?:france pro a|france lnb pro a)\b/.test(l))return 'major';
      if(basketball.test(l)||/^(?:portugal nacional 1a|finland division 1[ab]|el salvador lnb segunda|north macedonia 2nd league|japan b league (?:two|three))\b/.test(l))return 'lower';
    }else if(['tennis','tenis'].includes(sport)){
      if(smallTennis.test(l))return 'lower';
      if(/\b(?:atp|wta|wimbledon|us open|australian open|french open|roland garros)\b/.test(l))return 'major';
    }else if(sport==='table_tennis'){
      if(smallTable.test(l))return 'lower';
      if(/\b(?:wtt finals|wtt champions|grand smash|world championships)\b/.test(l))return 'major';
    }else if(sport==='volleyball'){
      if(/^(?:(?:germany|austria) 2 bundesliga|germany 2 (?:south|north)|(?:italy|greece) a[23]|france ligue b|norway 1 divisjon|sweden div 1|poland 1 liga|serbia prva liga)\b/.test(l))return 'lower';
      if(/^(?:italy (?:superlega|a1)|poland plus liga|cev champions league|volleyball nations league)\b/.test(l))return 'major';
    }else if(sport==='handball'){
      if(/^(?:germany 2 bundesliga|(?:denmark|norway|sweden) (?:1st|2nd) division|sweden allsvenskan|austria hla2|france proligue|poland central league|hungary nb1 b|portugal [23]a? divisao|spain div honor plata|algeria division excellence b)\b/.test(l))return 'lower';
      if(/^(?:germany bundesliga|ehf champions league|france starligue|spain liga asobal)\b/.test(l))return 'major';
    }else if(['ice_hockey','hockey'].includes(sport)){
      if(/^(?:ahl|echl|sweden hockeyallsvenskan|france d1|czechia 1 liga|germany del2|finland mestis|switzerland swiss league)\b/.test(l))return 'lower';
      if(/^(?:nhl|khl|usa nhl|swedish hockey league|champions hockey league)\b/.test(l))return 'major';
    }else if(sport==='rugby_union'&&/^champ rugby\b/.test(l)){
      return 'lower';
    }else if(/^(?:nfl|mlb|six nations|european rugby champions cup|world series|rugby world cup|ipl|ufc)\b/.test(l)){
      return 'major';
    }
    return 'unknown';
  }
  const scopes=new Set(['lower','broad','youth']);
  const cache=new Map();
  function automatic(e,scope) {
    if(!scopes.has(scope))return true;
    const key=e.sport+'|'+e.league;
    if(!cache.has(key))cache.set(key,classify(e.sport,e.league));
    const type=cache.get(key);
    return scope==='broad'?type!=='major':scope===type;
  }
  let previous,terms;
  function search(e,q){
    if(!q)return true;
    if(previous!==q){
      previous=q;
      terms=q.split('|').map(clean).filter(Boolean);
    }
    const haystack=clean([e.home,e.away,e.league].join(' '));
    return !terms.length||terms.some(t=>haystack.includes(t));
  }
  const key=e=>JSON.stringify([e.sport,e.league||'']);
  const named=e=>typeof e?.sport==='string' && e.sport.trim() && e.sport.length<=80 &&
    typeof e.league==='string' && !!e.league.trim() && e.league.length<=256;
  function decode(k){
    try{
      const a=JSON.parse(k);
      if(!Array.isArray(a)||a.length!==2)return null;
      const e={sport:a[0],league:a[1]};
      if(named(e))return e;
    }catch{}
    return null;
  }
  // Manual choices are separate from the automatic classifier and board thresholds.
  // Stored identifiers use exact names per sport, including existing favourite keys.
  function createLists(storage){
    const favorites=new Set(),overrides=new Map(),history=[];
    const favKey='sl-leagues',lowerKey='sl-lower-overrides';
    let persisted=true;
    function read(k){
      try{const a=JSON.parse(storage?.getItem(k)||'[]');if(Array.isArray(a))return a;}catch{}
      return [];
    }
    function reload(){
      favorites.clear();overrides.clear();history.length=0;
      for(const k of read(favKey)){const e=decode(k);if(e)favorites.add(key(e));}
      for(const pair of read(lowerKey)){
        if(!Array.isArray(pair))continue;
        const [k,v]=pair,e=decode(k);
        if(e && ['in','out'].includes(v))overrides.set(key(e),v);
      }
    }
    reload();
    function save(){
      try{
        storage.setItem(favKey,JSON.stringify([...favorites]));
        storage.setItem(lowerKey,JSON.stringify([...overrides]));
        persisted=true;
      }catch{persisted=false;}
    }
    const override=e=>overrides.get(key(e))||'auto';
    const lower=e=>{const v=override(e);return v==='auto'?automatic(e,'lower'):v==='in';};
    function snapshot(){
      return [...new Set([...favorites,...overrides.keys()])].sort()
        .map(k=>[...JSON.parse(k),favorites.has(k),overrides.get(k)||'auto']);
    }
    function remember(){
      history.push(snapshot());if(history.length>12)history.shift();
    }
    function replace(rows,record=true){
      if(!Array.isArray(rows)||rows.length>5000)return false;
      const used=new Set();
      for(const row of rows){
        if(!Array.isArray(row)||row.length!==4)return false;
        const [sport,league,fav,v]=row,e={sport,league};
        if(!named(e)||typeof fav!=='boolean'||!['auto','in','out'].includes(v)||used.has(key(e)))return false;
        used.add(key(e));
      }
      if(record)remember();
      favorites.clear();overrides.clear();
      for(const [sport,league,fav,v] of rows){
        const k=key({sport,league});
        if(fav)favorites.add(k);
        if(v!=='auto')overrides.set(k,v);
      }
      save();return true;
    }
    function edit(entries,field,value){
      if(field==='lower'?!['in','out','auto'].includes(value):field!=='favorite'||typeof value!=='boolean')return false;
      const changes=entries.filter(e=>named(e)&&(field==='lower'?override(e):favorites.has(key(e)))!==value);
      if(!changes.length)return false;
      remember();
      for(const e of changes){
        const k=key(e);
        if(field==='favorite'){if(value)favorites.add(k);else favorites.delete(k);}
        else if(value==='auto')overrides.delete(k);
        else overrides.set(k,value);
      }
      save();return true;
    }
    return {favorites,key,lower,override,edit,replace,snapshot,reload,
      undo:()=>history.length>0&&replace(history.pop(),false),
      get undoable(){return history.length>0;},get persisted(){return persisted;},
      watches:k=>k===null||k===favKey||k===lowerKey};
  }
  let storage;try{storage=localStorage;}catch{}
  const lists=createLists(storage);
  const matches=(e,scope)=>scope==='lower'?lists.lower(e):automatic(e,scope);
  return {matches,automatic,search,lists,createLists,key,named,valid:v=>scopes.has(v)?v:''};
})();
if(typeof module!=='undefined' && module.exports)module.exports=leagueScope;
