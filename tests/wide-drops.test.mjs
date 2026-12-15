import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const script=readFileSync(new URL('../wide-drops.js',import.meta.url),'utf8');
const catalogue=readFileSync(new URL('../market-catalogue.js',import.meta.url),'utf8');
const now=Date.now(),stamp=seconds=>new Date(now+seconds*1000).toISOString();
const event={id:44,sport:'futbol',home:'América',away:'Juventud',league:'Cup',
  start_ts:stamp(1800),status:'pre',updated_at:stamp(-4)};
function quote(id,extra={}){
  const q={id,feed:'MoviOdds',scope:'soccer',provider_id:'303',event_id:event.id,
    sport:event.sport,home:event.home,away:event.away,league:event.league,starts_at:event.start_ts,
    book:'BET365_MOVI',stage:'pre',period:'1H',market:'TOT',selection:'OVER',line:1.5,
    subject:'',variant:'',opening:2,previous:2,odds:1.6,changed_at:stamp(-28),
    source_at:stamp(-28),seen_at:stamp(-4),primary_quote:false,...extra};
  q.total_pct=q.previous==null?null:100*(q.odds-q.opening)/q.opening;
  q.step_pct=q.previous==null?null:100*(q.odds-q.previous)/q.previous;
  return q;
}

// Keep the input a little broader than an ordinary server response. A stale
// page, replay or incomplete quote must still be safe to inspect on the client.
async function setup(rows,{basis='total',fixture=event,criteria={},sport='',minimum=20,failAfter,options=[],realCatalogue=false}={}){
  const calls=[],warnings=[],clock={now};
  const eventById=new Map([[fixture.id,fixture]]);
  const env={document:{hidden:false},eventById,alertCache:new Map(),renderRows(){},renderDetail(){},
    Date:class extends Date{static now(){return clock.now}},
    dropMarketFilter:{criteria:()=>({market:'',period:'',selection:'',line:null,quick:'',...criteria}),
      matches:()=>true,sync(){}},
    F:{minDrop:minimum,dropBasis:basis},filter:fixture.status,moveMode:'drops',sportFilter:sport,
    fixturePhase:{phase:e=>e.status},sourcesFor:e=>[e],passMarket:()=>true,worldOn:()=>true,
    console:{...console,warn:(...args)=>warnings.push(args)},setTimeout,clearTimeout,AbortController,
    sb:{rpc(name,args){
      const call={name,args:structuredClone(args),orders:[]};calls.push(call);
      if(name==='market_drop_options')return Promise.resolve({data:structuredClone(options)});
      return {
        order(...fields){call.orders.push(structuredClone(fields));return this},
        range(){return this},
        async abortSignal(signal){
          call.signal=signal;
          if(name!=='market_prices')throw Error('Unexpected RPC '+name);
          if(env.response)return env.response;
          if(failAfter!=null&&args.p_before===failAfter)return {error:{message:'unavailable'}};
          const batch=rows.filter(q=>args.p_before==null||q.id<args.p_before)
            .sort((a,b)=>b.id-a.id).slice(0,500);
          return {data:structuredClone(batch)};
        }
      };
    }}};
  env.sportAllowed=s=>!env.sportFilter||env.sportFilter===s;
  if(realCatalogue)vm.runInNewContext(catalogue,env);
  vm.runInNewContext(script,env);
  const api=env.wideDropRows;
  await api.refresh(true);
  api.index(eventById);
  return {api,eventById,env,clock,warnings,requests:calls,calls:calls.filter(c=>c.name==='market_prices'),
    alerts:(e=fixture,legacy=[])=>Array.from(api.forEvent(e,legacy))};
}

