import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),desk=read('match-desk.js');
const slice=(from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
function panel(filters={books:null}){
  const c={F:filters,slEnglish:true,slText:k=>k==='ανά ώρα'?'hourly':k,worldOn:()=>false,signalsBy:{},movesBy:{},desk:{rows:[]},
    document:{querySelector:()=>null},sb:{}};
  vm.runInNewContext([
    read('match-desk.js').split('const contract =')[0],read('alerts.js'),
    desk.slice(desk.indexOf('async function paged'),desk.indexOf('async function loadHistory')),
    slice('const BOOKS =','const MKT ='),slice('const BOOK_UNIVERSE=','const FDEF='),
    slice('const bookOn=','function fmtKick'),slice('const feedBooks=','function buildFilterPanel'),
    'Object.assign(this,{bookOn,bookName,quoteFreshMs,bookmakerCount})'
  ].join('\n'),c);
  return c;
}
test('Vendor aliases count once, stay individually selectable and keep regional feeds',()=>{
  const c=panel();
  for(const [a,b] of [['ONEXBET','1XBET'],['SPORT888','888SPORT'],['BETFAIR_EX','BETFAIR'],
                      ['BETONLINEAG','BETONLINE'],['THESCOREBET','THESCORE']]){
    assert.equal(c.bookmakerCount(['PL_'+a,'OL_'+b]),1);
    c.selectBooks(['PL_'+a],false,false);
    assert.equal(c.bookOn('OL_'+b),true);
  }
  assert.equal(c.bookmakerCount(['PL_ONEXBET','1XBET','OL_1XBET']),1);
  assert.equal(c.bookmakerCount(['PL_SUPERBET_RO','PL_SUPERBET_PL']),2);
  c.registerFeedBooks([{book:'PL_ONEXBET',label:'Onexbet',feed:'PropLine'}]);
  assert.equal(c.bookName('PL_ONEXBET'),'1xBet · PropLine');
});
test('All mode remembers exclusions only, while explicit selections survive discovery',()=>{
  const c=panel();
  c.selectBooks(['PL_LOCAL','OL_LOCAL'],false,false);
  assert.equal(c.bookOn('PL_LOCAL'),false);
  assert.equal(c.bookOn('OL_LOCAL'),false);
  assert.equal(c.bookOn('PL_NEW'),true);
  c.selectBooks(['OL_LOCAL'],true,false);
  assert.equal(c.bookOn('OL_LOCAL'),true);
  assert.equal(c.bookOn('PL_LOCAL'),false);
  const saved=panel(JSON.parse(JSON.stringify(c.F)));
  assert.equal(saved.bookOn('PL_LOCAL'),false);
  assert.equal(saved.bookOn('PL_NEW'),true);
  const legacy=panel({books:['CROWN']});
  legacy.selectBooks(['PL_LOCAL'],true,false);
  assert.equal(legacy.bookOn('CROWN'),true);
  assert.equal(legacy.bookOn('OL_LOCAL'),false);
  legacy.selectBooks([],false,true);
  assert.equal(legacy.bookOn('CROWN'),false);
  assert.equal(legacy.bookOn('PL_NEW'),false);
  legacy.selectBooks([],true,true);
  assert.equal(legacy.bookOn('PL_NEW'),true);
});
test('Catalogue merges observed rows, prior exclusions and safely escaped labels',async()=>{
  const c=panel({books:null,excludedBooks:['PL_SAVED']});
  c.signalsBy[1]=[{book:'OL_SIGNAL'}];
  c.movesBy[2]=[{book:'PL_MOVE'}];
  c.desk.rows.push({book:'BET365_MOVI'});
  const calls=[];
  c.sb.rpc=name=>{calls.push(name);return {range:async()=>({data:[
    {book:'PL_ONE-22_UK',label:'One <img src=x> & "22"',feed:'PropLine'},
    {book:'OL_ONE-22_UK',label:'One 22',feed:'OddsLink'},
    {book:'HKJC',label:'HKJC',feed:'InferSports'},
    {book:'"><script>',label:'ignored',feed:'SharpLine'}
  ]})}};
  await c.loadFeedBooks();
  assert.deepEqual(calls,['feed_book_list']);
  assert.deepEqual([...c.filterBooks()].sort(),['BET365_MOVI','HKJC','OL_ONE-22_UK','OL_SIGNAL','PL_MOVE','PL_ONE-22_UK','PL_SAVED']);
  const chip=c.bookOption('PL_ONE-22_UK');
  assert.match(chip,/One &lt;img src=x&gt; &amp; &quot;22&quot;/);
  assert.doesNotMatch(chip,/<img/);
  assert.match(c.bookOption('OL_ONE-22_UK'),/OddsLink · hourly/);
  assert.equal(c.bookInfo('HKJC').sharp,true);
  assert.equal(c.bookmakerCount(['PL_ONE-22_UK','OL_ONE-22_UK','PL_ONE-22_US']),2);
  assert.equal(c.bookmakerCount(['PL_UNIBET','UNIBET','OL_UNIBET']),1);
});
test('Feed outage keeps observed operators available including hourly markets',async()=>{
  const c=panel();
  c.sb.rpc=()=>{throw Error('offline')};
  c.desk.rows=[{book:'OL_LOCAL_2'},{book:'PL_LOCAL_2'}];
  await c.loadFeedBooks();
  for(const key of ['PL_LOCAL_2','OL_LOCAL_2','PINNACLE_OL','BET365_MOVI'])assert.ok(c.filterBooks().includes(key));
  assert.equal(c.quoteFreshMs('PL_UNLISTED'),600000);
  assert.equal(c.quoteFreshMs('OL_UNLISTED'),75*60000);
  assert.equal(c.bookInfo('OL_UNLISTED').via,'OddsLink');
  c.worldOn=()=>true;
  assert.equal(c.passMarket({book:'OL_ANOTHER'}),true);
  assert.equal(c.passMarket({book:'PL_ANOTHER'}),true);
});
test('Combined feed and text search scopes bulk actions without unchecking hidden rows',()=>{
  const c=panel();
  c.registerFeedBooks([
    {book:'PL_A',label:'Example sport',feed:'PropLine'},
    {book:'OL_A',label:'Example sport',feed:'OddsLink'},
    {book:'MÁS BET.COM',label:'Más Bet',feed:'InferSports'}
  ]);
  assert.equal(c.filterBooks().length,3);
  assert.equal(c.bookName('PL_A'),'Example sport · PropLine');
  assert.equal(c.bookName('OL_A'),'Example sport · OddsLink · hourly');
  const chips=c.filterBooks().map(code=>({
    dataset:{feed:c.bookFeed(code)},querySelector:()=>({value:code,checked:c.bookOn(code)})
  }));
  const status={},buttons=[{},{}],search={value:'eXaMpLe'},feed={value:'OddsLink'};
  const picker={
    querySelector:key=>key==='select'?feed:key==='[role=status]'?status:search,
    querySelectorAll:key=>key==='button'?buttons:chips
  };
  const visible=()=>chips.filter(x=>!x.hidden).map(x=>x.querySelector().value);
  assert.equal(c.updateBookSearch(picker),true);
  assert.deepEqual([...visible()],['OL_A']);
  c.selectBooks(visible(),false,false);
  feed.value='';
  c.updateBookSearch(picker);
  assert.equal(status.textContent,'1 / 2');
  search.value='infersports';
  c.updateBookSearch(picker);
  assert.deepEqual([...visible()],['MÁS BET.COM']);
  search.value='';
  assert.equal(c.updateBookSearch(picker),false);
  assert.equal(status.textContent,'2 / 3');
});

test('Book catalogue reads every page past a thousand companies',async()=>{
  const c=panel(),calls=[];
  const books=Array.from({length:1100},(_,i)=>({book:'PL_'+i,label:'Local '+i,feed:'PropLine'}));
  c.sb.rpc=()=>({range(lo,hi){calls.push(lo);return {data:books.slice(lo,hi+1)}}});
  await c.loadFeedBooks();
  assert.equal(c.filterBooks().length,1100);
  assert.deepEqual(calls,[0,500,1000]);
});
