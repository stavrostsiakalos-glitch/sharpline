import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const source=read('market-catalogue.js')+'\n'+read('market-browser.js');
const stamp='2026-12-13T10:01:02Z';
const quote={id:1000,feed:'MoviOdds',provider_id:'303',scope:'soccer',event_id:null,sport:'futbol',
  home:'Home',away:'Away',league:'Cup',stage:'pre',book:'BET365_MOVI',period:'1H',market:'TOT',selection:'OVER',line:1.5,
  subject:'',variant:'["17","totals"]',opening:2.00,odds:2.00,seen_at:stamp,source_at:'2026-12-13T10:00:00Z'};

class Node {
  constructor(tag){this.tag=tag;this.children=[];this.value='';this.attrs={};this.dataset={};}
  set innerHTML(_){throw Error('Use text nodes for all quote fields');}
  append(...items){this.children.push(...items)}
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
function setup(rows=[quote],english=true,fixture={id:44,home:'Fixture',away:'Teams',sport:'futbol'}){
  const pad=new Node(),heading=new Node(),body=new Node(),calls=[];
  pad.dataset.event=String(fixture.id);pad.querySelector=()=>heading;
  const env={document:{body,createElement:t=>new Node(t),createDocumentFragment:()=>new Node(),
    getElementById:id=>{assert.equal(id,'dpad');return pad}},
    MutationObserver:class{observe(){}},Option:class extends Node{constructor(text,value){super('option');this.text=text;this.value=value}},
    F:Object.freeze({minDrop:20,dropBasis:'total',books:['PINNACLE']}),BOOKS:{},PERIOD:{},MKT:{},
    sportOptionLabel:String,slEnglish:english,slLocale:english?'en-GB':'el-GR',
    marketText:r=>[r.period,r.market,r.selection,r.line].join(' '),
    eventById:new Map([[fixture.id,fixture]]),sourcesFor:e=>[e,{id:45}],
    setTimeout,clearTimeout,AbortController,rows,options:[],
    sb:{rpc(name,args){
      const params=[],call={name,params,args:structuredClone(args)};calls.push(call);
      const query={abortSignal(signal){
        call.signal=signal;
        if(name==='market_drop_options')return env.optionsResponse||{data:env.options};
        return env.response||{data:env.rows.filter(row=>args.p_before==null||row.id<args.p_before).slice(0,51)};
      }};
      query.order=(...args)=>{params.push(['order',...structuredClone(args)]);return query};
      return query;
    }}};
  vm.runInNewContext(source,env);
  const open=async(entry=heading.find('mb-open'))=>{entry.onclick();await settle();return body.children.at(-1)};
  const click=async label=>{body.children.at(-1).find(label).onclick();await settle()};
  return {env,open,click,calls,heading};
}

test('Markets opens only inside the match and renders prices without interpreting feed markup',async()=>{
  const shell=read('index.html');
  assert.match(shell,/app\.js[\s\S]+market-browser\.js/);
  const {open,calls}=setup([{...quote,home:'<img onerror=alert()>'},
    {...quote,id:999,previous:2.5,odds:2.1,total_pct:5,step_pct:-16,changed_at:stamp}]);
  assert.equal(calls.length,0);
  const win=await open();
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'market_prices');
  assert.deepEqual(calls[0].params,[['order','id',{ascending:false}]]);
  assert.deepEqual(calls[0].args,{p_filters:{},p_events:[44,45],p_metric:null,p_min:20,p_before:null});
  assert.match(win.content(),/<img onerror=alert\(\)>.*MoviOdds.*12:01:02.*First price.*12:00:00/);
  assert.doesNotMatch(win.find('mb-pick').content(),/17|totals/);
  assert.match(win.find('Quote details').content(),/Quote details/);
  assert.ok(win.nodes().find(n=>n.tag==='details').content().includes(quote.variant));
  assert.match(win.content(),/Total\s+\+5\.00%.*Last move\s+-16\.00%/);
});

