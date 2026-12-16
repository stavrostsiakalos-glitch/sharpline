import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const html=read('index.html'),app=read('app.js');
const scripts=[...html.matchAll(/<script src="\.\/([^"]+)"/g)].map(m=>m[1].split('?')[0]);

test('the live board keeps statistics, league controls and the existing live score refresh',()=>{
  assert.equal(html.includes('<title>OddsEdit — We edit the odds.</title>'),true);
  assert.doesNotMatch(html+app,/preview-readonly|previewReadonly|Classic Preview/);
  assert.match(app,/createClient\(SUPABASE_URL, SUPABASE_ANON, \{ db: \{ schema: 'sharp' \} \}\)/);
  assert.match(app,/if\(!e\.wideOnly\)refreshScore\(e\)/);
  for(const file of ['statistics.js','analytics.js','league-manager.js'])assert.ok(scripts.includes(file),file);
  assert.ok(scripts.indexOf('statistics.js')<scripts.indexOf('analytics.js'));
});
test('all local board assets resolve and the card filters load with their dependencies',()=>{
  for(const name of scripts.concat([...html.matchAll(/href="\.\/([^"?]+\.css)(?:\?[^"]*)?"/g)].map(m=>m[1])))
    assert.ok(read(name).length,name);
  const deps=['price-path.js','app.js','sudden-filter.js','classic-filters.js','pinned-board.js'];
  assert.deepEqual(scripts.filter(name=>deps.includes(name)),deps);
});

test('OddsEdit navigation and both optional charts load with the original board and report',()=>{
  for (const [dependency,consumer] of [
    ['oe-pages.js','quality.js'],['oe-chart.js','match-desk.js'],['oe-rank.js','rank-panel.js'],
    ['classic-filters.js','oe-filters.js'],['pinned-board.js','oe-main.js'],['oe-filters.js','oe-main.js']
  ]) assert.ok(scripts.includes(dependency)&&scripts.indexOf(dependency)<scripts.indexOf(consumer));
  for (const id of ['match-search','sl-top-filter','cf-next-hour','slLanguage','theme','board-count','rows','history-more']) {
    assert.equal(html.split('id="'+id+'"').length,2,id);
  }
  assert.ok(read('oe-main.js').includes('We edit the odds.'));
  assert.ok(read('oe-main.css').includes('prefers-reduced-motion'));
});
