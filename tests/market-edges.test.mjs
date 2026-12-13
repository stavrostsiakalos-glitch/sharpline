import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {marketFixture,moviUrl,normalizeBoard} from '../supabase/functions/poll-moviodds/normalize.ts';

const fixed=Date.parse('2026-12-12T19:40:00Z');
const iso=(delta=0)=>new Date(fixed+delta).toISOString();
const now=iso();
const edge=name=>stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-'+name+'/index.ts',import.meta.url),'utf8').replace(/^import .*$/m,''));
const infer=edge('infersports'),movi=edge('moviodds');
function sandbox(code,enabled,fetch,db){
  const env={SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',INFERSPORTS_API_KEY:'fake',
    MOVIODDS_API_KEY:'fake',SHARPLINE_WIDE_MARKETS:enabled==null?undefined:enabled?'1':'0'};
  const context={Deno:{serve:fn=>context.handler=fn,env:{get:k=>env[k]}},createClient:()=>db,
    fetch,Response,AbortSignal,TextDecoder,Error,marketFixture,moviUrl,normalizeBoard:board=>normalizeBoard(board,fixed),
    Date:class extends Date{constructor(value=fixed){super(value)} static now(){return fixed}}};
  vm.runInNewContext(code,context);
  return context;
}

function match(id='7',sport='soccer',extras=[]){
  const results=sport==='soccer'?['A','Draw','B'].map(label=>({group_id:'40',label})):[];
  return {id,sport,home:'A',away:'B',league:'Cup',in_play:false,kickoff_utc:iso(60000),
    quotes:[...results,...extras].map(q=>({fixture_id:id,ts:now,odds_dec:2.5,...q}))};
}
const board=matches=>({server_time:now,match_count:matches.length,matches});
const rowFor=m=>marketFixture(m,normalizeBoard(board([m]),fixed)[0]);
const over={group_id:'17',market_key:'totals',period:'h1',label:'Over 1.5'};
test('MoviOdds retains first-half selections, alternate lines and native contracts without changing winners',()=>{
  const m=match('7','soccer',[over,{...over,label:'Over 2.5'},{...over,period:'2H'},{...over,team_id:12},
    {...over,team_id:13},{...over,group_id:'18'},{...over,market_key:'1x2',label:'A'},
    {group_id:'98',period:'set3',market_key:'odd_even',label:'Odd'}]);
  const row=rowFor(m);
  assert.equal(row.quotes.length,11);
  assert.deepEqual(row.quotes.filter(q=>q.primary_quote).map(q=>q.selection),['HOME','DRAW','AWAY']);
  assert.deepEqual(row.quotes.slice(3,6).map(q=>[q.period,q.market,q.selection,q.line]),
    [['1H','TOT','OVER',1.5],['1H','TOT','OVER',2.5],['2H','TOT','OVER',1.5]]);
  assert.notEqual(row.quotes[6].subject,row.quotes[7].subject);
  assert.notEqual(row.quotes[3].variant,row.quotes[8].variant);
  assert.equal(row.quotes.at(-1).market,'odd_even');
  assert.equal(row.quotes[9].selection,'HOME');
  assert.equal(normalizeBoard(board([m]),fixed)[0].readings.length,3);
});
test('MoviOdds only emits individually identified, available prices for the current phase and fixture',()=>{
  const m=match('81','future_sport',[over,...[{phase:'inplay'},{suspended:true,label:'Under 1.5'},{ts:iso(1)},{odds_dec:1},
    {odds_dec:'2'},{fixture_id:'83'},{group_id:'88'},{label:'Over'}].map(q=>({...over,...q}))]);
  m.group_status={'88':{stale:true}};
  assert.equal(rowFor(m).quotes.length,1);
  assert.equal(rowFor(m).quotes[0].primary_quote,false);
  m.in_play=true;m.kickoff_utc=iso(-6000);
  assert.equal(rowFor(m).stage,'live');
  assert.equal(rowFor(m).quotes.length,1);
  m.quotes[1].ts=iso(-7000);
  assert.deepEqual(rowFor(m).quotes,[]);
});
async function moviRun(matches,enabled=true,fail=false){
  const calls=[],batches=[];
  const context=sandbox(movi,enabled,async(url,params)=>{
    if(url===moviUrl){calls.push('provider');return Response.json(board(matches))}
    const op=url.split('/').pop();calls.push(op);
    if(op==='record_market_batch'){
      const payload=JSON.parse(params.body);batches.push(payload);
      if(fail)return new Response('',{status:500});
      return Response.json(payload.p_rows.reduce((n,r)=>n+r.quotes.length,0));
    }
    return Response.json(op==='take_feed_ticket'?true:1);
  });
  const result=await context.handler({method:'POST',headers:{get:()=>'a'.repeat(64)}});
  return {calls,batches,body:await result.json(),status:result.status};
}
test('MoviOdds uses one board, atomic fixture batches and isolates supplemental write failures',async()=>{
  const matches=[match(),...Array.from({length:151},(_,i)=>match(String(i+100),'future_sport',[over]))];
  const off=await moviRun(matches,false),on=await moviRun(matches),failed=await moviRun(matches,true,true);
  assert.deepEqual(off.calls,on.calls.filter(c=>c!=='record_market_batch'));
  assert.equal(on.calls.filter(c=>c==='provider').length,1);
  assert.equal(on.calls.indexOf('finish_movi_poll')<on.calls.indexOf('record_market_batch'),true);
  assert.ok(on.batches.every(b=>b.p_feed==='MoviOdds'));
  assert.deepEqual(on.batches.map(b=>b.p_rows.length),[150,2]);
  assert.equal(on.body.wide_markets.written,154);
  assert.equal(off.body.wide_markets,undefined);
  assert.equal(failed.status,200);assert.equal(failed.body.wide_markets.failed,152);
  const onlyNew=await moviRun([match('42','future_sport',[over])]);
  assert.equal(onlyNew.body.wide_markets.written,1);
  assert.equal(onlyNew.calls.includes('finish_movi_poll'),false);
});
const fixture={id:'a',status:'scheduled',sport:'football',scheduled_at:iso(180000),
  home_team:{name:'A'},away_team:{name:'B'},league:{name:'League'}};