test('Localized aliases collapse to a single market and pick, and period and selection lists follow the market',async()=>{
  const {open,click,env,calls}=setup();
  const seen=[];
  env.marketCatalogue={
    key:(raw,sport)=>{assert.equal(sport,'futbol');return raw==='goals_total'?'TOT':raw},
    pick:(raw,market,sport)=>{
      assert.equal(sport,'futbol');
      return market==='goals_total'&&raw==='higher'?'OVER':raw;
    },
    label:key=>({TOT:'Goals',BTTS:'Both teams to score',GROUP_X:'An unverified market'})[key],
    periodLabel:key=>({FT:'Full match','1H':'First half','2H':'Second half'})[key],
    pickLabel:key=>({OVER:'Over',UNDER:'Under',YES:'Yes',NO:'No'})[key],
    unknown:market=>market==='GROUP_X',
    filters:(filters,sport)=>{
      seen.push([structuredClone(filters),sport]);
      const {market,selection,...native}=filters;
      if(market==='TOT')native.markets=['TOT','goals_total'];
      if(selection==='OVER')native.selections=['OVER','higher'];
      return native;
    }
  };
  env.options=[
    {sport:'futbol',market:'TOT',periods:['FT'],selections:['OVER','UNDER']},
    {sport:'futbol',market:'goals_total',periods:['1H','FT'],selections:['higher']},
    {sport:'futbol',market:'BTTS',periods:['2H'],selections:['YES','NO']},
    {sport:'futbol',market:'GROUP_X',periods:['2H'],selections:['unknown']}
  ];
  const win=await open();await click('Filters');
  const options=key=>win.find(key).children.slice(1).map(o=>o.text);
  const change=async(key,value)=>{const s=win.find(key);s.value=value;s.onchange();await settle()};
  assert.deepEqual(options('Market'),['Both teams to score','Goals','An unverified market']);
  await change('Market','TOT');
  assert.deepEqual(options('Selection'),['Over','Under']);
  assert.deepEqual(options('Period'),['First half','Full match']);
  await change('Selection','OVER');await change('Period','1H');await change('Line','1.5');
  assert.deepEqual(seen.at(-1),[{market:'TOT',selection:'OVER',period:'1H',line:1.5},'futbol']);
  assert.deepEqual(calls.at(-1).args.p_filters,{markets:['TOT','goals_total'],selections:['OVER','higher'],period:'1H',line:1.5});
  assert.deepEqual(calls.at(-1).args.p_events,[44,45]);
  await change('Market','BTTS');
  assert.deepEqual(options('Period'),['Second half']);
  assert.deepEqual(options('Selection'),['No','Yes']);
  assert.equal(win.find('Line').value,'');
  assert.equal(win.find('Selection').value,'');
  assert.equal(win.find('Period').value,'');
  await click('Clear');
  assert.equal(options('Selection').length,5);
  assert.equal(calls.filter(c=>c.name==='market_drop_options').length,1);
});

test('Nonfootball markets keep the full native identity without football shortcuts or technical group IDs',async()=>{
  const wideFixture={feed:'MoviOdds',scope:'tennis',provider_id:'303'};
  const fixture={id:2**52+71,home:'Home',away:'Away',sport:'tennis',wideOnly:true,wideFixture};
  const variant='["50404","winner",["segment","Tie-break"]]';
  const {open,click,env,calls}=setup([{...quote,variant,subject:'Player A',market:'native_unknown',sport:'tennis'}],true,fixture);
  env.marketCatalogue={
    key:()=> 'winner',pick:()=> 'HOME',pickLabel:()=> 'Player 1',label:()=> 'Match winner',
    filters:input=>({...input,feed:'wrong',provider_id:'wrong',scope:'wrong'})
  };
  env.options=[{sport:'tennis',market:'winner',periods:['set1'],selections:['A']}];
  const win=await open();
  assert.equal(win.find('Half Time Winner'),undefined);
  assert.equal(win.find('1H Over 1.5'),undefined);
  assert.match(win.find('mb-pick').content(),/Player A.*Tie-break/);
  assert.doesNotMatch(win.find('mb-pick').content(),/50404|winner/);
  const native=win.nodes().find(n=>n.tag==='details').content();
  assert.ok(native.includes(variant)&&native.includes('native_unknown'));
  await click('Filters');
  const market=win.find('Market');market.value='winner';market.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_filters,{market:'winner',...wideFixture});
  assert.equal(calls.at(-1).args.p_events,null);
});

test('The fixed-line provider code is preserved in raw details only',async()=>{
  const {open}=setup([{...quote,feed:'5Dollar',variant:'fixed'}]);
  const win=await open();
  assert.doesNotMatch(win.find('mb-pick').content(),/fixed/);
  assert.match(win.nodes().find(n=>n.tag==='details').content(),/fixed/);
});

