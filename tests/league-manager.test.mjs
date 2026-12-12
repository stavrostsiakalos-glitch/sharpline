import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../league-scope.js',import.meta.url),'utf8');
const chile={sport:'futbol',league:'Chile Primera B'};
const unknown={sport:'futbol',league:'Νέα λίγκα | "A" / 2026'};
const other={...unknown,sport:'basket'};
const key=e=>JSON.stringify([e.sport,e.league]);
const favorite=(lists,e)=>lists.favorites.has(lists.key(e));
const snapshot=lists=>Array.from(lists.snapshot(),row=>Array.from(row)).sort();
function memory(initial={}){
  const data=new Map(Object.entries(initial));
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
}
function open(storage=memory()){
  // Reload the script as well as the lists to rule out accidental persistence via its cache.
  const env={module:{exports:{}}};
  const scope=vm.runInNewContext(source+'\nleagueScope',env);
  assert.equal(scope,env.module.exports);
  return scope.createLists(storage);
}

test('Automatic decisions can be overridden and restored without changing the source classification',()=>{
  const lists=open();
  assert.equal(lists.lower(chile),true);
  assert.equal(lists.lower(unknown),false);
  assert.equal(lists.override(unknown),'auto');
  assert.deepEqual(snapshot(lists),[]);
  lists.edit([chile],'lower','out');
  lists.edit([unknown],'lower','in');
  assert.equal(lists.lower(chile),false);
  assert.equal(lists.lower(unknown),true);
  assert.equal(lists.override(chile),'out');
  assert.equal(lists.override(unknown),'in');
  lists.edit([chile,unknown],'lower','auto');
  assert.equal(lists.lower(chile),true);
  assert.equal(lists.lower(unknown),false);
  assert.deepEqual(snapshot(lists),[]);
});

test('Legacy stars and per-sport overrides persist independently across a fresh page load',()=>{
  const storage=memory({'sl-leagues':JSON.stringify([key(chile)]),'sl-board':'existing board settings'});
  const lists=open(storage);
  assert.equal(lists.key(chile),key(chile));
  assert.ok(favorite(lists,chile));
  lists.edit([chile],'lower','out');
  lists.edit([unknown],'lower','in');
  lists.edit([other],'favorite',true);
  assert.ok(storage.getItem('sl-lower-overrides'));
  const saved=open(storage);
  assert.deepEqual(snapshot(saved),[
    [chile.sport,chile.league,true,'out'],
    [unknown.sport,unknown.league,false,'in'],
    [other.sport,other.league,true,'auto']
  ].sort());
  assert.equal(saved.lower(chile),false);
  assert.equal(saved.lower(unknown),true);
  assert.equal(saved.lower(other),false);
  assert.equal(favorite(saved,unknown),false);
  assert.equal(favorite(saved,other),true);
  saved.edit([chile,other],'favorite',false);
  const unstarred=open(storage);
  assert.equal(unstarred.favorites.size,0);
  assert.equal(unstarred.override(chile),'out');
  assert.equal(unstarred.override(unknown),'in');
  assert.equal(storage.getItem('sl-board'),'existing board settings');
});

test('One undo restores a whole group, including previous manual decisions, and survives reload',()=>{
  const storage=memory(),lists=open(storage);
  lists.edit([unknown],'lower','in');
  lists.edit([other,chile],'favorite',true);
  const before=snapshot(lists);
  lists.edit([unknown,chile],'lower','out');
  assert.equal(lists.lower(unknown),false);
  assert.equal(lists.lower(chile),false);
  lists.undo();
  assert.deepEqual(snapshot(lists),before);
  assert.deepEqual(snapshot(open(storage)),before);
  lists.edit([other,chile],'favorite',false);
  lists.undo();
  assert.deepEqual(snapshot(open(storage)),before);
});

test('A read-only browser still lets the user edit both lists in memory',()=>{
  const fail=()=>{throw new Error('Storage write blocked')};
  const storage={...memory({'sl-leagues':JSON.stringify([key(chile)])}),setItem:fail,removeItem:fail};
  const lists=open(storage);
  lists.edit([unknown],'lower','in');
  lists.edit([unknown],'favorite',true);
  assert.ok(lists.lower(unknown));
  assert.ok(favorite(lists,unknown));
  assert.ok(favorite(lists,chile));
  const reloaded=open(storage);
  assert.equal(reloaded.lower(unknown),false);
  assert.equal(favorite(reloaded,unknown),false);
});

test('Invalid saved JSON leaves the automatic classifier usable',()=>{
  const lists=open(memory({'sl-leagues':'{','sl-lower-overrides':'null'}));
  assert.equal(lists.lower(chile),true);
  assert.equal(lists.lower(unknown),false);
  assert.equal(lists.override(chile),'auto');
  assert.deepEqual(snapshot(lists),[]);
});

const manager=readFileSync(new URL('../league-manager.js',import.meta.url),'utf8');
test('A directory failure keeps cached league names, retries and never touches price storage',async()=>{
 const code=manager.slice(manager.indexOf('  const directoryKey='),manager.indexOf('  function open(next'));
 const storage=memory({'sl-league-directory-v1':JSON.stringify({at:Date.now()-400000,data:[['futbol','Chile Primera B']]})});
 const catalog=new Set(),pending=[];
 let calls=0;
 const env={localStorage:storage,request:1,loadedAt:0,loading:true,failed:false,visible:()=>true,
  events:[],leagueScope:{named:e=>!!e.league},put:e=>catalog.add(e.league),populate(){},draw(){},
  setTimeout:(f,ms)=>{if(ms<9000)pending.push(f);},clearTimeout(){},AbortController,
  sb:{rpc(name){assert.equal(name,'league_directory');return {abortSignal:async()=>++calls===1?
   {error:{status:500}}:{data:[['futbol','Italy Serie B']]}};}}};
 vm.runInNewContext(code,env);
 env.readNames();
 assert.ok(catalog.has(chile.league));
 await env.getDirectory(1,0);
 assert.equal(pending.length,1);assert.equal(catalog.size,1);
 await pending.shift()();
 assert.equal(env.loading,false);assert.equal(env.failed,false);assert.ok(catalog.has('Italy Serie B'));
 assert.equal(storage.getItem('sl-leagues'),null);
 assert.deepEqual(JSON.parse(storage.getItem('sl-league-directory-v1')).data,[['futbol','Italy Serie B']]);
 await env.getDirectory(0,0);
 assert.equal(calls,2);
});
