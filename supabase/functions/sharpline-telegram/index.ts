interface Evidence {book:string; odds_from:number; odds_to:number; drop_pct:number; moved_at:string}
interface Alert {
  signal_id:string; key:string; event_id:number; sport:string; league:string; home:string; away:string; stage:string;
  period:string; mtype:string; selection:string; line:number|null; tier:string; books:number; moved_at:string;
  evidence:Evidence[]; target_book:string; target_odds:number; target_seen_at:string; start_ts:string;
  score_home:number|null; score_away:number|null; clock?:string|null;
}
interface Update {update_id:number; message?:{text?:string; date:number; chat:{type:string;id:number}; from?:{id:number;is_bot:boolean}}}
interface Command {id:number;chat:number;date:string;cmd:string;hash?:string}
interface BotResponse {ok:boolean;result?:unknown;error_code?:number;parameters?:{retry_after?:number}}
const base=Deno.env.get('SUPABASE_URL')!+'/rest/v1/rpc/';
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const json=(state:string,status=200)=>Response.json({state},{status,headers:{'Cache-Control':'no-store'}});
const time=new Intl.DateTimeFormat('el-GR',{timeZone:'Europe/Athens',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const books:Record<string,string>={M8BET:'M88',BET365_MOVI:'bet365 AU',BET365:'bet365','1XBET':'1xBet',CROWN:'Crown',NOVA88:'Nova88',MACAU:'Macau'};
const icons:Record<string,string>={futbol:'⚽',soccer:'⚽',basket:'🏀',basketball:'🏀',tennis:'🎾',table_tennis:'🏓',hockey:'🏒',handball:'🤾',volleyball:'🏐',baseball:'⚾',rugby:'🏉',cricket:'🏏',esports:'🎮'};
const safe=(value:unknown,max=85)=>String(value??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,max).trim();
const price=(v:number)=>Number(v).toFixed(2).replace('.',',');
const clock=(stamp:string)=>time.format(new Date(stamp));
const book=(v:string)=>books[v]||safe(v,20);

async function rpc(name:string,args:Record<string,unknown>={}) {
  const res=await fetch(base+name,{method:'POST',headers:{apikey:service,Authorization:'Bearer '+service,
    'Content-Profile':'sharp','Accept-Profile':'sharp','Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('storage');
  const body=await res.text();return body?JSON.parse(body):null;
}

// The official bot API uses a token in the URL. Never return URLs, raw provider
// errors, request bodies, tokens, private recipient IDs or pairing commands.
async function telegram(token:string,method:'getUpdates'|'sendMessage',args:Record<string,unknown>):Promise<BotResponse> {
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(8000)});
  const result=await r.json();
  if(typeof result?.ok!=='boolean')throw Error('unconfirmed');
  return result;
}
async function parseCommands(updates:Update[]) {
  const commands:Command[]=[];
  for(const u of updates){
    const m=u.message;
    if(!m || m.chat?.type!=='private' || !m.from || m.from.is_bot!==false || m.from.id!==m.chat.id ||
      !Number.isSafeInteger(m.chat.id) || m.chat.id<=0 || !Number.isSafeInteger(m.date) || !m.text)continue;
    const match=/^\/(start|stop)(?:@[a-zA-Z0-9_]+)?(?: ([a-zA-Z0-9_-]{32,64}))?$/.exec(m.text.trim());
    if(!match || (match[1]==='stop' && match[2]))continue;
    const command:Command={id:u.update_id,chat:m.chat.id,date:new Date(m.date*1000).toISOString(),cmd:match[1]==='stop'?'stop':'resume'};
    if(match[2]){
      command.cmd='pair'; const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(match[2]));
      command.hash=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
    }
    commands.push(command);
  }
  return commands;
}
function validAlert(a:Alert) {
  return a && Number.isSafeInteger(Number(a.event_id)) && Number(a.event_id)>0 && typeof a.key==='string' && typeof a.signal_id==='string' &&
    ['pre','live'].includes(a.stage) && Date.parse(a.moved_at)<=Date.now()+5000 &&
    Date.parse(a.target_seen_at)<=Date.now()+5000 && Number(a.target_odds)>=1.6 && Number(a.target_odds)<=3 &&
    Array.isArray(a.evidence) && a.evidence.length>0;
}
function format(a:Alert) {
  const home=safe(a.home,58),away=safe(a.away,58);
  const label={HOME:home,AWAY:away,DRAW:'Ισοπαλία',OVER:'Over',UNDER:'Under'}[a.selection]||safe(a.selection,22);
  const period={FT:'Αγώνας','1H':'1ο ημίχρονο',B365_GAME:'Αγώνας · bet365'}[a.period]||safe(a.period,24);
  const market=a.mtype==='TOT'?'Σύνολο':a.mtype==='HDP'?'Χάντικαπ':'Νικητής';
  const line=a.line==null?'':` ${a.mtype==='HDP'&&Number(a.line)>0?'+':''}${String(a.line).replace('.',',')}`;
  const stage=a.stage==='pre'?'Pre-match · '+clock(a.start_ts).slice(0,5):'Live'+(a.score_home!=null&&a.score_away!=null?' · '+Number(a.score_home)+'–'+Number(a.score_away):'');
  const evidence=a.evidence.slice(0,3).map(e=>`${book(e.book)} ${price(e.odds_from)} → ${price(e.odds_to)} (−${Math.abs(Number(e.drop_pct)).toFixed(1).replace('.',',')}%)`).join(' · ');
  const level=a.tier==='single'?'Μία στοιχηματική':a.books+' στοιχηματικές';
  return `${icons[a.sport]||'🏅'} ${home} — ${away}\n${safe(a.league,72)} · ${stage}\n${period} · ${market} · ${label}${line}\n${level} · ${clock(a.moved_at)}\n${evidence}\n${book(a.target_book)} ${price(a.target_odds)} · έλεγχος ${clock(a.target_seen_at)}\nhttps://sharpline-virid-sigma.vercel.app/#match/${Number(a.event_id)}`;
}
async function recordProviderFailure(r:BotResponse,attempt:string|null,wasSend:boolean) {
  // 4xx with a documented API rejection confirms no message was accepted.
  // An upstream 5xx or malformed acknowledgement does not justify a resend.
  const code=Number(r.error_code);
  const definitive=code>=400 && code<500;
  const retry=code===429 ? Math.min(86400,Math.max(1,Number(r.parameters?.retry_after)||60)) : 0;
  await rpc('telegram_finish',{p_attempt:attempt,p_outcome:definitive?'rejected':'unknown',p_blocked:wasSend&&code===403,p_retry_seconds:Math.ceil(retry)});
}
async function send(token:string,chat:number,text:string){
  return await telegram(token,'sendMessage',{chat_id:chat,text,link_preview_options:{is_disabled:true}});
}

Deno.serve(async req=>{
  if(req.method!=='POST')return json('method',405);
  const ticket=req.headers.get('X-SharpLine-Cron');
  if(!ticket || !/^[0-9a-f]{64}$/.test(ticket))return json('unauthorized',401);
  let attempt:string|null=null;
  try{
    const {mode}=await req.json();
    if(!['pair','alerts'].includes(mode))return json('invalid mode',400);
    const ctx=await rpc('telegram_context',{p_mode:mode,p_ticket:ticket});
    if(ctx==null)return json('unauthorized',401);
    if(typeof ctx.token!=='string' || !/^\d{4,20}:[A-Za-z0-9_-]{20,}$/.test(ctx.token))return json('unconfigured',503);
    let chat:number|null=ctx.chat, muted:boolean=ctx.muted, offset:number=ctx.offset, paired=false;
    // Read owner /stop and /start before considering any market messages.
    for(let page=0;page<3;page++){
      const updates=await telegram(ctx.token,'getUpdates',{offset,timeout:0,limit:100,allowed_updates:['message']});
      if(!updates.ok){await recordProviderFailure(updates,null,false);return json('telegram unavailable',502);}
      if(!Array.isArray(updates.result))return json('invalid updates',502);
      if(!updates.result.length)break;
      if(!updates.result.every(u=>Number.isSafeInteger(u?.update_id) && u.update_id>=offset))return json('invalid cursor',502);
      const next=Math.max(...updates.result.map(u=>u.update_id))+1;
      const result=await rpc('telegram_updates',{p_offset:offset,p_next:next,p_commands:await parseCommands(updates.result)});
      if(result?.conflict)return json('concurrent update');
      chat=result.chat; muted=result.muted; paired=paired||result.paired; offset=next;
      if(updates.result.length<100)break;
      if(page===2)return json('pending commands');
    }
    if(paired&&chat&&!muted){
      const r=await send(ctx.token,chat,'✅ Συνδέθηκε το προσωπικό σου SharpLine. Θα λαμβάνεις σήματα για μονά 1,60–3,00 όταν πληρούν τα φίλτρα σου. Για παύση στείλε /stop και για επανέναρξη /start.');
      if(!r.ok){await recordProviderFailure(r,null,true);return json('confirmation unavailable',502);}
    }
    if(mode==='pair' || !chat || muted)return json(paired?'paired':'idle');
    const rows=await rpc('telegram_alert_candidates');
    if(!Array.isArray(rows))throw Error('candidates unavailable');
    const candidates:Alert[]=rows.map(r=>r.payload).filter(validAlert).slice(0,3);
    if(!candidates.length)return json('quiet');
    // Format first: a broken payload must not consume its deduplication claim.
    const parts=new Map(candidates.map(a=>[a.signal_id,format(a)]));
    attempt=crypto.randomUUID();
    const reserved:string[]=await rpc('telegram_reserve',{p_chat:chat,p_attempt:attempt,p_items:candidates.map(a=>({key:a.key,signal_id:a.signal_id}))});
    if(!reserved.length)return json('already handled');
    const body='SharpLine · '+(reserved.length===1?'Μονό':'Μονές επιλογές')+' · ώρες Αθήνας\n\n'+reserved.map(k=>parts.get(k)).join('\n\n');
    const result=await send(ctx.token,chat,body);
    if(!result.ok){await recordProviderFailure(result,attempt,true);return json('telegram unavailable',502);}
    await rpc('telegram_finish',{p_attempt:attempt,p_outcome:'sent'});
    return json('delivered');
  }catch{
    if(attempt)try{await rpc('telegram_finish',{p_attempt:attempt,p_outcome:'unknown'});}catch{/* Reservation already excludes retries. */}
    return json('unavailable',503);
  }
});
