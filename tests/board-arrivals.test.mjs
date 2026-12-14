import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const script=readFileSync(new URL('../board-arrivals.js',import.meta.url),'utf8');
const now=Date.parse('2026-12-14T10:00:00Z');
const lead=(n,overrides={})=>({of:2.5,ot:1.8,ts:new Date(now+n*1000).toISOString(),...overrides});

function harness({sticky=true,english=true}={}){
  function node(){
    return {listeners:{},style:{},setAttribute(){},
      addEventListener(type,fn){this.listeners[type]=fn},
      append(child){this.child=child}};
  }
  const board={...node(),scrollTop:0,clientHeight:375,scrollHeight:0,getBoundingClientRect:()=>({top:75})};
  const tools={offsetHeight:95};
  board.querySelector=()=>tools;
  let nodes=[],slot,focus;
  const find=id=>nodes.find(x=>x.boardKey===id);
  const rows={before(el){slot=el},querySelectorAll:()=>nodes,
    querySelector:s=>{const row=find(Number(s.match(/"(\d+)"/)[1]));return row&&{parentElement:row}}};
  const ctx={document:{createElement:node,querySelector:()=>board,getElementById:()=>rows},
    getComputedStyle:()=>({position:sticky?'sticky':'static'}),
    Date:class extends Date{static now(){return now+ctx.time*1000}},
    time:0,slEnglish:english,filter:'pre',moveMode:'drops',snapshotFailures:0,
    worldOn:()=>true,largestDropsFirst:()=>ctx.largest,dropLimit:90};
  vm.runInNewContext(script,ctx);
  function draw(ids,changes={},key='scope'){
    const frame=ctx.boardArrivals.capture(key);
    frame.track(ids.map(id=>({id})));
    let y=tools.offsetHeight;
    for(const old of nodes)old.isConnected=false;
    nodes=ids.slice(0,ctx.dropLimit).map(id=>{
      const offset=y;
      y+=150;
      frame.observe(id,changes[id]??lead(-10));
      return {boardKey:id,isConnected:true,getBoundingClientRect:()=>({
        top:75+offset-board.scrollTop,bottom:75+offset+150-board.scrollTop}),
        querySelector:()=>({focus:()=>{focus=id}})};
    });
    board.scrollHeight=y;
    frame.restore();
    ctx.time++;
  }
  function scroll(y){
    board.scrollTop=y;board.listeners.scroll();
  }
  return {draw,ctx,board,button:slot.child,slot,scroll,tools,
    top:id=>find(id).getBoundingClientRect().top,focus:()=>focus};
}
const ids=[1,2,3,4,5,6,7,8];
test('Inserts preserve the reading position and only count fresh, distinct, eligible cards above it',()=>{
  const h=harness();
  h.draw(ids);h.scroll(322);
  const old=h.top(3);
  h.draw([9,...ids],{9:lead(1)});
  assert.equal(h.top(3),old);
  assert.equal(h.button.textContent,'↑ 1 new drop');
  assert.equal(h.button.hidden,false);
  assert.equal(h.slot.style.top,'95px');
  h.draw([9,...ids],{9:lead(1)});
  h.draw([9,...ids],{9:lead(2)});
  assert.equal(h.button.textContent,'↑ 1 new drop');
  h.draw([10,11,12,13,9,...ids],{9:lead(2),10:lead(3),11:lead(3,{lineChanged:true}),12:lead(3,{archived:true}),13:lead(-300),8:lead(3)});
  assert.equal(h.top(3),old);
  assert.equal(h.button.textContent,'↑ 2 new drops');
  h.button.listeners.click();
  assert.equal(h.button.hidden,true);
  assert.equal(h.focus(),10);
  assert.equal(h.top(10),170);
});
test('Loading, manual scrolling, filtering and empty results never leave phantom arrivals',()=>{
  const h=harness({english:false});
  h.draw(ids);
  h.draw([9,...ids],{9:lead(1)});
  assert.equal(h.button.hidden,true);
  h.scroll(470);
  h.draw([10,9,...ids],{9:lead(1),10:lead(2)});
  assert.equal(h.button.textContent,'↑ 1 νέα πτώση');
  h.scroll(0);
  assert.equal(h.button.hidden,true);
  h.scroll(300);
  h.draw([11,...ids],{11:lead(3)},'new sport');
  assert.equal(h.button.hidden,true);
  assert.equal(h.board.scrollTop,0);
  h.scroll(380);
  h.draw([12,11,...ids],{12:lead(4),11:lead(3)},'new sport');
  assert.equal(h.button.hidden,false);
  h.draw([],{},'new sport');
  assert.equal(h.button.hidden,true);
});
test('A mobile reader can return from a hidden match and jump directly below pinned cards',()=>{
  const h=harness({sticky:false});
  h.draw(ids);h.scroll(95+311);
  const old=h.top(3);
  h.board.listeners.click({target:{closest:q=>q==='.mcard'}});
  h.board.clientHeight=0;
  h.draw(ids);
  h.draw([1,9,...ids.slice(1)],{9:lead(2)});
  h.board.clientHeight=375;
  h.draw([1,9,...ids.slice(1)],{9:lead(2)});
  assert.equal(h.top(3),old);
  assert.equal(h.slot.style.top,'0px');
  assert.equal(h.button.textContent,'↑ 1 new drop');
  h.button.listeners.click();
  assert.equal(h.top(9),75);
  assert.equal(h.focus(),9);
});
test('When the anchor vanishes or moves to the top, retain its neighbour',()=>{
  const h=harness();
  h.draw(ids);h.scroll(310);
  const old=h.top(4);
  h.draw([9,1,2,4,5,6,7,8],{9:lead(1)});
  assert.equal(h.top(4),old);
  h.draw(ids,{},'new');h.scroll(310);
  h.draw([3,1,2,4,5,6,7,8],{3:lead(3)},'new');
  assert.equal(h.top(4),old);
  assert.equal(h.button.hidden,false);
});
test('A promotion during a hidden mobile detail view does not jump to the top on return',()=>{
  const h=harness({sticky:false});
  h.draw(ids);h.scroll(95+311);
  const old=h.top(4);
  h.board.listeners.click({target:{closest:q=>q==='.mcard'}});
  h.board.clientHeight=0;
  const changed=[3,1,2,4,5,6,7,8];
  h.draw(changed,{3:lead(1)});
  h.board.clientHeight=375;
  h.draw(changed,{3:lead(1)});
  assert.equal(h.top(4),old);
  assert.equal(h.button.textContent,'↑ 1 new drop');
  assert.equal(h.button.hidden,false);
});
test('A prepend at the pagination boundary does not evict the current match',()=>{
  const h=harness();
  const page=Array.from({length:120},(_,i)=>i+1);
  h.draw(page);h.scroll(87*150+20);
  const old=h.top(88);
  h.draw([121,122,123,...page],{121:lead(1),122:lead(1),123:lead(1)});
  assert.equal(h.top(88),old);
  assert.equal(h.ctx.dropLimit,180);
  assert.equal(h.button.textContent,'↑ 3 new drops');
});
