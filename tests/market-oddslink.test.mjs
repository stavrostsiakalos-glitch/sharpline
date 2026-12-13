import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {normalize,marketSnapshots,wideResource,readWideBoard} from '../supabase/functions/poll-oddslink/normalize.ts';

const now=Date.parse('2026-12-13T08:13:00Z');
const iso=ms=>new Date(now+ms).toISOString();
const fixture={
  id:'fixture',sport_key:'soccer',is_live:false,status:'scheduled',league:{key:'brasileirao'},
  home_team:'Home FC',away_team:'Away FC',commence_time:iso(3600000)
};
const winner={key:'h2h',last_update:iso(-5000),outcomes:[
  {name:'Away FC',price:3.1},{name:'Home FC',price:2.45},{name:'Draw',price:3.5}
]};
const over={name:'Over',price:1.9,point:1.5};
const totals={key:'totals',period:'1h',last_update:iso(-600000),outcomes:[over]};
const book=(key,...markets)=>({key,markets});
const game=(...bookmakers)=>({...fixture,bookmakers});
const snapshot=(...body)=>[...marketSnapshots(body,now,normalize(body,now))];

test('one snapshot per fixture covers every book, period, ladder, team and native contract',()=>{
  const a=game(book('pinnacle',winner,{...winner,period:'1h'},{...winner,period:'2h'},
    {...totals,outcomes:[{...over,main:true},{...over,name:'Under'},{...over,main:false,point:2.5}]},
    {...totals,period:undefined},
    ...['Home FC','Away FC'].map(description=>({...totals,key:'team_totals',outcomes:[{...over,description}]})),
    {...totals,key:'spreads',outcomes:[{...over,name:'Away FC'},{...over,name:'Home FC',point:-1.5}]},
    {...totals,key:'future',period:'next',outcomes:[
      {name:'Yes',description:'Player',price:2.2,size:{kind:'resting_depth',amount:75}}
    ]}), book('small-book',totals,{...winner,outcomes:[winner.outcomes[0]]}));
  const [{quotes,...meta}]=snapshot(a);
  assert.deepEqual(meta,{provider_id:'fixture',scope:'soccer',sport:'futbol',home:'Home FC',away:'Away FC',
    league:'brasileirao',starts_at:fixture.commence_time,stage:'pre',observed_at:iso(0)});
  assert.equal(quotes.length,20);
  assert.deepEqual(quotes.filter(q=>q.primary_quote).map(q=>[q.period,q.selection,q.odds,q.book]),[
    ['FT','AWAY',3.1,'PINNACLE_OL'],['FT','HOME',2.45,'PINNACLE_OL'],['FT','DRAW',3.5,'PINNACLE_OL']
  ]);
  assert.equal(quotes.filter(q=>q.market==='1X2'&&q.period==='1H').length,3);
  assert.equal(quotes.filter(q=>q.market==='1X2'&&q.period==='2H').length,3);
  assert.deepEqual(quotes.filter(q=>q.market==='TOT').map(q=>[q.period,q.line,q.selection,q.book]),[
    ['1H',1.5,'OVER','PINNACLE_OL'],['1H',1.5,'UNDER','PINNACLE_OL'],['1H',2.5,'OVER','PINNACLE_OL'],
    ['FT',1.5,'OVER','PINNACLE_OL'],['1H',1.5,'OVER','OL_SMALL-BOOK']
  ]);
  assert.deepEqual(quotes.filter(q=>q.market==='HDP').map(q=>[q.selection,q.line]),[['AWAY',1.5],['HOME',-1.5]]);
  assert.deepEqual(quotes.filter(q=>q.market==='team_totals').map(q=>q.subject),['Home FC','Away FC']);
  const native=quotes.find(q=>q.market==='future');
  assert.equal(native.subject,'Player');
  assert.equal(native.period,'next');
  assert.equal(native.source_at,totals.last_update);
  assert.equal('volume' in native,false);
});

test('bad identities and stale quotes cannot cross into active markets, including ambiguous sides',()=>{
  const a=game(book('good',totals));
  for(const patch of [{is_live:true},{sport_key:'tennis'},{status:'postponed'},{commence_time:iso(0)}])
    assert.deepEqual(snapshot({...a,...patch}),[]);
  assert.deepEqual(snapshot(a,a),[]);
  assert.deepEqual(snapshot(a,{...a,id:'unknown'}),[]);
  const [{quotes}]=snapshot(game(
    book('good',totals,{...totals,period:'2h'}, {...totals,period:'2h',outcomes:[{...over,price:2.2}]}),
    book('dup',totals),book('DUP',totals),
    book('bad', {...totals,last_update:iso(-75*60000-1)}, {...totals,last_update:iso(5001)},
      {...totals,period:null},{...totals,key:'team_totals'},
      {...totals,outcomes:[null,{},...[{point:null},{point:'1.5'},{point:Infinity},{price:1},{price:NaN},
        {price:'1.9'},{name:'Yes'}].map(o=>({...over,...o}))]},
      {...winner,outcomes:winner.outcomes.map(o=>({...o,price:100}))})));
  assert.equal(quotes.length,1);
  assert.equal(quotes[0].book,'OL_GOOD');
  assert.equal(quotes[0].period,'1H');
  assert.deepEqual(snapshot(game(book('one')))[0].quotes,[]);
});