test('A baseline, rebound and below-threshold total never become cumulative drops',async()=>{
  const rows=[
    quote(10,{odds:2,previous:null,changed_at:null,line:0.5}),
    quote(11,{previous:1.4,odds:1.5,line:1.25}), // back up, still 25% below opening
    quote(12,{opening:1.8,previous:2.5,line:1.75}), // large last step, small total
    quote(13,{previous:1.65}), // total exactly 20%, latest decrease only 3%
    quote(14,{previous:2.4,odds:1.6002,line:2.5}) // 19.99% must not round up
  ];
  const totals=await setup(rows);
  assert.deepEqual(totals.alerts().map(a=>a.line),[1.5]);
  const [a]=totals.alerts();
  assert.equal(a.wide,true);
  assert.equal(a.book,'BET365_MOVI');
  assert.equal(a.of,1.65);
  assert.equal(a.ot,1.6);
  assert.equal(Date.parse(a.ts),Date.parse(stamp(-28)),'unchanged confirmations must not reorder a drop');
  const step=await setup(rows,{basis:'signal'});
  assert.deepEqual(step.alerts().map(a=>a.line).sort(),[1.75,2.5]);
  assert.equal(step.calls[0].args.p_metric,'step');
});

test('The board fetches one sport snapshot for all options, preserving the basis, threshold and stage',async()=>{
  const {calls}=await setup([quote(50)],{sport:'futbol',minimum:18.75,
    criteria:{quick:'OVER15',market:'TOT',period:'1H',selection:'OVER',line:1.5}});
  const [call]=calls;
  assert.equal(call.args.p_metric,'total');
  assert.equal(call.args.p_min,18.75);
  assert.equal(call.args.p_filters.board,true);
  assert.equal(call.args.p_filters.sport,event.sport);
  assert.equal(call.args.p_filters.stage,'pre');
  assert.deepEqual(call.args.p_filters,{board:true,sport:'futbol',stage:'pre'});
  assert.deepEqual(call.orders[0],['id',{ascending:false}]);
  assert.ok(call.signal instanceof AbortSignal);
});

test('Verified fixture phase does not mix pre-match and live prices',async()=>{
  const live={...event,status:'live',start_ts:stamp(-600)};
  const rows=[quote(22,{stage:'live',starts_at:live.start_ts}),quote(23,{line:2.5})];
  const pre=await setup(rows);
  assert.deepEqual(pre.alerts().map(a=>a.stage),['pre']);
  const match=await setup(rows,{fixture:live});
  assert.deepEqual(match.alerts().map(a=>a.stage),['live']);
  assert.equal(match.calls[0].args.p_filters.stage,'live');
});

test('Multiple lines on a provider-only fixture share one card and retain the match identity',async()=>{
  const standalone={event_id:null,provider_id:'771',home:'Other',away:'Club'};
  const {api,eventById,alerts}=await setup([quote(71,standalone),quote(72,{...standalone,line:2.5})]);
  const extras=Array.from(api.withExtras([event])).filter(e=>e.wideOnly);
  assert.equal(extras.length,1);
  const [e]=extras;
  assert.ok(Number.isSafeInteger(e.id));
  assert.equal(eventById.get(e.id)?.home,'Other');
  assert.equal(e.wideFixture.feed,'MoviOdds');
  assert.equal(e.wideFixture.scope,'soccer');
  assert.equal(e.wideFixture.provider_id,'771');
  assert.deepEqual(alerts(e).map(a=>a.line).sort(),[1.5,2.5]);
  assert.equal(alerts().length,0);
});

test('A verified ID outside the loaded board still has an accessible card',async()=>{
  const {api,alerts}=await setup([quote(79,{event_id:705,provider_id:'772',home:'Separate',away:'Fixture'})]);
  const wide=Array.from(api.withExtras([event])).find(e=>e.wideOnly);
  assert.equal(wide?.home,'Separate');
  assert.equal(alerts(wide).length,1);
  assert.equal(alerts().length,0);
});

