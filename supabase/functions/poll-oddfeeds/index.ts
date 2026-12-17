import {parseLeagues,parseMatches,parseOdds} from './parse.mjs';
import {countries,selectLeagues,selectMatches} from './select.mjs';

// No public collection endpoint. The DB issues a one-use ticket before each poll.
// Secrets and upstream error bodies are never sent back, persisted or logged.
const reply=(status:number)=>new Response(null,{status,headers:{'cache-control':'no-store'}});
async function rpc(name:string,args:Record<string,unknown>,ms:number) {
  const role=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const response=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/'+name,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(ms),
    headers:{apikey:role,authorization:'Bearer '+role,'Content-Profile':'sharp','Content-Type':'application/json'},
    body:JSON.stringify(args)
  });
  if(!response.ok)throw Error('storage');
  return response.json();
}

Deno.serve(async(request:Request)=>{
  if(request.method!=='POST')return reply(405);
  const ticket=request.headers.get('X-SharpLine-Cron');
  if(!ticket||!/^[a-f0-9]{64}$/.test(ticket))return reply(403);
  const key=Deno.env.get('ODDFEEDS_API_KEY')?.trim();
  if(!key)return reply(503);
  const deadline=Date.now()+36000;
  let plan;
  try {plan=await rpc('oddfeeds_claim',{p_ticket:ticket},4500)} catch {return reply(503)}
  if(!plan?.req)return reply(403);
  const counts:Record<string,number>={};
  const payload:Record<string,unknown>={result:'failed',counts};
  let stage='start';
  async function get(scope:string,filters:Record<string,number[]>) {
    stage=scope;
    const timeLeft=deadline-Date.now();
    if(timeLeft<500)throw Error('deadline');
    const res=await fetch('https://oddfeeds.com/api/v1/feeds',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.min(14000,timeLeft)),
      headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify({scope,prematch:true,inplay:false,...filters})
    });
    if(!res.ok){
      payload.result=scope+'_http_'+res.status;
      const after=res.headers.get('retry-after')??'';
      const wait=/^\d+$/.test(after)?Number(after):Math.ceil((Date.parse(after)-Date.now())/1000);
      payload.retry=Number.isFinite(wait)&&wait>0?Math.min(wait,2678400):[401,403,429].includes(res.status)?86400:0;
      await res.body?.cancel();
      throw Error('provider');
    }
    const body=await res.json();
    if(body?.status!=='ok'||!Array.isArray(scope==='odds'?body.data?.prematch:body.data))throw Error('invalid');
    return body;
  }
  try{
    let {leagues,matches}=plan;
    if(plan.need_leagues){
      const ids=Object.keys(countries).map(Number);
      if(ids.length>100)throw Error('tournaments');
      leagues=selectLeagues(parseLeagues(await get('leagues',{tournament_ids:ids})));
      if(!leagues.length)throw Error('leagues');
      payload.leagues=leagues;
    }
    counts.leagues=leagues.length;
    if(plan.need_matches){
      const ids=leagues.map((l:{id:number})=>l.id);
      if(!ids.length||ids.length>100)throw Error('limit');
      const body=await get('matches',{league_ids:ids});
      matches=parseMatches(body).filter(m=>ids.includes(m.leagueId)&&Date.parse(m.ko)>Date.now()
        &&Date.parse(m.ko)<Date.now()+72*3600000).sort((a,b)=>a.ko.localeCompare(b.ko)).slice(0,3000);
      if(!matches.length)throw Error('matches');
      payload.matches=matches;
    }
    counts.matches=matches.length;
    const list=selectMatches(matches,leagues,Date.now());
    counts.selected=list.length;
    if(!list.length||list.length>25) {
      payload.result='no_fixtures';
    } else {
      const body=await get('odds',{match_ids:list.map(m=>m.id),odd_type_ids:[2,3,4],odd_period_ids:[1]});
      counts.rows=body.data.prematch.length;
      const prices=parseOdds(body);
      counts.complete=prices.length;
      const events=list.filter(m=>Date.parse(m.ko)>Date.now())
        .map(m=>({...m,prices:prices.filter(p=>p.id===m.id)})).filter(m=>m.prices.length);
      payload.events=events;
      payload.result=events.length?'ok':'no_prices';
    }
  }catch{
    if(payload.result==='failed')payload.result=stage+'_unavailable';
  }
  try{
    const n=await rpc('oddfeeds_finish',{p_id:plan.req,p_payload:payload},13500);
    return reply(n>0?204:502);
  }catch{
    // Do not touch the provider again if storing a batch failed.
    try{await rpc('oddfeeds_finish',{p_id:plan.req,p_payload:{result:'storage',counts}},2500)}catch{/* queue expires */}
    return reply(503);
  }
});
