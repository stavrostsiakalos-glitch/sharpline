// Rank a date- and origin-scoped report using its existing settlement rules.
(()=>{
 'use strict';
 const bands=Object.freeze(['<1,60','1,60 – <1,70','1,70 – <2,00','2,00 – <2,50','2,50 – 3,00','>3,00']);
 function band(odds){
  if(!Number.isFinite(odds)||odds<=1)return '';
  return bands[odds<1.6?0:odds<1.7?1:odds<2?2:odds<2.5?3:odds<=3?4:5];
 }
 function prematch(x){
  if(!Array.isArray(x?.c)||x.c[1]!=='pre')return false;
  if(x.lead!=null&&(!Number.isInteger(x.lead)||x.lead<0))return false;
  if(x.sentAt&&x.kickoffAt)return Date.parse(x.sentAt)<Date.parse(x.kickoffAt);
  // Minute-only archive dates can coincide when the recorded lead is zero.
  return x.lead!=null||!x.t||x.at<x.t;
 }
 const alpha=new Intl.Collator('el-GR',{numeric:true});
 function rank(rows,summary,{by='league',sort='net',min=0,positive=false,sport='',league='',band:range=''}={}){
  const groups=new Map();
  for(const x of rows){
   if(!prematch(x))continue;
   const price=band(x.o),name=typeof x.l==='string'?x.l:'';
   if(!price||(sport&&x.s!==sport)||(league&&name!==league)||(range&&price!==range))continue;
   if(by!=='band'&&!name.trim())continue;
   const s=by==='band'?'':x.s,l=by==='band'?'':name,b=by==='league'?'':price;
   const key=JSON.stringify([s,l,b]);
   if(!groups.has(key))groups.set(key,{key,sport:s,league:l,band:b,list:[]});
   groups.get(key).list.push(x);
  }
  const results=[];
  for(const group of groups.values()){
   // Keep unknown outcomes in coverage, but apply the minimum only to settlements.
   const s=summary(group.list);
   if(!s.n||s.n<min||(positive&&s.net<=Number.EPSILON*s.n))continue;
   results.push({...group,s});
  }
  const value=s=>sort==='n'?s.n:sort==='roi'?s.net/s.n:s.net;
  return results.sort((a,b)=>{
   const delta=value(b.s)-value(a.s);
   if(Math.abs(delta)>Number.EPSILON*Math.max(a.s.n,b.s.n))return delta;
   return b.s.n-a.s.n||alpha.compare(a.league,b.league)||alpha.compare(a.sport,b.sport)||
     bands.indexOf(a.band)-bands.indexOf(b.band)||(a.key<b.key?-1:a.key>b.key?1:0);
  });
 }
 const api={rank,band,bands};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else window.prematchRank=api;
})();
