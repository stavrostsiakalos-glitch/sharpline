// Only run on an empty, disposable PostgreSQL cluster.
// node tests/stats-rotation.mjs supabase/migrations/<timestamp>_stats_rotation.sql | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const fixture=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const sql=process.argv[2]?readFileSync(process.argv[2],'utf8'):fixture('../supabase/migrations/20261216111815_sharpline_sports_result_rotation.sql');
console.log(fixture('rotation.before.sql'),sql,fixture('rotation.after.sql'));
