const sports: Record<string,string> = {soccer:"futbol", basketball:"basket", tennis:"tennis", table_tennis:"table_tennis"};
const groups: Record<string, [string,string]> = {soccer:["40","1777"],basketball:["1453","112"],tennis:["83","67"],table_tennis:["920000","920000"]};
// One request covers every sport and competition in the subscription.
export const moviUrl = "https://moviodds.com/odds?sport=all";

type Json = Record<string,unknown>;
type Reading = {period:string,mtype:string,selection:string,line:number|null,odds:number,quote_at:string,as_of:string};
type Fixture = {id:string,home:string,away:string,sport:string,league:string,start:string,estimated:boolean,
  status:string,observed_at:string,score_home:number|null,score_away:number|null,score_as_of:string|null,live_label?:string,label_time?:string,readings:Reading[]};
const text = (value:unknown) => typeof value === "string" ? value.trim() : "";
function time(value:unknown) {
  const raw=text(value);
  return /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/i.test(raw) ? Date.parse(raw) : NaN;
}
function side(value:unknown,home:string,away:string) {
  const key=text(value).toLowerCase();
  return key===home.toLowerCase() ? "HOME" : key===away.toLowerCase() ? "AWAY" : null;
}
function numberLine(value:unknown) {
  const raw=text(value);
  return /^[+-]?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
}
// Source-specific primary markets. Select a single contract and require a complete set.
// A fixture with no supported quote still belongs in the competition directory.
type WinnerSpec = [group:string,line:string,ways:2|3,groupName?:string,period?:'FT'];
const matchGroups:Record<string,[WinnerSpec|null,WinnerSpec|null]>={
  volleyball:[["910000","Winner",2],["232","",2]],
  handball:[["780000","Result",3],["186","",3]],
  ice_hockey:[["972","To Win",2],["96","To Win",2]],
  badminton:[["940002","To Win",2],null],
  baseball:[["1096","To Win",2],null],
  american_football:[["1441","To Win",2],null],
  australian_rules:[["360005","To Win",2],null],
  cricket:[["1246","",2],["30154","",2]],
  rugby_union:[["80007","To Win",2],null],
  rugby_league:[["190006","To Win",2],null],
  darts:[["703","",2],null],
  mma:[["162148","To Win",2],null],
  esports:[["1510001","To Win",2],["1510501","To Win",2,"Match Lines"]],
  field_hockey:[["840000","",3,"To Win Match"],null],
  futsal:[["830125","To Win",2,"To Win"],null],
  floorball:[["900134","To Win",2],null],
  bandy:[["890000","To Win",3],null],
  snooker:[["952","To Win",2],null]
};
// These full-time 3-way prices have their own FT series. Never replace a
// suspended or incomplete 2-way book, or reuse its B365_GAME price history.
const threeWayPre:Record<string,WinnerSpec>={
  floorball:["900000","To Win",3,"To Win","FT"],
  rugby_league:["190053","Result",3,"Game 3-Way","FT"]
};
function alternateFor(sport:string,live:boolean) {
  return !live&&Object.hasOwn(threeWayPre,sport)?threeWayPre[sport]:null;
}
function plainWinner(q:Json,groupName:string){
  const name=text(q.group_name).replace(/\s*\(\d{1,2}\s*[-:]\s*\d{1,2}\)\s*$/,'');
  if(q.group_name!=null&&name!==groupName)return false;
  // Match exactly the unqualified contract kept in the all-market stream.
  // Numeric zero is still a period/key there, and a distinct label is a variant.
  if(["line","side","label","period","market_key","phase"].some(k=>q[k]!=null&&typeof q[k]!=="string"))return false;
  if(text(q.side)&&text(q.label)&&text(q.side)!==text(q.label))return false;
  return !["point","team","team_id","team_name","player","player_id","player_name","participant",
    "participant_id","subject","variant","market_variant","unit","stat","stat_type","period_index",
    "period_number","specifier","specifiers","segment"].some(k=>q[k]!=null);
}
function matchWinner(m:Json,server:number):Reading[]{
  const live=m.in_play===true,sport=text(m.sport);
  const preferred=matchGroups[sport]?.[live?1:0],alternate=alternateFor(sport,live);
  const groups=m.group_status as Record<string,Json>|undefined;
  const spec=alternate&&preferred&&!(groups&&Object.hasOwn(groups,preferred[0]))&&
    !(m.quotes as Json[]).some(q=>q&&scalar(q.group_id)===preferred[0])?alternate:preferred;
  if(!spec)return [];
  const [id,line,ways,groupName,period="B365_GAME"]=spec;
  const status=groups?.[id];
  const seen=time(status?.polled_at);
  if(status?.stale===true || status?.suspended===true || seen>server)return [];
  const prices=new Map<string,Reading>();
  for(const q of m.quotes as Json[]){
    if(!q||q.group_id!==id||q.fixture_id!==m.id||text(q.line)!==line||q.period||q.market_key||
      (live?q.phase!=="inplay":q.phase&&q.phase!=="prematch"))continue;
    if(groupName&&!plainWinner(q,groupName))return [];
    const name=text(q.side)||text(q.label);
    const selection=side(name,text(m.home),text(m.away))||(/^(?:draw|tie)$/i.test(name)?"DRAW":null);
    if(!selection){if(groupName)return [];continue;}
    const stamp=time(q.ts);
    if((ways===2&&selection==="DRAW")||prices.has(selection)||q.suspended===true||
      typeof q.odds_dec!=="number"||!Number.isFinite(q.odds_dec)||q.odds_dec<=1||
      !Number.isFinite(stamp)||stamp>server||
      (live&&stamp<time(m.kickoff_utc)&&!m.kickoff_estimated))return [];
    prices.set(selection,{period,mtype:"1X2",line:null,selection,odds:q.odds_dec,
      as_of:new Date(Math.max(Number.isFinite(seen)?seen:stamp,stamp)).toISOString(),quote_at:new Date(stamp).toISOString()});
  }
  return prices.size===ways?[...prices.values()]:[];
}

