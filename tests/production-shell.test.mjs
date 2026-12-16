import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const html=read('index.html'),app=read('app.js');
const scripts=[...html.matchAll(/<script src="\.\/([^"]+)"/g)].map(m=>m[1].split('?')[0]);

test('the live board keeps statistics, league controls and the existing live score refresh',()=>{
  assert.equal(html.includes('<title>SharpLine</title>'),true);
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