test('Suppress an exact legacy primary duplicate, keeping other lines and sides',async()=>{
  const primary=quote(80,{primary_quote:true});
  const rows=[primary,quote(81,{line:2.5,primary_quote:true}),quote(82,{selection:'UNDER',primary_quote:true})];
  const {alerts}=await setup(rows);
  const legacy={type:'price',sourceId:event.id,eventId:event.id,rawId:80,id:'move-80',
    book:primary.book,books:[primary.book],period:primary.period,mtype:primary.market,
    stage:primary.stage,selection:primary.selection,line:primary.line,lf:primary.line,lt:primary.line,
    ts:primary.changed_at,collectedAt:primary.changed_at,of:primary.previous,ot:primary.odds,
    patterns:[],evidence:[],lineChanged:false};
  const result=alerts(event,[legacy]);
  assert.deepEqual(result.map(a=>[a.selection,a.line]).sort(),[['OVER',2.5],['UNDER',1.5]]);
  for(const change of [{sourceId:99},{book:'Other'},{collectedAt:stamp(-31)},{ot:1.55},{of:2.1}]){
    assert.equal(alerts(event,[{...legacy,...change}]).length,3);
  }
  const parent={...legacy,book:'Other',evidence:[legacy]};
  assert.equal(alerts(event,[parent]).length,2);
});

test('A later page error cannot publish a partial set of prices or remove existing fixtures',async()=>{
  const rows=Array.from({length:501},(_,i)=>quote(i+1,{line:i+0.5,event_id:null}));
  const {alerts,calls,warnings,api,eventById}=await setup(rows,{failAfter:2});
  assert.equal(calls.length,2);
  assert.equal(warnings.length,1);
  assert.equal(alerts().length,0);
  assert.deepEqual(Array.from(api.withExtras([event])),[event]);
  assert.deepEqual([...eventById.keys()],[event.id]);
});

test('All sports ignores saved market criteria without reading options or losing provider sports',async()=>{
  const criteria={market:'HDP',selection:'AWAY',period:'2H',line:0,quick:'1X2'};
  const rows=[quote(97),quote(98,{event_id:null,sport:'esports',scope:'esports'})];
  const {api,env,requests,alerts}=await setup(rows,{criteria});
  env.dropMarketFilter.matches=()=>false;
  assert.equal(alerts().length,1);
  assert.deepEqual(structuredClone(api.facets()),{
    market:[],period:[],selection:[],sport:['esports','futbol']
  });
  assert.deepEqual(requests[0].args.p_filters,{board:true,stage:'pre'});
  delete criteria.quick;
  await api.refresh(true);
  assert.deepEqual(requests[1].args.p_filters,{board:true,stage:'pre'});
  assert.deepEqual(requests.map(c=>c.name),['market_prices','market_prices']);
});

test('A selected sport loads its options once per five minutes and narrows outcomes by market',async()=>{
  const options=[
    {sport:'futbol',market:'TEAM_SHOTS',selections:['OVER','UNDER'],periods:['2H']},
    {sport:'futbol',market:'1X2',selections:['DRAW'],periods:['FT']},
    {sport:'tennis',market:'TEAM_SHOTS',selections:['PLAYER'],periods:['SET1']},
    {sport:'tennis',market:'ACES',selections:['HOME'],periods:['SET2']}
  ];
  const criteria={market:'TEAM_SHOTS'};
  const {api,env,requests,clock}=await setup([quote(97)],{options,sport:'futbol',criteria});
  assert.deepEqual(requests.map(c=>c.name),['market_prices']);
  api.facets();api.facets();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(structuredClone(api.facets()),{
    sport:['futbol','tennis'],market:['1X2','TEAM_SHOTS','TOT'],period:['2H'],selection:['OVER','UNDER']
  });
  env.sportFilter='tennis';
  assert.deepEqual(structuredClone(api.facets()),{
    sport:['futbol','tennis'],market:['ACES','TEAM_SHOTS'],period:['SET1'],selection:['PLAYER']
  });
  env.sportFilter='';
  assert.deepEqual(structuredClone(api.facets()),{
    sport:['futbol','tennis'],market:[],period:[],selection:[]
  });
  clock.now+=300000;
  api.facets();
  assert.deepEqual(requests.map(c=>c.name),['market_prices','market_drop_options']);
  env.sportFilter='tennis';
  api.facets();api.facets();
  assert.deepEqual(requests.map(c=>c.name),['market_prices','market_drop_options','market_drop_options']);
});

