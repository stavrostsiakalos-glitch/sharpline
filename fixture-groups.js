// Group cards only. Source IDs, quotes and archived fixture records stay intact.
const fixtureGroups=(()=>{
  const football=new Set(['futbol','football','soccer']);
  const clean=value=>typeof value==='string'?value.toLowerCase().normalize('NFD')
    .replace(/\p{M}+/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim():'';
  const known=s=>/\p{L}/u.test(s) && !/^(?:unknown|unassigned|tbd|tba|to be (?:decided|announced|confirmed)|n a|na|other|none|null|undefined|home|away|team [12ab]|winner|loser|no league|friendlies|friendly)$/u.test(s);
  const leagues=new Map([
    ['turkey superliga','turkiye super lig'],['australia a league','a league'],
    ['spain segunda division','spain segunda'],['germany bundesliga','germany bundesliga i']
  ]);
  const league=value=>{
    const normalized=clean(value).replace(/ı/g,'i');
    return leagues.get(normalized)||normalized;
  };
  // 1xBet and MoviOdds label the Myanmar top division differently. Never
  // alias "Premier League" to "National League" without the country and sport.
  function competition(e){
    const key=league(e.league);
    return football.has(e.sport)&&key==='myanmar premier league'?'myanmar national league':key;
  }
  // Match a specific competition to a known short code. Two numbered groups
  // must not match each other merely because their umbrella code is the same.
  const aliases=new Map([
    ['a league','ausla'],['czechia first league','czefl'],['japan j league','jap1'],['japan u21 league','japu21'],
    ['hong kong 1st division','hk1st'],['hong kong 2nd division','hk2nd'],
    ['hong kong premier league','hkpl'],['saudi arabia division 2','sal2'],
    ['spain la liga','spa'],['italy serie a','ita'],['germany bundesliga i','ger'],
    ['turkiye 1 lig','tur 1'],['turkiye 2 lig kirmizi','tur2d'],['turkiye super lig','tsl']
  ]);
  function shortCode(name){
    if(/^spain segunda division rfef group [1-5]$/.test(name))return 'ssdrfef';
    if(/^spain tercera group (?:[1-9]|1[0-8])$/.test(name))return 'stdrfef';
    return aliases.get(name);
  }
  function compatibleLeague(a,b,sport){
    if(!known(a)||!known(b))return false;
    return a===b || (football.has(sport) && (shortCode(a)===b || shortCode(b)===a));
  }
  // Full-name aliases are competition-specific. FC is not a removable word:
  // register the longer label only when it refers to the same club.
  const germanClubs=new Map([
    ['werder bremen','werder bremen'],['w bremen','werder bremen'],
    ['bayer leverkusen','bayer leverkusen'],['bayer 04 leverkusen','bayer leverkusen'],['leverkusen','bayer leverkusen']
  ]);
  const saudiDivision2=new Map([
    ['al safa','al safa'],['arar','arar'],['arar fc','arar']
  ]);
  const clubsByCompetition=new Map([
    ['ger',germanClubs],['germany bundesliga i',germanClubs],
    ['sal2',saudiDivision2],['saudi arabia division 2',saudiDivision2],
    ['myanmar national league',new Map([
      ['yangon united','yangon united'],['yangon united fc','yangon united'],
      ['shan united','shan united'],['shan united fc','shan united']
    ])],
    // Keep these full-name equivalents aligned with sharp.gr_name. A bare
    // "City" or "United" elsewhere is not a unique club identifier.
    ['england premier league',new Map([
      ['man united','manchester united'],['man city','manchester city'],
      ['wolves','wolverhampton'],['leeds united','leeds']
    ])],
    ['greece super league 1',new Map([
      ['paok salonika','paok'],['paok thessaloniki','paok'],
      ['aek athens','aek'],['aris salonika','aris thessaloniki'],
      ['olympiakos','olympiacos'],['olympiacos piraeus','olympiacos']
    ])]
  ]);
  function clubKeys(e){
    return football.has(e.sport)?clubsByCompetition.get(competition(e)):null;
  }
  function teamName(name,sport){
    const text=clean(name);
    // Whole words only. Preserve U21, II, (W), B and every other qualifier.
    return football.has(sport)?text.replace(/ utd(?= |$)/g,' united'):text;
  }
  function identity(e){
    if(!e?.sport || typeof e.start_ts!=='string' || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(e.start_ts))return null;
    const clubs=clubKeys(e), club=name=>{const key=teamName(name,e.sport);return clubs?.get(key)||key};
    const kickoff=Date.parse(e.start_ts), home=club(e.home), away=club(e.away);
    if(!Number.isFinite(kickoff)||!known(home)||!known(away)||home===away)return null;
    return JSON.stringify([e.sport,kickoff,home,away]);
  }
  function sameFixture(a,b){
    const key=identity(a);
    return key!==null && key===identity(b) && compatibleLeague(competition(a),competition(b),a.sport);
  }

  function index(events,pairedEvents,activeLive){
    const byId=new Map(events.map(e=>[e.id,e])), canonicalIds=new Map(), members=new Map();
    function register(group){
      for(const row of group)canonicalIds.set(row.id,group[0].id);
      members.set(group[0].id,group);
    }
    // Keep authoritative reciprocal pairs, including non-football fixtures.
    for(const e of byId.values()){
      if(canonicalIds.has(e.id))continue;
      const peer=byId.get(pairedEvents.get(e.id));
      if(!peer || peer===e || peer.sport!==e.sport || pairedEvents.get(peer.id)!==e.id){
        register([e]);
        continue;
      }
      const asian=e.ext_key?.startsWith('is:')?e:peer.ext_key?.startsWith('is:')?peer:null;
      const first=activeLive(peer)!==activeLive(e)?(activeLive(peer)?peer:e):asian || (e.id<peer.id?e:peer);
      register(first===e?[e,peer]:[peer,e]);
    }

    // Count candidates on both sides before attaching anything. An existing
    // is/1xbet pair counts once, two unattached IDs are ambiguous.
    const candidates=new Map();
    for(const group of members.values()){
      for(const row of group){
        if(!football.has(row.sport))continue;
        const movi=group.length===1 && row.ext_key?.startsWith('movi:');
        if(!movi && !/^(?:is|1xbet):/.test(row.ext_key))continue;
        const key=identity(row);
        if(!key)continue;
        if(!candidates.has(key))candidates.set(key,{movi:[],bases:new Set()});
        const bucket=candidates.get(key);
        if(movi)bucket.movi.push(row);
        else bucket.bases.add(group);
      }
    }
    for(const {movi,bases} of candidates.values()){
      if(movi.length!==1)continue;
      if(bases.size===2){
        // A missing upstream pair is safe to bridge only for a verified
        // competition with complete team mappings and one ID per feed.
        const [extra]=movi, sources=[...bases].flat();
        if(sources.length!==2)continue;
        const asian=sources.find(s=>s.ext_key.startsWith('is:'));
        const xbet=sources.find(s=>s.ext_key.startsWith('1xbet:'));
        if(!asian||!xbet||![extra,asian,xbet].every(s=>{
          const clubs=clubKeys(s);
          return s.status==='pre'&&!s.snapshotOnly&&clubs?.has(teamName(s.home,s.sport))&&clubs.has(teamName(s.away,s.sport))&&
            sameFixture(s,extra)&&!pairedEvents.has(s.id);
        }))continue;
        for(const row of sources)members.delete(row.id);
        register([extra,asian,xbet]);
        continue;
      }
      if(bases.size!==1)continue;
      const [extra]=movi, [base]=bases;
      if(!base.every(row=>sameFixture(row,extra)) || (base.length===2 && !sameFixture(...base)))continue;
      const first=base[0];
      members.delete(first.id);
      members.delete(extra.id);
      const preferExtra=!activeLive(first) && (activeLive(extra) || (first.snapshotOnly && !extra.snapshotOnly));
      register(preferExtra?[extra,...base]:[...base,extra]);
    }
    // Attach standalone football fixtures only on an exact, unambiguous
    // competition, kickoff and pair of ordered names. Never bridge two
    // separate base matches or pick a favourite among duplicate feed IDs.
    const buckets=new Map();
    const prefix=row=>row.ext_key?.split(':',1)[0];
    const fallback=row=>['ol','pl','five','of'].includes(prefix(row));
    function strictKey(row){
      if(!football.has(row.sport))return null;
      const key=identity(row),full=competition(row);
      return key&&known(full)?JSON.stringify([key,full]):null;
    }
    for(const group of members.values()){
      for(const row of group){
        const key=strictKey(row);
        if(!key)continue;
        if(!buckets.has(key))buckets.set(key,new Set());
        buckets.get(key).add(group);
      }
    }
    for(const groups of buckets.values()){
      if(groups.size<2)continue;
      const extra=[...groups].filter(group=>group.length===1 && fallback(group[0]));
      if(!extra.length||groups.size-extra.length>1)continue;
      const base=[...groups].find(group=>!extra.includes(group))||[];
      const rows=[...base,...extra.map(([row])=>row).sort((a,b)=>a.id-b.id)];
      if(new Set(rows.map(prefix)).size!==rows.length ||
        rows.some((row,i)=>row.status!=='pre'||row.snapshotOnly||rows.slice(0,i).some(peer=>!sameFixture(row,peer))||
          !['is','1xbet','movi','ol','pl','five','of'].includes(prefix(row))))continue;
      // A paired base can expose multiple exact spellings. Attach it once.
      if([...groups].some(group=>members.get(group[0].id)!==group))continue;
      for(const group of groups)members.delete(group[0].id);
      register(rows);
    }
    return {canonicalIds,members};
  }

  // Prefer mixed-case team names while retaining initials such as UE or FC.
  const legibility=s=>Number(/\p{Lu}/u.test(s))+Number(/\p{Ll}/u.test(s))+Number(/\b[A-Z]{2,3}\b/.test(s))/2;
  function display(group,fallback){
    if(!fallback || !group || group.length<2)return fallback;
    const full=group.find(row=>row.ext_key?.startsWith('movi:'));
    if(!full || !sameFixture(fallback,full))return fallback;
    const name=field=>legibility(full[field])>=legibility(fallback[field])?full[field]:fallback[field];
    const competition=shortCode(league(full.league))?full:group.find(row=>shortCode(league(row.league)))||full;
    return {...fallback,home:name('home'),away:name('away'),league:competition.league};
  }
  return {index,display,sameFixture};
})();
if(typeof module!=='undefined' && module.exports)module.exports=fixtureGroups;
