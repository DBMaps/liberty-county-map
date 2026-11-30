import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';
const source=readFileSync(new URL('../js/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const between=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const selector=between('  // Independent reporting uses','  function buildReportHazardSurfaceHtml()');
const row=(extra={})=>({id:'FRA-123456A',countyId:'liberty-tx',lat:30,lng:-94,name:'Main Street',county:'Liberty County',city:'Liberty',...extra});
function runtime(rows=[row()]) {
 const context=vm.createContext({
  gridlyGetActiveCountyId:()=>context.county,county:'liberty-tx',gridlyCrossingInventoryCountyId:'liberty-tx',
  gridlyGetActiveCountyCrossingInventory:()=>context.rows,rows,gridlyActiveCountyTransitionGeneration:1,gridlyCrossingInventoryRevision:1,
  isGridlyPublicRoadwayCrossing:c=>!c.private,isGridlyReportableCrossing:c=>!c.bridge,
  getGridlySpecificCrossingLocation:c=>({label:c.name}),activeSheet:'report',document:{querySelector:()=>({})},
  gridlyResolveCountyIdForCoordinate:()=>({countyId:context.coordinateCounty}),coordinateCounty:'liberty-tx',
  calculateDistanceKm:()=>context.distance,distance:0
 });
 vm.runInContext(selector,context);
 vm.runInContext(`crossingReportFlow={countyId:'liberty-tx',generation:1,revision:1,query:'',results:[],selected:{id:'FRA-123456A',lat:30,lng:-94,label:'Main Street'}}`,context);
 context.run=code=>vm.runInContext(code,context);return context;
}
test('governed public at-grade inventory, exact ID, finite coordinates, duplicate IDs and county isolation',()=>{
 const c=runtime([row(),row({id:'FRA-123457B',private:true}),row({id:'FRA-123458C',bridge:true}),row({id:'crossing-0'}),row({id:'FRA-123459D',countyId:'harris-tx'}),row({id:'FRA-123460E',lat:NaN})]);
 assert.deepEqual(Array.from(c.run('crossingReportInventory().map(c=>c.id)')),['FRA-123456A']);
 c.rows.push(row());assert.equal(c.run('crossingReportInventory().length'),0);
});
test('no silent substitution after county, generation, revision, identity, coordinate or label changes',()=>{
 for(const change of [c=>c.county='harris-tx',c=>c.coordinateCounty='harris-tx',c=>c.gridlyCrossingInventoryCountyId='harris-tx',c=>c.gridlyActiveCountyTransitionGeneration++,c=>c.gridlyCrossingInventoryRevision++,c=>c.rows=[row({id:'FRA-654321B'})],c=>c.rows[0].lat++,c=>c.rows[0].name='Another road',c=>c.activeSheet='settings']){
  const c=runtime();assert.ok(c.run('crossingReportSelected(crossingReportFlow)'));change(c);assert.equal(c.run('crossingReportSelected(crossingReportFlow)'),null);
 }
 const c=runtime();c.run('crossingReportFlow=null');assert.equal(c.run('crossingReportContextValid({})'),false);
});
test('indistinguishable crossing locations fail closed instead of presenting identical choices',()=>{
 const c=runtime([row(),row({id:'FRA-654321B'})]);assert.equal(c.run('crossingReportInventory().length'),0);
 assert.equal(c.run('crossingReportSelected(crossingReportFlow)'),null);
});
test('duplicate names use distinct coordinates and stable inventory records; input is escaped',()=>{
 const c=runtime([row({name:'Main <Street>'}),row({id:'FRA-654321B',name:'Main <Street>',lat:31})]);
 const html=c.run('crossingReportResultsHtml(crossingReportFlow)');
 assert.match(html,/30\.00000/);assert.match(html,/31\.00000/);assert.match(html,/Main &lt;Street&gt;/);
 assert.doesNotMatch(html,/FRA-123456A|<Street>|County County/);
 assert.equal(c.run('crossingReportFlow.results[1].crossing.id'),'FRA-654321B');
});
test('empty, no nearby and stale results fail safely without selecting another crossing',()=>{
 const c=runtime([]);assert.match(c.run('crossingReportResultsHtml(crossingReportFlow)'),/No matching eligible/);
 c.rows=[row()];c.distance=26;c.run('crossingReportFlow.location={lat:1,lng:1}');
 assert.match(c.run('crossingReportResultsHtml(crossingReportFlow)'),/No eligible crossings within 25 km/);
 c.county='harris-tx';assert.match(c.run('crossingReportResultsHtml(crossingReportFlow)'),/area or crossing data changed/);
});
test('new flow does not use markers, popup, zoom, free-text payloads or place/county mutation',()=>{
 assert.doesNotMatch(selector,/crossingMarkers|crossingLayer|zoomToCrossing|reportCrossingFromPopup|setActiveCounty|setHome|\.rpc\(|\.insert\(/);
 assert.match(selector,/createSharedReport\(crossing,condition,'selected crossing',button,\{validateContext\}\)/);
 assert.match(selector,/await gridlyCrossingInventoryReloadPromise/);
 assert.match(selector,/data-v2-crossing-search/);assert.doesNotMatch(selector,/textarea/);
});
test('loading waits for the existing inventory promise and cancellation discards late completion',async()=>{
 const c=runtime();let complete;
 c.gridlyCrossingInventoryReloadPromise=new Promise(resolve=>{complete=resolve;});
 c.ensureGridlyActiveCountyCrossingInventory=()=>true;c.rendered=[];
 c.run('showCrossingReport=flow=>rendered.push(flow.loading)');
 const pending=c.run('beginCrossingReport()');
 assert.deepEqual(c.rendered,[true]);
 c.run('crossingReportFlow=null');complete();await pending;
 assert.deepEqual(c.rendered,[true]);
});
test('final context guard runs after async availability and consent, before protocol begin',async()=>{
 const ctx=vm.createContext({Date,Object,Set,Number});
 vm.runInContext(between('/* LP244.29A REPORTING AVAILABILITY RUNTIME START */','/* LP244.29A REPORTING AVAILABILITY RUNTIME END */'),ctx);
 const runtime=vm.runInContext('gridlyCreateReportingAvailabilityRuntime()',ctx);
 let valid=true,calls=0;
 const transport={rpc:async()=>{valid=false;return {data:{protocol_version:2,reporting_enabled:true,changed_at:new Date().toISOString()}};}};
 const result=await runtime.submit('create',{}, {submit:()=>{calls++;}},transport,'device',()=>valid);
 assert.equal(result.status,'invalid_request');assert.equal(result.blockedBeforeBegin,true);assert.equal(calls,0);
 ctx.window={gridlyUgcCompliance:{ensureAccepted:async()=>{valid=false;return true;}}};
 ctx.supabaseClient=transport;ctx.deviceId='device';ctx.gridlyGetCommunityProtocolClient=()=>({submit:()=>{calls++;}});ctx.gridlyReportingAvailabilityRuntime=runtime;
 vm.runInContext(between('async function gridlySubmitCommunityOperation(', 'window.gridlyUgcComplianceBridge'),ctx);
 valid=true;const consentResult=await ctx.gridlySubmitCommunityOperation('create',{},transport,'device',()=>valid);
 assert.equal(consentResult.status,'invalid_request');assert.equal(calls,0);
});
test('unchanged real protocol preserves pending identity across maintenance and uses original confirm/clear contracts',async()=>{
 const ctx=vm.createContext({module:{exports:{}},setTimeout,clearTimeout});vm.runInContext(readFileSync(new URL('../js/gridly-report-protocol.js',import.meta.url),'utf8'),ctx);
 const map=new Map();const storage={getItem:key=>map.get(key)||null,setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)};
 const client=ctx.module.exports.create({storage,crypto:webcrypto});let maintenance=true;const calls=[];
 const transport={rpc:async(name,args)=>{calls.push({name,args});return {data:{status:maintenance?'maintenance':'accepted',report:{id:'00cdd380-35ba-46d9-87b9-5cc48af4c59b',crossing_id:'FRA-123456A',report_type:'blocked'}}};}};
 assert.equal((await client.submit('create',{crossing_id:'FRA-123456A',report_type:'blocked',lat:30,lng:-94},transport,'device')).status,'maintenance');
 assert.equal(client.pending().pending,true);maintenance=false;assert.equal((await client.retry(transport,'device')).status,'accepted');
 assert.equal(calls[0].args.submission_token,calls[1].args.submission_token);assert.equal(client.pending(),null);
 for(const action of ['confirm','clear']){
  await client.submit(action,{observation_id:'00cdd380-35ba-46d9-87b9-5cc48af4c59b',changes:{}},transport,'device');
  const last=calls.at(-1);assert.equal(last.name,'mutate_community_observation');assert.equal(last.args.observation_id,'00cdd380-35ba-46d9-87b9-5cc48af4c59b');assert.equal(last.args.action,action);
 }
});
test('protected map rendering, popup actions, road writer, acknowledgement and admission remain byte identical',()=>{
 const old=shippedText('js/app.js');
 for(const [start,end] of [
  ['function populateCrossingSelect()','function '],
  ['function loadCrossings()','function '],
  ['function buildGridlyCrossingPopupActionButtons','function '],
  ['window.reportCrossingFromPopup =','window.zoomToCrossing ='],
  ['function runUnifiedReportSuccessLifecycle','function setConfirmation'],
  ['function gridlyGetCrossingReportEligibility','function isGridlyReportableCrossing']
 ]){
  const slice=s=>{const i=s.indexOf(start);assert.ok(i>=0,start);return s.slice(i,s.indexOf(end,i+start.length));};
  const current=slice(source);
  assert.equal(current,slice(old),start);
 }
 for(const file of ['index.html','capacitor.config.json','consumer-script-manifest.json','tools/native-web.mjs','js/gridly-paid-ui.mjs','js/gridly-report-protocol.js']){
  const current=readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(current,shippedText(file),file);
 }
});

function shippedText(file) {
  let expected = execFileSync('git',['show','8cb40f70fc29bcfb441245751b667790b0e9e6b2:'+file],{encoding:'utf8',maxBuffer:20*1024*1024}).replaceAll('\r\n','\n');
  if(file==='tools/native-web.mjs') {
    const files=['gridly-labels-session','gridly-labels-viewport','gridly-labels-config','gridly-owner-mode','gridly-owner-tile'];
    const anchor="    'js/gridly-apple-storekit.mjs',";
    expected=expected.replace(anchor,"    "+files.map(name=>"'js/"+name+".mjs'").join(', ')+",\n"+anchor);
  }
  return expected;
}
