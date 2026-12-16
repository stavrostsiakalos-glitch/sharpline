// The board continues to update in its selected order. Preserve the reader's
// position by fixture identity instead of freezing snapshots of old prices.
(() => {
  'use strict';
  function arrivals(board,rows,tools){
    const slot=document.createElement('div'),button=document.createElement('button');
    slot.className='board-arrivals';
    slot.setAttribute('aria-live','polite');
    slot.setAttribute('aria-atomic','true');
    button.type='button';
    button.hidden=true;
    button.setAttribute('aria-controls','rows');
    slot.append(button);
    rows.before(slot);

    // A card can receive several updates before the reader returns to it.
    // Count it once, using the latest qualifying observation, not the clock,
    // refreshed markup, current live score or a change in sort position.
    const pending=new Map(),latest=new Map();
    let scope,started,away=false,saved=[],pin=null;
    const toolsHeight=()=>tools&&getComputedStyle(tools).position==='sticky'?tools.offsetHeight:0;
    // On small screens the document scrolls, while the desktop list has its own rail.
    const documentFlow=()=>getComputedStyle(board).overflowY==='visible';
    const offset=()=>documentFlow()?Math.max(0,-board.getBoundingClientRect().top):board.scrollTop;
    const edge=()=>documentFlow()?Math.max(0,board.getBoundingClientRect().top):board.getBoundingClientRect().top+toolsHeight();
    const shift=dy=>{if(documentFlow())window.scrollBy(0,dy);else board.scrollTop+=dy};
    const resetOffset=()=>{if(documentFlow()){if(offset())window.scrollBy(0,-offset())}else board.scrollTop=0};
    const find=id=>rows.querySelector('.mcard[data-id="'+id+'"]')?.parentElement;
    function anchors(){
      if(offset()<6)return [];
      const cards=rows.querySelectorAll('.match-row');
      if(!cards.length)return [];
      const top=edge();
      // On mobile the controls scroll out of view. Do not pull the reader
      // past them if they are still looking at the filters above the list.
      if(cards[0].getBoundingClientRect().top>top+24)return [];
      let lo=0,hi=cards.length;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(cards[mid].getBoundingClientRect().bottom<=top)lo=mid+1;
        else hi=mid;
      }
      return [cards[lo],cards[lo+1],cards[lo-1]].filter(Boolean).map(node=>({
        id:node.boardKey,delta:node.getBoundingClientRect().top-top
      }));
    }
    function show(){
      if(!board.clientHeight)return;
      if(offset()<6)pending.clear();
      const inset=toolsHeight(),top=edge();
      for(const [id,node] of pending){
        if(!node||node.getBoundingClientRect().top>=top-3)pending.delete(id);
      }
      const n=pending.size;
      if(!n){
        if(!button.hidden)button.hidden=true;
        return;
      }
      if(button.hidden)button.hidden=false;
      slot.style.top=inset+'px';
      const label='↑ '+n+' '+(slEnglish?(n===1?'new drop':'new drops'):(n===1?'νέα πτώση':'νέες πτώσεις'));
      if(button.textContent!==label)button.textContent=label;
    }
    button.addEventListener('click',()=>{
      // The first unseen card may follow a group of pinned matches.
      const first=[...pending.values()].find(node=>node&&node.isConnected);
      pending.clear();
      if(first){
        shift(first.getBoundingClientRect().top-edge());
        first.querySelector('.mcard')?.focus({preventScroll:true});
      }else resetOffset();
      show();
    });
    globalThis.addEventListener?.('scroll',()=>{if(pending.size&&documentFlow())show()},{passive:true});
    board.addEventListener('scroll',()=>{if(pending.size)show()},{passive:true});
    board.addEventListener('click',e=>{
      // Save before opening the match hides the mobile board (display:none).
      if(e.target.closest('.mcard'))saved=anchors();
      const toggled=e.target.closest('.match-pin');
      if(toggled)pin=Number(toggled.dataset.pinId);
    },true);

    function capture(key){
      const reset=key!==scope;
      if(reset){
        scope=key;started=Date.now();
        pending.clear();latest.clear();saved=[];button.hidden=true;
      }
      const hidden=!board.clientHeight;
      const refs=reset?[]:hidden||away?saved:anchors();
      const reading=refs.length>0;
      const fresh=new Set(),observed=new Set();
      const canNotify=moveMode==='drops'&&filter!=='history'&&!snapshotFailures;
      if(!reading||!canNotify)pending.clear();
      if(!hidden&&reset)resetOffset();
      away=hidden;

      function track(list){
        // A prepend at the old 90-row boundary must not expel the card in
        // view. Expand only when close to that boundary and never fetch data.
        if(!reading||!worldOn()||list.length<=dropLimit)return;
        const index=list.findIndex(e=>e.id===refs[0].id);
        if(index<0)return;
        if(largestDropsFirst()){
          // Largest-first ordering is resolved by listPage after this hook.
          // Reserve space near the end without running that expensive sort twice.
          const height=documentFlow()?window.innerHeight:board.clientHeight;
          if(board.scrollHeight-offset()<2*height)
            dropLimit+=90;
        }else if(index>=dropLimit-1)dropLimit+=90*Math.ceil((index+2-dropLimit)/90);
      }
      function observe(id,lead){
        if(!canNotify||!lead||lead.archived||lead.incident||lead.lineChanged||lead.type==='reversal'||
          !(Number(lead.of)>Number(lead.ot)&&Number(lead.ot)>1))return;
        const stamp=Date.parse(lead.collectedAt||lead.ts);
        if(!Number.isFinite(stamp))return;
        observed.add(id);
        const previous=latest.get(id);
        if(previous==null||stamp>previous){
          latest.set(id,stamp);
          if(reading&&stamp>=started&&stamp<=Date.now()+5000)fresh.add(id);
        }else if(previous>stamp)pending.delete(id);
      }
      function restore(){
        for(const id of pending.keys())if(!observed.has(id))pending.delete(id);
        for(const id of fresh)pending.set(id,null);
        // Keep notifications in current board order and re-bind replaced DOM rows.
        if(pending.size){
          const order=new Map();
          for(const node of rows.querySelectorAll('.match-row'))if(pending.has(node.boardKey))order.set(node.boardKey,node);
          pending.clear();
          for(const [id,node] of order)pending.set(id,node);
        }
        if(board.clientHeight){
          if(reset)resetOffset();
          else if(reading){
            // A pinned or promoted anchor may itself have jumped to the front.
            // In that case retain a neighbouring match at the same offset.
            const stable=refs.filter(r=>r.id!==pin&&!pending.has(r.id));
            for(const ref of [...stable,...refs]){
              const node=find(ref.id);
              if(!node)continue;
              shift(node.getBoundingClientRect().top-edge()-ref.delta);
              break;
            }
          }
          saved=[];away=false;
          show();
        }
        pin=null;
      }
      return {track,observe,restore};
    }
    return {capture};
  }
  const board=document.querySelector('.board'),rows=document.getElementById('rows');
  if(board&&rows)globalThis.boardArrivals=arrivals(board,rows,board.querySelector('.board-tools'));
})();
