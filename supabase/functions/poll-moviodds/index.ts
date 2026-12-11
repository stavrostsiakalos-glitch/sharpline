import {moviUrl, normalizeBoard} from "./normalize.ts";

const api = Deno.env.get("SUPABASE_URL")! + "/rest/v1/rpc/";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(name:string, args:Record<string,unknown> = {}) {
  const res=await fetch(api+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,
    "Content-Type":"application/json","Content-Profile":"sharp","Accept-Profile":"sharp"},body:JSON.stringify(args)});
  if(!res.ok) throw Error("Database operation failed: "+name);
  const raw=await res.text();
  return raw ? JSON.parse(raw) : null;
}
async function equalSecret(a:string,b:string) {
  const encoder=new TextEncoder();
  const [aa,bb]=await Promise.all([a,b].map(v=>crypto.subtle.digest("SHA-256",encoder.encode(v))));
  const x=new Uint8Array(aa),y=new Uint8Array(bb);
  let different=0;
  for(let i=0;i<x.length;i++) different |= x[i]^y[i];
  return different===0;
}
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});

Deno.serve(async(req:Request)=>{
  if(req.method!=="POST")return json({error:"method"},405);
  const token=req.headers.get("X-SharpLine-Cron");
  if(!token || token.length>1024)return json({error:"unauthorized"},401);
  try{
    const expected=await rpc("feed_secret",{p_name:"cron"});
    if(typeof expected!=="string" || !expected || !await equalSecret(token,expected)) return json({error:"unauthorized"},401);
    const key=Deno.env.get("MOVIODDS_API_KEY") || await rpc("feed_secret",{p_name:"moviodds"});
    if(!key)return json({state:"unconfigured"});
    const slot=await rpc("reserve_movi_poll");
    if(slot==null)return json({state:"already_reserved_or_paused"});
    const res=await fetch(moviUrl,{headers:{"X-API-Key":key,"Accept":"application/json","Accept-Encoding":"gzip"},
      redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!res.ok){
      const delay=res.headers.get("Retry-After");
      const seconds=delay && /^\d+$/.test(delay) ? Number(delay) : delay ? (Date.parse(delay)-Date.now())/1000 : NaN;
      if([401,403,429].includes(res.status))await rpc("defer_movi_poll",{p_slot:slot,
        p_seconds:Number.isFinite(seconds)?Math.min(2678400,Math.max(600,Math.ceil(seconds))):res.status===429?3600:86400});
      await res.body?.cancel();
      return json({state:"provider_error",http:res.status},502);
    }
    // The compressed response is only the allowlisted main group IDs. Bound
    // decoded bytes as well to stay below the worker memory ceiling if that changes.
    const reader=res.body?.getReader();
    if(!reader) return json({error:"empty board"},502);
    const decoder=new TextDecoder(), parts:string[]=[];
    let bytes=0;
    for(;;){
      const item=await reader.read();
      if(item.done)break;
      bytes+=item.value.length;
      if(bytes>28*1024*1024){await reader.cancel();return json({state:"board_too_large"},502);}
      parts.push(decoder.decode(item.value,{stream:true}));
    }
    parts.push(decoder.decode());
    const fixtures=normalizeBoard(JSON.parse(parts.join("")));
    let accepted=0;
    for(let i=0;i<fixtures.length;i+=40){
      accepted+=Number(await rpc("ingest_movi_fixtures",{p_slot:slot,p_fixtures:fixtures.slice(i,i+40)}));
    }
    if(!fixtures.length)return json({state:"empty_supported_board",fixtures:0,readings:0});
    await rpc("finish_movi_poll",{p_slot:slot});
    return json({state:"ok",fixtures:fixtures.length,readings:accepted,slot});
  }catch{
    // Keep request headers, provider responses and private Vault values out of logs.
    return json({state:"collector_error"},502);
  }
});
