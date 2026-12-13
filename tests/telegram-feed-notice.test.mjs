import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../supabase/functions/sharpline-telegram/index.ts',import.meta.url),'utf8');
const notices=stripTypeScriptTypes(source.slice(source.indexOf('type Notice='),source.indexOf('Deno.serve(')));
const feedText=vm.runInNewContext(notices+'\nfeedText');
const paused={provider:'pinnfeed',down:true,route:'drops',reason:'bandwidth_quota',
  last:'2026-12-13T06:58:02Z',resume:'2026-12-14T00:00:00.134Z'};

test('PinnFeed distinguishes request, data, server and local limits without promising a recovery',()=>{
  const expected={
    daily_quota:'ημερήσιο όριο κλήσεων',bandwidth_quota:'ημερήσιο όριο δεδομένων',
    daily_data_cap:'της δοκιμής',full_board_quota:'πλήρων λήψεων',rate_limited:'συχνότητας',
    http_429:'(429) · άγνωστο όριο',http_401:'(401)',http_403:'(403)',http_5xx:'(5xx)',
    local_call_limit:'δικό του όριο κλήσεων',local_data_limit:'δικό του όριο δεδομένων',
  };
  for(const [reason,description] of Object.entries(expected)){
    const text=feedText([{...paused,reason}]);
    assert.ok(text.includes(description),reason);
    assert.match(text,/🟠 PinnFeed · Πτώσεις/);
    assert.match(text,/Τελευταία ενημέρωση 13\/12,? 08:58/);
    assert.match(text,/Επόμενη προσπάθεια από 14\/12,? 02:00/);
    assert.doesNotMatch(text,/Επανήλθε/);
  }
  const summer=feedText([{...paused,route:'events',resume:'2027-07-12T00:00:00Z'}]);
  assert.match(summer,/Στοιχεία αγώνων/);
  assert.match(summer,/12\/07,? 03:00/);
});

test('Untrusted fields and invalid dates cannot leak into a feed notice or suppress other alerts',()=>{
  for(const reason of [undefined,null,'__proto__','constructor','unknown','secret\nhttps://bad.example']){
    const text=feedText([{...paused,route:'secret',reason,resume:'bad',last:null},
      {...paused,provider:'__proto__',resume:null},{...paused,provider:'1xbet',resume:null}]);
    assert.match(text,/🔴 PinnFeed\nΧωρίς ενημέρωση · άγνωστη αιτία/);
    assert.match(text,/🔴 1xBet · Χωρίς ενημέρωση από 13\/12,? 08:58/);
    assert.doesNotMatch(text,/secret|https:|__proto__|constructor|undefined|όριο|Επόμενη/);
  }
});

test('Only PinnFeed outages carry a reason. A recovery alone is silent and uses the existing acknowledgement',async()=>{
  for(const down of [true,false]){
    const captured=[];
    const notify=vm.runInNewContext(notices+'\nnotifyFeeds',{
      crypto:{randomUUID:()=> 'batch'},
      rpc:async(name,args)=>{
        if(name==='feed_transitions')return [{...paused,down},{...paused,provider:'propline',down:false}];
        captured.push([name,args.p_token,args.p_accepted]);
      },
      send:async(_token,_chat,body,html,thread,silent)=>{
        captured.push([html,thread,silent]);
        assert.match(body,/🟢 PropLine · Επανήλθε/);
        if(down)assert.match(body,/🟠 PinnFeed/);
        else{
          assert.match(body,/🟢 PinnFeed · Επανήλθε/);
          assert.doesNotMatch(body,/όριο|προσπάθεια|Πτώσεις/);
        }
        return {ok:true};
      },
    });
    await notify('test',1);
    assert.deepEqual(captured,[[false,undefined,!down],['feed_ack','batch',true]]);
  }
});
