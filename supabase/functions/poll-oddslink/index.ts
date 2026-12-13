import {normalize, readWideBoard, wideResource} from "./normalize.ts";

// Deployed with verify_jwt=false. The one-use ticket is issued by the database
// and consumed atomically before accessing OddsLink. Neither key leaves its host.
// Omitting bookmakers requests all sources in this single, hourly call.
const resource = "https://oddslink.app/v1/sports/soccer/odds?markets=h2h&oddsFormat=decimal&dateFormat=iso";
const reply = (status:number) => new Response(null, {status, headers:{"cache-control":"no-store"}});
async function rpc(name:string, args:Record<string,unknown>, timeout=12000) {
  const role = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/rpc/"+name, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(timeout),
    headers:{apikey:role,authorization:"Bearer "+role,"Content-Profile":"sharp","Content-Type":"application/json"},
    body:JSON.stringify(args)
  });
  if(!res.ok) throw Error("storage");
  return await res.json();
}

// Complete the ordinary hourly run first. Leave headroom below pg_net's
// 55s deadline and surface any incomplete batches without retrying the feed.
type Board=Awaited<ReturnType<typeof readWideBoard>>;
async function saveMarkets(board:Board, deadline:number) {
  const stats={received:board.count,fixtures:0,prices:0,written:0,failed:0};
  if(board.overflow){
    console.warn('OddsLink supplemental memory budget exceeded',{received:board.count});
    return;
  }
  let batch:unknown[]=[], size=0;
  // Supabase's 2s CPU limit is separate from network time. Approximate
  // active processing by excluding reads and RPC waits, with headroom for
  // runtime overhead. Never roll back the completed moneyline write.
  let runningSince=Date.now();
  const outOfTime=()=>Date.now()>=deadline||board.workMs+Date.now()-runningSince>=1350;
  async function flush(){
    if(!batch.length)return;
    try {
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Error('deadline');
      const write=rpc('record_market_batch',{p_feed:'OddsLink',p_rows:batch},Math.min(remaining,4000));
      board.workMs+=Date.now()-runningSince;
      const count=await write;
      if(!Number.isSafeInteger(count)||count<0)throw Error('storage');
      stats.written+=count;
    }catch{stats.failed+=batch.length}
    runningSince=Date.now();
    batch=[];size=0;
  }
  for(const event of board.snapshots){
    if(size+event.quotes.length>4000||batch.length>=100)await flush();
    if(outOfTime()){
      console.warn('OddsLink supplemental deadline exceeded',stats);
      return;
    }
    batch.push(event);size+=event.quotes.length;
    stats.fixtures++;stats.prices+=event.quotes.length;
  }
  await flush();
  console.info('OddsLink market snapshots',stats);
}

function retryIn(res:Response){
  const value=res.headers.get("retry-after");
  if(res.ok) return 0;
  if(value && /^\d+$/.test(value))return Math.min(Number(value),2147483647);
  const ts=Date.parse(value??"");
  if(Number.isFinite(ts))return Math.max(0,Math.ceil((ts-Date.now())/1000));
  return [401,403,429].includes(res.status)?86400:0;
}

// Feed-specific overrides take priority. A short, read-only service call
// permits independent rollout and rollback without redeploying a collector.
async function captureEnabled(){
  const local=(Deno.env.get('SHARPLINE_WIDE_ODDSLINK')??Deno.env.get('SHARPLINE_WIDE_MARKETS'));
  if(local!=null)return local==='1';
  try{
    return (await rpc('market_feed_enabled',{p_feed:'OddsLink'},1200))===true;
  }catch{return false;}
}

Deno.serve(async (req:Request)=>{
  if(req.method!=="POST") return reply(405);
  const ticket=req.headers.get("X-SharpLine-Cron");
  if(!ticket||!/^[a-f0-9]{64}$/.test(ticket))return reply(403);
  try{
    const deadline=Date.now()+49000;
    const id=await rpc("oddslink_claim",{p_ticket:ticket});
    if(!Number.isSafeInteger(id)||id<=0)return reply(403);
    const secret=Deno.env.get("SHARPLINE_ODDSLINK_KEY");
    let state="missing_key",remaining:number|null=null,backoff=0,count=0;
    const received=new Set<string>();
    let rows:ReturnType<typeof normalize>=[];
    let board:Board|undefined;
    if(secret){
      try{
        const wide=(await captureEnabled());
        const url=wide?wideResource(resource,Deno.env.get('SHARPLINE_ODDSLINK_MARKETS')??'h2h,totals',
          Deno.env.get('SHARPLINE_ODDSLINK_PERIODS')??'full,1h'):resource;
        const res=await fetch(url,{headers:{"X-API-Key":secret,accept:"application/json"},
          redirect:"error",signal:AbortSignal.timeout(20000)});
        const left=res.headers.get("x-requests-remaining");
        if(left&&/^\d{1,9}$/.test(left))remaining=Number(left);
        backoff=retryIn(res);
        state="http_"+res.status;
        if(res.ok&&wide&&res.body){
          board=await readWideBoard(res.body,received,Date.now);
          count=board.count;
          rows=board.rows;
          state=rows.length?"ok":count?"no_valid_prices":"empty";
        }else if(res.ok){
          const body=await res.json();
          if(Array.isArray(body)&&body.length<=10000){
            count=body.length;
            rows=normalize(body,Date.now(),received);
            state=rows.length?"ok":count?"no_valid_prices":"empty";
          }else state="invalid_payload";
        }else await res.body?.cancel();
      }catch{state="provider_error"}
    }
    const finish=(result:string,items:typeof rows)=>rpc("oddslink_finish",{
      p_id:id,p_result:result,p_count:count,p_rows:{fixtures:items,books:[...received].sort()},
      p_remaining:remaining,p_retry:backoff
    });
    try{
      const stored=await finish(state,rows);
      if(!Number.isSafeInteger(stored)||stored<0)return reply(503);
    }
    catch{await finish("storage_error",[]).catch(()=>{});return reply(503)}
    if(board)await saveMarkets(board,deadline)
      .catch(()=>console.warn('OddsLink supplemental snapshot failed'));
    return reply(state==="ok"||state==="empty"?204:502);
  }catch{return reply(503)}
});
