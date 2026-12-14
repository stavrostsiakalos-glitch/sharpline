// PropLine has occasionally interchanged the two Pinnacle tennis prices
// without changing the players' names. Never guess which player is correct.
(() => {
  'use strict';
  const contract = r => r.book === 'PINNACLE_PL' && r.stage === 'pre' &&
    r.period === 'FT' && r.mtype === '1X2' && r.line == null && r.lf == null &&
    r.lt == null && !r.subject && !r.variant && !r.incident &&
    (!r.baselineStage || r.baselineStage === 'pre') &&
    (r.selection === 'HOME' || r.selection === 'AWAY');
  const crosses = (a,b) => Math.min(a,b) > 1 && Math.min(a,b) < 2 &&
    Math.max(a,b) >= 2 * Math.min(a,b) && Number.isFinite(Math.max(a,b));
  // Allow small quote drift and rounding on conversion from American odds.
  const close = (a,b) => Math.abs(a-b) <= (Math.min(a,b) < 2 ? .01 : .02*Math.min(a,b));
  const mirrored = (before,after) => crosses(before.HOME,after.HOME) &&
    crosses(before.AWAY,after.AWAY) && (before.HOME > before.AWAY) !== (after.HOME > after.AWAY) &&
    close(before.HOME,after.AWAY) && close(before.AWAY,after.HOME);
  const stamp = r => Date.parse(r.collectedAt || r.ts);

  // Pair only rows from one exact collection, never by proximity or display name.
  function snapshots(rows, moves) {
    const groups = new Map();
    for (const r of rows) {
      if (!contract(r)) continue;
      const id = moves ? r.sourceId : r.event_id, ts = moves ? r.collectedAt : r.ts;
      if (!Number.isFinite(Date.parse(ts))) continue;
      if (!groups.has(id)) groups.set(id,new Map());
      const byTime = groups.get(id);
      if (!byTime.has(ts)) byTime.set(ts,{at:Date.parse(ts),before:{},after:{},base:r.baselineAt});
      const s = byTime.get(ts), side = r.selection;
      const after = Number(moves ? r.ot : r.odds), before = Number(r.of);
      if ((side in s.after && (s.after[side] !== after || (moves && s.before[side] !== before))) ||
          (moves && s.base !== r.baselineAt)) s.invalid = true;
      s.after[side] = after;
      if (moves) s.before[side] = before;
    }
    return groups;
  }
  function create(read, refresh) {
    const swaps = new Map(), checked = new Map(), queue = new Map(), pending = new Map();
    let timer = null;
    function learn(rows,moves) {
      for (const [id,group] of snapshots(rows,moves)) {
        let prior = null, flip = null;
        for (const s of [...group.values()].sort((a,b)=>a.at-b.at)) {
          if (s.invalid || !(s.after.HOME>1 && s.after.AWAY>1)) { prior = flip = null; continue; }
          const before = moves ? s.before : prior;
          if (before && mirrored(before,s.after)) flip = {before,at:s.at};
          else if (moves || !flip || !close(s.after.HOME,flip.before.AWAY) ||
                   !close(s.after.AWAY,flip.before.HOME)) flip = null;
          prior = s.after;
          // An opening signal can be logged again with no new line move.
          if (flip) {
            if (!swaps.has(id)) swaps.set(id,new Map());
            swaps.get(id).set(s.at,{...flip,after:s.after});
          }
        }
      }
    }
    function schedule() {
      if (timer === null && !pending.size && queue.size) timer = setTimeout(flush,40);
    }
    async function flush() {
      timer = null;
      for (const [id,at] of queue) {
        pending.set(id,at); queue.delete(id);
        if (pending.size === 8) break;
      }
      let failed = false;
      try { learn(await read([...pending.keys()]),false); }
      catch { failed = true; }
      const until = Date.now() + (failed ? 60000 : 300000);
      for (const [id,at] of pending) checked.set(id,{at,until});
      pending.clear();
      schedule();
      refresh();
    }
    function blocks(r,sport,from=r.of,to=r.ot,ts,base=r.baselineAt) {
      if (sport !== 'tennis' || !contract(r) || !crosses(from,to)) return false;
      if (ts == null) ts = stamp(r);
      const id = r.sourceId;
      if (!Number.isSafeInteger(id) || id<=0 || id>=2**52 || !Number.isFinite(ts)) return false;
      const known = swaps.get(id);
      // Wide quotes use provider collection time, legacy records use the save time.
      const match = s => s && !(Date.parse(base)>=s.at) &&
        close(from,s.before[r.selection]) && close(to,s.after[r.selection]);
      if (match(known?.get(ts))) return true;
      if (r.wide && known) for (const [t,s] of known) {
        if (Math.abs(t-ts)<=90000 && match(s)) return true;
      }
      // Size alone is never a veto. Hold the candidate for one bounded read,
      // then release it if there is no reciprocal pair (including read failure).
      const last = checked.get(id);
      if (last && last.at>=ts && last.until>Date.now()) return false;
      if (!(pending.get(id)>=ts)) queue.set(id,Math.max(ts,queue.get(id)||0));
      schedule();
      return true;
    }
    function inspect(rows,sport) {
      if (sport !== 'tennis') return rows;
      learn(rows,true);
      return rows.filter(r=>!blocks(r,sport));
    }
    function suspectQuote(q) {
      if (!contract(q)) return false;
      const pair = swaps.get(q.event_id)?.get(Date.parse(q.ts));
      return !!pair && close(q.odds,pair.after[q.selection]);
    }
    return {inspect,blocks,suspectQuote,hasSwap:id=>swaps.has(id)};
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports={create}; return; }
  globalThis.sideIntegrity = create(async ids=>{
    const {data,error} = await boardRead(signal=>sb.from('ticks')
      .select('event_id,book,stage,period,mtype,selection,line,odds,ts')
      .in('event_id',ids).eq('book','PINNACLE_PL').eq('stage','pre')
      .eq('period','FT').eq('mtype','1X2').is('line',null)
      .order('ts',{ascending:false}).limit(1000).abortSignal(signal),4500);
    if (error) throw error;
    return data;
  },()=>{alertCache.clear();renderRows(false,true);renderDetail();});
})();
