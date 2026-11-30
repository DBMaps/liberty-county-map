import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../js/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(name){const start=app.indexOf(`function ${name}(`);assert.ok(start>=0,name);return app.slice(start,app.indexOf('\n}',start)+2);}
const key='gridlyRailroadCrossingsVisibleV1';
function preference(value,{readFails=false,writeFails=false}={}){
 const writes=[],renders=[];
 const ctx=vm.createContext({localStorage:{getItem(){if(readFails)throw Error('denied');return value;},setItem(k,v){if(writeFails)throw Error('denied');writes.push([k,v]);value=v;}},document:{querySelectorAll:()=>[],getElementById:()=>null},crossingRenderFilterVersion:0,gridlyV920MainThreadRepairState:{crossingRenderGeneration:1},renderCrossings:(...args)=>renders.push(args)});
 const start=app.indexOf('const GRIDLY_RAILROAD_CROSSINGS_VISIBLE_KEY');
 vm.runInContext(app.slice(start,app.indexOf('\nlet savedRouteCrossingIds',start)),ctx);
 return {ctx,writes,renders,visible:()=>vm.runInContext('showAllCrossingsLayer',ctx)};
}
test('fresh, malformed and inaccessible storage safely default OFF; only exact true restores ON',()=>{
 for(const value of [null,'','false','TRUE','1','{}','null','undefined',' true '])assert.equal(preference(value).visible(),false,String(value));
 assert.equal(preference('true').visible(),true);
 assert.equal(preference('true',{readFails:true}).visible(),false);
});
test('device preference persists without a county/account key; every toggle invalidates pending batches and reconciles immediately',()=>{
 const p=preference(null);p.ctx.setGridlyRailroadCrossingsVisible(true);
 assert.equal(p.visible(),true);assert.deepEqual(p.writes,[[key,'true']]);
 assert.equal(p.ctx.gridlyV920MainThreadRepairState.crossingRenderGeneration,2);
 assert.equal(p.ctx.crossingRenderFilterVersion,1);
 assert.match(p.renders[0][0],/authoritative/);
 p.ctx.setGridlyRailroadCrossingsVisible(false);assert.equal(p.visible(),false);
 assert.equal(p.ctx.gridlyV920MainThreadRepairState.crossingRenderGeneration,3);
 assert.equal(p.ctx.crossingRenderFilterVersion,2);
 assert.equal(preference(p.writes.at(-1)[1]).visible(),false);
 const denied=preference(null,{writeFails:true});denied.ctx.setGridlyRailroadCrossingsVisible(true);assert.equal(denied.visible(),true);assert.equal(preference(null).visible(),false);
});
test('all crossing cache signatures carry the preference and filter revision',()=>{
 for(const name of ['buildGridlyCrossingVisibilitySignatureComponents','buildGridlyCrossingVisibilitySignatureFromComponents','buildCrossingDataChangeSignature','buildCrossingRenderSignature']){
  assert.match(fn(name),/showAllCrossingsLayer/);assert.match(fn(name),/crossingRenderFilterVersion/);
 }
 assert.match(fn('getGridlyPolicyVisibleCrossings'),/!showAllCrossingsLayer && !activeTrainDelay/);
 assert.match(fn('isActiveTrainDelayCrossing'),/getIncidentLifecycleState\(report\) === "active"/);
 assert.match(fn('renderCrossings'),/!removalAllowed && !representedByCluster && \(showAllCrossingsLayer \|\| isActiveTrainDelayCrossing\(\{ id \}\)/);
});
test('visibility changes with zero/one desired markers are authoritative; non-authoritative diagnostics remain protected',()=>{
 const c=vm.createContext({});vm.runInContext(fn('gridlyV921RClassifyRenderSourceAuthority')+'\n'+fn('gridlyV921RIsAuthoritativeSource'),c);
 for(const n of [0,1,100])assert.equal(c.gridlyV921RIsAuthoritativeSource(c.gridlyV921RClassifyRenderSourceAuthority('ordinary-crossing-visibility-authoritative',100,n)),true);
 assert.equal(c.gridlyV921RIsAuthoritativeSource(c.gridlyV921RClassifyRenderSourceAuthority('diagnostic-only',100,0)),false);
});
test('unified rail suppression requires actual attached active crossing ownership',()=>{
 const c=vm.createContext({Map,crossingMarkers:new Map([['FRA-1',{options:{gridlyCommunityStatus:'active'}}]]),crossingLayer:{hasLayer:()=>false},map:{hasLayer:()=>true},getLatestReportForCrossing:()=>({id:'report',type:'blocked'}),getIncidentLifecycleState:()=>'active',getHazardCategory:()=>'rail_blockage_delay'});
 for(const name of ['gridlyGetBlockedCrossingMarkerOwnershipKey','gridlyIsUnifiedRailCrossingIncident','gridlyGetCrossingLayerBlockedMarkerOwnershipKeys','gridlyGetUnifiedBlockedCrossingMarkerSuppression'])vm.runInContext(fn(name),c);
 const incident={crossingId:'FRA-1',reportId:'report',type:'blocked'};
 assert.equal(c.gridlyGetUnifiedBlockedCrossingMarkerSuppression(incident,c.gridlyGetCrossingLayerBlockedMarkerOwnershipKeys()).suppress,false);
 c.crossingLayer.hasLayer=()=>true;
 assert.equal(c.gridlyGetUnifiedBlockedCrossingMarkerSuppression(incident,c.gridlyGetCrossingLayerBlockedMarkerOwnershipKeys()).suppress,true);
 c.crossingMarkers.get('FRA-1').options.gridlyCommunityStatus='inventory';
 assert.equal(c.gridlyGetCrossingLayerBlockedMarkerOwnershipKeys().size,0,'a stale ordinary handle cannot own a newly active warning');
 c.map.hasLayer=()=>false;
 assert.equal(c.gridlyGetUnifiedBlockedCrossingMarkerSuppression(incident,c.gridlyGetCrossingLayerBlockedMarkerOwnershipKeys()).suppress,false);
});


test('production candidate filtering and cache reuse keep active blocked/delayed evidence while OFF and remove clear/expired infrastructure',()=>{
 const inventory=[{id:'blocked',lat:1,lng:1},{id:'delay',lat:1,lng:1},{id:'clear',lat:1,lng:1},{id:'expired',lat:1,lng:1},{id:'ordinary',lat:1,lng:1},{id:'private',lat:1,lng:1,public:false},{id:'outside',lat:99,lng:99}];
 const reports={blocked:{type:'blocked'},delay:{type:'heavy'},clear:{type:'cleared'},expired:{type:'blocked',status:'expired'}};
 const bounds={contains:([lat])=>lat===1};
 const c=vm.createContext({Date,console,showAllCrossingsLayer:false,activeGeoFilter:'all',crossingRenderCrossingsVersion:1,crossingRenderReportsVersion:1,crossingRenderFilterVersion:1,
  gridlyV921Now:()=>performance.now(),gridlyGetActiveCountyId:()=> 'liberty-tx',
  getLatestReportForCrossing:id=>reports[id],isClearedReportType:t=>t==='cleared',isActiveReportType:t=>['blocked','heavy'].includes(t),isRecentlyCleared:()=>true,
  gridlyCrossingVisibilityOptimizationState:{calls:[],totals:{},cache:null},
  getGridlyCrossingPublicRoadwayMembershipSignature:()=> 'public',getGridlyCrossingViewportBucketAudit:()=>({}),gridlyRecordCrossingVisibilitySignatureAudit:()=>{},
  buildGridlyCrossingVisibilitySignatureComponents:()=>({}),gridlyCompareVisibilitySignatureComponents:()=>({}),
  isGridlyReportableCrossing:c=>c.reportable!==false,isGridlyPublicRoadwayCrossing:c=>c.public!==false,
  getGridlyCachedCrossingStaticMetadata:c=>({reportable:c.reportable!==false,publicRoadway:c.public!==false}),gridlyCrossingSampleMatchesCounty:()=>true,
  buildGridlyPaddedCrossingEvaluationBounds:()=>bounds,gridlyBoundsContainsBounds:()=>true,getVisibleCrossingsForFilter:()=>inventory,getDefaultRelevantCrossings:()=>inventory
 });
 c.buildCrossingDataChangeSignature=()=>String(c.showAllCrossingsLayer)+'|'+c.crossingRenderReportsVersion;
 c.buildGridlyCrossingVisibilitySignatureFromComponents=c.buildCrossingDataChangeSignature;
 for(const name of ['getIncidentLifecycleState','isActiveTrainDelayCrossing','getGridlyPolicyVisibleCrossings'])vm.runInContext(fn(name),c);
 const policy={allowMarkers:true,useViewport:true,renderMode:'viewport-all',stage:'street-zoom'};
 const visible=()=>Array.from(c.getGridlyPolicyVisibleCrossings({activeCountyCrossings:inventory,activeCountyId:'liberty-tx',bounds,visibilityPolicy:policy}),r=>r.id);
 assert.deepEqual(visible(),['blocked','delay']);assert.deepEqual(visible(),['blocked','delay'],'exact cache hit repeats final eligibility filtering');
 c.showAllCrossingsLayer=true;assert.deepEqual(visible(),['blocked','delay','clear','expired','ordinary']);
 c.showAllCrossingsLayer=false;reports.blocked.type='cleared';reports.delay.status='expired';c.crossingRenderReportsVersion++;
 assert.deepEqual(visible(),[],'zero ordinary/active candidates after governed clear/expiry');
 reports.blocked.type='blocked';reports.blocked.status='active';c.crossingRenderReportsVersion++;assert.deepEqual(visible(),['blocked'],'reopened hazard returns independently of OFF');
 assert.deepEqual(Array.from(c.getGridlyPolicyVisibleCrossings({activeCountyCrossings:[],activeCountyId:'empty-tx',bounds,visibilityPolicy:{...policy,allowMarkers:false}})),[]);
});


test('accepted clear while OFF removes its marker without recreating ordinary infrastructure or disturbing other handles',()=>{
 const marker={__gridlyV921MarkerSignature:'old'},other={};const markers=new Map([['cleared',marker],['other',other]]);let factories=0;
 const c=vm.createContext({showAllCrossingsLayer:false,crossingMarkers:markers,crossingLayer:{hasLayer:()=>true,removeLayer:()=>{}},
  gridlyGetActiveCountyId:()=> 'liberty-tx',gridlyCrossingInventoryCountyId:'liberty-tx',gridlyCrossingInventoryRevision:1,gridlyActiveCountyTransitionGeneration:1,
  gridlyV921MarkerSignature:()=> 'clear',getLatestReportForCrossing:()=>({type:'cleared'}),isActiveTrainDelayCrossing:()=>false,gridlyV921RenderPipelineState:{markerReuse:{replaced:0}}});
 vm.runInContext(fn('gridlyReconcileAcceptedCrossingMarker'),c);
 assert.equal(c.gridlyReconcileAcceptedCrossingMarker({id:'cleared'},marker,()=>factories++,{countyId:'liberty-tx',revision:1,transition:1,clustered:false}),false);
 assert.equal(factories,0);assert.equal(markers.has('cleared'),false);assert.equal(markers.get('other'),other);
});


test('an attached cluster owns every currently active member; clear and detach restore unified fallback',()=>{
 const marker={options:{gridlyCommunityStatus:'active'},__gridlyRepresentedCrossingIds:['leader','member']};
 const reports={leader:{id:'a',type:'blocked'},member:{id:'b',type:'heavy'}};
 const c=vm.createContext({Map,crossingMarkers:new Map([['leader',marker]]),crossingLayer:{hasLayer:()=>true},map:{hasLayer:()=>true},getLatestReportForCrossing:id=>reports[id],getIncidentLifecycleState:r=>r?.type==='cleared'?'inactive':'active',getHazardCategory:()=>'rail_blockage_delay'});
 for(const name of ['gridlyGetBlockedCrossingMarkerOwnershipKey','gridlyIsUnifiedRailCrossingIncident','gridlyGetCrossingLayerBlockedMarkerOwnershipKeys','gridlyGetUnifiedBlockedCrossingMarkerSuppression'])vm.runInContext(fn(name),c);
 const suppressed=()=>c.gridlyGetUnifiedBlockedCrossingMarkerSuppression({crossingId:'member',reportId:'b',type:'heavy'},c.gridlyGetCrossingLayerBlockedMarkerOwnershipKeys()).suppress;
 assert.equal(suppressed(),true);reports.member.type='cleared';assert.equal(suppressed(),false);reports.member.type='heavy';c.crossingLayer.hasLayer=()=>false;assert.equal(suppressed(),false);
});


test('batch handoff removes only duplicate rail visuals without re-entering governed clear publication',()=>{
 const rail={options:{incidentId:'rail-FRA-1'}},road={options:{incidentId:'road-1'}};const removed=[];
 const c=vm.createContext({Set,unifiedIncidentLayer:{getLayers:()=>[rail,road],removeLayer:m=>removed.push(m)},getLatestReportForCrossing:()=>({id:'a',type:'blocked'}),getHazardCategory:()=>'rail_blockage_delay',gridlyV734RefreshReuseState:{renderUnifiedReconciled:true}});
 for(const name of ['gridlyGetBlockedCrossingMarkerOwnershipKey','gridlyIsUnifiedRailCrossingIncident','gridlyGetUnifiedBlockedCrossingMarkerSuppression','gridlyRemoveDuplicateUnifiedCrossings'])vm.runInContext(fn(name),c);
 assert.equal(c.gridlyRemoveDuplicateUnifiedCrossings(new Set()),0);assert.equal(removed.length,0);
 const keys=new Set([c.gridlyGetBlockedCrossingMarkerOwnershipKey({crossingId:'FRA-1',reportId:'a',type:'blocked'})]);
 assert.equal(c.gridlyRemoveDuplicateUnifiedCrossings(keys),1);assert.equal(removed[0],rail);assert.equal(c.gridlyV734RefreshReuseState.renderUnifiedReconciled,false);assert.ok(!removed.includes(road));
});


test('exact focus exception is restricted to real active clusters and leaves ordinary visibility unchanged',()=>{
 const calls=[],hidden=new Set();const c=vm.createContext({gridlyClusterFocusedCrossingId:'',crossingRenderFilterVersion:0,showAllCrossingsLayer:false,isActiveTrainDelayCrossing:()=>true,gridlyGetActiveCountyCrossingInventory:()=>[{id:'a'}],isGridlyReportableCrossing:()=>true,isGridlyPublicRoadwayCrossing:()=>true,buildSmartIncidentClusters:()=>({hiddenIds:hidden,leadCounts:new Map()}),renderCrossings:(...args)=>calls.push(args)});
 vm.runInContext(fn('gridlyPrepareClusteredCrossingFocus'),c);
 c.gridlyPrepareClusteredCrossingFocus('a');assert.equal(calls.length,0,'unclustered Show Me keeps its established path');
 hidden.add('a');c.gridlyPrepareClusteredCrossingFocus('a');assert.equal(calls.length,1);assert.equal(c.gridlyClusterFocusedCrossingId,'a');assert.equal(c.showAllCrossingsLayer,false);assert.match(calls[0][0],/authoritative/);
});
