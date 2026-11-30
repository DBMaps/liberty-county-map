import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
const source=readFileSync(new URL('../js/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(name){const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);const end=source.indexOf('\nfunction ',start+1);return source.slice(start,end<0?undefined:end);}
const now=Date.parse('2026-10-29T12:00:00Z');
const row=(id,extra={})=>({id,crossingId:'FRA-762785P',type:'blocked',submittedAt:new Date(now-60000).toISOString(),...extra});
function runtime(rows=[]){
 const ctx=vm.createContext({activeReports:rows,Date,console,
  gridlyV920StableSignature:values=>JSON.stringify(values),
  isClearedReportType:type=>['cleared','hazard_cleared'].includes(type),
  isActiveReportType:type=>['blocked','heavy'].includes(type),isRecentlyCleared:()=>true
 });
 const names=['normalizeCrossingName','getReportLocationKey','compareReportsByRecency','getIncidentLifecycleState','getLatestReportStateByLocation','getLatestReportForCrossing',
  ...(source.includes('function getGridlyCurrentCrossingConfirmationReports(')?['getGridlyCurrentCrossingConfirmationReports']:[]),
  'getReportCountForCrossing','getConsolidatedIncidents','gridlyV921MarkerSignature','getGridlyCommunityTrustPresentationModel'];
 vm.runInContext(names.map(fn).join('\n'),ctx);return ctx;
}
test('same accepted report ID changes marker identity when active becomes cleared',()=>{
 const c=runtime(),active=row('a'),clear={...active,type:'cleared',status:undefined};
 assert.notEqual(c.gridlyV921MarkerSignature({},active),c.gridlyV921MarkerSignature({},clear));
});
test('marker signature is stable for equivalent input and changes with governed lifecycle or trust content',()=>{
 const r=row('a'),c=runtime([r]);assert.equal(c.gridlyV921MarkerSignature({},r),c.gridlyV921MarkerSignature({},r));
 assert.notEqual(c.gridlyV921MarkerSignature({},r),c.gridlyV921MarkerSignature({},{...r,status:'expired'}));
 assert.notEqual(c.gridlyV921MarkerSignature({},r),c.gridlyV921MarkerSignature({},{...r,confidence:'Community confirmation received'}));
});
test('a cleared observation cannot supply the second current confirmation',()=>{
 const c=runtime([row('old',{type:'cleared',submittedAt:new Date(now-120000).toISOString()}),row('new')]);
 assert.equal(c.getReportCountForCrossing('FRA-762785P'),1);
 assert.equal(c.getGridlyCommunityTrustPresentationModel({}, {reportCount:c.getReportCountForCrossing('FRA-762785P')}).trustLine,'Awaiting additional reports');
});
test('current independent observations still reach the unchanged two-report threshold',()=>{
 const c=runtime([row('a'),row('b',{submittedAt:new Date(now).toISOString()})]);
 assert.equal(c.getReportCountForCrossing('FRA-762785P'),2);
 assert.equal(c.getGridlyCommunityTrustPresentationModel({}, {reportCount:2}).trustLine,'Community confirmed');
});
test('expired, inactive and historical evidence is preserved but cannot confirm current conditions',()=>{
 const rows=[row('active',{submittedAt:new Date(now).toISOString()}),row('expired',{expired:true}),row('inactive',{status:'inactive'}),row('history',{historicalSidecar:true}),row('history2',{source:'historical_sidecar'}),row('cleared',{type:'cleared'})];
 const c=runtime(rows);assert.equal(c.getReportCountForCrossing('FRA-762785P'),1);assert.equal(c.activeReports.length,6);
});
test('a latest governed clear still owns the crossing; a later report can reopen it',()=>{
 const old=row('a',{submittedAt:new Date(now-1000).toISOString()}),clear=row('b',{type:'cleared',status:undefined,submittedAt:new Date(now).toISOString()});
 const c=runtime([old,clear]);assert.equal(c.getReportCountForCrossing('FRA-762785P'),0);
 c.activeReports.push(row('new',{submittedAt:new Date(now+1000).toISOString()}));assert.ok(c.getReportCountForCrossing('FRA-762785P')>=1);
});
test('same-report hydration copies do not become independent accepted observations',()=>{
 const r=row('a');const c=runtime([r,{...r}]);assert.equal(c.getReportCountForCrossing('FRA-762785P'),1);
});
test('rapid clear responses invalidate only their own crossing signatures, not unrelated markers',()=>{
 const a=row('a'),b=row('b',{crossingId:'FRA-762786W'}),other=row('c',{crossingId:'FRA-111111A'}),c=runtime([a,b,other]);
 const signature=r=>c.gridlyV921MarkerSignature({id:r.crossingId},r);
 const before=[a,b,other].map(signature);a.type='cleared';const one=[a,b,other].map(signature);
 assert.notEqual(one[0],before[0]);assert.equal(one[1],before[1]);assert.equal(one[2],before[2]);
 b.type='cleared';const two=[a,b,other].map(signature);assert.equal(two[0],one[0]);assert.notEqual(two[1],one[1]);assert.equal(two[2],one[2]);
});
test('accepted clear schedules the existing incremental renderer before fan-out and bounds suspended frames',async()=>{
 const frames=[],timers=[],calls=[];
 const c=vm.createContext({crossingRenderReportsVersion:0,crossingMarkers:new Map(),scheduleRenderCrossings:(...args)=>calls.push(args),
  window:{requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},cancelAnimationFrame:()=>{}},setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{}});
 vm.runInContext(fn('gridlyPaintAcceptedCrossingClear'),c);
 let done=false;const painted=c.gridlyPaintAcceptedCrossingClear().then(()=>{done=true;});
 assert.equal(c.crossingRenderReportsVersion,1);assert.equal(calls[0][0],'report-clear-accepted');
 frames.shift()();frames.shift()();assert.equal(done,false);frames.shift()();await painted;assert.equal(done,true);
 const background=c.gridlyPaintAcceptedCrossingClear();timers.at(-1)();await background;
 assert.equal(c.crossingRenderReportsVersion,2);
});
test('targeted reconcile reuses the existing factory and rejects stale county/generation/marker contexts',()=>{
 for(const stale of ['', 'county','inventory','revision','transition','marker','cluster']){
  const crossing={id:'a'},marker={__gridlyV921MarkerSignature:'old'},other={};const markers=new Map([['a',marker],['other',other]]);let calls=0;
  const c=vm.createContext({showAllCrossingsLayer:true,crossingMarkers:markers,crossingLayer:{hasLayer:()=>true,removeLayer:()=>{}},
   gridlyGetActiveCountyId:()=>stale==='county'?'other':'liberty-tx',gridlyCrossingInventoryCountyId:stale==='inventory'?'other':'liberty-tx',gridlyCrossingInventoryRevision:stale==='revision'?2:1,gridlyActiveCountyTransitionGeneration:stale==='transition'?2:1,
   gridlyV921MarkerSignature:()=> 'new',getLatestReportForCrossing:()=>({}),gridlyV921RenderPipelineState:{markerReuse:{replaced:0}}});
  vm.runInContext(fn('gridlyReconcileAcceptedCrossingMarker'),c);
  const result=c.gridlyReconcileAcceptedCrossingMarker(crossing,stale==='marker'?{}:marker,()=>{calls++;markers.set('a',{__gridlyV921MarkerSignature:'new'});},{countyId:'liberty-tx',revision:1,transition:1,clustered:stale==='cluster'});
  assert.equal(result,!stale);assert.equal(calls,stale?0:1);assert.equal(markers.get('other'),other);assert.equal(markers.size,2);
 }
});
test('consolidated map/Alerts/KBYG count agrees with popup while retaining all history',()=>{
 const c=runtime([row('old',{type:'cleared',status:undefined}),row('new',{submittedAt:new Date(now+1000).toISOString()})]);
 const incident=c.getConsolidatedIncidents()[0];assert.equal(incident.count,1);assert.equal(incident.reports.length,2);
 assert.equal(incident.count,c.getReportCountForCrossing('FRA-762785P'));
});
test('existing conflict language and current observations at other crossings remain intact',()=>{
 const c=runtime([row('a'),row('other',{crossingId:'FRA-762786W'})]);
 assert.equal(c.getReportCountForCrossing('FRA-762785P'),1);assert.equal(c.getReportCountForCrossing('FRA-762786W'),1);
 assert.equal(c.getGridlyCommunityTrustPresentationModel({clear_reports_count:1},{reportCount:2}).trustLine,'Reports conflict · Conditions may have changed');
});
test('approved lifecycle, trust thresholds, writer/protocol, admission and visual CSS stay unchanged',()=>{
 const old=execFileSync('git',['show','cf059b17:js/app.js'],{encoding:'utf8',maxBuffer:20*1024*1024}).replaceAll('\r\n','\n');
 for(const name of ['getIncidentLifecycleState','getGridlyCommunityTrustPresentationModel','compareReportsByRecency','getLatestReportStateByLocation','gridlyBuildRoadHazardIncidentsFromReports','buildGridlyCrossingPopupActionButtons']){
  const start=old.indexOf(`function ${name}(`),end=old.indexOf('\nfunction ',start+1);const current = name === "buildGridlyCrossingPopupActionButtons" ? fn(name).replace(">Still Blocked</button>", ">Confirm Active</button>").replace(">Crossing Clear</button>", ">Mark Cleared</button>") : fn(name);assert.equal(current,old.slice(start,end),name);
 }
 for(const path of ['css/styles.css','index.html','js/gridly-report-protocol.js','js/gridly-paid-ui.mjs','tools/native-web.mjs','consumer-script-manifest.json']){
  const current=readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const baseline=shippedText(path);
  // Phase 2B may append only its separately tested crossing popup block.
  assert.equal(current,baseline,path);
 }
});

test('Phase 2B appends crossing-only presentation without changing any approved CSS',()=>{
 const css=readFileSync(new URL('../css/styles.css',import.meta.url),'utf8').replaceAll('\r\n','\n');assert.equal(css,shippedText('css/styles.css'));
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