test('Switching to All sports hides the previous partial board and ignores a late sport response',async()=>{
  const {api,env,requests,alerts}=await setup([quote(97)],{sport:'futbol',criteria:{market:'TOT'}});
  assert.deepEqual(alerts().map(a=>a.line),[1.5]);
  let release;
  env.response=new Promise(resolve=>{release=resolve});
  const slow=api.refresh(true);
  const old=requests.at(-1);
  env.sportFilter='';
  env.response={data:[quote(98,{line:2.5})]};
  const fresh=api.refresh(true);
  assert.equal(alerts().length,0);
  await fresh;
  assert.equal(old.signal.aborted,true);
  assert.deepEqual(requests.at(-1).args.p_filters,{board:true,stage:'pre'});
  assert.deepEqual(alerts().map(a=>a.line),[2.5]);
  release({data:[quote(99,{line:3.5})]});
  await slow;
  assert.deepEqual(alerts().map(a=>a.line),[2.5]);
});

test('Changing the active contract reuses one snapshot, including provider-only fixtures',async()=>{
  const criteria={market:'HDP',selection:'AWAY',period:'2H',line:0};
  const {api,env,requests,alerts}=await setup([
   quote(98,{market:'HDP',selection:'AWAY',period:'2H',line:0}),
   quote(99,{market:'BTTS',selection:'YES',line:null,event_id:null,provider_id:'no-binding'})
  ],{criteria,sport:'futbol'});
  env.dropMarketFilter.matches=row=>row.mtype===criteria.market;
  assert.equal(api.ready(),true);
  assert.equal(alerts()[0].line,0);
  assert.equal(api.withExtras([event]).length,1);
  assert.equal(api.withExtras([event],true).length,2);
  criteria.market='BTTS';
  api.refresh();
  assert.equal(requests.length,1);
  assert.equal(alerts().length,0);
  assert.equal(api.forEvent(event,[],true)[0].mtype,'HDP');
  assert.equal(api.withExtras([event]).length,2);
  env.F.minDrop=10;
  assert.equal(api.ready(),false);
  await api.refresh(true);
  assert.equal(api.ready(),true);
  assert.equal(requests.at(-1).args.p_min,10);
});

test('Real catalogue folds alias menus within sport and market while the board preserves raw price identities',async()=>{
  const options=[
    ['BTTS',['yes','NO'],'FT'],['both_teams_to_score',['YES','No'],'1H'],
    ['G19',['T180','T181'],'2H'],['group 10150',['Yes'],'FT'],
    ['G15',['T11','T12'],'FT'],['G62',['T13','T14'],'1H'],
    ['G99',['T3827','T3828'],'FT'],['15|2-1',['OVER'],'2-1']
  ].map(([market,selections,p])=>({sport:'futbol',market,selections,periods:[p]}));
  options.push({sport:'tennis',market:'group 130107',selections:['Over'],periods:['SET1']});
  const rows=[quote(4,{feed:'1xBet',book:'1XBET',market:'G15',selection:'T11',period:'FT'}),
    quote(5,{feed:'1xBet',book:'1XBET',market:'G62',selection:'T13'})];
  const criteria={};
  const {api,env,requests,alerts}=await setup(rows,{options,sport:'futbol',criteria,realCatalogue:true});
  api.facets();await new Promise(resolve=>setImmediate(resolve));
  const menu=()=>structuredClone(api.facets());
  assert.deepEqual(menu().market.sort(),['ASIAN_GOALS','AWAY_GOALS','BTTS','HOME_GOALS']);
  assert.deepEqual(alerts().map(a=>[a.mtype,a.selection]).sort(),[['G15','T11'],['G62','T13']]);
  criteria.market='BTTS';criteria.selection='YES';
  assert.deepEqual(menu().selection.sort(),['NO','YES']);
  assert.deepEqual(menu().period.sort(),['1H','2H','FT']);
  api.refresh();
  assert.equal(requests.filter(c=>c.name==='market_prices').length,1);
  const f=env.marketCatalogue.filters(criteria,'futbol');
  assert.ok(['BTTS','both_teams_to_score','G19','group 10150'].every(key=>f.markets.includes(key)));
  assert.ok(['YES','Yes','yes','T180'].every(key=>f.selections.includes(key)));
  assert.ok(!f.selections.includes('T181'));
  for(const [market,group,side,otherGroup,otherSide,p] of [
    ['HOME_GOALS','G15','T11','G62','T13','FT'],['AWAY_GOALS','G62','T13','G15','T11','1H']
  ]){
    Object.assign(criteria,{market,selection:'OVER'});
    assert.deepEqual(menu().period,[p]);
    assert.deepEqual(menu().selection.sort(),['OVER','UNDER']);
    api.refresh();
    assert.equal(requests.filter(c=>c.name==='market_prices').length,1);
    const filter=env.marketCatalogue.filters(criteria,'futbol');
    assert.ok(filter.markets.includes(group)&&!filter.markets.includes(otherGroup));
    assert.ok(filter.selections.includes(side)&&!filter.selections.includes(otherSide));
    assert.equal(filter.score_group,undefined);
  }
});

