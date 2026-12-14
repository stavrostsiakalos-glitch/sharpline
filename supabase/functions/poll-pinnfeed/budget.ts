type Budget = {limit:number; remaining:number; reset:number};
const slot = 120000;
const day = 86400000;
export const nextDay = (now:number) => (Math.floor(now/day)+1)*day;

// Only the Free plan has daily headers. Paid plans can report a five-second window.
export function readBudget(headers:Headers,now:number):Budget|null {
  const plan=headers.get('x-plan')?.trim().toLowerCase();
  if(plan && plan!=='free')return null;
  const [limit,remaining,seconds]=['limit','remaining','reset'].map(name=>{
    const raw=headers.get('x-ratelimit-'+name);
    return raw && /^\d+$/.test(raw)?Number(raw):NaN;
  });
  const reset=seconds*1000;
  if(![limit,remaining,reset].every(Number.isSafeInteger) || limit<2 || remaining<0 || remaining>limit ||
     reset<=now || Math.abs(reset-nextDay(now))>60000)return null;
  return {limit,remaining,reset};
}

export type Route = 'drops'|'events';
type Meter = {count:number; bytes:number};
type Usage = {day:string; drops:Meter; events:Meter};
export type Session = {calls:number; traffic:Usage[]; budget:Budget|null};

// Local decoded payload size, not the provider's account-wide billing counter.
// A bounded, private seven-day history survives UTC midnight and worker restarts.
export function recordBytes(session:Session,route:Route,bytes:number,now:number) {
  const date=new Date(now).toISOString().slice(0,10);
  if(session.traffic[0]?.day!==date){
    session.traffic=[{day:date,drops:{count:0,bytes:0},events:{count:0,bytes:0}},...session.traffic.slice(0,6)];
  }
  const meter=session.traffic[0][route];
  meter.count++;
  meter.bytes+=bytes;
}

type Plan={metadata:boolean; waitUntil:number|null; stop?:'local_call_limit'|'local_data_limit'};
const capacity=950_000_000; // keep 50 MB headroom under the 1 GB Free allowance
const estimate=(m?:Meter)=>m?.count?Math.max(1024,Math.ceil(m.bytes/m.count)):128_000;
export function planBudget(budget:Budget|null,now:number,session?:Session):Plan {
  const reset=nextDay(now);
  if(budget?.remaining===0)return {metadata:false,waitUntil:budget.reset};
  // Keep the 40-call reserve across other keys as well as our own 960-claim guard.
  const callsLeft=Math.min(960-(session?.calls??0),budget?budget.remaining-40:Infinity);
  const usage=session?.traffic[0];
  const bytesLeft=capacity-(usage?.drops.bytes??0)-(usage?.events.bytes??0);
  const dropCost=estimate(usage?.drops), eventCost=estimate(usage?.events);
  const remaining=Math.min(callsLeft,Math.floor(bytesLeft/dropCost));
  const current=Math.floor(now/slot);
  const slots=reset/slot-current-1;
  if(remaining<=0)return {metadata:false,waitUntil:reset,stop:callsLeft<=0?'local_call_limit':'local_data_limit'};
  // If the account is already tight, allow occasional verification of new
  // fixtures. An unusually large metadata response must not crowd out drops.
  const occasional=remaining>6 && !!usage && usage.drops.count%6===0 &&
    (eventCost<=dropCost*2 || bytesLeft>=remaining*dropCost+eventCost);
  if(remaining>=slots){
    return {metadata:remaining===slots?occasional:bytesLeft>=slots*dropCost+eventCost,waitUntil:null};
  }
  const metadata=occasional;
  const step=Math.ceil((slots+1)/(remaining+1));
  return {metadata,waitUntil:(current+step)*slot};
}

// The daily IP allowance is independent of the number of calls remaining.
const dailyCodes=['daily_quota','full_board_quota','bandwidth_quota','daily_data_cap','ip_limit'];
const temporaryCodes=['rate_limited','burst_brake'];
const positive=(v:unknown)=>{
  const n=typeof v==='string' && /^\d+$/.test(v)?Number(v):v;
  return typeof n==='number' && Number.isSafeInteger(n) && n>0?n:0;
};
function asTime(value:unknown){
  const n=positive(value);
  if(n)return n<1e12?n*1000:n;
  return typeof value==='string' && /^\d{4}-\d{2}-\d{2}T/.test(value)?Date.parse(value):NaN;
}

// Only emit known codes and numerical counters. Never copy response bodies,
// keys, arbitrary messages or upgrade URLs into diagnostics or notifications.
export function failureInfo(status:number,headers:Headers,raw:unknown,now:number){
  if(status!==429){
    const code=status>=500?'http_5xx':'http_'+status;
    return {code,until:status===401||status===403?now+3600000:0,usage:null};
  }
  const body=(raw && typeof raw==='object'?raw:{}) as Record<string,unknown>;
  const e=body.error && typeof body.error==='object'?body.error as Record<string,unknown>:body;
  const name=e.code??body.code??body.error;
  const code=typeof name==='string' && (dailyCodes.includes(name)||temporaryCodes.includes(name))?name:'http_429';
  const after=headers.get('retry-after')?.trim();
  const headerTime=after && !/^\d+$/.test(after)?Date.parse(after):now+1000*positive(after);
  const reset=asTime(e.reset_at??body.reset_at);
  const retryMs=Math.max(positive(e.retryAfterMs??body.retryAfterMs),1000*positive(e.retry_after_seconds??body.retry_after_seconds));
  // The documented windows reset within a day. Reject impossible timestamps
  // instead of overflowing Date or locking a collector for years on malformed data.
  const deadlines:[string,number][]=[
    ['retry_after',headerTime],['retry_body',now+retryMs],['reset_at',reset]
  ];
  if(dailyCodes.includes(code))deadlines.push(['utc_midnight',nextDay(now)]);
  let until=now,source='fallback';
  for(const [label,time] of deadlines){
    if(time>until && time<=now+day+60000){until=time;source=label;}
  }
  // Burst protection measures traffic over 15 minutes. A valid provider
  // deadline takes precedence, even if it is shorter than that window.
  if(until===now)until=now+(code==='burst_brake'?900000:600000);
  const used=positive(e.used??body.used),limit=positive(e.limit??body.limit);
  const usage=(code==='bandwidth_quota'||code==='daily_data_cap') && used && limit?{used,limit}:null;
  return {code,until,usage,source};
}
