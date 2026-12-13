import { createClient } from "jsr:@supabase/supabase-js@2";
const DB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "sharp" } });
let credential:Promise<string>|null=null;
async function apiKey(){
  const env=Deno.env.get('INFERSPORTS_API_KEY');
  if(env)return env;
  if(!credential)credential=Promise.resolve(DB.rpc('feed_secret',{p_name:'infersports'})).then(({data,error})=>{
    if(error || !data){credential=null;throw Error('configuration')}
    return String(data);
  });
  return credential;
}
const BASE = "https://api.infersports.dev/v1";
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST,GET,OPTIONS'};
function json(o: unknown){ return new Response(JSON.stringify(o), { headers: { ...cors,"content-type": "application/json" } }); }
async function api(path:string, body?:unknown) {
  const H={Authorization:'Bearer '+await apiKey(),Accept:'application/json'};
  const res=await fetch(BASE+path, {method:body?'POST':'GET',redirect:'error',headers:{...H,'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,signal:AbortSignal.timeout(12000)});
  if(res.status===429) {
    const delay=Number(res.headers.get('Retry-After')) || 90;
    await DB.from('collector_state').update({retry_at:new Date(Date.now()+delay*1000).toISOString()}).eq('source','infersports');
  }
  if(!res.ok){await res.body?.cancel();throw new Error('provider '+res.status)}
  return {body:await res.json(), rate:res.headers.get('X-RateLimit-Limit')};
}

const SPORT: Record<string,string> = { football:"futbol", basketball:"basket", tennis:"tennis", soccer:"futbol" };

const PERIOD: Record<string,string> = {full_time:'FT', half_time:'1H'};
const MARKET: Record<string,string> = { '1x2':'1X2', asian_handicap:'HDP', totals:'TOT', total:'TOT', over_under:'TOT' };
const SIDES: Record<string,string[]> = { '1X2':['home','draw','away'], HDP:['home','away'], TOT:['over','under'] };

function fixtureFields(ev:any) {
  return { ext_key:'is:'+ev.id, sport:SPORT[ev.sport] ?? ev.sport, league:ev.league?.name ?? null,
    home:ev.home_team?.name, away:ev.away_team?.name, start:ev.scheduled_at ?? null, status:ev.status==='live'?'live':'pre' };
}

type ContractObservation = {
  book:string; period:string; mtype:string; line:number|null; availability:'open'|'suspended';
  source_at:string; prices:Record<string,number>;
};

function observationsFor(odds:any[], snapshotTime:number) {
  const unique = new Map<string, ContractObservation>();
  const ambiguous = new Set<string>();
  for (const quote of odds) {
    if(!quote || !Object.hasOwn(PERIOD,quote.period) || !Object.hasOwn(MARKET,quote.market_type))continue;
    const period=PERIOD[quote.period], mtype=MARKET[quote.market_type];
    const book=String(quote.bookmaker || '').trim().toUpperCase();
    const availability=quote.status, sourceTime=Date.parse(quote.as_of);
    if (!period || !mtype || !book || !Number.isFinite(sourceTime) || sourceTime>snapshotTime ||
        (availability!=='open' && availability!=='suspended')) continue;
    const line=mtype==='1X2' ? null : quote.line;
    if (mtype!=='1X2' && !Number.isFinite(line)) continue;
    const prices:Record<string,number>={};
    if (availability==='open') {
      for (const side of SIDES[mtype]) {
        const price=quote.prices?.[side];
        if (typeof price==='number' && Number.isFinite(price) && price>1) prices[side.toUpperCase()]=price;
      }
    }
    const row:ContractObservation={book,period,mtype,line,availability,source_at:new Date(sourceTime).toISOString(),prices};
    const key=JSON.stringify([book,period,mtype,line]), prior=unique.get(key);
    if (prior && prior.source_at>row.source_at) continue;
    if (prior?.source_at===row.source_at) {
      if (prior.availability!==availability || JSON.stringify(prior.prices)!==JSON.stringify(prices)) ambiguous.add(key);
      continue;
    }
    ambiguous.delete(key);
    unique.set(key,row);
  }
  return [...unique].filter(([key])=>!ambiguous.has(key)).map(([,row])=>row);
}

function readingsFor(fixture:ReturnType<typeof fixtureFields>, quotes:ContractObservation[]) {
  // Retain one balanced line for each book, market and period, as in the original full-time collector.
  const primary=new Map<string,{spread:number; row:ContractObservation}>();
  for (const row of quotes) {
    if (row.availability!=='open') continue;
    const {book,period,mtype,prices}=row;
    if (!Object.keys(prices).length) continue;
    const sides=SIDES[mtype].map(side=>side.toUpperCase());
    if (mtype!=='1X2' && sides.some(side=>prices[side]===undefined)) continue;
    const spread=mtype==='1X2'?0:Math.abs(prices[sides[0]]-prices[sides[1]]);
    const key=JSON.stringify([book,period,mtype]);
    if (!primary.has(key) || spread<primary.get(key)!.spread) primary.set(key,{spread,row});
  }
  return [...primary.values()].flatMap(({row})=>Object.entries(row.prices).map(([selection,odds])=>
    ({...fixture,book:row.book,period:row.period,mtype:row.mtype,line:row.line,quote_at:row.source_at,selection,odds})));
}

// Keep the full set of individually priced selections in an independent stream.
// The primary collector remains responsible for existing line-change alerts.
function inferMarkets(ev:any, snap:any, main:ReturnType<typeof readingsFor>) {
  const fixture=fixtureFields(ev), observed=Date.parse(snap.as_of);
  const field=(v:unknown)=>typeof v==='string'?v.trim():typeof v==='number'&&Number.isFinite(v)?String(v):'';
  const phaseOk=(v:unknown)=>!v||(fixture.status==='live'?['live','inplay','in_play']:['pre','prematch','scheduled']).includes(field(v));
  const prices=[], closed=new Map<string,number>(), latest=new Map<string,number>();
  if (!field(ev.id) || !field(ev.sport) || !field(fixture.home) || !field(fixture.away) ||
      !Number.isFinite(observed) || !Number.isFinite(Date.parse(fixture.start)) || (snap.event_id!=null && snap.event_id!==ev.id) ||
      !phaseOk(snap.phase) || (['live','scheduled'].includes(snap.status)&&snap.status!==ev.status) || (snap.sport && snap.sport!==ev.sport) ||
      (snap.format && snap.format!=='decimal'))return;
  for (const q of snap.odds){
    if(!q||!['open','suspended','closed'].includes(q.status)||(q.format && q.format!=='decimal')||
       (q.event_id!=null&&q.event_id!==ev.id)||!phaseOk(q.phase))continue;
    const ts=Date.parse(q.as_of), book=field(q.bookmaker).toUpperCase();
    const rawPeriod=field(q.period)||'UNSPECIFIED', rawMarket=field(q.market_type);
    if(!book||!rawMarket||!Number.isFinite(ts)||ts>observed)continue;
    const period=Object.hasOwn(PERIOD,rawPeriod)?PERIOD[rawPeriod]:rawPeriod==='second_half'?'2H':rawPeriod;
    const market=Object.hasOwn(MARKET,rawMarket)?MARKET[rawMarket]:rawMarket;
    const descriptor=(keys:string[])=>JSON.stringify(keys.filter(k=>q[k]!=null).map(k=>[k,q[k]]));
    const subject=descriptor(['team','team_id','team_name','player','player_id','player_name','participant','participant_id','subject']);
    const variant=descriptor(['market_key','variant','market_variant','unit','stat','stat_type','period_index','period_number','scope','specifier','specifiers','segment']);
    const line=q.line==null?null:typeof q.line==='number'?q.line:
      /^[+-]?\d+(?:\.\d+)?$/.test(field(q.line))?Number(q.line):NaN;
    if((line!==null&&!Number.isFinite(line))||((market==='TOT'||market==='HDP')&&line===null)) continue;
    // A later withdrawal supersedes an earlier open copy of that contract.
    // Preserve independently quoted sides at the same timestamp.
    const key=JSON.stringify([book,period,market,line,subject,variant]);
    if(q.status!=='open'||q.suspended===true){
      closed.set(key,Math.max(ts,closed.get(key)??-Infinity));continue;
    }
    if(!q.prices||typeof q.prices!=='object'||Array.isArray(q.prices))continue;
    for (const [side,odds] of Object.entries(q.prices)){
      if(!side.trim()||typeof odds!=='number'||!Number.isFinite(odds)||odds<=1)continue;
      const selection=/^(home|away|draw|under|over)$/i.test(side)?side.toUpperCase():side.trim();
      const contract=key+selection;
      latest.set(contract,Math.max(ts,latest.get(contract)??-Infinity));
      const primary_quote=subject==='[]'&&variant==='[]'&&main.some(r=>r.book===book&&r.period===period&&
        r.mtype===market&&r.selection===selection&&r.line===line&&r.odds===odds&&Date.parse(r.quote_at)===ts);
      // InferSports handicaps use the home team's sign for both outcomes.
      prices.push({key,ts,quote:{book,period,market,selection,line:market==='HDP'&&selection==='AWAY'&&line!=null?-line:line,
        subject:subject==='[]'?'':subject,variant:variant==='[]'?'':variant,odds,
        source_at:new Date(ts).toISOString(),primary_quote}});
    }
  }
  return {provider_id:field(ev.id),scope:field(ev.sport),sport:fixture.sport,home:fixture.home,away:fixture.away,
    league:fixture.league,starts_at:fixture.start,stage:fixture.status,observed_at:new Date(observed).toISOString(),
    quotes:prices.filter(({key,ts,quote})=>latest.get(key+quote.selection)===ts&&ts>(closed.get(key)??-Infinity)).map(p=>p.quote)};
}

type InferMarketRow=NonNullable<ReturnType<typeof inferMarkets>>;
async function saveInferMarkets(rows:InferMarketRow[], stats:{written:number;failed:number}, deadline:number) {
  // One short database call per complete batch. Never split a fixture.
  for(let i=0;i<rows.length;i+=20){
    const part=rows.slice(i,i+20);
    if(Date.now()>=deadline){stats.failed+=rows.length-i;break;}
    try{
      const rpc=DB.rpc('record_market_batch',{p_feed:'InferSports',p_rows:part});
      const {data,error}=await rpc.abortSignal(AbortSignal.timeout(Math.max(1,Math.min(4000,deadline-Date.now()))));
      if(error||!Number.isSafeInteger(data))throw Error('market batch');
      stats.written+=data;
    }catch{stats.failed+=part.length;}
  }
}

function selectFixtures(candidates:any[], limit:number, cycle:number) {
  // Allocate places across sport and stage before filling spare capacity.
  const pools=new Map<string,any[]>();
  for (const e of candidates) {
    const key=e.status+'|'+e.sport;
    if (!pools.has(key)) pools.set(key,[]);
    pools.get(key)!.push(e);
  }
  const picked:any[]=[];
  const queues=[...pools.values()].map(pool=>{
    pool.sort((a,b)=>Date.parse(a.scheduled_at)-Date.parse(b.scheduled_at) || String(a.id).localeCompare(b.id));
    const fixed=Math.min(Math.floor(limit/(pools.size*2)),pool.length);
    const rest=pool.slice(fixed), offset=rest.length ? (cycle*Math.max(1,fixed))%rest.length : 0;
    return [...pool.slice(0,fixed),...rest.slice(offset),...rest.slice(0,offset)];
  });
  while (picked.length<limit && queues.some(q=>q.length)) {
    for(const q of queues) if(q.length && picked.length<limit) picked.push(q.shift());
  }
  return picked;
}

async function scoreFor(id:number) {
  const grant=await DB.rpc('reserve_score_read',{p_id:id});
  if(grant.error) throw new Error('score reservation failed');
  if(grant.data){
    const state=(await api('/events/'+encodeURIComponent(grant.data)+'/state')).body;
    const valid=state.event_id===grant.data && state.status==='live' && Number.isInteger(state.score?.home)
      && Number.isInteger(state.score?.away) && state.score.home>=0 && state.score.away>=0 && Number.isFinite(Date.parse(state.as_of));
    if(valid){
      const update=await DB.from('events').update({score_home:state.score.home,score_away:state.score.away,
        clock:state.clock || null,score_as_of:state.as_of}).eq('id',id).or('score_as_of.is.null,score_as_of.lt.'+new Date(state.as_of).toISOString());
      if(update.error) throw new Error('score write failed');
    }
  }
  const saved=await DB.from('events').select('score_home,score_away,clock,score_as_of').eq('id',id).maybeSingle();
  if(saved.error) throw new Error('score read failed');
  return saved.data;
}

function reason(error:unknown){
  if(error instanceof Error && /^provider [0-9]{3}$/.test(error.message))return error.message;
  if(error instanceof Error && error.name==='TimeoutError')return 'timeout';
  if(error instanceof Error && error.message==='configuration')return 'configuration';
  return 'connection or data';
}
// Feed-specific overrides take priority. A short, read-only service call
// permits independent rollout and rollback without redeploying a collector.
async function captureEnabled(){
  const local=(Deno.env.get('SHARPLINE_WIDE_INFERSPORTS')??Deno.env.get('SHARPLINE_WIDE_MARKETS'));
  if(local!=null)return local==='1';
  try{
    const {data,error}=await DB.rpc('market_feed_enabled',{p_feed:'InferSports'}).abortSignal(AbortSignal.timeout(1200));
    return !error&&data===true;
  }catch{return false;}
}

Deno.serve(async (req:Request) => {
  let owned:string|null=null, prior=0;
  async function record(ok:boolean, fault:string|null){
    if(!owned)return;
    const patch=ok?{failures:0,last_fault:fault,last_success:new Date().toISOString()}:
      {failures:Math.min(prior+1,1000),last_fault:fault};
    const result=await DB.from('collector_state').update(patch).eq('source','infersports').eq('next_poll_at',owned);
    if(result.error)throw Error('storage');
  }
  try {
    if(req.method==='OPTIONS') return new Response(null,{headers:cors});
    if(req.method==='POST'){
      const input=await req.json().catch(()=>({}));
      if(input.action!=='score' || !Number.isSafeInteger(input.id) || input.id<1) return json({ok:false});
      return json({ok:true,score:await scoreFor(input.id)});
    }
    const now=Date.now(), cycle=Math.floor(now/90000);
    const slot=new Date((cycle+1)*90000).toISOString();
    const claim=await DB.from('collector_state').update({next_poll_at:slot}).eq('source','infersports')
      .lte('next_poll_at',new Date(now).toISOString()).select('fixtures,fetched_at,catalog_ok_at,retry_at,failures').maybeSingle();
    if(claim.error) throw new Error('collector state unavailable');
    if(!claim.data || Date.parse(claim.data.retry_at)>now) return json({ok:true,skipped:true});
    owned=slot;prior=claim.data.failures||0;
    let catalog=claim.data.fixtures || [];
    let fault:string|null=null, freshCatalog=false;
    let recoveryRefresh=false;
    const deadline=now+42000;
    let rate:string|null=null;
    if(!claim.data.fetched_at || Math.floor(Date.parse(claim.data.fetched_at)/360000) < Math.floor(now/360000)) {
      const regularPre=!catalog.length || !claim.data.fetched_at ||
        Math.floor(Date.parse(claim.data.fetched_at)/1800000)<Math.floor(now/1800000);
      // Rebuild both phases at the first catalog check after a prolonged outage.
      // Failed attempts are paced separately from successful catalog reads.
      recoveryRefresh=!regularPre && prior>=2 && (!claim.data.catalog_ok_at ||
        now-Date.parse(claim.data.catalog_ok_at)>=360000);
      const refreshPre=regularPre || recoveryRefresh;
      const phases=refreshPre?['live','scheduled']:['live'];
      const groups=['football','basketball'].flatMap(sport=>phases.map(status=>({sport,status})));
      // Each request may fail independently. Keep the last known list for that sport and phase.
      const lists=await Promise.allSettled(groups.map(g=>api('/events?sport='+g.sport+'&status='+g.status+'&limit=200')));
      for(const [index,list] of lists.entries()){
        if(list.status==='rejected'){
          if(reason(list.reason)==='provider 429')throw list.reason;
          fault=reason(list.reason);continue;
        }
        if(!Array.isArray(list.value.body?.data)){fault='invalid catalog';continue}
        const group=groups[index];
        const rows=list.value.body.data.map((e:any)=>({id:e.id,sport:e.sport,status:e.status,scheduled_at:e.scheduled_at,
          home_team:{name:e.home_team?.name},away_team:{name:e.away_team?.name},league:{name:e.league?.name}}));
        if(rows.some((e:any)=>!e.id||e.sport!==group.sport||e.status!==group.status)){fault='catalog mismatch';continue}
        rate=list.value.rate;
        catalog=catalog.filter((e:any)=>e.status!==group.status || e.sport!==group.sport).concat(rows);
        freshCatalog=true;
      }
      const stamp=new Date(now).toISOString();
      const saved=await DB.from('collector_state').update({...(freshCatalog?{fixtures:catalog}:{}),
        fetched_at:stamp,...(freshCatalog && !fault?{catalog_ok_at:stamp}:{})})
        .eq('source','infersports').eq('next_poll_at',slot);
      if(saved.error)throw Error('storage');
    }
    const byId=new Map<string,any>();
    for(const e of catalog) {
      const t=Date.parse(e.scheduled_at);
      if(!e.home_team?.name || !e.away_team?.name) continue;
      if(e.status==='live' && t>now-6*3600000 || e.status==='scheduled' && t>now && t<now+72*3600000) byId.set(e.id,e);
    }
    // Two extra catalog requests replace two batches during recovery only.
    // Rotate the overflow again at the normal 90-second cadence.
    const selected=selectFixtures([...byId.values()],recoveryRefresh?40:80,cycle);
    if(!selected.length && !fault && !freshCatalog)return json({ok:true,skipped:true});
    const counts:Record<string,number>={}, asOf:number[]=[];
    const wide=(await captureEnabled());
    const extra:InferMarketRow[]=[], coverage={written:0,failed:0,fixtures:0,prices:0};
    let updated=0, ticks=0, moves=0, incidents=0, stale=0, partial=0;
    for(let i=0;i<selected.length;i+=20){
      const ids=selected.slice(i,i+20).map(e=>e.id);
      if(Date.now()>deadline){fault='time budget';break}
      let batch;
      try{batch=await api('/odds/batch',{event_ids:ids,format:'decimal'});}
      catch(error){
        fault=reason(error);
        if(['provider 429','provider 401','provider 403','configuration'].includes(fault))throw error;
        // A disconnected host gets just one batch probe per cycle while offline.
        if(prior>=2 && !updated && !freshCatalog)break;
        partial+=ids.length;continue;
      }
      rate=batch.rate;
      if(!Array.isArray(batch.body?.data)){fault='invalid batch';partial+=ids.length;continue}
      const received=Date.now(), readings:any[]=[], observations:any[]=[];
      const receivedIds=new Set<string>(), repeated=new Set<string>();
      if(wide)for(const e of batch.body.data){
        if(receivedIds.has(e?.event_id))repeated.add(e?.event_id);
        receivedIds.add(e?.event_id);
      }
      for(const entry of batch.body.data) {
        const ev=byId.get(entry.event_id), snap=entry.odds;
        if(!ev||entry.error||!snap){partial++; continue;}
        if(snap.stale){stale++;continue;}
        const t=Date.parse(snap.as_of);
        if (!Number.isFinite(t) || !Array.isArray(snap.odds)) {partial++;continue;}
        // Check the snapshot clock, not the age of an unchanged individual quote.
        if(t<received-600000 || t>received+10000){stale++;continue;}
        const fixture=fixtureFields(ev), quotes=observationsFor(snap.odds,t);
        const rs=readingsFor(fixture,quotes);
        if(wide&&ids.includes(entry.event_id)){
          try{
            const row=!repeated.has(entry.event_id)&&inferMarkets(ev,snap,rs);
            if(row){extra.push(row);coverage.fixtures++;coverage.prices+=row.quotes.length}
            else coverage.failed++;
          }catch{coverage.failed++;}
        }
        if(!quotes.length) continue;
        const observedAt=new Date(t).toISOString();
        observations.push({...fixture,as_of:observedAt,quotes});
        if(rs.length){
          readings.push(...rs.map(r=>({...r,as_of:observedAt})));
          const band=ev.status+'_'+ev.sport; counts[band]=(counts[band]||0)+1;
          updated++;
        }
        asOf.push(t);
      }
      if(readings.length){
        const {data,error}=await DB.rpc('ingest_readings',{p:readings});
        if(error) throw new Error('ingestion failed');
        ticks+=data?.ticks||0; moves+=data?.moves||0;
      }
      if(observations.length){
        const {data,error}=await DB.rpc('observe_market_availability',{p_snapshots:observations});
        if(error) throw new Error('market status ingestion failed');
        incidents+=data||0;
      }
    }
    // Supplemental work runs only after every primary batch was processed.
    // A feed returning only new market types is still useful to this stream.
    if(!updated && (selected.length || fault)){
      await record(false,fault||'no fresh quotes');
      if(wide)await saveInferMarkets(extra,coverage,now+54000);
      return new Response(JSON.stringify({ok:false,source:'infersports',reason:fault||'no fresh quotes',
        ...(wide?{wide_markets:coverage}:{})}),{status:502,headers:{...cors,'content-type':'application/json'}});
    }
    if(updated)await record(true,fault);
    if(updated && !fault && cycle%10===0 && Date.now()<deadline-6000){
      const oldest=await DB.from('events').select('id').like('ext_key','is:%').eq('status','live')
        .gte('start_ts',new Date(now-3*3600000).toISOString()).gte('updated_at',new Date(now-6*60000).toISOString())
        .order('score_requested_at',{ascending:true,nullsFirst:true}).limit(1).maybeSingle();
      if(oldest.data) await scoreFor(oldest.data.id).catch(()=>null);
    }
    if(wide)await saveInferMarkets(extra,coverage,now+54000);
    return json({ok:true,picked:selected.length,events_with_odds:updated,coverage:counts,ticks,moves,incidents,stale,partial,
      ...(wide?{wide_markets:coverage}:{}),provider_rate_limit:rate,latest_as_of:asOf.length?new Date(Math.max(...asOf)).toISOString():null});
  } catch(err) {
    await record(false,reason(err)).catch(()=>{});
    return new Response(JSON.stringify({ok:false,source:'infersports',reason:reason(err)}),{status:502,headers:{...cors,'content-type':'application/json'}});
  }
});
