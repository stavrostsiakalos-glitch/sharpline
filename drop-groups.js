// Inputs are already filtered by the board. Group observations, never prices:
// every displayed row still owns its source ID, path key, timestamp and baseline.
const dropGroups=(()=>{
 'use strict';
 const minutes=stage=>stage==='pre'?10:3;
 function collect(alerts,minimum=1,accept=()=>true){
  const markets=new Map(),result=[];
  for(const alert of alerts){
   if(alert.lineChanged||alert.incident||alert.type==='reversal'||alert.type==='synchronized')continue;
   const observations=alert.type==='confirmed'&&alert.evidence?.length?alert.evidence:[alert];
   for(const row of observations){
    const stamp=Date.parse(row.ts),book=bookmakerIdentity(row.book);
    if(!book||row.archiveContext||row.lineChanged||row.incident||
       !Number.isFinite(stamp)||!(row.of>row.ot&&row.ot>1)||!accept(row))continue;
    const known=['pre','live'].includes(row.stage)&&row.period&&row.selection&&row.mtype&&
      (['1X2','HTFT'].includes(row.mtype)?row.line==null:Number.isFinite(row.line)||
        (row.wide&&row.line==null&&!['HDP','TOT','COR','CRD'].includes(row.mtype)));
    // A missing phase or line can never substantiate a second book.
    if(!known&&minimum>1)continue;
    const native=row.wide&&!['1X2','HTFT','HDP','TOT','COR','CRD'].includes(row.mtype);
    const key=known?JSON.stringify([row.stage,row.period,row.mtype,row.selection,row.line,
      row.subject||'',row.variant||'',native||row.period==='UNSPECIFIED'?row.feed:'']):row;
    if(!markets.has(key))markets.set(key,[]);
    const observation=row===alert?row:{...row,type:'price',books:[row.book],
      patterns:alert.patterns||[],evidence:[],id:alert.id};
    markets.get(key).push({stamp,book,observation});
   }
  }
  for(const items of markets.values()){
   items.sort((a,b)=>b.stamp-a.stamp);
   const duration=minutes(items[0].observation.stage)*60000;
   // Find the newest qualifying span, even when a later isolated move exists.
   // Always anchor at the latest observation. A chain cannot extend the window.
   const counts=new Map();
   let end=0;
   for(let start=0;start<items.length;start++){
    const first=items[start];
    while(end<items.length&&first.stamp-items[end].stamp<=duration){
     const key=items[end++].book;
     counts.set(key,(counts.get(key)||0)+1);
    }
    if(counts.size>=minimum){
     const byBook=new Map();
     for(let i=start;i<end;i++)if(!byBook.has(items[i].book))byBook.set(items[i].book,items[i].observation);
     const rows=[...byBook.values()];
     result.push({lead:rows[0],rows,stamp:first.stamp});
     break;
    }
    const n=counts.get(first.book)-1;
    if(n)counts.set(first.book,n);else counts.delete(first.book);
   }
  }
  return result.sort((a,b)=>b.stamp-a.stamp);
 }
 return {collect,minutes};
})();
