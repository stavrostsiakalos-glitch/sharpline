import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import directory from '../directory.js';
import analytics from '../analytics.js';
import fixtureGroups from '../fixture-groups.js';
import pricePaths from '../price-path.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js');
const slice=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
function board(){
  const env={F:{books:null,excludedBooks:[],oddsMin:1.6,oddsMax:5},slText:k=>k,worldOn:()=>false,sb:{},
    signalsBy:{},movesBy:{},scoreAtMove:()=>'',bookColor:()=>'',num:String,shownTime:()=>'',athens:{today:()=>false},
    archiveStamp:()=>'',pricePaths:{get:()=>null,signed:String,badge:()=>'',paceTag:()=>'',compact:(_r,x)=>x}};
  vm.runInNewContext([
    read('alerts.js'),read('match-desk.js'),read('drop-groups.js'),read('drop-cards.js'),
    slice('const BOOKS =','const MKT ='),slice('const BOOK_UNIVERSE=','const FDEF='),
    slice('const bookOn=','function fmtKick'),slice('const feedBooks=','function buildFilterPanel'),
    'Object.assign(this,{bookName,quoteFreshMs,bookOn,bookmakerCount,collect:dropGroups.collect})'
  ].join('\n'),env);
  return env;
}
const now=Date.parse('2026-12-17T10:00:00Z');
const at=m=>new Date(now+m*60000).toISOString();
const event={id:12,ext_key:'of:24',home:'VUE Nay Pyi Taw',away:'University FC',league:'Myanmar League 2',
  sport:'futbol',status:'pre',start_ts:at(180),books:{OF_BET365:at(-89),OF_BTI:at(-90)}};
const quote={event_id:12,book:'OF_BET365',stage:'pre',period:'FT',mtype:'1X2',selection:'HOME',line:null,
  ts:at(-120),source_at:at(-120),seen_at:at(-89),odds:2.1};
const drop=book=>({...quote,book,of:2.8,ot:2.1,type:'price',patterns:[],books:[book]});

test('OddFeeds appears in the catalogue and cards without changing saved odds or operator selection',()=>{
  const c=board();
  assert.equal(c.bookFeed('OF_TRBET'),'OddFeeds');
  assert.match(c.bookName('OF_TRBET'),/TRBET · OddFeeds/);
  assert.equal(c.quoteFreshMs('OF_TRBET'),90*60000);
  c.registerFeedBooks([{book:'OF_BET365',label:'Bet365',feed:'InferSports'}]);
  assert.match(c.bookOption('OF_BET365'),/Bet365<small>OddFeeds/);
  assert.match(c.companyDrop(drop('OF_BET365')),/Bet365 · OddFeeds/);
  c.selectBooks(['OF_BET365'],false,false);
  assert.ok(c.bookOn('BET365_MOVI')&&!c.bookOn('OF_BET365')&&c.bookOn('OF_BTI'));
  assert.deepEqual([c.F.oddsMin,c.F.oddsMax],[1.6,5]);
  c.F.books=['BET365_MOVI'];
  assert.equal(c.bookOn('OF_BET365'),false);
});
test('Separate price sources do not corroborate the same operator',()=>{
  const c=board();
  for(const codes of [['OF_BET365','BET365_5D','BET365_MOVI','BET365'],['OF_1XBET','1XBET','PL_ONEXBET','OL_1XBET'],['OF_BTI','BTI']]){
    assert.equal(c.bookmakerCount(codes),1);
    assert.equal(c.collect(codes.map(drop),2).length,0);
    assert.equal(c.collect([...codes,'OF_TRBET'].map(drop),2).length,1);
  }
});
test('Expiry uses successful reads even when the last price change is hours old',()=>{
  const c=board();
  const [offer]=directory.supplementary([event],[],c.bookFeed,now);
  assert.equal(offer.feed,'OddFeeds');
  assert.deepEqual(offer.books,['OF_BET365']);
  for(const [minutes,ok] of [[-89,true],[-90,false],[-120,false],[1,false],[null,false]]){
    const q={...quote,seen_at:minutes==null?null:at(minutes)};
    assert.equal(c.freshQuote(q,now),ok);
    assert.equal(directory.present(q,offer,'OF_BET365',now),ok);
  }
  assert.equal(directory.group([offer],now+60000).length,0);
  assert.equal(analytics.flowState({book:quote.book,received:at(-89)},now),'ok');
  assert.equal(analytics.flowState({book:quote.book,received:at(-90)},now),'late');
  const r={event:event.id,stage:'pre',book:quote.book,period:'FT',market:'1X2',side:'HOME',line:null};
  const path={first:2.8,end:2.1};
  const current=q=>pricePaths.follow(path,r,drop(q.book),q,event,{now,ttl:c.quoteFreshMs(q.book)});
  assert.equal(current(quote).latestAt,Date.parse(quote.seen_at));
  assert.equal(current({...quote,seen_at:at(-90)}),path);
  assert.equal(analytics.flowState({book:quote.book,received:at(1)},now),'late');
});
test('A standalone OddFeeds fixture joins only a unique matching competition and kickoff',()=>{
  const base={...event,id:14,ext_key:'is:20'};
  const index=(...rows)=>fixtureGroups.index(rows,new Map(),()=>false).members;
  assert.equal(index(base,event).size,1);
  assert.equal(index(base,{...event,league:'Myanmar National League'}).size,2);
  assert.equal(index(base,{...event,start_ts:at(181)}).size,2);
  assert.equal(index(base,event,{...event,id:15,ext_key:'of:25'}).size,3);
});
