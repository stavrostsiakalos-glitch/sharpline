import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');

function page(href,storage){
 const btn={setAttribute(){}},node={data:' Κλειστές αγορές ',parentElement:{tagName:'BUTTON'}};
 const document={documentElement:{},getElementById:()=>btn,querySelectorAll:()=>[],
  createTreeWalker:()=>({nextNode(){if(this.currentNode)return false;return this.currentNode=node}})};
 const ctx={URL,document,NodeFilter:{SHOW_TEXT:4},localStorage:storage,history:{replaceState(s,t,u){ctx.location.href=u.href}},
  location:{href,replace(u){this.href=u}}};
 ctx.window=ctx;
 vm.runInNewContext(read('language.js'),ctx);
 return {btn,node,ctx};
}
test('EN and EL switch preserves the fixture and does not touch filters',()=>{
 const values=new Map([['sl-board','saved']]), storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
 const url='https://example.test/?lang=en#match/2';
 const en=page(url,storage);
 assert.equal(en.node.data,' Suspensions ');
 assert.equal(en.ctx.slText('Γηπεδούχος'),'Home');
 assert.equal(en.ctx.location.href,'https://example.test/#match/2');
 const next=page(en.ctx.location.href,storage);assert.equal(next.btn.textContent,'EL');
 next.btn.onclick();const el=page(next.ctx.location.href,storage);
 assert.equal(el.node.data,' Κλειστές αγορές ');assert.equal(el.btn.textContent,'EN');
 assert.equal(values.get('sl-board'),'saved');
});
test('the market closure button and heading share one Greek and one English label',()=>{
 const html=read('index.html');
 const {ctx}=page('https://example.test/?lang=en',{setItem(){},getItem(){}});
 for(const id of ['viewPauses','pauseHeading']){
  const label=html.match(new RegExp('id="'+id+'"[^>]*>([^<]+)<'))?.[1];
  assert.equal(label,'Κλειστές αγορές');
  assert.equal(ctx.slText(label),'Suspensions');
 }
 assert.equal(ctx.slText('Έκλεισε'),'Suspension');
 assert.equal(ctx.slText('Άνοιξε ξανά'),'Reopened');
 assert.equal(ctx.slText('Ακόμα κλειστές'),'Still suspended');
 assert.equal(ctx.slText('Κλείσιμο'),'Close');
});
test('all dynamic labels and placeholders have English entries',()=>{
 const {ctx}=page('https://example.test/?lang=en',{setItem(){},getItem(){}});
 const html=read('index.html');
 for(const [,name] of html.matchAll(/src="\.\/([^"?]+\.js)(?:\?[^"]*)?"/g)){
  if(name==='language.js')continue;
  for(const [,key] of read(name).matchAll(/slText\('([^']+)'\)/g))assert.doesNotMatch(ctx.slText(key),/[\u0370-\u03ff]/,key);
 }
 for(const [,t] of html.matchAll(/(?:placeholder|title|aria-label)="([^"]+)"/g))assert.doesNotMatch(ctx.slText(t),/[\u0370-\u03ff]/,t);
 const report=html.split('<section id="aLeagues"')[1].split('</section>')[0];
 for(const [,t] of report.matchAll(/>([^<>]+)</g))assert.doesNotMatch(ctx.slText(t.trim()),/[\u0370-\u03ff]/,t);
});
