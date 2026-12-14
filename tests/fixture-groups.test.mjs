import test from 'node:test';
import assert from 'node:assert/strict';
import fixtureGroups from '../fixture-groups.js';

const crown=Object.freeze({id:62,ext_key:'is:256',sport:'futbol',league:'SSDrfef',home:'Tudelano',away:'Ue Olot',
  status:'pre',start_ts:'2026-12-13T11:00:00Z'});
const movi=Object.freeze({...crown,id:45,ext_key:'movi:36',league:'Spain Segunda Division RFEF Group 2',
  away:'UE Olot',start_ts:'2026-12-13T13:00:00+02:00'});
const xbet=Object.freeze({...movi,id:50,ext_key:'1xbet:78',league:'Spain. Segunda Division RFEF. Group 2'});
const paired=new Map([[62,50],[50,62]]);
const index=(events,pairs=new Map())=>fixtureGroups.index(events,pairs,e=>e.status==='live');

test('Al Safa and Arar FC merge across SAL2, 1xBet and MoviOdds without changing source records',()=>{
  const base={...crown,home:'Al Safa',away:'Arar',league:'SAL2',start_ts:'2026-12-14T11:50:00Z'};
  const x={...base,id:xbet.id,ext_key:xbet.ext_key,league:'Saudi Arabia. Division 2'};
  const m={...base,id:movi.id,ext_key:movi.ext_key,league:'Saudi Arabia Division 2',away:'Arar FC',start_ts:'2026-12-14T13:50:00+02:00'};
  for(const rows of [[m,x,base],[base,x,m],[x,m,base]]){
    const {members,canonicalIds}=index(rows,paired);
    assert.equal(members.size,1);
    assert.deepEqual(members.get(base.id),[base,x,m]);
    assert.equal(canonicalIds.get(m.id),base.id);
    const display=fixtureGroups.display(members.get(base.id),base);
    assert.equal(display.league,m.league);
    assert.equal(display.away,'Arar FC');
    assert.equal(display.id,base.id);
    assert.equal(base.away,'Arar');
    assert.equal(index(rows).members.size,1,'also matches when fixture pairs have not loaded yet');
  }
  assert.equal(index([base,m]).members.size,1);
  assert.equal(index([x,m]).members.size,1);
  for(const change of [{home:'Arar FC',away:'Al Safa'},{away:'Arar FC U21'},{away:'Arar B'},
    {league:'Saudi Arabia Division 1'},{home:'Al Safa (W)'},{start_ts:'2026-12-14T11:51:00Z'}]){
    assert.equal(index([base,x,{...m,...change}],paired).members.size,2,JSON.stringify(change));
  }
  assert.equal(index([{...x,league:'Other'},{...m,league:'Other'}]).members.size,2);
  assert.equal(index([base,x,m,{...m,id:105,ext_key:'movi:105'}],paired).members.size,3);
});

test('Bundesliga aliases link three unique sources without flattening qualifiers or overriding pairs',()=>{
  const a={...movi,league:'Germany Bundesliga I',home:'Werder Bremen',away:'Bayer Leverkusen'};
  const b={...crown,league:'GER',home:'W.Bremen',away:'Leverkusen'};
  const c={...xbet,league:'Germany. Bundesliga',home:'Werder Bremen',away:'Bayer 04 Leverkusen'};
  assert.deepEqual(index([b,c,a]).members.get(a.id),[a,b,c]);
  assert.deepEqual(index([a,b,c],paired).members.get(b.id),[b,c,a]);
  assert.equal(index([a,c]).members.size,1);
  assert.equal(index([a,b,{...b,id:142,ext_key:'is:142'},c]).members.size,4);
  for(const change of [{league:'Germany Bundesliga II'},{home:'Werder Bremen II'},{away:'Leverkusen U19'},
    {away:'Leverkusen (W)'},{away:'Bayer 04 Leverkusen B'},{start_ts:'2026-12-13T11:00:01Z'}]){
    assert.equal(index([a,b,{...c,...change}]).members.size,2);
  }
  assert.equal(index([a,b,{...c,status:'live'}]).members.size,3);
  assert.equal(index([a,b,{...c,snapshotOnly:true}]).members.size,3);
});

