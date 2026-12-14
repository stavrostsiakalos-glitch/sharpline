// Generate an isolated rollback-only PostgreSQL 17 regression.
// node tests/propline-stream-pages.mjs | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const setup=read('collector-request-identity.sql').split('/*REQUEST_IDENTITY*/');
if(setup.length!==2)throw Error('Missing or nonunique collector setup');
const sql=[
 setup[0],
 read('../supabase/migrations/20261214113052_collector_request_identity.sql'),
 read('../supabase/migrations/20261214113222_propline_stream_pages.sql'),
 read('propline-stream-pages.sql')
].join('\n')
 .replace(/\b(sharp|net|vault)\./gi,'pg_temp.')
 .replace(/create (?:unlogged )?table pg_temp\./gi,'create temp table pg_temp.')
 .replace(/from public,anon,authenticated(?:,service_role)?;/gi,'from public;')
 .replace(/pg_try_advisory_xact_lock\(62636(?:59|94|98)\)/g,'true')
 .replace(/^ perform pg_advisory_xact_lock\(62636(?:59|94|98)\);$/gm,' null;');
if(!/^begin;/im.test(sql)||!/rollback;\s*$/i.test(sql)||
   /\b(sharp|net|vault|cron)\.|\bnotify pgrst|\bcommit;|advisory_xact_lock/i.test(sql))throw Error('Not isolated');
process.stdout.write(sql);