function selectQuotes(match:Json, server:number):Reading[] {
  const sport=text(match.sport), home=text(match.home), away=text(match.away), live=match.in_play===true;
  const groupId=groups[sport][live?1:0];
  const status=(match.group_status as Record<string,Json>|undefined)?.[groupId];
  const observed=time(status?.polled_at);
  if(status?.stale===true || status?.suspended===true || observed>server)return [];
  const contracts=new Map<string,Reading>(), invalid=new Set<string>();
  const period=sport==="basketball" ? "B365_GAME" : "FT";
  for(const q of match.quotes as Json[]){
    if(!q || text(q.fixture_id)!==match.id || text(q.group_id)!==groupId || q.period || q.market_key ||
      (live ? q.phase!=="inplay" : q.phase && q.phase!=="prematch")) continue;
    let mtype="1X2", selection:string|null, line:number|null=null;
    if(sport==="tennis"&&live){
      // Group 67 can carry the participant in side instead of label.
      // Never compare the winner of a set or game with the match winner.
      if(text(q.line)!=="Match")continue;
      if(!plainWinner(q,"To Win"))return [];
      selection=side(text(q.label)||text(q.side),home,away);
      if(!selection||contracts.has("1X2|"+selection))return [];
    }else if(sport==="soccer" || sport==="tennis"){
      selection=side(q.label,home,away) || (sport==="soccer" && text(q.label).toLowerCase()==="draw" ? "DRAW" : null);
    }else{
      selection=side(q.side,home,away);
      if(q.line==="Line" && sport==="basketball"){mtype="HDP";line=numberLine(q.label);}
      else if(q.line==="Total" && sport==="basketball"){
        const total=/^(O(?:ver)?|U(?:nder)?)\s*([0-9]+(?:\.[0-9]+)?)$/i.exec(text(q.label));
        if(!total) continue;
        mtype="TOT";selection=total[1][0].toUpperCase()==="O" ? "OVER" : "UNDER";line=Number(total[2]);
      }else if(q.line!=="To Win")continue;
    }
    if(!selection || (mtype!=="1X2" && line==null))continue;
    const key=mtype+"|"+selection;
    const stamp=time(q.ts), odds=q.odds_dec;
    if(q.suspended===true || typeof odds!=="number" || !Number.isFinite(odds) || odds<=1 ||
        !Number.isFinite(stamp) || stamp>server || (live && stamp<time(match.kickoff_utc) && !match.kickoff_estimated)){
      invalid.add(key);continue;
    }
    // Fixture polled_at can reflect another market. Only a read of this group
    // or the selection's own price change confirms the specific quote.
    const quote_at=new Date(stamp).toISOString(), as_of=new Date(Math.max(Number.isFinite(observed)?observed:stamp,stamp)).toISOString();
    const reading={period,mtype,selection,line,odds,quote_at,as_of};
    const prev=contracts.get(key);
    if(prev && (prev.line!==line || prev.odds!==odds)) invalid.add(key);
    if(!prev || quote_at>prev.quote_at) contracts.set(key,reading);
  }
  const result:Reading[]=[];
  for(const mtype of ["1X2","HDP","TOT"]){
    const selections = mtype==="TOT" ? ["OVER","UNDER"] : mtype==="1X2" && sport==="soccer" ? ["HOME","AWAY","DRAW"] : ["HOME","AWAY"];
    const keys=selections.map(s=>mtype+"|"+s);
    if(!keys.every(k=>contracts.has(k) && !invalid.has(k))) continue;
    const rows=keys.map(k=>contracts.get(k)!);
    if(mtype==="TOT" && rows[0].line!==rows[1].line)continue;
    if(mtype==="HDP" && rows[0].line!==-Number(rows[1].line))continue;
    result.push(...rows);
  }
  return result;
}

