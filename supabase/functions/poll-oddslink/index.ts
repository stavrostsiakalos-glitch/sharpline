import {normalize} from "./normalize.ts";

// Deployed with verify_jwt=false. The one-use ticket is issued by the database
// and consumed atomically before accessing OddsLink. Neither key leaves its host.
// Omitting bookmakers requests all sources in this single, hourly call.
const resource = "https://oddslink.app/v1/sports/soccer/odds?markets=h2h&oddsFormat=decimal&dateFormat=iso";
const reply = (status:number) => new Response(null, {status, headers:{"cache-control":"no-store"}});
async function rpc(name:string, args:Record<string,unknown>) {
  const role = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/rpc/"+name, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(12000),
    headers:{apikey:role,authorization:"Bearer "+role,"Content-Profile":"sharp","Content-Type":"application/json"},
    body:JSON.stringify(args)
  });
  if(!res.ok) throw Error("storage");
  return await res.json();
}

function retryIn(res:Response){
  const value=res.headers.get("retry-after");
  if(res.ok) return 0;
  if(value && /^\d+$/.test(value))return Math.min(Number(value),2147483647);
  const ts=Date.parse(value??"");
  if(Number.isFinite(ts))return Math.max(0,Math.ceil((ts-Date.now())/1000));
  return [401,403,429].includes(res.status)?86400:0;
}

Deno.serve(async (req:Request)=>{
  if(req.method!=="POST") return reply(405);
  const ticket=req.headers.get("X-SharpLine-Cron");
  if(!ticket||!/^[a-f0-9]{64}$/.test(ticket))return reply(403);
  try{
    const id=await rpc("oddslink_claim",{p_ticket:ticket});
    if(!Number.isSafeInteger(id)||id<=0)return reply(403);
    const secret=Deno.env.get("SHARPLINE_ODDSLINK_KEY");
    let state="missing_key",remaining:number|null=null,backoff=0,count=0;
    const received=new Set<string>();
    let rows:ReturnType<typeof normalize>=[];
    if(secret){
      try{
        const res=await fetch(resource,{headers:{"X-API-Key":secret,accept:"application/json"},
          redirect:"error",signal:AbortSignal.timeout(20000)});
        const left=res.headers.get("x-requests-remaining");
        if(left&&/^\d{1,9}$/.test(left))remaining=Number(left);
        backoff=retryIn(res);
        state="http_"+res.status;
        if(res.ok){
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
    return reply(state==="ok"||state==="empty"?204:502);
  }catch{return reply(503)}
});
