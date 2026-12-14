// A saved view belongs to this browser. Only restore the active scope, never
// overwrite another sport, tab, pins, or the hidden personal/world book list.
globalThis.filterProfiles=(()=>{
 'use strict';
 const key='sl-classic-presets-v1';
 const copy=v=>JSON.parse(JSON.stringify(v));
 const shared=['minDrop','maxDrop','dropBasis','cardOddsMin','cardOddsMax','lowerLeagues','dropMarket'];
 const personal=['books','excludedBooks','oddsMin','oddsMax','markets','otherMarkets',
  'lineTypes','lineMin','lineMax','basketLineMax','hoursMin','hoursMax','minLimit'];
 function pick(f,global){
  return copy(Object.fromEntries([...shared,...(global?['worldRules']:personal)].map(k=>[k,f[k]??null])));
 }
 function range(a,b){
  const parse=v=>{
   const text=String(v??'').trim().replace(',','.');
   if(!text)return null;
   return /^\d+(?:\.\d+)?$/.test(text)&&Number.isFinite(+text)&&+text>=1?+text:NaN;
  };
  const min=parse(a),max=parse(b);
  return Number.isNaN(min)||Number.isNaN(max)||min!==null&&max!==null&&min>max?null:{min,max};
 }
 const nameOf=v=>String(v??'').trim().replace(/\s+/g,' ').slice(0,48);
 function list(storage){
  try{
   const all=JSON.parse(storage.getItem(key));
   return Array.isArray(all)?all.filter(x=>typeof x?.name==='string'&&nameOf(x.name)&&
    typeof x.value?.sport==='string'&&typeof x.value?.phase==='string'&&x.value?.rules&&
    typeof x.value.rules==='object'):[];
  }catch{return []}
 }
 function change(storage,label,value){
  const name=nameOf(label);
  if(!name)throw Error('Missing name');
  const rows=list(storage),i=rows.findIndex(r=>r.name===name);
  if(value==null){if(i>=0)rows.splice(i,1)}
  else if(i<0)rows.push({name,value});
  else rows[i]={name,value};
  storage.setItem(key,JSON.stringify(rows));
  return name;
 }
 return {pick,range,list,change,nameOf};
})();