export function normalizeBoard(payload:Json, now=Date.now()):Fixture[] {
  const server=time(payload.server_time);
  if(payload.warming===true || !Array.isArray(payload.matches) || !Number.isFinite(server) ||
      server>now+15000 || server<now-180000 || payload.matches.length!==payload.match_count) throw Error("Incomplete or stale board");
  const fixtures=new Map<string,Fixture>();
  for(const m of payload.matches){
    if(!m || !/^[a-z][a-z0-9_]{0,40}$/.test(text(m.sport)) || m.virtual===true || !Array.isArray(m.quotes))continue;
    const id=text(m.id),home=text(m.home),away=text(m.away),start=time(m.kickoff_utc),poll=time(m.polled_at);
    if(!/^\d{1,20}$/.test(id) || !home || !away || home.toLowerCase()===away.toLowerCase() ||
      typeof m.in_play!=="boolean" || !Number.isFinite(start) || start>server+366*86400000 || start<server-12*3600000 ||
      (!m.in_play && start<=server) || (Number.isFinite(poll) && poll>server))continue;
    if(fixtures.has(id)) throw Error("Ambiguous fixture identity");
    const readings=Object.hasOwn(sports,m.sport)?selectQuotes(m,server):matchWinner(m,server);
    const score=m.in_play && ["soccer","basketball"].includes(m.sport) && Number.isFinite(poll)
      ? /^(\d{1,3})\s*[-:]\s*(\d{1,3})$/.exec(text(m.score)) : null;
    // Keep provider set scores intact. They are neither full-time totals
    // nor settlement evidence. Only send a score from a recent live poll.
    const raw=text(m.score);
    const label=m.in_play&&Number.isFinite(poll)&&poll>=server-900000&&raw.length<=120&&
      /[0-9]/.test(raw)&&/^[A-Za-z0-9 .:;,/()[\]{}+*|–-]+$/.test(raw)
      ? {live_label:raw,label_time:new Date(poll).toISOString()}:{};
    fixtures.set(id,{...label,id,home,away,sport:Object.hasOwn(sports,m.sport)?sports[m.sport]:m.sport,league:text(m.league),start:new Date(start).toISOString(),
      estimated:m.kickoff_estimated===true,status:m.in_play?"live":"pre",observed_at:new Date(server).toISOString(),
      score_home:score?Number(score[1]):null,score_away:score?Number(score[2]):null,
      score_as_of:score?new Date(poll).toISOString():null,readings});
  }
  return [...fixtures.values()];
}

// A second representation for the optional all-market stream. Never guess a
// market from the outcome alone. Keep the provider group and raw variant as
// discriminators even when two labels normalize to the same display name.
function scalar(value:unknown){
  return typeof value==='number'&&Number.isFinite(value)?String(value):text(value);
}
const periodNames:Record<string,string>={h1:'1H','1h':'1H',half_time:'1H',first_half:'1H',
  h2:'2H','2h':'2H',second_half:'2H',full_time:'FT',ft:'FT'};
const marketNames:Record<string,string>={h2h:'1X2','1x2':'1X2',moneyline:'1X2',spreads:'HDP',
  asian_handicap:'HDP',hdp:'HDP',total:'TOT',totals:'TOT',over_under:'TOT',tot:'TOT',half_time_full_time:'HTFT'};

