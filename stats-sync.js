(() => {
'use strict';

// Cursor timestamps are UTC in stats_sync. Preserve PostgreSQL's microseconds.
function instant(value) {
  const match=typeof value==='string' && value.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/);
  if(!match)throw new Error('Invalid stats timestamp');
  return match[1]+(match[2]||'').padEnd(6,'0');
}

function createStatsSync(rpc) {
  let owner,cache,pending,generation=0;
  function clear(){
    generation++;
    owner=cache=pending=undefined;
  }
  function check(id){
    if(id!==generation)throw Object.assign(new Error('Stats request superseded'),{name:'AbortError'});
  }

  async function collect(key,graded,base,id){
    let cursor=null,header;
    // Never edit the committed snapshot while a page can still fail.
    const rows=new Map(base?.rows);
    do {
      const {data,error}=await rpc({
        p_key:key,p_sent:cursor?.sent??null,p_k:cursor?.k??null,
        p_since:base?.report.asOf??null,p_graded:graded
      });
      check(id);
      if(error)throw new Error(error.message||String(error));
      if(!Array.isArray(data?.rows)||!Object.hasOwn(data,'next'))throw new Error('Invalid stats page');
      if(!header){
        const {today,first,checked,asOf}=data;
        instant(asOf);
        header={today,first,checked,asOf};
      }
      for(const row of data.rows){
        if(!Array.isArray(row?.c)||typeof row.at!=='string')throw new Error('Invalid stats row');
        const contract=JSON.stringify(row.c);
        if(graded&&(row.origin!=='board'||row.r==null))rows.delete(contract);
        else rows.set(contract,row);
      }
      const next=data.next;
      if(next!==null){
        const sent=instant(next.sent),prior=cursor&&instant(cursor.sent);
        if(!data.rows.length||typeof next.k!=='string'||!next.k||
          (cursor&&(sent>prior||(sent===prior&&next.k>=cursor.k)))){
          throw new Error('Stats cursor did not advance');
        }
      }
      cursor=next;
    } while(cursor);

    // The local calendar date is sent by the server, so DST does not change
    // the 90-day boundary. Avoid deriving it from the browser's timezone.
    const cutoff=new Date(Date.parse(header.today+'T00:00:00Z')-89*86400000).toISOString().slice(0,10);
    for(const [contract,row] of rows)if(row.at.slice(0,10)<cutoff)rows.delete(contract);
    return {rows,graded,report:{...header,rows:[...rows.values()]}};
  }

  function load(key,{graded=false,force=false}={}){
    if(owner!==key){clear();owner=key;}
    if(pending&&(!pending.graded||graded))return pending.promise;
    // A richer snapshot always serves both callers. Never apply a partial
    // increment on top of a graded-only history when the dialog opens.
    const base=cache&&(!cache.graded||graded)?cache:null;
    if(base&&!force&&Date.now()<base.expires)return Promise.resolve(base.report);
    const limited=graded&&base?.graded!==false;
    const id=++generation;
    const promise=collect(key,limited,base,id).then(snapshot=>{
      check(id);
      cache={...snapshot,expires:Date.now()+60000};
      return cache.report;
    }).catch(error=>{
      check(id);
      if(error?.message==='locked'){
        clear();
        throw new Error('locked');
      }
      throw error;
    }).finally(()=>{
      if(id===generation)pending=undefined;
    });
    pending={graded:limited,promise};
    return promise;
  }
  return {load,clear};
}
if(typeof module!=='undefined'&&module.exports)module.exports={createStatsSync};
else window.createStatsSync=createStatsSync;
})();
