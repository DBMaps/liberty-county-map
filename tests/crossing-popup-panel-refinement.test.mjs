import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';

const source=readFileSync(new URL('../js/app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(name,text=source){const start=text.indexOf(`function ${name}(`);assert.ok(start>=0,name);const end=text.indexOf('\nfunction ',start+1);return text.slice(start,end<0?undefined:end);}
const reportId='00000000-0000-4000-8000-000000000001';
function card(){
 const c=vm.createContext({localStorage:{getItem:()=>null},sanitizeText:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')});
 vm.runInContext(readFileSync(new URL('../js/gridly-ugc-compliance.js',import.meta.url),'utf8'),c);
 c.gridlyCommunityComplianceControls=record=>c.gridlyUgcCompliance.controlsHtml(record.id);
 vm.runInContext(fn('buildGridlyCrossingPopupCard'),c);return c;
}
const model={popupState:'active',title:'Legacy title',locationLine:'Main Street & North Road',guidanceLine:'Expect a delay and use caution.',freshnessLine:'Updated 2 minutes ago',confidenceLine:'Awaiting additional reports'};

test('one shared card supplies status, governed location, freshness and unchanged trust in order',()=>{
 const c=card();for(const system of ['leaflet','unified']){
  const html=c.buildGridlyCrossingPopupCard(model,'<button>Action</button>',{id:reportId,type:'blocked'},system);
  const fields=['title','locationLine','guidanceLine','freshnessLine','confidenceLine'];let last=-1;
  for(const field of fields){const at=html.indexOf(`data-gridly-crossing-popup-field="${field}"`);assert.ok(at>last,field);last=at;}
  assert.match(html,/Crossing Blocked/);assert.match(html,/Main Street &amp; North Road/);assert.match(html,/Awaiting additional reports/);assert.match(html,new RegExp(`system="${system}"`));
 }
});

test('delay, cleared and infrastructure presentation retain distinct governed states',()=>{
 const c=card();assert.match(c.buildGridlyCrossingPopupCard(model,'',{type:'heavy'}),/Crossing Delay/);
 assert.match(c.buildGridlyCrossingPopupCard({...model,popupState:'recently_cleared',title:'Crossing Clear'},'',{}),/Crossing Clear/);
 assert.match(c.buildGridlyCrossingPopupCard({...model,popupState:'no_report',title:'Crossing Location'},'',{}),/Crossing Location/);
});

test('More reuses Report/Hide and omits deletion without verified ownership, including locally reported records',()=>{
 const c=card();assert.match(c.gridlyUgcCompliance.controlsHtml(reportId),/data-gridly-ugc-action="delete"/,'existing compliance contract is unchanged');
 for(const record of [{id:reportId},{id:reportId,isMine:true},{id:reportId,deviceId:'unverified'}]){
  const html=c.buildGridlyCrossingPopupCard(model,'',record);assert.match(html,/<details class="gridly-crossing-popup-more">/);assert.match(html,/data-gridly-ugc-action="report"/);assert.match(html,/data-gridly-ugc-action="hide"/);assert.doesNotMatch(html,/data-gridly-ugc-action="delete"/);
 }
 assert.doesNotMatch(c.buildGridlyCrossingPopupCard(model,'',{id:'rail-infrastructure'}),/<details/);
});

test('crossing action labels are the only changes to existing eligibility, identity and mutation attributes',()=>{
 const baseline=execFileSync('git',['show','23411e7d:js/app.js'],{encoding:'utf8',maxBuffer:20e6}).replaceAll('\r\n','\n');
 const current=fn('buildGridlyCrossingPopupActionButtons');assert.match(current,/>Still Blocked<\/button>/);assert.match(current,/>Crossing Clear<\/button>/);
 assert.equal(current.replace('>Still Blocked</button>','>Confirm Active</button>').replace('>Crossing Clear</button>','>Mark Cleared</button>'),fn('buildGridlyCrossingPopupActionButtons',baseline));
});

test('KBYG expansion cancels pending popup/focus work before claiming foreground; collapse cannot revive it',()=>{
 const calls=[],owner={},root={dataset:new Proxy({},{set(target,key,value){calls.push(value);target[key]=value;return true;}})},panel={dataset:{}};
 const handle={setAttribute(){},querySelector:()=>null};
 const c=vm.createContext({document:{querySelector:selector=>selector==='#gridlyPortraitV2'?root:selector.includes('handle')?handle:panel,body:{classList:{toggle(){}}}},window:{__gridlyLp021AlertFocusLifecycle:owner,setTimeout(){},requestAnimationFrame(){}},gridlyShortLandscapeQuery:null,cancelPendingCrossingPopup:()=>calls.push('cancel'),getGridlyMapInstance:()=>({closePopup:()=>calls.push('close')}),gridlyPortraitSpatialOwnershipSync(){}});
 vm.runInContext(fn('gridlyBriefInteractionSetExpanded'),c);assert.equal(c.gridlyBriefInteractionSetExpanded(true,{remember:false}),true);assert.deepEqual(calls.slice(0,3),['cancel','close','expanded']);assert.equal(owner.canceledByBriefExpansion,true);
 calls.length=0;c.gridlyBriefInteractionSetExpanded(false,{remember:false});assert.deepEqual(calls,['collapsed']);assert.equal(owner.canceledByBriefExpansion,true);assert.match(fn('focusGridlyAlertIncident'),/!focusOwner.canceledByBriefExpansion/);
});

test('Escape closes More and returns focus before Leaflet handles another Escape',()=>{
 const state={prevented:false,stopped:false,focused:false},details={open:true,querySelector:()=>({focus:()=>state.focused=true})};
 const c=vm.createContext({});vm.runInContext(fn('gridlyCrossingPopupMoreKeydown'),c);
 c.gridlyCrossingPopupMoreKeydown({key:'Escape',target:{closest:()=>details},preventDefault:()=>state.prevented=true,stopPropagation:()=>state.stopped=true});
 assert.equal(details.open,false);assert.deepEqual(state,{prevented:true,stopped:true,focused:true});assert.match(source,/addEventListener\("keydown", gridlyCrossingPopupMoreKeydown, true\)/);
});

test('scoped CSS preserves every approved baseline byte and constrains accessible crossing actions',()=>{
 const css=readFileSync(new URL('../css/styles.css',import.meta.url),'utf8').replaceAll('\r\n','\n');const at=css.indexOf('/* Consumer crossing popup refinement:');assert.ok(at>0);
 assert.equal(css,shippedText('css/styles.css'));
 const added=css.slice(at).split("/* Phase 3:")[0];assert.match(added,/min-height: 48px/);assert.match(added,/overscroll-behavior: contain/);assert.match(added,/--gridly-popup-content-height/);assert.doesNotMatch(added,/gridly-v2|data-geo-filter|gridly-portrait-map/);
 for(const selector of added.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{/g))assert.match(selector[1],/gridly-crossing-popup/);
});

test('trust, lifecycle, reporting, KBYG location stories, security and packaging authorities remain unchanged',()=>{
 const baseline=execFileSync('git',['show','23411e7d:js/app.js'],{encoding:'utf8',maxBuffer:20e6}).replaceAll('\r\n','\n');
 for(const name of ['getIncidentLifecycleState','getGridlyCommunityTrustPresentationModel','getGridlyCurrentCrossingConfirmationReports','gridlyPaintAcceptedCrossingClear','gridlyReconcileAcceptedCrossingMarker','getReportCountForCrossing','handleUnifiedIncidentAction','buildGridlyLeafletCrossingPopupConsumerModel','buildGridlyCrossingPopupConsumerModel','gridlyCommunityComplianceControls','gridlyResolveCommunityReportId','gridlyStoryCrossingLocation','buildGridlyAwarenessStory','gridlyLp019BindAlertFocusHandlers','gridlyPortraitSpatialOwnershipSync','enforceGridlyCrossingPopupContainment'])assert.equal(name==="gridlyReconcileAcceptedCrossingMarker"?fn(name).replace('  // A governed clear becomes ordinary infrastructure immediately.\n  if (showAllCrossingsLayer || isActiveTrainDelayCrossing(crossing)) {\n    renderSingle([crossing], { ignoreClusterHidden: true });\n  }','  // Preserve this existing representation; the ordinary reconciliation still\n  // owns viewport/filter/clustering decisions and can remove it afterwards.\n  renderSingle([crossing], { ignoreClusterHidden: true });'):fn(name),fn(name,baseline),name);
for(const file of ['index.html','js/gridly-map-visibility.js','js/gridly-ugc-compliance.js','js/gridly-report-protocol.js','js/gridly-paid-ui.mjs','tools/native-web.mjs','consumer-script-manifest.json','capacitor.config.json'])assert.equal(readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n'),shippedText(file),file);
});

test('county change adds only popup dismissal to the unchanged governed county transition',()=>{
 const baseline=execFileSync('git',['show','23411e7d:js/app.js'],{encoding:'utf8',maxBuffer:20e6}).replaceAll('\r\n','\n');
 const current=fn('gridlySetActiveCountyContext');assert.match(current,/cancelPendingCrossingPopup\("active-county-popup-dismiss"\)/);assert.equal(current.replace('    cancelPendingCrossingPopup("active-county-popup-dismiss");\n    getGridlyMapInstance()?.closePopup?.();\n',''),fn('gridlySetActiveCountyContext',baseline));
});

test('Escape on a crossing popup cancels pending focus, closes via Leaflet and returns map focus',()=>{
 const state={closed:0,focused:0,canceled:0,prevented:0,stopped:0},owner={};const map={_popup:{getElement:()=>({querySelector:()=>true})},closePopup:()=>state.closed++,getContainer:()=>({focus:()=>state.focused++})};
 const c=vm.createContext({window:{__gridlyLp021AlertFocusLifecycle:owner},getGridlyMapInstance:()=>map,cancelPendingCrossingPopup:()=>state.canceled++});vm.runInContext(fn('gridlyCrossingPopupMoreKeydown'),c);
 c.gridlyCrossingPopupMoreKeydown({key:'Escape',target:{closest:selector=>selector==='#map'?{}:null},preventDefault:()=>state.prevented++,stopPropagation:()=>state.stopped++});assert.deepEqual(state,{closed:1,focused:1,canceled:1,prevented:1,stopped:1});assert.equal(owner.canceledByPopupEscape,true);assert.match(fn('focusGridlyAlertIncident'),/!focusOwner.canceledByPopupEscape/);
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