test('Real catalogue folds equivalent match markets and sends score context without crossing home and away totals',async()=>{
  const identity={feed:'1xBet',scope:'football',provider_id:'M-45'};
  const fixture={id:2**52+24,home:'A',away:'B',sport:'futbol',wideOnly:true,wideFixture:identity};
  const {env,open,click,calls}=setup([quote],true,fixture);
  env.options=[
    ['G15',['T11','T12'],'FT'],['G62',['T13','T14'],'1H'],
    ['G99',['T3827','T3828'],'FT'],['15|2-1',['OVER','Under'],'2-1'],
    ['G2854',['T3829','T3830'],'FT'],['12|0-0',['HOME','AWAY'],'0-0'],
    ['G19',['T180','T181'],'FT'],['BTTS',['yes','NO'],'1H']
  ].map(([market,selections,p])=>({sport:'futbol',market,selections,periods:[p]}));
  const win=await open();await click('Filters');
  const change=async(name,value)=>{
    const control=win.find(name);
    if(name!=='Line')assert.ok(control.children.some(o=>o.value===value),name+' option '+value);
    control.value=value;control.onchange();await settle();
  };
  const labels=name=>win.find(name).children.slice(1).map(o=>o.text);
  assert.deepEqual(labels('Market').sort(),['Asian goal line','Asian handicap','Away team goals','Both teams to score','Home team goals']);
  await change('Market','BTTS');
  assert.deepEqual(labels('Selection'),['No','Yes']);
  await change('Selection','YES');
  const btts=calls.at(-1).args.p_filters;
  assert.ok(['BTTS','both_teams_to_score','G19'].every(key=>btts.markets.includes(key)));
  assert.ok(['YES','Yes','yes','T180'].every(key=>btts.selections.includes(key)));
  assert.ok(!btts.selections.includes('T181'));
  for(const [market,group,side,otherGroup,otherSide,p] of [
    ['HOME_GOALS','G15','T11','G62','T13','Match'],['AWAY_GOALS','G62','T13','G15','T11','1st half']
  ]){
    await change('Market',market);
    assert.deepEqual(labels('Selection'),['Over','Under']);
    assert.deepEqual(labels('Period'),[p]);
    await change('Selection','OVER');
    const f=calls.at(-1).args.p_filters;
    assert.ok(f.markets.includes(group)&&!f.markets.includes(otherGroup));
    assert.ok(f.selections.includes(side)&&!f.selections.includes(otherSide));
    assert.equal(f.score_group,undefined);
  }
  await change('Market','ASIAN_GOALS');
  assert.deepEqual(labels('Period'),['Match','Opening score 2-1']);
  await change('Selection','OVER');await change('Period','2-1');await change('Line','1.5');
  const goals=calls.at(-1).args.p_filters;
  assert.equal(goals.score_group,'15');
  assert.equal(goals.period,'2-1');assert.equal(goals.line,1.5);
  assert.ok(goals.markets.includes('G99')&&!goals.markets.includes('G15'));
  assert.ok(goals.selections.includes('T3827')&&!goals.selections.includes('T11'));
  await change('Market','HDP');await change('Selection','HOME');await change('Line','0');
  const handicap=calls.at(-1).args.p_filters;
  assert.equal(handicap.score_group,'12');
  assert.equal(handicap.line,0);
  assert.ok(handicap.markets.includes('G2854')&&handicap.selections.includes('T3829'));
  for(const {args} of calls){
    assert.equal(args.p_events,null);
    for(const [key,value] of Object.entries(identity))assert.equal(args.p_filters[key],value);
  }
});

test('Single-book drops pass threshold, basis and quick presets directly to SQL and reset cleanly',async()=>{
  const {open,calls,click}=setup();
  const win=await open();
  await click('Drops');
  assert.deepEqual(calls.at(-1).args,{p_filters:{},p_events:[44,45],p_metric:'total',p_min:20,p_before:null});
  win.find('Drop basis').value='signal';
  win.find('Minimum drop %').value='15.5';
  await click('1H Over 1.5');
  assert.deepEqual(calls.at(-1).args,{p_filters:{quick:'OVER15'},p_events:[44,45],p_metric:'step',p_min:15.5,p_before:null});
  await click('Half Time Winner');
  assert.deepEqual(calls.at(-1).args.p_filters,{quick:'1X2'});
  await click('All markets');await click('All prices');
  assert.deepEqual(calls.at(-1).args,{...calls[0].args,p_min:15.5});
});

