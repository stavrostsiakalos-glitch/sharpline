import {digest, fitsCard, format, reservationItem, sportBatches, validAlert, type Alert} from './alerts.ts';
import {profileReply} from './profiles.ts';

interface Update {update_id:number; message?:{text?:string; date:number; chat:{type:string;id:number}; from?:{id:number;is_bot:boolean}}}
interface Command {id:number;chat:number;date:string;cmd:string;hash?:string}
interface BotResponse {ok:boolean;result?:unknown;description?:string;error_code?:number;parameters?:{retry_after?:number}}
const base=Deno.env.get('SUPABASE_URL')!+'/rest/v1/rpc/';
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const json=(state:string,status=200)=>Response.json({state},{status,headers:{'Cache-Control':'no-store'}});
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
async function recordProviderFailure(r:BotResponse,attempt:string|null,wasSend:boolean) {
  // 4xx with a documented API rejection confirms no message was accepted.
  // An upstream 5xx or malformed acknowledgement does not justify a resend.
  const code=Number(r.error_code);
  const definitive=code>=400 && code<500;
  const retry=code===429 ? Math.min(86400,Math.max(1,Number(r.parameters?.retry_after)||60)) : 0;
  await rpc('telegram_finish',{p_attempt:attempt,p_outcome:definitive?'rejected':'unknown',p_blocked:wasSend&&code===403,p_retry_seconds:Math.ceil(retry)});
}
async function send(token:string,chat:number,text:string,html=false,thread?:number,silent=false){
  const message = {chat_id:chat,text,...(html ? {parse_mode:'HTML'} : {}),link_preview_options:{is_disabled:true},
    disable_notification:silent};
  const result = await telegram(token,'sendMessage',{...message,message_thread_id:thread});
  // Only retry a confirmed topic rejection, never an ambiguous delivery.
  if (thread && result.error_code===400 && /message thread not found|topic_closed|topic_deleted/i.test(result.description ?? '')) {
    return await telegram(token,'sendMessage',message);
  }
  return result;
}