test('moving an alternate line to main preserves its identity, omitting suspended prices and duplicate copies',()=>{
  const alt={...over,main:false,price:1200};
  const a=game(book('a',{...totals,outcomes:[alt,alt,{...over,point:3.5,suspended:true}]},
    {...totals,period:'2h',availability:'closed'}));
  const b=game(book('a',{...totals,outcomes:[{...alt,main:true}]}));
  assert.deepEqual(snapshot(a),snapshot(b));
  assert.equal(snapshot(a)[0].quotes.length,1);
  assert.equal(snapshot(a)[0].quotes[0].odds,1200);
});

test('opt-in validates soccer market keys, never drops FT h2h or injects query parameters',()=>{
  const url='https://example.test/?markets=h2h&oddsFormat=decimal';
  assert.equal(wideResource(url),url);
  assert.equal(wideResource(url,'totals&bookmakers=a','all'),url);
  assert.equal(wideResource(url,'totals','1i'),url);
  assert.equal(wideResource(url,'totals, totals','1h,2h'),url.replace('h2h','h2h,totals')+'&periods=full,1h,2h');
});

async function poll(payload,enabled,fail=false,defaults=false){
  const src=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/poll-oddslink/index.ts',import.meta.url),
    'utf8').replace(/^import .*$/gm,''));
  let handler;
  const calls=[],logs=[],requests=[];
  const fetch=async(url,args)=>{
    const u=new URL(url);
    if(u.hostname==='oddslink.app'){
      requests.push(u);
      return Response.json(payload,{headers:{'x-requests-remaining':'750'}});
    }
    const name=u.pathname.split('/').pop(),body=JSON.parse(args.body);
    calls.push({name,body});
    if(name==='oddslink_claim')return Response.json(42);
    if(name==='market_feed_enabled')return Response.json(enabled);
    if(name==='oddslink_finish')return Response.json(body.p_rows.fixtures.length);
    if(name==='record_market_batch'&&!fail)return Response.json(body.p_rows.reduce((n,f)=>n+f.quotes.length,0));
    throw Error('private storage exception');
  };
  const env={SUPABASE_URL:'https://example.test',SHARPLINE_ODDSLINK_KEY:'mock-only',SUPABASE_SERVICE_ROLE_KEY:'mock-only'};
  if(!defaults)Object.assign(env,{SHARPLINE_WIDE_MARKETS:enabled?'1':'0',
    SHARPLINE_ODDSLINK_MARKETS:'totals,spreads,team_totals,btts,dnb,double_chance',SHARPLINE_ODDSLINK_PERIODS:'all'});
  const log=(...args)=>logs.push(args);
  vm.runInNewContext(src,{normalize,marketSnapshots,wideResource,readWideBoard,fetch,Response,AbortSignal,console:{info:log,warn:log},
    Date:class extends Date{static now(){return now;}},
    Deno:{serve:f=>handler=f,env:{get:k=>env[k]}}});
  const result=await handler(new Request('https://example.test',{method:'POST',headers:{'X-SharpLine-Cron':'a'.repeat(64)}}));
  assert.equal(requests.length,1);
  const params=requests[0].searchParams;
  assert.equal(params.has('bookmakers'),false);
  assert.equal(params.get('markets'),enabled?'h2h,'+(env.SHARPLINE_ODDSLINK_MARKETS??'totals'):'h2h');
  assert.equal(params.get('periods'),enabled?(defaults?'full,1h':'all'):null);
  return {status:result.status,calls,logs};
}

test('database switch preserves the narrow request when off and selects the smaller two-market query when on',async()=>{
  const body=[game(book('a',winner,totals))];
  for(const enabled of [false,true]){
    const result=await poll(body,enabled,false,true);
    assert.equal(result.status,204);
    assert.deepEqual(result.calls[1],{name:'market_feed_enabled',body:{p_feed:'OddsLink'}});
    assert.equal(result.calls[2].name,'oddslink_finish');
    assert.equal(result.calls.length,enabled?4:3);
  }
});

