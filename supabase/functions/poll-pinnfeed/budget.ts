type Budget = {limit:number; remaining:number; reset:number};
const slot = 120000;
const day = 86400000;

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
     reset<=now || Math.abs(reset-(Math.floor(now/day)+1)*day)>60000)return null;
  return {limit,remaining,reset};
}

export function planBudget(budget:Budget|null,now:number) {
  if(!budget)return {metadata:true,waitUntil:null};
  const {remaining,reset}=budget;
  if(!remaining)return {metadata:false,waitUntil:reset};
  const current=Math.floor(now/slot);
  const slots=Math.max(0,Math.round(reset/slot)-current-1);
  if(remaining>=slots)return {metadata:remaining>slots,waitUntil:null};
  // When the account is short, keep a periodic event lookup to verify market units.
  // The next drop poll is aligned with cron, so a few seconds of HTTP latency do
  // not skip an extra slot. Recalculate after every response, including metadata.
  const reserve=remaining<slots/2?Math.floor(remaining/5):0;
  const step=Math.floor((slots+1)/(remaining-reserve+1));
  return {metadata:reserve>0 && remaining%5===1,waitUntil:step>1?(current+step)*slot:null};
}