test('Tudelano–Olot has one canonical card and readable labels without mutating either source',()=>{
  for(const rows of [[movi,crown],[crown,movi]]){
    const {canonicalIds,members}=index(rows);
    assert.equal(members.size,1);
    assert.equal(canonicalIds.get(45),62);
    assert.equal(canonicalIds.get(62),62);
    assert.deepEqual(members.get(62),[crown,movi]);
    const fallback={...crown,score_home:1,fixtureRevision:76};
    assert.deepEqual(fixtureGroups.display(members.get(62),fallback),{...fallback,away:'UE Olot',league:movi.league});
    assert.equal(fixtureGroups.display(members.get(62),movi).id,45);
  }
});

test('Known short codes require the same teams and exact kickoff, including accents and case',()=>{
  for(const [full,code] of [['A-League','AUSLA'],['Czechia First League','CzeFL'],
    ['Japan J-League','Jap1'],['Japan U21 League','JapU21'],['Türkiye Super Lig','Turkey. SuperLiga'],
    ['A-League','Australia. A League'],['Spain Segunda','Spain. Segunda Division'],
    ['Hong Kong 1st Division','HK1st'],['Hong Kong 2nd Division','HK2nd'],['Hong Kong Premier League','HKPL'],
    ['Italy Serie A','ITA'],['Spain Segunda División RFEF Group 4','SSDrfef'],['Spain Tercera Group 18','STDrfef'],
    ['Türkiye 1 Lig','Tur 1'],['Türkiye 2 Lig Kırmızı','TUR2D'],['Türkiye Super Lig','TSL']]){
    const a={...crown,league:code,home:'  Túdélano  '}, b={...movi,league:full};
    assert.ok(fixtureGroups.sameFixture(a,b),full);
    assert.ok(fixtureGroups.sameFixture(b,a),code);
    assert.equal(index([a,b]).members.size,1,full);
  }
});

test('Existing reciprocal pair remains authoritative and takes one optional extra source',()=>{
  for(const rows of [[crown,movi,xbet],[xbet,crown,movi],[movi,xbet,crown]]){
    const {canonicalIds,members}=index(rows,paired);
    assert.deepEqual([...canonicalIds.values()],[62,62,62]);
    assert.deepEqual(members.get(62),[crown,xbet,movi]);
  }
  const live={...xbet,status:'live'};
  assert.deepEqual(index([movi,crown,live],paired).members.get(50),[live,crown,movi]);
  const liveMovi={...movi,status:'live'};
  assert.deepEqual(index([liveMovi,crown,xbet],paired).members.get(45),[liveMovi,crown,xbet]);
  assert.equal(index([movi,xbet]).members.size,1);
  assert.equal(index([movi,crown,xbet]).members.size,3);
});

test('Ambiguity on either side cannot break existing pairs or combine different subgroups',()=>{
  const duplicate={...movi,id:138,ext_key:'movi:37'};
  const unpaired={...crown,id:139,ext_key:'is:12'};
  const group1={...xbet,league:'Spain Segunda Division RFEF Group 1'};
  for(const extra of [duplicate,unpaired]){
    const result=index([crown,xbet,movi,extra],paired);
    assert.equal(result.members.size,3);
    assert.deepEqual(result.members.get(62),[crown,xbet]);
  }
  assert.equal(index([crown,group1,movi],paired).members.size,2);
  assert.equal(index([group1,movi]).members.size,2);
});

