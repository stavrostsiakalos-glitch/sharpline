import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../board-fallback.js',import.meta.url),'utf8');
const now=Date.parse('2026-12-13T07:21:05Z');
const lead={book:'CROWN',ts:'2026-12-13T07:18:15Z',stage:'pre',of:2.55,ot:2.06,secret:'never persist',market:'1X2 · Away'};
const game={home:'Tudelano',away:'UE Olot',league:'Segunda',start_ts:'2026-12-13T11:00:00Z',lead,token:'never persist'};

function setup(storage=new Map(),locale='en-GB'){
  const element=tag=>({
    tag,children:[],textContent:'',hidden:true,append(...nodes){this.children.push(...nodes)},
    replaceChildren(){this.children=[]},setAttribute(name,value){this[name]=value},
    set innerHTML(value){throw Error('Never use feed fields as markup')},
    get text(){return [this.textContent,...this.children.map(n=>n.text)].join(' ')}
  });
  const panel=element('div');
  const state={now,writes:0,storage,panel,retries:0};
  const context={
    slText:key=>key,slLocale:locale,archiveStamp:t=>new Date(t).toISOString(),
    bookName:b=>b,marketText:s=>s.market,displayFixture:e=>e,boardAlerts:e=>e.lead?[e.lead]:[],
    Date:class extends Date{static now(){return state.now}},
    document:{createElement:element},
    localStorage:{getItem:key=>storage.get(key),setItem(key,value){state.writes++;storage.set(key,value)}},
    setTimeout(fn,delay){state.timer={fn,delay};return 1},
    clearTimeout(){state.timer=null}
  };
  const api=vm.runInNewContext(source+'\nboardFallback',context);
  state.show=(scope='pre')=>api.show(panel,scope,()=>state.retries++);
  state.clear=()=>api.clear(panel);
  state.save=(list=[game],stamp=state.now,scope='pre')=>api.remember(list,stamp,scope);
  return state;
}

test('A reload can show a read-only copy of up to 30 matches, never raw event data',()=>{
  const first=setup();
  first.save(Array.from({length:36},(_,i)=>({...game,away:'Team '+i})));
  const [raw]=first.storage.values();
  assert.ok(raw.length<=32768);
  assert.doesNotMatch(raw,/token|secret|never persist/);
  const c=setup(first.storage);
  c.show();
  assert.equal(c.panel.hidden,false);
  const [notice,list]=c.panel.children;
  assert.equal(notice.children[0].role,'status');
  assert.match(notice.text,/2026-12-13T07:21:05/);
  assert.match(notice.text,/παλιές/);
  assert.equal(list.children.length,30);
  assert.match(list.text,/Tudelano — Team 29/);
  assert.match(list.text,/1X2 · Away/);
  assert.match(list.text,/CROWN · 2.55 → 2.06/);
  assert.match(list.text,/07:18:15/);
  assert.ok(list.children.every(row=>!row.onclick));
  const retry=notice.children[1];
  assert.equal(retry.type,'button');
  c.show();
  assert.equal(c.panel.children[0],notice);
  retry.onclick();
  assert.equal(c.retries,1);
  c.clear();c.clear();
  assert.equal(c.panel.hidden,true);
  assert.equal(c.panel.children.length,0);
  assert.equal(c.timer,null);
});

test('Scope, locale, version, clock, and storage faults all fall back to a safe retry',()=>{
  const source=setup();source.save();
  const [[key,raw]]=source.storage, data=JSON.parse(raw);
  for(const sample of [null,'{','x'.repeat(32769),...[{version:0},{stamp:now+1},{stamp:now-3600000},
      {scope:'live'},{locale:'el-GR'},{rows:[]},{rows:[{teams:3}]},{rows:Array(31).fill(data.rows[0])}]
    .map(patch=>JSON.stringify({...data,...patch}))]){
    const c=setup(new Map([[key,sample]]));c.show();
    assert.equal(c.panel.children.length,1);
    assert.doesNotMatch(c.panel.text,/Tudelano/);
    c.panel.children[0].children[1].onclick();
    assert.equal(c.retries,1);
  }
  const denied=setup({get(){throw Error('permission')},set(){throw Error('quota')}});
  denied.save();denied.show();
  assert.match(denied.panel.text,/Νέα προσπάθεια/);
  assert.equal(denied.timer,undefined);
});

test('A still-visible copy expires at its original timestamp, even with no new requests',()=>{
  const c=setup();c.save([game],now-3590000);c.show();
  assert.equal(c.timer.delay,10000);
  assert.match(c.panel.text,/Tudelano/);
  c.now+=10000;c.timer.fn();
  assert.doesNotMatch(c.panel.text,/Tudelano/);
  assert.equal(c.panel.hidden,false);
  assert.equal(c.timer,null);
});

test('Invalid and non-price rows are not presented as odds. Storage writes are bounded',()=>{
  const c=setup();
  c.save([game],now+1000);c.save([game],0);
  assert.equal(c.writes,0);
  const rows=[{lineChanged:true},{incident:true},{type:'reversal'},{ot:2.65},{of:Infinity},{ts:'invalid'}]
    .map(change=>({...game,lead:{...lead,...change}}));
  c.save([...rows,{...game,lead:null}]);
  for(let i=0;i<7;i++){c.now+=2000;c.save()}
  assert.equal(c.writes,1);
  c.show();
  assert.equal(c.panel.children[1].children.length,7);
  assert.doesNotMatch(c.panel.text,/CROWN|→/);
  c.save([{...game,away:'<img onerror=alert()>'}],c.now,'live');
  assert.equal(c.writes,2);
  c.show('pre');assert.doesNotMatch(c.panel.text,/Tudelano/);
  c.show('live');assert.match(c.panel.text,/Tudelano/);
  assert.doesNotMatch(c.panel.text,/<img/);
  assert.ok(!c.panel.children[1].children[0].children.some(node=>node.tag==='img'));
});