test('Provider-only fixture keeps its exact identity across filters, pagination, clear and refresh',async()=>{
  const wideFixture={feed:'MoviOdds',scope:'soccer',provider_id:'303'};
  const fixture={id:2**52+17,home:'Home',away:'Away',wideOnly:true,wideFixture};
  const {open,calls,click}=setup(Array.from({length:51},(_,i)=>({...quote,id:1000-i})),true,fixture);
  const win=await open();
  assert.equal(win.find('Feed').hidden,true);
  await click('Next ›');
  assert.equal(calls.at(-1).args.p_before,951);
  await click('1H Over 1.5');
  assert.deepEqual(calls.at(-1).args.p_filters,{...wideFixture,quick:'OVER15'});
  await click('Filters');
  assert.equal(calls.at(-1).name,'market_drop_options');
  assert.deepEqual(calls.at(-1).args,{p_filters:wideFixture,p_events:null});
  await click('Clear');
  await click('Refresh');
  assert.deepEqual(calls.at(-1).args.p_filters,wideFixture);
  for(const {args} of calls.filter(call=>call.name==='market_prices')){
    assert.equal(args.p_events,null);
    for(const [key,value] of Object.entries(wideFixture))assert.equal(args.p_filters[key],value);
  }
});

test('An incomplete provider-only fixture cannot trigger a global price query',async()=>{
  for(const wideFixture of [undefined,{feed:'MoviOdds',scope:'soccer',provider_id:''}]){
    const {open,calls,click}=setup([quote],true,{id:2**52+1,home:'A',away:'B',wideOnly:true,wideFixture});
    const win=await open();
    await click('Filters');
    assert.equal(calls.length,0);
    assert.match(win.content(),/Prices unavailable/);
  }
});

test('Opening filters fetches grouped choices once, scoped to the verified event IDs',async()=>{
  const {open,heading,click,env,calls}=setup([quote],false);
  env.options=[
    {sport:'new_sport',market:'TOT',books:Array.from({length:2700},(_,i)=>'NEW_'+i),
      selections:['OVER','UNDER'],periods:['1H','2H'],feeds:['MoviOdds']},
    {sport:'new_sport',market:'HDP',books:['NEW_1'],selections:['HOME','AWAY'],
      periods:['1H','FT'],feeds:['MoviOdds','PropLine']}
  ];
  const win=await open(heading.find('Αγορές'));
  assert.deepEqual(calls[0].args.p_events,[44,45]);
  assert.match(win.content(),/Fixture — Teams.*Πρώτη τιμή/);
  assert.equal(calls.length,1);
  await click('Φίλτρα');
  assert.equal(calls[1].name,'market_drop_options');
  assert.deepEqual(calls[1].args,{p_filters:{},p_events:[44,45]});
  assert.deepEqual(calls[1].params,[]);
  assert.ok(calls[1].signal instanceof AbortSignal);
  await click('Φίλτρα');await click('Φίλτρα');
  assert.equal(calls.length,2);
  const sport=win.find('Άθλημα');
  assert.equal(sport.children.at(-1).value,'new_sport');
  assert.equal(sport.children.length,2);
  assert.equal(win.find('Εταιρεία').children.length,2701);
  assert.equal(win.find('Αγορά').children.length,3);
  assert.equal(win.find('Σημείο').children.length,5);
  assert.equal(win.find('Περίοδος').children.length,4);
  assert.equal(win.find('Πηγή').children.length,3);
  sport.value='new_sport';sport.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_events,[44,45]);
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport'});
  const line=win.find('Γραμμή');
  line.value='0';line.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport',line:0});
  line.value='-2.25';line.onchange();await settle();
  assert.deepEqual(calls.at(-1).args.p_filters,{sport:'new_sport',line:-2.25});
});

test('A failed option request retries on demand without rereading match prices',async()=>{
  const {open,click,env,calls}=setup();
  const win=await open();
  env.optionsResponse={error:{message:'untrusted error'}};
  await click('Filters');
  assert.match(win.content(),/Could not load filters/);
  env.optionsResponse={data:[{sport:'futbol',market:'TOT',periods:['1H']}]};
  await click('Filters');await click('Filters');
  assert.equal(win.find('Period').children.at(-1).value,'1H');
  assert.deepEqual(calls.map(c=>c.name),['market_prices','market_drop_options','market_drop_options']);
  assert.deepEqual(calls[2].args,calls[1].args);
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
  env.response={data:[{...quote,home:'New quote'}]};await click('Half Time Winner');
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