const total={bookmaker:'crown',period:'half_time',market_type:'totals',status:'open',line:1.5,
  prices:{over:1.91,under:1.89},as_of:now};
const odds=[total,{...total,line:2.5,prices:{over:4.2,under:1.3}},
  {...total,market_type:'asian_handicap',line:-1,prices:{home:2,away:1.65}},
  {...total,market_type:'team_points',player_id:1,prices:{over:2.6}},
  {...total,market_type:'team_points',player_id:2,prices:{over:2.4}},
  {...total,market_type:'next_point',period:'set_5',prices:{yes:2.5},line:null}];
test('InferSports separately tracks each line, player and partial selection, including nonstandard periods',()=>{
  const c=sandbox(infer,true);
  const main=c.readingsFor(c.fixtureFields(fixture),c.observationsFor(odds,fixed));
  const row=c.inferMarkets(fixture,{as_of:now,odds:[...odds,...[{status:'suspended',line:9.5},{as_of:iso(1)},{format:'american'},
    {prices:{home:1,away:'bad'}},{event_id:'wrong'},{phase:'inplay'}].map(p=>({...total,...p}))]},main);
  assert.equal(row.provider_id,fixture.id);assert.equal(row.quotes.length,9);
  assert.equal(row.quotes.filter(q=>q.primary_quote).length,4);
  assert.equal(row.quotes[0].period,'1H');assert.equal(row.quotes[0].primary_quote,true);
  assert.equal(row.quotes[2].line,2.5);assert.equal(row.quotes[2].primary_quote,false);
  assert.equal(row.quotes[5].selection,'AWAY');assert.equal(row.quotes[5].line,1);
  assert.notEqual(row.quotes[6].subject,row.quotes[7].subject);
  assert.equal(row.quotes[8].period,'set_5');
  assert.equal(c.inferMarkets(fixture,{as_of:now,odds:[]},[]).quotes.length,0);
});
test('A later withdrawal suppresses earlier copies only for the same contract',()=>{
  const m=match('8','new_sport',[over,{...over,suspended:true,odds_dec:null},{...over,label:'Over 2.5'}]);
  assert.deepEqual(rowFor(m).quotes.map(q=>q.line),[2.5]);
  const c=sandbox(infer,true);
  const row=c.inferMarkets(fixture,{as_of:now,odds:[{...total,status:'suspended',prices:null},
    {...total,as_of:iso(-5000)},{...total,line:3.5,prices:{over:2.1}},{...total,line:3.5,prices:{over:2.4},as_of:iso(-5000)}]},[]);
  assert.equal(row.quotes.length,1);assert.equal(row.quotes[0].line,3.5);assert.equal(row.quotes[0].odds,2.1);
});
async function inferRun(enabled,fail=false){
  const state={fixtures:Array.from({length:21},(_,i)=>({...fixture,id:String(i)})),fetched_at:now,failures:1};
  const rpc=[],batches=[],requests=[];
  const db={from:()=>({update(p){Object.assign(state,p);return this},eq(){return this},lte(){return this},
    select(){return this},maybeSingle(){return {data:state}}}),
    rpc(name,args){
      rpc.push(name);
      if(name==='record_market_batch'){
        batches.push(args);
        return {abortSignal:async()=>fail?{error:'failed'}:{data:args.p_rows.reduce((n,r)=>n+r.quotes.length,0)}};
      }
      return {data:0};
    }};
  const c=sandbox(infer,enabled,async(url,params)=>{
    const ids=JSON.parse(params.body).event_ids;
    requests.push(ids);
    return Response.json({data:ids.map(event_id=>({event_id,odds:{as_of:now,odds}}))});
  },db);
  const response=await c.handler({method:'GET'});
  return {state,requests,rpc,batches,status:response.status,body:await response.json()};
}
test('InferSports opt-in reuses batches and cannot change primary poll health',async()=>{
  const off=await inferRun(false),on=await inferRun(true),broken=await inferRun(true,true);
  assert.deepEqual(off.requests,on.requests);assert.equal(on.requests.length,2);
  assert.deepEqual(off.rpc,on.rpc.filter(n=>n!=='record_market_batch'));
  assert.equal(on.batches.every(x=>x.p_feed==='InferSports'),true);
  assert.deepEqual(on.batches.map(b=>b.p_rows.length),[20,1]);
  assert.equal(on.body.wide_markets.written,189);assert.equal(off.body.wide_markets,undefined);
  assert.equal(broken.status,200);assert.equal(broken.state.failures,0);
  assert.equal(broken.body.wide_markets.failed,21);assert.equal(broken.body.events_with_odds,21);
});

test('MoviOdds reports group labels per sport and stage without changing keys or requesting more data',async()=>{
  const named={...over,group_name:'Goal Line (0-0)'};
  const matchA=match('7','soccer',[named,{...named,label:'Under 1.5',group_name:'Goal Line (1-0)'}]);
  const run=await moviRun([matchA]);
  assert.equal(run.calls.filter(c=>c==='provider').length,1);
  assert.deepEqual(run.body.wide_markets.groups,[['futbol/pre/17','Goal Line']]);
  assert.deepEqual(run.batches[0].p_rows[0].quotes,rowFor(match('7','soccer',[over,{...over,label:'Under 1.5'}])).quotes);
});
