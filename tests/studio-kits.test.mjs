import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../studio-kits.js',import.meta.url),'utf8');

function page(lang='en'){
  const sprites=[];
  const document={
    documentElement:{lang},body:{appendChild(node){sprites.push(node);}},
    getElementById:id=>sprites.find(node=>node.id===id),
    createElementNS(namespace,tag){
      assert.equal(namespace,'http://www.w3.org/2000/svg');
      assert.equal(tag,'svg');
      return {setAttribute(key,value){this[key]=value;}};
    }
  };
  const ctx=vm.createContext({document});
  const load=()=>vm.runInContext(source,ctx);
  load();
  return {sprites,load,document,markup:ctx.studioKits.markup};
}
const game=Object.freeze({sport:'futbol',home:'Anagennisi Karditsas',away:'Nestos Chrisoupolis'});
const references=text=>Array.from(text.matchAll(/(?:href="#|url\(#)([^")]+)/g),m=>m[1]);

test('constant card output reuses a single local sprite across refresh and script reload',()=>{
  const {sprites,markup,load}=page();
  assert.equal(sprites.length,0);
  const html=markup(game);
  assert.match(html,/class="studio-kits" viewBox="0 0 240 144" width="100%" height="100%"/);
  assert.match(html,/role="img" aria-label="Shirts in illustrative team colours"/);
  assert.equal(references(html).length,2);
  assert.ok(html.length<400);
  assert.doesNotMatch(html,/<(?:defs|path|image|style|filter|script)|data:/);
  for(let i=0;i<500;i++){
    assert.equal(html,markup({...game,id:i,score:i,stage:i%2?'pre':'live'}));
    markup({...game,away:'Opponent '+i});
  }
  load();
  assert.equal(html,markup(game));
  assert.equal(sprites.length,1);
  assert.equal(sprites[0]['aria-hidden'],'true');
  assert.equal(sprites[0].width,'0');
  assert.equal(sprites[0].height,'0');
  assert.doesNotMatch(sprites[0].innerHTML,/https?:|<image|<script|<filter|<text|data:|Opponent|Karditsas/);
});

test('team colour and cut follow normalized names independently of role, opponent and sport alias',()=>{
  const {markup}=page();
  const ids=fixture=>references(markup(fixture));
  const [away,home]=ids(game);
  assert.notEqual(home,away);
  assert.deepEqual(ids({sport:'soccer',home:' NÉSTOS - Chrisoupolis',away:'Anagennisi   Karditsas!'}),[home,away]);
  assert.equal(ids({sport:'football',home:game.home,away:'Another side'})[1],home);
  assert.equal(ids({sport:'football',home:'ΑΕΚ Αθήνας',away:'Νίκη'})[1],
    ids({sport:'football',home:'αεκ-αθηνας',away:'ΝΙΚΗ'})[1]);
  assert.equal(page().markup(game),markup(game));
  assert.match(page('el-GR').markup(game),/Φανέλες με ενδεικτικά χρώματα/);
});

test('all supported sports resolve, including aliases, without dangling or repeated SVG IDs',()=>{
  const {sprites,markup}=page();
  const sports=['basket','basketball','tennis','tenis','table_tennis','badminton','squash','hockey',
    'ice_hockey','field_hockey','bandy','floorball','volleyball','gaelic_sports','handball',
    'baseball','cricket','rugby','rugby_league','rugby_union','australian_rules','american_football',
    'esports','snooker','darts','mma','boxing'];
  const outputs=sports.map(sport=>markup({sport}));
  for(const html of outputs){
    assert.equal(references(html).length,1);
    assert.doesNotMatch(html,/kit-\d+|art-v1-cup/);
  }
  assert.equal(markup({sport:'table-tennis'}),markup({sport:'table_tennis'}));
  assert.equal(markup({sport:'basket'}),markup({sport:'basketball'}));
  assert.ok(new Set(outputs).size>=16);
  const defs=sprites[0].innerHTML;
  const ids=Array.from(defs.matchAll(/\bid="([^"]+)"/g),m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  assert.ok(ids.every(id=>id.startsWith('sl-studio-art-v1-')));
  for(const id of references(defs+outputs.join('')+markup(game)+markup(null))){
    assert.ok(ids.includes(id),'missing sprite ID '+id);
  }
});

test('untrusted feed strings only choose internal art, never HTML, URLs or event handlers',()=>{
  const {markup}=page();
  const payload='"><image href="https://invalid.test" onload="bad()">';
  for(const fixture of [null,{}, {sport:payload}, {sport:'__proto__'}, {sport:'constructor'},
    {sport:'soccer',home:payload,away:{toString(){throw Error('Do not coerce')}}}]){
    const html=markup(fixture);
    assert.doesNotMatch(html,/invalid|image href|onload|https:|__proto__|constructor/);
    assert.match(html,/<use href="#sl-studio-art-v1-(?:kit-\d+|cup)"/);
  }
});
