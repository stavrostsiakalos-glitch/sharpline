import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const source=read('market-browser.js');
const stamp='2026-12-13T10:01:02Z';
const quote={id:1000,feed:'MoviOdds',provider_id:'303',scope:'soccer',event_id:null,sport:'futbol',
  home:'Home',away:'Away',league:'Cup',stage:'pre',book:'BET365_MOVI',period:'1H',market:'TOT',selection:'OVER',line:1.5,
  subject:'',variant:'["17","totals"]',opening:2.00,odds:2.00,seen_at:stamp,source_at:'2026-12-13T10:00:00Z'};

class Node {
  constructor(tag){this.tag=tag;this.children=[];this.value='';this.attrs={};this.dataset={};}
  set innerHTML(_){throw Error('Use text nodes for all quote fields');}
  append(...items){this.children.push(...items)}
  after(node){this.sibling=node}
  add(node){this.append(node)}
  setAttribute(name,value){this.attrs[name]=value}
  showModal(){this.open=true}
  reportValidity(){return true}
  close(){this.open=false;this.onclose()}
  remove(){this.removed=true}
  replaceChildren(...items){this.children=items;}
  content(){return [this.textContent,...this.children.map(n=>typeof n==='string'?n:n.content())].filter(Boolean).join(' ')}
  nodes(){return [this,...this.children.flatMap(n=>typeof n==='string'?[]:n.nodes())]}
  find(key){return this.nodes().find(n=>n.textContent===key||n.className===key||n.attrs['aria-label']===key)}
  querySelector(){return null}
}
function setup(rows=[quote],english=true){
  const world=new Node(),pad=new Node(),heading=new Node(),body=new Node(),calls=[];
  pad.dataset.event='44';pad.querySelector=()=>heading;
  const env={document:{body,createElement:t=>new Node(t),createDocumentFragment:()=>new Node(),
    getElementById:id=>({viewWorld:world,dpad:pad})[id]},
    MutationObserver:class{observe(){}},Option:class extends Node{constructor(text,value){super('option');this.text=text;this.value=value}},
    F:Object.freeze({minDrop:20,dropBasis:'total',books:['PINNACLE']}),BOOKS:{},PERIOD:{},MKT:{},
    sportOptionLabel:String,slEnglish:english,slLocale:english?'en-GB':'el-GR',
    marketText:r=>[r.period,r.market,r.selection,r.line].join(' '),
    eventById:new Map([[44,{id:44,home:'Fixture',away:'Teams'}]]),sourcesFor:e=>[e,{id:45}],
    setTimeout,clearTimeout,AbortController,rows,options:[],
    sb:{rpc(name,args){
      const params=[],call={name,params,args:structuredClone(args)};calls.push(call);
      const query={abortSignal(signal){
        call.signal=signal;
        if(name==='market_options'){
          const [_,a,b]=params.find(([k])=>k==='range');
          return {data:env.options.slice(a,b+1)};
        }
        return env.response||{data:env.rows.filter(row=>args.p_before==null||row.id<args.p_before).slice(0,51)};
      }};
      for(const op of ['range','order']){
        query[op]=(...args)=>{params.push([op,...structuredClone(args)]);return query};
      }
      return query;
    }}};
  vm.runInNewContext(source,env);
  const open=async(entry=world.sibling)=>{entry.onclick();await settle();return body.children.at(-1)};
  const click=async label=>{body.children.at(-1).find(label).onclick();await settle()};
  return {env,open,click,calls,heading};
}