test('Score-aware aliases stay local to the board, preserving the stage and threshold',async()=>{
  for(const [market,selection,line,scoreGroup,group,type] of [
    ['HDP','AWAY',0,'12','G2854','T3830'],['ASIAN_GOALS','OVER',1.5,'15','G99','T3827']
  ]){
    const criteria={market,selection,line,period:'2-1'};
    const {env,calls}=await setup([],{realCatalogue:true,sport:'futbol',criteria,minimum:18.75,basis:'signal'});
    const {p_filters,p_min,p_metric}=calls[0].args;
    assert.deepEqual(p_filters,{stage:'pre',sport:'futbol',board:true});
    const f=env.marketCatalogue.filters({...p_filters,...criteria},'futbol');
    assert.equal(p_min,18.75);assert.equal(p_metric,'step');
    assert.equal(f.board,true);assert.equal(f.sport,'futbol');assert.equal(f.stage,'pre');
    assert.equal(f.line,line);assert.equal(f.period,'2-1');
    assert.equal(f.score_group,scoreGroup);
    assert.ok(f.markets.includes(group)&&f.markets.includes(market));
    assert.ok(f.selections.includes(type)&&f.selections.includes(selection));
    assert.ok(!f.markets.includes('G15')&&!f.markets.includes('correct_score'));
    assert.ok(!('market' in f)&&!('selection' in f));
  }
});

test('Expired quotes, future confirmations and unknown total lines stay off the board',async()=>{
  const rows=[
    quote(91,{line:0.5,changed_at:stamp(-920),source_at:stamp(-920),seen_at:stamp(-900)}),
    quote(92,{line:1.25,seen_at:stamp(1800)}),
    quote(93,{line:null}),quote(94)
  ];
  const {alerts}=await setup(rows);
  assert.deepEqual(alerts().map(a=>a.line),[1.5]);
});

test('A full 500-row response follows the exclusive cursor, retaining the final smaller page',async()=>{
  const rows=Array.from({length:501},(_,i)=>quote(i+1,{line:i+0.5}));
  const {alerts,calls}=await setup(rows);
  assert.deepEqual(calls.map(c=>c.args.p_before??null),[null,2]);
  const lines=alerts().map(a=>a.line);
  assert.equal(new Set(lines).size,501);
  assert.ok(lines.includes(0.5));
  assert.ok(lines.includes(500.5));
});

test('Several selected sports reuse the paginated all-sport dataset and exclude other provider-only fixtures',async()=>{
  const rows=[quote(100),quote(99,{event_id:null,provider_id:'tennis',sport:'tennis'}),quote(98,{event_id:null,provider_id:'basket',sport:'basket'})];
  const {api,env,requests}=await setup(rows);
  env.sportAllowed=s=>['futbol','tennis'].includes(s);
  const matches=api.withExtras([event]);
  assert.deepEqual(Array.from(matches,e=>e.sport),['futbol','tennis']);
  assert.deepEqual(requests[0].args.p_filters,{board:true,stage:'pre'});
  env.sportAllowed=s=>['basket','tennis'].includes(s);
  assert.deepEqual(Array.from(api.withExtras([]),e=>e.sport),['tennis','basket']);
  assert.equal(requests.length,1);
});