test('Mismatched or missing identity, kickoff, qualifiers, competition, source or sport stays separate',()=>{
  for(const change of [{home:'UE Olot',away:'Tudelano'},{home:''},{away:'TBD'},{home:'Tudelano B'},
    {away:'UE Olot II'},{home:'Tudelano (W)'},{away:'UE Olot U19'},{home:'Tudelano reserves'},
    {home:'Olot'},{home:'Tudelano FC'},{league:'SSDrfef Women'},{league:'SSDrfef U21'},
    {league:'SSDrfef B'},{league:'STDrfef'},{league:'Spain Segunda'},{league:''},{league:null},
    {start_ts:'2026-12-13T11:00:01Z'},{start_ts:null},{sport:'tennis'},{ext_key:'unknown:42'}]){
    assert.equal(index([movi,{...crown,...change}]).members.size,2,JSON.stringify(change));
  }
  for(const patch of [{home:'TBD'},{away:'Tudelano'},{league:'N/A'},{league:'Unknown'},
    {start_ts:'bad date'},{sport:'table_tennis',league:'Setka Cup'}]){
    assert.equal(index([{...movi,...patch},{...crown,...patch}]).members.size,2,JSON.stringify(patch));
  }
});

test('Non-football pairs are unchanged, identical labels alone never create new pairs in other sports',()=>{
  const rows=[crown,xbet,movi].map(e=>({...e,sport:'tennis',league:'ITF'}));
  const {members}=index(rows,paired);
  assert.deepEqual(members.get(62),rows.slice(0,2));
  assert.deepEqual(members.get(45),[rows[2]]);
  assert.equal(index(rows).members.size,3);
  assert.equal(index([movi],paired).canonicalIds.get(45),45);
});

test('Do not overwrite a historical label after a team or kickoff revision, even on the same ID',()=>{
  for(const old of [{...crown,home:'Tudelano U18'},{...crown,start_ts:'2026-12-12T11:00:00Z'}]){
    assert.equal(fixtureGroups.sameFixture(old,crown),false);
    assert.strictEqual(fixtureGroups.display([crown,movi],old),old);
  }
  assert.strictEqual(fixtureGroups.display([crown],crown),crown);
  assert.strictEqual(fixtureGroups.display(undefined,crown),crown);
});

test('Standalone sources remain visible, then merge only for a unique exact fixture',()=>{
  const [ol,pl,five]=['ol','pl','five'].map((feed,i)=>({...movi,id:100+i,ext_key:feed+':'+i}));
  assert.deepEqual(index([ol]).members.get(ol.id),[ol]);
  for(const sources of [[ol,pl,five],[five,pl,ol]]){
    assert.deepEqual(index(sources).members.get(ol.id),[ol,pl,five]);
    assert.deepEqual(index([...sources,movi]).members.get(movi.id),[movi,ol,pl,five]);
    assert.deepEqual(index([...sources,movi,crown,xbet],paired).members.get(crown.id),[crown,xbet,movi,ol,pl,five]);
  }
  for(const change of [{league:'Other League'},{home:'Tudelano U18'},{home:ol.away,away:ol.home},
    {start_ts:'2026-12-13T11:00:01Z'},{status:'live'},{snapshotOnly:true},{sport:'tennis'}]){
    assert.equal(index([ol,{...pl,...change}]).members.size,2,JSON.stringify(change));
  }
  assert.equal(index([movi,ol,{...ol,id:108,ext_key:'ol:108'}]).members.size,3);
  assert.equal(index([movi,ol,{...movi,id:108,ext_key:'movi:108'}]).members.size,3);
  assert.equal(index([{...movi,league:'N/A'},{...ol,league:'N/A'}]).members.size,2);
});

test('La Liga and SPA join only the identical team pair at the same kickoff',()=>{
 const a={...movi,home:'Real Madrid',away:'Osasuna',league:'Spain La Liga'};
 const b={...crown,home:a.home,away:a.away,league:'SPA'};
 assert.equal(index([a,b]).members.size,1);
 for(const change of [{league:'Spain La Liga 2'},{home:'Real Madrid B'},{start_ts:'2031-12-11T00:00:00Z'}])
   assert.equal(index([a,{...b,...change}]).members.size,2);
});

const yangon=Object.freeze({...xbet,id:78,home:'Yangon United',away:'Shan United',league:'Myanmar. Premier League',
  start_ts:'2026-12-14T09:00:00Z'});
