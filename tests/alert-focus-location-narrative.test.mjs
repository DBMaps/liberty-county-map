import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
const source=readFileSync(new URL('../js/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(name){const start=source.indexOf(`function ${name}(`);assert.ok(start>=0,name);const end=source.indexOf('\nfunction ',start+1);return source.slice(start,end<0?undefined:end);}
function story(records){
 const context=vm.createContext({window:{},GRIDLY_STORY_ENGINE_VERSION:'test',safeDisplayText:v=>String(v||''),gridlyBriefInteractionText:()=>'',
  gridlyGetCanonicalAwarenessPresentationContext:()=>({label:'Selected area'}),gridlyStoryActiveRecords:()=>records,
  gridlyGetAwarenessEvidenceCompleteness:()=>({canStateCommunityQuiet:true,canStateTravelNormal:true}),gridlyStoryTransportationConnectorRecords:()=>[],
  gridlyStoryWeatherEvidence:()=>null,gridlyStoryCommunityEvidence:r=>({count:r.length}),gridlyStoryTransportationEvidence:()=>null,
  gridlyCrossingPresentationState:r=>r.type==='heavy'?'delay':'blocked',gridlyStoryRelevantConditionAuthority:r=>({authoritativeConditionCount:r.length}),
  gridlyGetLocalSourceCoverage:()=>({complete:true}),getGridlySpecificCrossingLocation:(r,options)=>{assert.equal(options?.allowCoordinateLookup,false);return r.location||{};},
  isGridlyConsumerCrossingLocationTokenUseful:label=>!!label&&!/^(?:this crossing|unknown|FRA-)/i.test(label)
 });
 const names=['gridlyStoryText','gridlyStoryRecordText','gridlyStoryCrossingEvidence','gridlyStoryConfidence',
  ...(source.includes('function gridlyStoryCrossingLocation(')?['gridlyStoryCrossingLocation']:[]),'buildGridlyAwarenessStory'];
 vm.runInContext(names.map(fn).join('\n'),context);return context.buildGridlyAwarenessStory({records,transportationRecords:[],weather:null});
}
test('supported full road context reaches the existing rail story without a hardcoded intersection',()=>{
 const s=story([{type:'blocked',title:'Train blocking crossing',crossingId:'FRA-test',location:{headlineLocation:'River Road at Cedar Street',locationLineLabel:'River Road & Cedar Street'}}]);
 assert.equal(s.situation,'Train blocking crossing at River Road and Cedar Street.');assert.equal(s.recommendation,'Allow extra travel time.');
});
test('supported partial road identity is retained without inventing a second street',()=>{
 const s=story([{type:'blocked',title:'Train blocking crossing',location:{headlineLocation:'Winfree Street',locationLineLabel:'Winfree Street'}}]);
 assert.equal(s.situation,'Train blocking crossing at Winfree Street.');assert.doesNotMatch(s.situation,/US 90|Waco| and /);
});
test('delay-only crossing retains its existing condition semantics and supported location',()=>{
 assert.equal(story([{type:'heavy',title:'Crossing delay',location:{headlineLocation:'Main Street'}}]).situation,'Crossing delays reported at Main Street.');
});
test('missing/invalid location evidence preserves the truthful generic fallback',()=>{
 for(const location of [{},{headlineLocation:'this crossing'},{headlineLocation:'FRA-123456A'}])assert.equal(story([{type:'blocked',title:'Train blocking crossing',location}]).situation,'Train blocking crossing.');
});
test('multiple conditions retain existing cardinality and confidence instead of selecting an unrelated location',()=>{
 const s=story([{type:'blocked',location:{headlineLocation:'First Street'}},{type:'blocked',location:{headlineLocation:'Second Street'}}]);
 assert.equal(s.situation,'Several conditions may affect travel.');assert.equal(s.confidence,'Some recent evidence supports this.');
});
test('Show Me uses existing incident zoom and re-resolves identity-matched markers after rendering',()=>{
 const s=fn('focusGridlyAlertIncident');assert.doesNotMatch(s,/const preserveZoom = focus\?\.source === "alerts_show_on_map"/);
 assert.match(s,/const targetZoom = gridlyLp019ConditionFocusZoom\(mapRef\)/);assert.match(s,/let marker =/);
 assert.match(s,/requireIdentityMatch: true/);assert.match(s,/markerReResolveAttempts/);assert.match(s,/popupMarker.once\?\.\("popupclose"/);assert.match(s,/!retainFocusedPopup \|\| !isCurrentFocus\(\)/);assert.match(s,/popupMarker.once\?\.\("remove"/);assert.doesNotMatch(s,/L\.marker\(/);
});
test('focus context changes on county, generation or same-county awareness changes',()=>{
 const c=vm.createContext({gridlyGetActiveCountyId:()=>c.county,county:'liberty-tx',gridlyActiveCountyTransitionGeneration:1,gridlySelectedAwarenessAreaResolutionCache:{area:{id:'dayton'}}});
 vm.runInContext(fn('gridlyAlertFocusContextKey'),c);const original=c.gridlyAlertFocusContextKey();
 c.county='hardin-tx';assert.notEqual(c.gridlyAlertFocusContextKey(),original);c.county='liberty-tx';c.gridlyActiveCountyTransitionGeneration++;assert.notEqual(c.gridlyAlertFocusContextKey(),original);
 c.gridlyActiveCountyTransitionGeneration=1;c.gridlySelectedAwarenessAreaResolutionCache.area={id:'cleveland'};assert.notEqual(c.gridlyAlertFocusContextKey(),original);
});
test('no location constants, new lookup providers or cross-record inference enter the story helper',()=>{
 const s=fn('gridlyStoryCrossingLocation');assert.doesNotMatch(s,/US 90|Waco|fetch\(|findNearest|geocod|activeReports/);assert.match(s,/allowCoordinateLookup: false/);
});
test('Phase 2A trust, lifecycle and targeted marker corrections stay byte-identical',()=>{
 const old=execFileSync('git',['show','d4e40b54:js/app.js'],{encoding:'utf8',maxBuffer:20*1024*1024}).replaceAll('\r\n','\n');
 for(const name of ['getGridlyCurrentCrossingConfirmationReports','gridlyPaintAcceptedCrossingClear','gridlyReconcileAcceptedCrossingMarker','gridlyV921MarkerSignature','getIncidentLifecycleState','getGridlyCommunityTrustPresentationModel']){
  const start=old.indexOf(`function ${name}(`),end=old.indexOf('\nfunction ',start+1);assert.equal(fn(name),old.slice(start,end),name);
 }
 for(const path of ['css/styles.css','index.html','js/gridly-report-protocol.js','js/gridly-paid-ui.mjs','tools/native-web.mjs','consumer-script-manifest.json']){
  const current=readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const baseline=shippedText(path);
  // Phase 2B may append only its separately tested crossing popup block.
  assert.equal(current,baseline,path);
 }
});

test('minimized Alerts suspends pending writers without closing or discarding disclosure state',()=>{
 const c=vm.createContext({window:{},gridlyAlertsSheetLifecycleState:{activeGeneration:3,generationStates:new Map([[3,{state:'DOM_APPLIED'}]])},document:{getElementById:()=>({dataset:{sheetState:c.state,minimizedAlertsGeneration:'3'}})},state:'open'});
 vm.runInContext(fn('gridlyCanApplyAlertsSheetGeneration'),c);assert.equal(c.gridlyCanApplyAlertsSheetGeneration(3),true);c.state='minimized';assert.equal(c.gridlyCanApplyAlertsSheetGeneration(3),false);c.gridlyAlertsSheetLifecycleState.activeGeneration=4;c.gridlyAlertsSheetLifecycleState.generationStates.set(4,{state:'PENDING_AUTHORITY'});assert.equal(c.gridlyCanApplyAlertsSheetGeneration(4),true);c.gridlyAlertsSheetLifecycleState.activeGeneration=3;c.state='open';assert.equal(c.gridlyCanApplyAlertsSheetGeneration(3),true);assert.equal(c.gridlyCanApplyAlertsSheetGeneration(2),false);
 const m=source.slice(source.indexOf('function minimizePortraitV2Sheet('),source.indexOf('function closePortraitV2Sheet('));assert.match(m,/gridlySetAlertsModalFocusOwnership\(sheet, false\)/);assert.doesNotMatch(m,/gridlyMarkAlertsSheetClosed/);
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
