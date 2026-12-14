// Generate a rollback-only PostgreSQL regression. No provider or extension access.
// node tests/collector-request-identity.mjs | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const scenario=read('collector-request-identity.sql');
const source=read('../supabase/migrations/20261214113052_collector_request_identity.sql');
const marker='/*REQUEST_IDENTITY*/';
if(scenario.split(marker).length!==2)throw Error('Missing or nonunique marker');
const sql=scenario.replace(marker,()=>source)
 .replace(/\b(sharp|net|vault)\./gi,'pg_temp.')
 .replace(/create unlogged table pg_temp\./gi,'create temp table pg_temp.')
 .replace(/from public,anon,authenticated(?:,service_role)?;/gi,'from public;')
 .replace(/pg_try_advisory_xact_lock\(62636(?:59|94|98)\)/g,'true')
 .replace(/^ perform pg_advisory_xact_lock\(62636(?:59|94|98)\);$/gm,' null;');
if(!/\bbegin;/i.test(sql)||!/rollback;\s*$/i.test(sql)||
   /\b(sharp|net|vault|cron)\.|\bnotify pgrst|\bcommit;|\badvisory_xact_lock/i.test(sql))throw Error('Not isolated');
process.stdout.write(sql);
