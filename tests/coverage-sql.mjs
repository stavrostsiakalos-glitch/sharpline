// Emit a self-contained, rollback-only scenario for a disposable PostgreSQL 17
// database. Example command
// node tests/coverage-sql.mjs directory | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const migration=part=>read('../supabase/migrations/'+part+'.sql');
const isolate=sql=>sql.replace(/\b(sharp|net|vault)\./gi,'pg_temp.')
  .replace(/pg_try_advisory_xact_lock\(6263698\)/g,'true')
  .replace(/security definer/gi,'security invoker')
  .replace(/notify pgrst,\s*'reload schema';/ig,'')
  .replace(/revoke all on function pg_temp\.[^;]+;/gi,'');
const marker=(source,tag,body)=>{
  if(source.split(tag).length!==2||!body?.trim())throw Error('Missing or nonunique '+tag);
  return source.replace(tag,()=>body);
};
function scenario(name){
  if(name==='propline'){
    const sql=migration('20261213182708_propline_independent');
    // No dispatch function or access to the HTTP extension.
    return marker(read('propline-independent.sql'),'/*PL_MIGRATION*/',sql.split('CREATE OR REPLACE FUNCTION sharp.gr_tick()')[0]);
  }
  if(name==='five'){
    const parser=read('../supabase/migrations/20261212211655_sharpline_five_half_prices.sql')
      .match(/create function sharp\.five_parse\([\s\S]*?\$\$;/i)?.[0];
    if(!parser)throw Error('Missing baseline parser');
    return marker(read('five-independent.sql'),'/*MIGRATION*/',parser+'\n'+migration('20261213182801_five_independent'));
  }
  if(name==='oddslink')return marker(read('oddslink-independent.sql'),'/*MIGRATION*/',migration('20261213182959_oddslink_independent'));
  if(name==='directory'){
    const setup=scenario('oddslink').split('insert into pg_temp.events(ext_key,sport,league,home,away,start_ts)')[0]
      .split("set local statement_timeout='10s';")[1];
    return marker(marker(read('priced-directory.sql'),'/*ODDSLINK_SETUP*/',setup),'/*DIRECTORY*/',migration('20261213183016_independent_directory'));
  }
  throw Error('Select propline, five, oddslink or directory');
}
const sql=isolate(scenario(process.argv[2]));
if(!/\bbegin;/i.test(sql)||!/rollback;\s*$/i.test(sql)||/\b(sharp|net|vault|cron)\.|\bnotify pgrst|\bcommit;/i.test(sql))throw Error('Unexpected non-isolated SQL');
process.stdout.write(sql);