export function marketFixture(m:Json,fixture:Fixture){
  const server=Date.parse(fixture.observed_at),live=fixture.status==='live',sport=text(m.sport);
  const known=Object.hasOwn(groups,sport)?groups[sport][live?1:0]:null;
  const winner=Object.hasOwn(matchGroups,sport)?matchGroups[sport][live?1:0]:null;
  const alternate=alternateFor(sport,live);
  const prices=[],closed=new Map<string,number>(),latest=new Map<string,number>();
  for(const q of m.quotes as Json[]){
    if(!q||scalar(q.fixture_id)!==fixture.id||
       (live?q.phase!=='inplay':q.phase&&q.phase!=='prematch'))continue;
    const group=scalar(q.group_id),key=scalar(q.market_key),periodKey=scalar(q.period);
    const status=(m.group_status as Record<string,Json>|undefined)?.[group];
    const stamp=time(q.ts),seen=time(status?.polled_at),odds=q.odds_dec;
    if(status?.stale===true||status?.suspended===true||seen>server||!Number.isFinite(stamp)||stamp>server||
       (live&&!fixture.estimated&&stamp<Date.parse(fixture.start)))continue;
    const sideName=scalar(q.side),label=scalar(q.label),lineTag=scalar(q.line);
    const spec=alternate?.[0]===group?alternate:winner;
    const tennisMatch=sport==='tennis'&&(!live||(lineTag==='Match'&&plainWinner(q,'To Win')));
    const nativeGame=!key&&(
      (known===group&&(sport==='soccer'||tennisMatch||
        (sport!=='tennis'&&lineTag==='To Win')||(sport==='basketball'&&['Total','Line'].includes(lineTag))))||
      (spec&&spec[0]===group&&spec[1]===lineTag&&(!spec[3]||plainWinner(q,spec[3]))));
    const primaryGroup=!periodKey&&nativeGame;
    const period=primaryGroup?(spec?.[4]??(winner||sport==='basketball'?'B365_GAME':'FT')):
      (Object.hasOwn(periodNames,periodKey.toLowerCase())?periodNames[periodKey.toLowerCase()]:periodKey||'UNSPECIFIED');
    const name=nativeGame&&['soccer','tennis'].includes(sport)?label||sideName:sideName||label;
    const pick=side(name,fixture.home,fixture.away)||(/^(?:draw|tie)$/i.test(name)?'DRAW':name);
    const rawMarket=key||(numberLine(lineTag)==null?lineTag:'')||(group?'group '+group:'');
    if(!rawMarket&&!primaryGroup)continue;
    const market=nativeGame?(lineTag==='Total'?'TOT':lineTag==='Line'?'HDP':'1X2'):
      Object.hasOwn(marketNames,rawMarket.toLowerCase())?marketNames[rawMarket.toLowerCase()]:rawMarket;
    let selection=pick, line=numberLine(scalar(q.point))??numberLine(lineTag);
    const totalPattern=/^(O(?:ver)?|U(?:nder)?)\s*([0-9]+(?:\.[0-9]+)?)?$/i;
    const total=market!=='1X2'&&(totalPattern.exec(label)||totalPattern.exec(sideName));
    if(total){
      selection=total[1][0].toUpperCase()==='O'?'OVER':'UNDER';
      if(total[2]){
        if(line!=null&&line!==Number(total[2]))continue;
        line=Number(total[2]);
      }else line??=numberLine(label);
    }else if(market==='HDP'||lineTag==='Line')line??=numberLine(label);
    if(!selection||(line!=null&&!Number.isFinite(line))||
       (['TOT','HDP'].includes(market)&&line==null))continue;
    const descriptors=(keys:string[])=>keys.filter(k=>q[k]!=null).map(k=>[k,q[k]]);
    const who=descriptors(['team','team_id','team_name','player','player_id','player_name','participant','participant_id','subject']);
    if(total&&sideName&&!totalPattern.test(sideName))who.push(['side',sideName]);
    if(total&&label&&numberLine(label)===null&&!totalPattern.test(label))who.push(['label',label]);
    const tags=descriptors(['variant','market_variant','unit','stat','stat_type','period_index','period_number','specifier','specifiers','segment']);
    if(lineTag&&numberLine(lineTag)==null)tags.push(['line',lineTag]);
    if(sideName&&label&&sideName!==label&&!total&&(line===null||numberLine(label)!==line))tags.push(['label',label]);
    const subject=who.length?JSON.stringify(who):'',variant=JSON.stringify([group,key,...tags]);
    const identity=JSON.stringify([period,market,selection,line,subject,variant]);
    if(q.suspended===true){
      closed.set(identity,Math.max(stamp,closed.get(identity)??-Infinity));continue;
    }
    if(typeof odds!=='number'||!Number.isFinite(odds)||odds<=1)continue;
    latest.set(identity,Math.max(stamp,latest.get(identity)??-Infinity));
    const source_at=new Date(stamp).toISOString();
    const primary_quote=!!primaryGroup&&fixture.readings.some(r=>r.period===period&&r.mtype===market&&
      r.selection===selection&&r.line===line&&r.odds===odds&&r.quote_at===source_at);
    prices.push({identity,stamp,quote:{book:'BET365_MOVI',period,market,selection,line,odds,source_at,primary_quote,subject,variant}});
  }
  return {provider_id:fixture.id,scope:sport,sport:fixture.sport,home:fixture.home,away:fixture.away,
    league:fixture.league,starts_at:fixture.start,stage:fixture.status,observed_at:fixture.observed_at,
    quotes:prices.filter(({identity,stamp})=>latest.get(identity)===stamp&&stamp>(closed.get(identity)??-Infinity)).map(p=>p.quote)};
}
