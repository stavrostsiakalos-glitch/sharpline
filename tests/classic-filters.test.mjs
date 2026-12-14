import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const app=read('app.js');
const slice=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const p=vm.runInNewContext(read('filter-profiles.js'));
test('price limits accept Greek decimal commas or a single bound and reject misleading ranges',()=>{
 const parse=(...a)=>JSON.parse(JSON.stringify(p.range(...a)));
 assert.deepEqual(parse('1,60','3.00'),{min:1.6,max:3});
 assert.deepEqual(parse('','1,69'),{min:null,max:1.69});
 assert.deepEqual(parse('1.60',''),{min:1.6,max:null});
 assert.deepEqual(parse('1.60','1.60'),{min:1.6,max:1.6});
 for(const x of [['a',3],[3,2],['-1',3],['1.0.0',3],['1e2',300],[0,1]])assert.equal(parse(...x),null);
});
test('saved presets retain only active scope, never mutate nested filters or other tabs',()=>{
 const rules={minDrop:18,cardOddsMin:1.6,cardOddsMax:3,markets:['HDP'],books:['CROWN'],
  dropMarket:{period:'1H',line:-0.25},worldRules:{books:null,excludedBooks:['PINNACLE']},other:'no'};
 const profile=p.pick(rules,true),personal=p.pick(rules,false);
 assert.ok(!('books' in profile)&&!('markets' in profile)&&!('other' in profile));
 assert.ok(!('worldRules' in personal));
 assert.equal(personal.books[0],'CROWN');
 rules.dropMarket.line=2.5;rules.worldRules.excludedBooks.length=0;
 assert.equal(profile.dropMarket.line,-0.25);
 assert.equal(profile.worldRules.excludedBooks[0],'PINNACLE');
 assert.equal(personal.cardOddsMin,1.6);
});
test('named filters round-trip, update and delete without replacing other profiles',()=>{
 const db=new Map(),store={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)};
 const first={phase:'pre',sport:'futbol',rules:{minDrop:10}};
 p.change(store,'  My   preset   ',first);
 p.change(store,'__proto__',first);
 p.change(store,'My preset',{...first,rules:{minDrop:20}});
 assert.equal(p.list(store).length,2);
 assert.equal(p.list(store)[0].value.rules.minDrop,20);
 assert.equal(p.list(store)[1].value.rules.minDrop,10);
 p.change(store,'My preset',null);
 assert.equal(p.list(store).length,1);
 assert.equal(p.list(store)[0].name,'__proto__');
 assert.throws(()=>p.change(store,' ',first));
 assert.equal(p.list({getItem(){throw Error()}}).length,0);
});
test('Before drop and company choices apply in both scopes without leaking across them',()=>{
 const c={world:true,F:{markets:['1X2'],books:['CROWN'],oddsMin:1.6,oddsMax:3},worldOn:()=>c.world};
 vm.runInNewContext([slice('const bookOn=','function fmtKick'),slice('function selectBooks','function bindBookPicker')].join('\n'),c);
 const show=(book,odds_from=2)=>c.passMarket({mtype:'1X2',book,odds_from},'futbol');
 c.selectBooks(['CROWN'],false,false);
 Object.assign(c.pickerScope(),{oddsMin:2,oddsMax:3});
 assert.equal(show('CROWN'),false);
 for(const x of [2,3])assert.equal(show('NEW',x),true);
 for(const x of [1.99,3.01])assert.equal(show('NEW',x),false);
 c.world=false;
 assert.equal(show('CROWN',1.6),true);
 assert.equal(show('NEW'),false);
 c.selectBooks([],true,true);c.world=true;
 assert.equal(show('CROWN'),false);
 assert.equal(show('NEW'),true);
});
