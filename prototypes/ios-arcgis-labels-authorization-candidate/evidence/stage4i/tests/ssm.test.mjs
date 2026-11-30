import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createCredentialLoader} from '../../stage4h/package/ssm-credentials.mjs';
import {createEsriProvider} from '../../../gateway/foundation/esri.mjs';
import {runInNewContext} from 'node:vm';
const harness = readFileSync(new URL('../../../native/OneTileAssets/one-tile.js',import.meta.url),'utf8');
function mountOneTile(document) { const window={}; runInNewContext(harness,{window,document}); return window.disableTrial; }
const name='/gridly/pilot/satellite-labels/esri-oauth';
const pair={client_id:'fixture-id',client_secret:'fixture-secret'};
const parameter={Name:name,Type:'SecureString',Value:JSON.stringify(pair)};
const signal=()=>new AbortController().signal;
function mock(send,now=()=>0) {
  return createCredentialLoader({now,makeClient(options) {
    assert.deepEqual(options,{region:'us-east-1',maxAttempts:1});
    return {send(command,options) {
      assert.equal(command.constructor.name,'GetParameterCommand');
      assert.deepEqual(command.input,{Name:name,WithDecryption:true});
      return send(options.abortSignal);
    }};
  }});
}
for(const [label,overrides] of Object.entries({
  pending:{Value:'{"provisioning_state":"pending"}'}, malformed:{Value:'broken'}, missing:{Value:'{}'},
  extra:{Value:JSON.stringify({...pair,other:1})}, empty:{Value:JSON.stringify({...pair,client_id:''})},
  whitespace:{Value:JSON.stringify({...pair,client_secret:'  '})}, number:{Value:JSON.stringify({...pair,client_id:3})},
  oversized:{Value:JSON.stringify({...pair,client_secret:'x'.repeat(2049)})}, array:{Value:'[]'},nil:{Value:'null'},
  identity:{Name:name+'x'},type:{Type:'String'}
}))test('reject '+label,async()=>{await assert.rejects(mock(()=>({Parameter:{...parameter,...overrides}}))(signal()),{message:'credential_unavailable'});});
for(const failure of ['AccessDeniedException','InvalidKeyId','ParameterNotFound'])test('sanitize '+failure,async()=>{
  const read=mock(()=>{throw Object.assign(Error(pair.client_secret),{name:failure})});
  await assert.rejects(read(signal()),e=>e.message==='credential_unavailable'&&!e.cause&&!String(e.stack).includes(pair.client_secret));
});
test('single flight, bounded cache, failed refresh discards stale value',async()=>{
  let time=0,calls=0,ok=true;
  const read=mock(async()=>{calls++;await delay(2);if(!ok)throw Error();return {Parameter:parameter}},()=>time);
  const results=await Promise.all([read(signal()),read(signal())]);assert.deepEqual(results,[pair,pair]);assert.equal(calls,1);
  time=299999;assert.deepEqual(await read(signal()),pair);assert.equal(calls,1);
  time++;ok=false;await assert.rejects(read(signal()));assert.equal(calls,2);
  ok=true;assert.deepEqual(await read(signal()),pair);assert.equal(calls,3);
});
test('stalled SDK read times out and never opens another slot while transport is pending',async()=>{
  let calls=0,op;const read=mock(s=>{op=s;calls++;return new Promise(()=>{})});
  const hold=delay(1200);await assert.rejects(read(signal()),{message:'credential_unavailable'});assert.ok(op.aborted);
  const c=new AbortController();const pending=read(c.signal);c.abort();await assert.rejects(pending);assert.equal(calls,1);await hold;
});
const png=readFileSync(new URL('../../../reference/prototypes/ios-arcgis-labels-integration/Tests/TileCoreTests/Fixtures/valid.png',import.meta.url));
function provider(read) {
 let enabled=true,time=100000;const calls=[];
 const tile=createEsriProvider({environment:{GRIDLY_LABELS_ESRI_ENABLED:'true',loadCredentials:read},
  enabled:()=>enabled,now:()=>time,transport:async(_,init)=>{calls.push(init.method);
    return init.method==='POST'?Response.json({access_token:'fixture-token',expires_in:30}):new Response(png,{headers:{'content-type':'image/png'}});}});
 return {tile:s=>tile({level:1,row:0,column:0},{signal:s}),calls,disable:()=>{enabled=false},advance:()=>{time+=25000}};
}
test('cached tiles skip SSM, token renewal independently reuses cached pair',async()=>{
 let reads=0;const p=provider(mock(()=>{reads++;return {Parameter:parameter}}));
 assert.equal((await p.tile()).status,200);assert.equal((await p.tile()).status,200);
 assert.deepEqual(p.calls,['POST','GET','GET']);p.advance();assert.equal((await p.tile()).status,200);
 assert.deepEqual(p.calls,['POST','GET','GET','POST','GET']);assert.equal(reads,1);
});
test('disabled provider cannot read SSM',async()=>{let reads=0;const p=provider(()=>{reads++;});p.disable();assert.notEqual((await p.tile()).status,200);assert.equal(reads,0);assert.deepEqual(p.calls,[]);});
for(const event of ['disable','abort'])test(event+' during SSM read fences provider dispatch',async()=>{
 let release,started;const ready=new Promise(r=>{started=r});const c=new AbortController();
 const p=provider(mock(()=>{started();return new Promise(r=>{release=r})}));
 const work=p.tile(c.signal);await ready;
 if(event==='abort'){c.abort();await work;}else p.disable();
 release({Parameter:parameter});assert.notEqual((await work).status,200);await delay(5);assert.deepEqual(p.calls,[]);
});
test('failed read cannot fall back to API keys or dispatch',async()=>{
 const p=provider(mock(()=>{throw Error(pair.client_secret)}));const result=await p.tile();
 assert.deepEqual(p.calls,[]);assert.deepEqual(result,{status:503,code:'credential_unavailable'});
});
test('one fixed native image, independent base layers, no repeat after switching or disabling',()=>{
 const el=Object.fromEntries(['base','labels','request','credits','standard','satellite'].map(k=>[k,{}]));
 const requests=[];Object.defineProperty(el.labels,'src',{set:url=>requests.push(url)});
 el.labels.removeAttribute=()=>{};el.credits.textContent='fixture attribution';
 const disable=mountOneTile({getElementById:k=>el[k]});
 assert.match(el.base.src,/World_Imagery/);el.standard.onclick();el.request.onclick();assert.equal(requests.length,0);
 assert.match(el.base.src,/openstreetmap/);el.satellite.onclick();el.request.onclick();el.request.onclick();disable();
 el.standard.onclick();el.satellite.onclick();el.request.onclick();assert.deepEqual(requests,['gridly-label://pilot/tile/14/6756/3877']);
});
import {randomUUID,sign} from 'node:crypto';
import {fixture,syntheticConfig} from '../../stage4f/package/tests/helpers.mjs';
import {createFirstPartyGateway} from '../../stage4f/package/gateway.mjs';
import {tileProofBytes} from '../../../gateway/tile-wire.mjs';
for(const gate of ['tile','oauth'])test('denied '+gate+' reservation prevents all upstream dispatch',async()=>{
 const f=await fixture();let reads=0,dispatch=0;
 const state={...f.state,...(gate==='tile'?{reserve:async()=>'limit'}:{reserveOAuth:async()=>false})};
 const origin=syntheticConfig.labelOrigin;
 const g=createFirstPartyGateway({state,client:f.client,now:f.now,config:{enabled:true,origin,provider:{
   GRIDLY_LABELS_ESRI_ENABLED:'true',loadCredentials:mock(()=>{reads++;return {Parameter:parameter}})}},
   transport:async()=>{dispatch++;throw Error('unexpected dispatch')}});
 const lease=await g.issueLease(await f.leaseInput());assert.equal(lease.status,201);
 const request={method:'POST',target:'/v1/imagery-labels/tile',body:'{"level":1,"row":0,"column":0}',
   leaseId:lease.leaseId,timestamp:f.now(),requestId:randomUUID()};
 request.signature=sign('sha256',tileProofBytes(request,origin),{key:f.native.tile.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 assert.notEqual((await g.requestTile(request)).status,200);assert.equal(dispatch,0);assert.equal(reads,gate==='tile'?0:1);
});