test('Browser runs after the board, remains idle and renders standalone prices without interpreting feed markup',async()=>{
  const shell=read('index.html');
  assert.match(shell,/app\.js[\s\S]+market-browser\.js/);
  const {open,calls}=setup([{...quote,home:'<img onerror=alert()>'},
    {...quote,id:999,previous:2.5,odds:2.1,total_pct:5,step_pct:-16,changed_at:stamp}]);
  assert.equal(calls.length,0);
  const win=await open();
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'market_prices');
  assert.deepEqual(calls[0].params,[['order','id',{ascending:false}]]);
  assert.deepEqual(calls[0].args,{p_filters:{},p_events:null,p_metric:null,p_min:20,p_before:null});
  assert.match(win.content(),/<img onerror=alert\(\)>.*Group 17.*MoviOdds.*12:01:02.*First price.*12:00:00/);
  assert.match(win.content(),/Total\s+\+5\.00%.*Last move\s+-16\.00%/);
});

test('Single-book drops pass threshold, basis and quick presets directly to SQL and reset cleanly',async()=>{
  const {open,calls,click}=setup();
  const win=await open();
  await click('Drops');
  assert.deepEqual(calls.at(-1).args,{p_filters:{},p_events:null,p_metric:'total',p_min:20,p_before:null});
  win.find('Drop basis').value='signal';
  win.find('Minimum drop %').value='15.5';
  await click('1H Over 1.5');
  assert.deepEqual(calls.at(-1).args,{p_filters:{quick:'OVER15'},p_events:null,p_metric:'step',p_min:15.5,p_before:null});
  await click('1H 1X2');
  assert.deepEqual(calls.at(-1).args.p_filters,{quick:'1X2'});
  await click('All markets');await click('All prices');
  assert.deepEqual(calls.at(-1).args,{...calls[0].args,p_min:15.5});
});

test('Match entry scopes to verified source event IDs. Expanding filters pages through new sports and books',async()=>{
  const {open,heading,click,env,calls}=setup([quote],false);
  env.options=[...Array.from({length:500},(_,i)=>({kind:'book',value:'NEW_'+i})),{kind:'sport',value:'new_sport'}];
  const win=await open(heading.find('Αγορές'));
  assert.deepEqual(calls[0].args.p_events,[44,45]);
  assert.match(win.content(),/Fixture — Teams.*Πρώτη τιμή/);
  assert.equal(calls.length,1);
  await click('Φίλτρα');
  assert.deepEqual(calls.slice(1).map(c=>c.params.at(-1)),[['range',0,499],['range',500,999]]);
  const sport=win.find('Άθλημα');
  assert.equal(sport.children.at(-1).value,'new_sport');
  assert.equal(win.find('Εταιρεία').children.length,501);
  sport.value='new_sport';sport.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_events,[44,45]);
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport'});
  const line=win.find('Γραμμή');
  line.value='0';line.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport',line:0});
  line.value='-2.25';line.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport',line:-2.25});
});

test('Next/previous use a lookahead and an exclusive cursor, stale responses cannot overwrite current data',async()=>{
  const {open,env,click,calls}=setup(Array.from({length:51},(_,i)=>({...quote,id:1000-i})));
  const win=await open();
  assert.equal(win.nodes().filter(n=>n.tag==='article').length,50);
  env.rows.unshift({...quote,id:1001});await click('Next ›');
  assert.equal(calls.at(-1).args.p_before,951);
  assert.equal(win.nodes().filter(n=>n.tag==='article').length,1);
  assert.equal(win.find('Next ›').disabled,true);
  await click('‹ Previous');
  assert.deepEqual(calls.at(-1).args,calls[0].args);
  let resolve;
  env.response=new Promise(r=>resolve=r);
  await click('Refresh');
  const pending=calls.at(-1);
  env.response={data:[{...quote,home:'New quote'}]};await click('1H 1X2');
  resolve({data:[{...quote,home:'Old quote'}]});await settle();
  assert.equal(pending.signal.aborted,true);
  assert.match(win.content(),/New quote/);
  assert.doesNotMatch(win.content(),/Old quote/);
  env.response={error:{message:'untrusted error'}};
  await click('Refresh');
  assert.match(win.content(),/Prices unavailable/);
  assert.doesNotMatch(win.content(),/New quote|untrusted error/);
  win.close();assert.equal(win.removed,true);
});
