import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import paths from '../price-path.js';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),desk=read('match-desk.js');
const fixture={id:1,sport:'futbol',home:'A',away:'B'};
const now=Date.now();
function quote(age,pct,other={}){
  return {book:'Book '+age,stage:'pre',period:'FT',mtype:'TOT',selection:'OVER',line:1.5,
    type:'price',ts:new Date(now-1000*age).toISOString(),of:4,ot:4*(1+pct/100),pct,...other};
}
function preview(alerts,{total=false,minimum=0,english=true,catalogue=true}={}){
  const env={F:{dropBasis:total?'total':'signal',minDrop:minimum},moveMode:'drops',fixture,alerts,
    slEnglish:english,slText:value=>value,bookmakerIdentity:String,bookName:String,bookColor:()=>'blue',
    bookmakerCount:books=>new Set(books).size,isOddsLinkBook:()=>false,worldOn:()=>false,
    eventById:new Map(),scoreAtMove:()=>'',shownTime:String,hhmm:String,athens:{today:()=>true},
    sline:n=>(n>0?'+':'')+n,num:n=>n.toFixed(2),alertLine:r=>'<lead>'+r.book+'</lead>',
    pricePaths:{get:r=>r.total==null?null:{total:r.total,first:r.first,end:r.end},signed:paths.signed,
      badge:()=>'',paceTag:()=>'',compact:(_,html)=>html}};
  return vm.runInNewContext([
    catalogue?read('market-catalogue.js'):'',
    app.slice(app.indexOf('const MKT ='),app.indexOf('const phases=')),
    desk.slice(0,desk.indexOf('const contract =')),
    read('drop-groups.js'),read('drop-cards.js'),'dropPreview(fixture,alerts)'
  ].join('\n'),env);
}
const section=card=>card.summary.split('class="drop-highlights"')[1]||'';
const drops=card=>[...section(card).matchAll(/<b>([^<>]+)<\/b>/g)].map(m=>m[1]);
const prices=card=>[...section(card).matchAll(/<span class="dh-odds">([^<]+) → <strong>([^<]+)<\/strong><\/span>/g)]
  .map(([,before,after])=>[before,after]);

test('Top three rank by family without replacing the recent lead or moving any expanded contracts',()=>{
  const rows=[
    quote(1,-8),quote(2,-30,{line:2.5,selection:'UNDER'}),
    quote(3,-29,{mtype:'group 981',wide:true,line:3.5}),
    quote(4,-27,{mtype:'HDP',selection:'HOME',line:.75}),
    quote(5,-35,{mtype:'1X2',period:'1H',selection:'DRAW',line:null}),
    quote(6,-33,{mtype:'1X2',period:'H1',selection:'AWAY',line:null}),
    quote(7,-20,{mtype:'COR',line:8.5})
  ];
  const original=structuredClone(rows),card=preview(rows);
  assert.deepEqual(rows,original);
  assert.ok(card.summary.startsWith('<lead>Book 1</lead>'));
  assert.equal(card.markets,7);
  assert.equal(card.books,7);
  assert.equal(card.leadBooks,1);
  assert.deepEqual(drops(card),['-35.0%','-30.0%','-27.0%']);
  assert.deepEqual(prices(card),[['4.00','2.60'],['4.00','2.80'],['4.00','2.92']]);
  assert.match(section(card),/Top 3 drops.*At signal.*Book 5.*Under 2.5.*Book 2.*\+0.75.*Book 4/);
  assert.doesNotMatch(section(card),/Book (1|3|6|7)/);
  assert.match(card.extra,/<details class="drop-extra"><summary><span>\+6 /);
  assert.equal((card.extra.match(/class="drop-market"/g)||[]).length,6);
  assert.ok(card.extra.indexOf('Book 2')<card.extra.indexOf('Book 5'));
});

test('Two families include the lead and distinguish first-half and match results, pre-match and live',()=>{
  const result={mtype:'1X2',selection:'HOME',line:null};
  const rows=[quote(0,-29,result),quote(1,-24,{...result,period:'H1'})];
  const two=preview(rows);
  assert.deepEqual(drops(two),['-29.0%','-24.0%']);
  assert.match(section(two),/Match result \(1X2\).*Book 0.*Half Time Winner.*Book 1/);
  const mixed=preview([...rows,quote(2,-35,{...result,stage:'live'})]);
  assert.deepEqual(drops(mixed),['-35.0%','-29.0%','-24.0%']);
  assert.match(section(mixed),/Live · .*Book 2.*Pre-match · .*Book 0/);
});

test('Every eligible book competes, including a stronger book in a non-leading contract window',()=>{
  const rows=[quote(0,-14),quote(1,-20,{line:2.5}),quote(2,-38,{line:2.5})];
  const card=preview(rows,{english:false});
  assert.deepEqual(drops(card),['-38.0%']);
  assert.deepEqual(prices(card),[['4.00','2.48']]);
  assert.match(section(card),/Μεγαλύτερη πτώση.*Στο σήμα.*Over 2.5.*Book 2/);
  assert.equal(card.markets,2);
  assert.equal((card.extra.match(/class="book-drop"/g)||[]).length,2);
  assert.equal(section(preview([quote(0,-40),...rows.slice(1)])),'');
  assert.equal(section(preview([quote(0,-18),quote(1,-40),quote(2,-31,{line:2.5})])),'');
  assert.equal(section(preview([quote(0,-27),quote(1,-27,{line:2.5})])),'');
  assert.equal(preview([quote(0,-20)]),null);
});