test('hourly submission is unchanged if expansion is off or storage fails, including quota accounting',async()=>{
  const body=[game(book('pinnacle',winner,totals))];
  const legacy=await poll(body,false);
  const expanded=await poll(body,true,true);
  assert.equal(legacy.status,204);
  assert.equal(expanded.status,204);
  assert.deepEqual(legacy.calls.map(c=>c.name),['oddslink_claim','oddslink_finish']);
  assert.deepEqual(expanded.calls.slice(0,2),legacy.calls);
  assert.equal(expanded.calls[1].body.p_remaining,750);
  assert.equal(expanded.calls[2].body.p_feed,'OddsLink');
  assert.equal(expanded.logs[0][1].failed,1);
  assert.doesNotMatch(JSON.stringify(expanded.logs),/exception|mock-only/);
});

test('all non-1X2 fixtures reach the secondary writer, with atomic fixture batches',async()=>{
  const body=Array.from({length:105},(_,i)=>({...game(book('a',totals)),id:String(i),commence_time:iso(3600000+i*1000)}));
  const result=await poll(body,true);
  assert.equal(result.status,502); // same no_valid_prices result on the legacy route
  assert.equal(result.calls[1].body.p_result,'no_valid_prices');
  assert.deepEqual(result.calls.slice(2).map(c=>c.body.p_rows.length),[100,5]);
  assert.equal(result.logs[0][1].written,105);
});

function chunks(text,width=1) {
  const bytes=new TextEncoder().encode(text);
  let at=0;
  return new ReadableStream({
    pull(controller){
      if(at>=bytes.length){controller.close();return;}
      controller.enqueue(bytes.subarray(at,at+width));
      at+=width;
    }
  });
}

test('streaming preserves UTF-8, nested punctuation, escaped strings and duplicate checks across chunks',async()=>{
  const rich={...game(book('pinnacle',winner,totals)),league:{key:'Ελλάδα "A", ] [ 🏟️'},
    note:'braces } {, escapes \\" and backslash \\',nested:[[1,2],{a:'[{},]'}]};
  const same={...game(book('local',winner)),id:'dup',commence_time:iso(7200000)};
  const repeated={...same,commence_time:iso(8200000)};
  const other={...game(book('other',totals)),id:'non-winner',commence_time:iso(9200000)};
  const body=[rich,null,2,true,['ignored'],same,other,repeated];
  const received=new Set(), expected=normalize(body,now,received);
  const bytes=' \n'+JSON.stringify(body,null,1)+'\t';
  for(const width of [1,37,bytes.length+100]){
    const books=new Set();
    const result=await readWideBoard(chunks(bytes,width),books,()=>now);
    assert.equal(result.count,body.length);
    assert.deepEqual(result.rows,expected);
    assert.deepEqual(books,received);
    assert.deepEqual([...result.snapshots],snapshot(...body));
    assert.deepEqual([...result.snapshots],[]);
  }
});

test('a malformed last fixture cannot publish a valid-looking partial board',async()=>{
  const valid=JSON.stringify(game(book('pinnacle',winner,totals)));
  for(const json of ['', '{}','[', '[,]', '[1,]', '[,1]', '[1,,2]', '[1] []','["abc]',
    '['+valid, '['+valid+', {}', '['+valid+',1,]', '['+valid+',{"test":2x}]']){
    await assert.rejects(readWideBoard(chunks(json,7),new Set(),()=>now));
  }
  const empty=await readWideBoard(chunks(' [\n \t ] '),new Set(),()=>now);
  assert.equal(empty.count,0);
  assert.deepEqual(empty.rows,[]);
});

test('supplemental memory overflow keeps the entire primary board and suppresses partial replay',async()=>{
  const main=game(book('pinnacle',winner,totals));
  const body=[main,{...main,id:'after-overflow',commence_time:iso(7200000)}];
  const result=await readWideBoard(chunks(JSON.stringify(body),31),new Set(),()=>now,JSON.stringify(main).length);
  assert.equal(result.overflow,true);
  assert.deepEqual(result.rows,normalize(body,now));
  assert.equal(result.rows.length,2);
  assert.deepEqual([...result.snapshots],[]);
});

test('streaming handles 500 fixtures and 8500 bookmakers without buffering parsed ladders',async()=>{
  const bookmakers=Array.from({length:17},(_,i)=>book('b'+i,winner,{...winner,period:'1h'},
    totals,{...totals,period:undefined}));
  const listing=JSON.stringify(bookmakers), encoder=new TextEncoder();
  let i=0;
  const stream=new ReadableStream({
    pull(controller){
      if(i===500){controller.close();return;}
      const n=i++;
      const head=JSON.stringify({...fixture,id:String(n),commence_time:iso(3600000+n)});
      controller.enqueue(encoder.encode((n?',':'[')+head.slice(0,-1)+',"bookmakers":'+listing+'}'+(i===500?']':'')));
    }
  });
  const result=await readWideBoard(stream,new Set(),()=>now);
  assert.equal(result.rows.length,500);
  assert.ok(result.rows.every(row=>row.prices.length===17));
  let count=0;
  for(const event of result.snapshots)count+=event.quotes.length;
  assert.equal(count,8500*8);
});
