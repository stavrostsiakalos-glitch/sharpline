// The global view follows all leagues, while the personal scanner keeps its saved settings.
let worldwide=true;
try{worldwide=localStorage.getItem('sl-global-drops')!=='off'}catch{}
function worldOn(){return moveMode==='drops'&&worldwide}
let headState={key:'',until:0,timer:null,revision:0,waiting:false,error:false};
let dropLimit=90,lastDropQuery='';
function expandedDropHistory(){
  const state=archiveScope();
  return !!state.jump||state.primary.desired>1;
}
function selectWorldMode(enabled){
  worldwide=enabled;
  try{localStorage.setItem('sl-global-drops',enabled?'on':'off')}catch{}
  if(enabled){
    document.getElementById('fpanel').hidden=true;
    document.getElementById('filt').classList.remove('on');
  }
  alertCache.clear();applyBoardPrefs();
}
function syncDropMode(){
  const global=worldOn();
  document.getElementById('dropViews').hidden=moveMode!=='drops';
  document.getElementById('worldDrops').setAttribute('aria-pressed',String(global));
  document.getElementById('customDrops').setAttribute('aria-pressed',String(!global));
  document.querySelector('.board-tools').classList.toggle('global-on',global);
  if(global)document.getElementById('fpanel').hidden=true;
}
function countDropLeagues(list){
  if(!worldOn())return;
  const n=new Set(list.map(e=>leagueKey(boardAlerts(e)[0]?.fixtureSnapshot||e))).size;
  document.getElementById('worldTotal').textContent=headState.error?slText('Μερική φόρτωση'):headState.waiting?'…':n+' '+(n===1?slText('διοργάνωση'):slText('διοργανώσεις'));
}
function listPage(list){
  if(!worldOn())return list;
  const signature=JSON.stringify([filter,searchText,sportFilter,F.minDrop]);
  if(signature!==lastDropQuery){lastDropQuery=signature;dropLimit=90;}
  return list.slice(0,dropLimit);
}
function connectDropPages(el){
  const button=el.querySelector('#showMoreDrops');
  if(button)button.onclick=()=>{dropLimit+=90;renderRows(false,true)};
}
function fetchDropHeads(){
  if(!worldOn()||!archiveSnapshotReady)return;
  const key=String(F.minDrop);
  if(headState.key===key&&(headState.waiting||Date.now()<headState.until))return;
  clearTimeout(headState.timer);
  const version=++headState.revision;
  Object.assign(headState,{key,waiting:true,error:false});
  headState.timer=setTimeout(async()=>{
    try{
      const {data,error}=await sb.rpc('world_drop_heads',{p_min_drop:Number(key)});
      if(headState.revision!==version)return;
      if(error||!Array.isArray(data?.rows)||!Array.isArray(data.revisions))throw Error();
      // Share original source IDs with the streaming window and the paged archive.
      unpackArchive({...data,events:data.revisions});
      refreshEventIndex();
      alertCache.clear();
      headState.until=Date.now()+5*60000;
    }catch{
      if(headState.revision!==version)return;
      headState.error=true;headState.until=Date.now()+60000;
    }
    headState.waiting=false;
    if(worldOn()){renderRows(false,true);renderDetail()}
  },300);
}
document.getElementById('worldDrops').onclick=()=>selectWorldMode(true);
document.getElementById('customDrops').onclick=()=>selectWorldMode(false);
