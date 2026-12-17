// PostgreSQL 17 in a disposable database. Run with ON_ERROR_STOP.
// node tests/market-sql.mjs series | psql -v ON_ERROR_STOP=1
import {readFileSync} from 'node:fs';
const read = file=>readFileSync(new URL(file,import.meta.url),'utf8');
const specs = new Map([
  ['series',[0,'MARKET_SERIES']],
  ['propline',[1,'PL_MARKETS']],
  ['five',[2,'MIGRATION']],
  ['periods',[3,'PERIODS']],
]);
const task=process.argv[2];
if(!specs.has(task))throw Error('Choose series, propline, five or periods');
const [i,key]=specs.get(task);
const marker='/*'+key+'*/';
const scenario=read('market-'+task+'.sql').replace('select true as tested;',marker=>
  task==='series'?read('market-prices-fast.sql')+'\n'+read('market-directory-current.sql')+'\n'+marker:marker);
// Never include the scheduler or provider dispatch in a test.
const migration=read('../supabase/migrations/2026121321000'+i+'_market_'+task+'.sql').split('CREATE OR REPLACE FUNCTION sharp.gr_tick()')[0]
  +(task==='series'?[
    '20261213210004_market_drop_filters','20261213210005_market_drop_options',
    '20261213210006_market_confirmations','20261213210007_market_native_groups',
    '20261213220000_market_label_filters','20261213223000_market_team_totals',
    '20261216135827_sharpline_market_prices_targeted',
    '20261217195136_sharpline_current_market_directory'
  ].map(name=>'\n'+read('../supabase/migrations/'+name+'.sql')).join(''):'');
if(scenario.split(marker).length!==2)throw Error('Missing or nonunique marker');
const result=scenario.replace(marker,()=>migration)
  .replace(/\bsharp\./gi,'pg_temp.')
  .replace(/net\._http_response/g,'pg_temp._http_response')
  .replace(/pg_try_advisory_xact_lock\(6263694\)/g,'true')
  .replace(/^create table /gmi,'create temp table ')
  .replace(/^(revoke |grant |notify ).*$/gmi,'')
  .replace(/security definer/gi,'security invoker');
if(!/\bbegin;/i.test(result)||!/rollback;\s*$/i.test(result)||
   /\b(sharp|net|vault|cron|public)\.|\bnotify pgrst|\bcommit;/i.test(result))throw Error('Unexpected non-isolated SQL');
process.stdout.write(result);