const shan=Object.freeze({...movi,id:79,home:'Yangon United FC',away:'Shan Utd',league:'Myanmar National League',
  start_ts:'2026-12-14T11:00:00+02:00'});

test('Yangon and Shan have one card across league labels, retaining both original source IDs',()=>{
  assert.ok(fixtureGroups.sameFixture(yangon,shan));
  for(const rows of [[yangon,shan],[shan,yangon]]){
    const {canonicalIds,members}=index(rows);
    assert.equal(members.size,1);
    assert.equal(canonicalIds.get(78),78);
    assert.equal(canonicalIds.get(79),78);
    assert.deepEqual(members.get(78),[yangon,shan]);
    assert.strictEqual(members.get(78)[1],shan);
  }
  const asian={...yangon,id:80,ext_key:'is:80',away:'Shan Utd FC'};
  assert.equal(index([asian,shan,yangon]).members.size,1);
  const pl={...shan,id:81,ext_key:'pl:81',home:'Yangon Utd FC',away:'Shan United FC'};
  assert.deepEqual(index([pl,shan,yangon]).members.get(78),[yangon,shan,pl]);
});

test('Yangon aliases never flatten category, country, kickoff or ambiguous source identities',()=>{
  for(const change of [
    {home:'Yangon United U21'},{home:'Yangon United (W)'},{home:'Yangon United II'},
    {away:'Shan Utd FC B'},{away:'Shan Utd Reserves'},{league:'Myanmar National League 2'},
    {league:'Myanmar Premier League Women'},{league:'Myanmar Cup'},{league:'Premier League'},
    {league:'Thailand Premier League'},{start_ts:'2026-12-14T09:00:01Z'},
    {home:'Shan Utd',away:'Yangon Utd'},{away:'Shan Uniteds'},{home:'Yangon'}
  ]){
    const other={...shan,...change};
    assert.equal(fixtureGroups.sameFixture(other,yangon),false,JSON.stringify(change));
    assert.equal(index([other,yangon]).members.size,2,JSON.stringify(change));
  }
  for(const e of [shan,yangon]){
    const duplicate={...e,id:82,ext_key:e.ext_key+'-2',home:'Yangon Utd',away:'Shan United FC'};
    assert.equal(index([yangon,shan,duplicate]).members.size,3);
  }
  // FC is not removed outside verified competition mappings.
  assert.equal(index([yangon,shan].map(e=>({...e,league:'Myanmar Cup'}))).members.size,2);
  assert.equal(index([yangon,shan].map(e=>({...e,sport:'basket'}))).members.size,2);
});

test('Only whole-word Utd and known club spellings expand; an unverified FC or qualifier stays separate',()=>{
  const a={...xbet,league:'England Premier League',home:'Man Utd.',away:'Man City'};
  const b={...movi,league:a.league,home:'Manchester United',away:'Manchester City'};
  assert.equal(index([a,b]).members.size,1);
  const third={...b,id:90,ext_key:'five:90',home:'Manchester Utd'};
  assert.equal(index([third,a,b]).members.size,1);
  const junior={...a,league:'England U21',home:'Leeds Utd U21',away:'Club B'};
  assert.equal(index([junior,{...junior,id:91,ext_key:'movi:91',home:'Leeds United U21'}]).members.size,1);
  for(const home of ['Man United FC','Man Utd2','Man Utd U21','Man Utd (W)','Manchester City']){
    assert.equal(index([{...a,home},b]).members.size,2,home);
  }
  assert.equal(index([a,b].map(e=>({...e,league:'USA Premier League'}))).members.size,2);
  const g={...xbet,league:'Greece. Super League 1',home:'Olympiakos',away:'PAOK Salonika'};
  const h={...movi,league:'Greece Super League 1',home:'Olympiacos Piraeus',away:'PAOK'};
  assert.equal(index([h,g]).members.size,1);
  assert.equal(index([h,{...g,away:'PAOK B'}]).members.size,2);
});
