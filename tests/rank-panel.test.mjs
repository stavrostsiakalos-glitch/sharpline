import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import rank from '../prematch-rank.js';
import learning from '../prematch-learning.js';
import stats from '../statistics.js';

const source=readFileSync(new URL('../rank-panel.js',import.meta.url),'utf8');
// Minimal offline DOM for the private report, without a network or storage.
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.dataset={};this.className=''}
 append(...xs){this.children.push(...xs)}
 replaceChildren(...xs){this.children=xs}
 add(x){this.append(x)}
 setAttribute(name,value){this.attributes[name]=value}
 get all(){return [this,...this.children.flatMap(x=>x.all||[])]}
 get text(){return [this.textContent,...this.children.map(x=>typeof x==='object'?x.text:x)].join(' ')}
 elements(cls){return this.all.filter(x=>x.className.split(' ').includes(cls))}
 querySelector(q){
  if(q==='.rp-row[aria-expanded=true]')return this.elements('rp-row').find(x=>x.attributes['aria-expanded']==='true');
  if(q==='summary')return this.all.find(x=>x.tag===q);
  return this.elements(q.slice(1))[0];
 }
 contains(){return false}
 focus(){}
 scrollIntoView(){}
}
function page(slEnglish=false){
 const host=new Element('div');
 const window={slEnglish,prematchRank:rank,prematchLearning:learning};
 const document={createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment')};
 vm.runInNewContext(source,{window,document,Option:class extends Element{
  constructor(text,value){super('option');this.textContent=text;this.value=value}
 }});
 const panel=window.rankPanel,settings={},calls=[];
 panel.mount(host,{...stats,showDetails:(list,title)=>calls.push({list,title}),
  settingsChanged:v=>Object.assign(settings,v),getSettings:()=>Object.freeze({...settings})});
 function change(key,value){
  const n=host.all.find(x=>x.dataset.filter===key);
  if(n.type==='checkbox')n.checked=value;else n.value=String(value);
  n.onchange();
 }
 return {host,panel,settings,calls,change};
}
let id=0;
function batch(l,n,o,extra={}){
 return Array.from({length:n},()=>({origin:'board',l,s:'futbol',sport:'Football',
  c:[++id,'pre','FT','1X2','HOME',null],o,r:{score:'2-1'},at:'2026-12-10 23:59',t:'2026-12-11 00:01',...extra}));
}
const today='2026-12-16';
test('The selected odds badge opens that exact range and keeps other ranges in that league visible',()=>{
 const {panel,host,settings,calls,change}=page(true);
 panel.update({rows:[...batch('Cup',30,1.9),...batch('Cup',40,2.1),...batch('Other',60,1.8),
  ...batch('Cup',50,1.81,{origin:'mine'}),...batch('Cup',50,1.89,{origin:'legacy'})],today});
 assert.equal(host.elements('rp-row').length,0);
 panel.open({by:'band',sport:'futbol',league:'Cup',band:'1.70 – <2.00',min:30});
 assert.equal(host.elements('rp-row').length,2);
 assert.match(host.querySelector('.rp-row[aria-expanded=true]').text,/1\.70 – <2\.00/);
 host.querySelector('.rp-view').onclick();
 assert.equal(calls[0].list.length,30);
 assert.equal(calls[0].title,'Cup · 1.70 – <2.00');
 const field=key=>host.all.find(x=>x.dataset.filter===key);
 assert.equal(field('limit').value,'5');
 assert.equal(field('priceLimit').value,'1');
 assert.deepEqual(field('limit').children.map(x=>x.value),['1','3','5','0']);
 assert.deepEqual(field('priceLimit').children.map(x=>x.value),['1','3','0']);
 change('limit',3);change('threshold',100);
 assert.deepEqual(settings,{limit:3,priceLimit:1,min:100});
 change('priceLimit',3);change('limit',0);
 assert.deepEqual(settings,{limit:0,priceLimit:3,min:100});
 change('priceLimit',0);change('limit',5);
 assert.deepEqual(settings,{limit:5,priceLimit:0,min:100});
 assert.equal(host.elements('rp-row').length,2,'badge settings are distinct from report filters');
 panel.clear();
 assert.doesNotMatch(host.text,/Cup|Other/);
});
test('The independent sport list uses 90 days of graded board results and preserves analysis filters',()=>{
 const {panel,host,change,calls}=page();
 const rows=[...batch('A',30,1.8),...batch('B',5,1.8),...batch('C',1,3),...batch('D',1,1.5),
  ...batch('E',1,2,{r:{score:'0-1'}}),...batch('F',5,2,{r:{score:'0-1'}}),
  ...batch('Old',40,4,{at:'2026-09-17 01:04'}),...batch('Pending',60,1.7,{r:null}),
  ...batch('Other',50,2,{origin:'mine'}),...batch('A',3,2.1,{s:'tennis',sport:'Tennis',r:{score:'6-4,6-4'}})];
 panel.update({rows,today});
 const pane=host.querySelector('.rp-panel');
 pane.open=true;pane.ontoggle();
 const leaders=()=>host.elements('rp-leader');
 assert.equal(leaders().length,5);
 assert.match(leaders()[0].text,/A.*\+24,00.*30/);
 assert.doesNotMatch(leaders()[0].text,/Μικρό δείγμα/);
 assert.match(leaders()[1].text,/B.*Μικρό δείγμα.*\+4,00.*5/);
 assert.match(leaders()[4].text,/E.*Ζημία.*-1,00/);
 change('band','2,00 – <2,50');change('min',100);change('days',7);
 assert.equal(host.elements('rp-row').length,0);
 assert.equal(leaders().length,5);
 change('topSport','tennis');
 assert.equal(leaders().length,1);
 assert.match(leaders()[0].text,/\+3,30/);
 assert.match(host.text,/όλες οι λίγκες με αποτελέσματα/);
 leaders()[0].onclick();
 assert.equal(leaders()[0].attributes['aria-expanded'],'true');
 assert.match(host.querySelector('.rp-detail').text,/2,00 – <2,50/);
 host.querySelector('.rp-view').onclick();
 assert.equal(calls[0].title,'A · Όλα τα εύρη');
 assert.equal(calls[0].list.length,3);
 assert.ok(calls[0].list.every(x=>x.s==='tennis'));
 for(const [key,val] of [['band','2,00 – <2,50'],['days','7'],['min','100'],['sport','']]){
  assert.equal(host.all.find(x=>x.dataset.filter===key).value,val);
 }
 panel.update({rows:[],today});
 assert.equal(leaders().length,0);
 assert.match(host.text,/Δεν υπάρχουν ακόμη αποτελέσματα/);
 panel.clear();
 assert.equal(host.elements('rp-top').length,0);
});
test('League drill-down ranks only pre-match data in the selected sport and calendar window',()=>{
 const {panel,host,change}=page();
 const name='<b>Ακτή</b>';
 panel.update({rows:[...batch(name,32,1.9),...batch(name,40,2.1,{at:'2026-12-09 23:59'}),
  ...batch('Other',35,1.7),...batch(name,38,2.8,{s:'tennis',r:{score:'6-4,6-4'}}),
  ...batch('Live',35,3,{c:[123,'live','FT','1X2','HOME',null]})],today});
 panel.open({by:'league',sport:'futbol',league:name,min:30});
 assert.equal(host.elements('rp-row').length,2);
 const current=()=>host.querySelector('.rp-row[aria-expanded=true]');
 assert.ok(current().text.includes(name));
 assert.match(current().text,/72 \/ 72/);
 assert.match(current().text,/2,00 – <2,50/);
 assert.equal(host.all.filter(x=>x.tag==='b').length,0,'feed name is text');
 change('days',7);
 assert.match(host.elements('rp-row')[0].text,/32 \/ 32/);
 assert.match(host.elements('rp-row')[0].text,/1,70 – <2,00/);
 change('min',50);
 assert.equal(host.elements('rp-row').length,0);
});
test('Football opens first, and a sport with no confirmed score remains selectable without fictional ranks',()=>{
 const {host,panel,change}=page();
 const rows=[...batch('Basket',36,2.1,{s:'basket',sport:'Basketball',r:null}),
  ...batch('Volleys',2,1.8,{s:'volleyball',sport:'Volleyball',r:{score:'25-23,25-15,25-21'}}),
  ...batch('Football Cup',1,1.8)];
 panel.update({rows,today});panel.open();
 assert.equal(host.all.find(x=>x.dataset.filter==='topSport').value,'futbol');
 assert.equal(host.elements('rp-leader').length,1);
 change('topSport','basket');assert.equal(host.elements('rp-leader').length,0);
 assert.match(host.text,/36 σήματα/);
 change('topSport','volleyball');
 assert.match(host.elements('rp-leader')[0].text,/Volleys/);
});
