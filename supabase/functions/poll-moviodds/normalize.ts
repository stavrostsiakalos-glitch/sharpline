// Only published main-match groups are requested. Period-specific and
// score-relative Asian lines have different settlement and stay outside this mapping.
const sports: Record<string,string> = {soccer:"futbol", basketball:"basket", tennis:"tennis", table_tennis:"table_tennis"};
const groups: Record<string, [string,string]> = {soccer:["40","1777"],basketball:["1453","112"],tennis:["83","67"],table_tennis:["920000","920000"]};
export const moviUrl = "https://moviodds.com/odds?sport=all&groups=" + [...new Set(Object.values(groups).flat())].join(",");

type Json = Record<string,unknown>;
type Reading = {period:string,mtype:string,selection:string,line:number|null,odds:number,quote_at:string,as_of:string};
type Fixture = {id:string,home:string,away:string,sport:string,league:string,start:string,estimated:boolean,
  status:string,observed_at:string,score_home:number|null,score_away:number|null,score_as_of:string|null,readings:Reading[]};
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
function selectQuotes(match:Json, server:number):Reading[] {
  const sport=text(match.sport), home=text(match.home), away=text(match.away), live=match.in_play===true;
  const groupId=groups[sport][live?1:0];
  const status=(match.group_status as Record<string,Json>|undefined)?.[groupId];
  const observed=time(status?.polled_at);
  if(status?.stale===true || observed>server)return [];
  const contracts=new Map<string,Reading>(), invalid=new Set<string>();
  const period=sport==="basketball" ? "B365_GAME" : "FT";
  for(const q of match.quotes as Json[]){
    if(!q || text(q.fixture_id)!==match.id || text(q.group_id)!==groupId || q.period || q.market_key ||
      (live ? q.phase!=="inplay" : q.phase && q.phase!=="prematch")) continue;
    let mtype="1X2", selection:string|null, line:number|null=null;
    if(sport==="soccer" || sport==="tennis"){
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
    if(!m || !sports[m.sport] || m.virtual===true || !Array.isArray(m.quotes))continue;
    const id=text(m.id),home=text(m.home),away=text(m.away),start=time(m.kickoff_utc),poll=time(m.polled_at);
    if(!/^\d{1,20}$/.test(id) || !home || !away || home.toLowerCase()===away.toLowerCase() ||
      typeof m.in_play!=="boolean" || !Number.isFinite(start) || start>server+72*3600000 || start<server-12*3600000 ||
      (!m.in_play && start<=server) || (Number.isFinite(poll) && poll>server))continue;
    if(fixtures.has(id)) throw Error("Ambiguous fixture identity");
    const readings=selectQuotes(m,server);
    const score=m.in_play && ["soccer","basketball"].includes(m.sport) && Number.isFinite(poll)
      ? /^(\d{1,3})\s*[-:]\s*(\d{1,3})$/.exec(text(m.score)) : null;
    fixtures.set(id,{id,home,away,sport:sports[m.sport],league:text(m.league),start:new Date(start).toISOString(),
      estimated:m.kickoff_estimated===true,status:m.in_play?"live":"pre",observed_at:new Date(server).toISOString(),
      score_home:score?Number(score[1]):null,score_away:score?Number(score[2]):null,
      score_as_of:score?new Date(poll).toISOString():null,readings});
  }
  return [...fixtures.values()];
}
