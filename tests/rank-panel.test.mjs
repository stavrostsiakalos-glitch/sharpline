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
 const panel=window.rankPanel,settings={limit:1,min:30},calls=[];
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
 change('limit',3);change('threshold',100);
 assert.deepEqual(settings,{limit:3,min:100});
 assert.equal(host.elements('rp-row').length,2,'badge settings are distinct from report filters');
 panel.clear();
 assert.doesNotMatch(host.text,/Cup|Other/);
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