test('Totals use the verified path, preserve precision at the threshold and never substitute a signal',()=>{
  const rows=[quote(0,-5,{total:-20}),quote(1,-10,{total:-31,mtype:'HDP',line:-.5}),
    quote(2,-49,{total:-19.99,mtype:'COR',line:9.5}),quote(3,-41,{mtype:'CRD',line:2.5}),
    quote(4,-35,{total:3,mtype:'1X2',line:null})];
  const card=preview(rows,{total:true,minimum:20});
  assert.deepEqual(drops(card),['-31.0%','-20.0%']);
  assert.deepEqual(prices(card),[['—','—'],['—','—']]);
  assert.match(section(card),/Top 2 drops.*From opening.*-0.5.*Book 1.*Book 0/);
  assert.deepEqual(drops(preview(rows,{minimum:20})),['-49.0%','-41.0%','-35.0%']);
});

test('Each highlighted price pair follows its own metric, even after prices move beyond the original signal',()=>{
  const rows=[
    quote(1,-12,{of:2.5,ot:2.2,first:2.63,end:2,total:100*(2/2.63-1)}),
    quote(2,-16,{mtype:'HDP',line:-2.5,of:2,ot:1.68,first:2.9,end:2.3,total:100*(2.3/2.9-1)}),
    quote(3,-20,{mtype:'1X2',line:null,of:3,ot:2.4,first:2.5,end:2.08,total:100*(2.08/2.5-1)})
  ];
  const total=preview(rows,{total:true});
  assert.deepEqual(drops(total),['-24.0%','-20.7%','-16.8%']);
  assert.deepEqual(prices(total),[['2.63','2.00'],['2.90','2.30'],['2.50','2.08']]);
  const signal=preview(rows);
  assert.deepEqual(drops(signal),['-20.0%','-16.0%','-12.0%']);
  assert.deepEqual(prices(signal),[['3.00','2.40'],['2.00','1.68'],['2.50','2.20']]);
});

test('Highlight markup escapes feed text, works without the catalogue and ignores expired book observations',()=>{
  const rows=[quote(0,-30),quote(1,-26,{mtype:'HDP',selection:'<bad>',line:0,
    book:'A"><img onerror=alert()>',subject:'<script>bad</script>',wide:true}),
    quote(800,-45,{mtype:'HDP',selection:'<bad>',line:0,subject:'<script>bad</script>',wide:true})];
  const card=preview(rows,{catalogue:false});
  assert.deepEqual(drops(card),['-30.0%','-26.0%']);
  assert.match(section(card),/&lt;bad&gt; 0.*&lt;script&gt;.*&quot;&gt;&lt;img/);
  assert.doesNotMatch(section(card),/<bad>|<img|<script>|Book 800/);
});

test('A 15-book market shows the largest drop, breaking ties by time, with 14 other distinct brands',()=>{
  const rows=Array.from({length:15},(_,i)=>quote(i,[4,7].includes(i)?-35:-18));
  rows.push(quote(30,-45,{book:'Book 4'})); // stale price from the same brand
  const original=structuredClone(rows);
  const card=preview(rows);
  assert.deepEqual(rows,original);
  assert.equal(card.leadBooks,15);
  assert.equal(card.markets,1);
  assert.match(card.summary,/Book 4.*4\.00 → <b>2\.60/);
  assert.equal((card.summary.match(/class="book-drop"/g)||[]).length,1);
  assert.match(card.extra,/^<details class="book-more" data-market="[^"]+"><summary><span>\+14 /);
  assert.equal((card.extra.match(/class="book-drop"/g)||[]).length,14);
  assert.doesNotMatch(card.extra,/title="Book 4"/);
  assert.ok(card.extra.indexOf('Book 0')<card.extra.indexOf('Book 7'));
  const two=preview(rows.slice(0,2));
  assert.equal(two.extra,'');
  assert.equal((two.summary.match(/class="book-drop"/g)||[]).length,2);
});

test('Bookmaker previews follow the drop basis, keep earlier books separate from confirmations and retain market identity',()=>{
  const rows=[quote(0,-30,{total:-17}),quote(10,-21,{total:-19}),quote(900,-20,{total:-37})];
  const signal=preview(rows),total=preview(rows,{total:true});
  assert.match(signal.summary,/title="Book 0"/);
  assert.match(total.summary,/title="Book 900"/);
  assert.match(total.summary,/bd-count">2 .*10′/);
  assert.match(total.extra,/\+2 /);
  const key=card=>card.extra.match(/data-market="([^"]+)"/)[1];
  assert.equal(key(signal),key(total));
  assert.equal(key(signal),key(preview([...rows,quote(-2,-40)])));
  const live=rows.map((r,i)=>({...r,ts:quote(i+2,-25).ts,stage:'live',line:3.5}));
  assert.notEqual(key(signal),key(preview(live)));
  const mixed=preview([...rows,...live]);
  assert.equal((mixed.extra.match(/class="book-more"/g)||[]).length,2);
  assert.match(mixed.extra,/class="drop-extra".*class="book-more"/);
  const unsafe=preview(rows.map(r=>({...r,subject:'"><img src=x>'})));
  assert.doesNotMatch(unsafe.extra,/<img/);
  assert.match(unsafe.extra,/&lt;img/);
});