type Notice={provider:string; down:boolean; last:string|null; resume:string|null; reason?:string|null; route?:string|null};
// Only known labels reach the chat. The provider may include URLs or credentials in its response.
const pinnReasons=new Map([
  ['daily_quota','Εξαντλήθηκε το ημερήσιο όριο κλήσεων'],
  ['bandwidth_quota','Εξαντλήθηκε το ημερήσιο όριο δεδομένων'],
  ['daily_data_cap','Εξαντλήθηκε το ημερήσιο όριο δεδομένων της δοκιμής'],
  ['full_board_quota','Εξαντλήθηκε το ημερήσιο όριο πλήρων λήψεων'],
  ['rate_limited','Περιορισμός συχνότητας κλήσεων'],
  ['http_429','Περιορισμός από το PinnFeed (429) · άγνωστο όριο'],
  ['http_401','Το PinnFeed απέρριψε το κλειδί πρόσβασης (401)'],
  ['http_403','Το PinnFeed αρνήθηκε την πρόσβαση (403)'],
  ['http_5xx','Σφάλμα διακομιστή του PinnFeed (5xx)'],
  ['local_data_limit','Το SharpLine έφτασε το δικό του όριο δεδομένων'],
  ['local_call_limit','Το SharpLine έφτασε το δικό του όριο κλήσεων'],
]);
function feedText(changes:Notice[]){
  const labels:Record<string,string>={infersports:'InferSports',moviodds:'bet365 AU · MoviOdds',
    pinnfeed:'PinnFeed',propline:'PropLine','1xbet':'1xBet'};
  const time=new Intl.DateTimeFormat('el-GR',{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const fmt=(s:string|null)=>s && Number.isFinite(Date.parse(s))?time.format(new Date(s)):'';
  return ['SharpLine · Πηγές',...changes.map(n=>{
    const title=Object.hasOwn(labels,n.provider)?labels[n.provider]:'Πηγή';
    const last=fmt(n.last), resume=fmt(n.resume);
    if(!n.down)return '🟢 '+title+' · Επανήλθε'+(last?' '+last:'');
    if(n.provider==='pinnfeed'){
      const route=n.route==='drops'?' · Πτώσεις':n.route==='events'?' · Στοιχεία αγώνων':'';
      const reason=pinnReasons.get(n.reason??'')??'Χωρίς ενημέρωση · άγνωστη αιτία';
      return (resume?'🟠 ':'🔴 ')+title+route+'\n'+reason+
        (last?'\nΤελευταία ενημέρωση '+last:'')+
        (resume?'\nΕπόμενη προσπάθεια από '+resume:'');
    }
    if(resume)return '🟠 '+title+' · Παύση μέχρι '+resume;
    return '🔴 '+title+' · Χωρίς ενημέρωση'+(last?' από '+last:'');
  }),'Ώρες Ελλάδας'].join('\n');
}
async function notifyFeeds(token:string,chat:number){
  // This is a health notice in the owner's general chat. It does not consume any match reservation.
  const key=crypto.randomUUID();
  try{
    const changes:Notice[]=await rpc('feed_transitions',{p_chat:chat,p_token:key});
    if(!Array.isArray(changes)||!changes.length)return;
    const body=feedText(changes);
    const result=await send(token,chat,body,false,undefined,changes.every(n=>!n.down));
    await rpc('feed_ack',{p_token:key,p_accepted:result.ok});
  }catch{ /* The claim expires on its own if the network is down. */ }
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
      const settings=await profileReply(updates.result,chat,rpc);
      const result=await rpc('telegram_updates',{p_offset:offset,p_next:next,p_commands:await parseCommands(updates.result)});
      if(result?.conflict)return json('concurrent update');
      chat=result.chat; muted=result.muted; paired=paired||result.paired; offset=next;
      if(settings && chat){
        const ack=await send(ctx.token,chat,settings);
        if(!ack.ok){await recordProviderFailure(ack,null,true);return json('settings reply unavailable',502);}
      }
      if(updates.result.length<100)break;
      if(page===2)return json('pending commands');
    }
    if(paired&&chat&&!muted){
      const r=await send(ctx.token,chat,'✅ Συνδέθηκε το προσωπικό σου SharpLine. Δες τα όρια πτώσης ανά άθλημα με /filters. Για αλλαγές στείλε /filter. Για παύση ειδοποιήσεων στείλε /stop και για επανέναρξη /start.');
      if(!r.ok){await recordProviderFailure(r,null,true);return json('confirmation unavailable',502);}
    }
    if(mode==='pair' || !chat || muted)return json(paired?'paired':'idle');
    const rows=await rpc('telegram_alert_candidates');
    if(!Array.isArray(rows))throw Error('candidates unavailable');
    const candidates:Alert[]=rows.map(r=>r.payload).filter(validAlert).slice(0,20);
    if(!candidates.length){await notifyFeeds(ctx.token,chat);return json('quiet')}
    // Format first: a broken payload must not consume its deduplication claim.
    const parts=new Map(candidates.map(a=>[a.signal_id,format(a)]));
    const eligible=candidates.filter(a=>fitsCard(parts.get(a.signal_id)!));
    if(!eligible.length){await notifyFeeds(ctx.token,chat);return json('quiet')}
    let delivered=false;
    for (const batch of sportBatches(eligible,ctx.topics ?? {})) {
      // Separate reservations keep each send independent if a later topic fails.
      if (delivered) await new Promise(resolve=>setTimeout(resolve,1100));
      attempt=crypto.randomUUID();
      const reserved:string[]=await rpc('telegram_reserve',{p_chat:chat,p_attempt:attempt,p_items:batch.items.map(reservationItem)});
      if(!reserved.length){attempt=null;continue;}
      const body=digest(reserved.map(k=>parts.get(k)!));
      const result=await send(ctx.token,chat,body,true,batch.thread,batch.silent);
      if(!result.ok){await recordProviderFailure(result,attempt,true);return json('telegram unavailable',502);}
      await rpc('telegram_finish',{p_attempt:attempt,p_outcome:'sent'});
      delivered=true;
      attempt=null;
    }
    if(!delivered)await notifyFeeds(ctx.token,chat);
    return json(delivered?'delivered':'already handled');
  }catch{
    if(attempt)try{await rpc('telegram_finish',{p_attempt:attempt,p_outcome:'unknown'});}catch{/* Reservation already excludes retries. */}
    return json('unavailable',503);
  }
});
