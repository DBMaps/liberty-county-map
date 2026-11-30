import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {privateTile} from './private-tile.mjs';
import {requestOwnerTile,nativeTileSubmit,installPrivateOverlay} from './iphone-tile.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const challenge = 'a'.repeat(43), device = Buffer.alloc(32,7);
const keys = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const spki = Buffer.from(await crypto.subtle.exportKey('spki',keys.publicKey)).toString('base64');
const png = await readFile(new URL('../reference/prototypes/ios-arcgis-labels-integration/Tests/TileCoreTests/Fixtures/valid.png',import.meta.url));
const event = await requestOwnerTile({challengeReply:{data:{challenge,expiresAt:new Date(Date.now()+110000).toISOString(),
  protocolVersion:'gridly-subscription-verification-v1'}},signedTransaction:'a.b.c',
  nativeAttestation:{authorize:async()=>({type:'apple_assertion',keyId:device.toString('base64'),object:'fixture'})},
  submit:async packet=>({rawPath:'/pilot/liberty-labels',requestContext:{http:{method:'POST'}},rawQueryString:'',
    headers:{'content-type':'application/json'},body:JSON.stringify(packet)})});

function setup(mode) {
  const t=Date.now(), iso=offset=>new Date(t+offset).toISOString(), calls=[];
  const env={LABELS_ENABLED:'true',LABELS_START_MS:t-50,LABELS_END_MS:t+90000,LABELS_DEVICE_SHA256:hash(device),
    LABELS_CHALLENGE_SHA256:hash(challenge), GRIDLY_ENTITLEMENT_PUBLIC_SPKI:spki,GRIDLY_PUBLIC_API_KEY:'sb_publishable_fixture'};
  let consumed=false;
  const run=privateTile({env, now:()=>t, loadCredentials:async()=>{calls.push('ssm');return {client_id:'fixture',client_secret:'fixture'};},
    fetchImpl:async(url,init)=>{
      assert.equal(init.redirect,'error');
      if(url==='https://nhwhkbkludzkuyxmkkcj.supabase.co/functions/v1/gridly-verify-apple-subscription'){
        calls.push('verify');
        if(mode==='timeout') return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error()),{once:true}));
        if(consumed || mode==='unauthorized')return Response.json({}, {status:401});
        consumed=true;
        const claims={platform:'apple',productId:'com.gridlygo.gridly.monthly',environment:'sandbox/test',audience:'com.gridlygo.gridly',
          subscriptionState:'active',entitlementState:'entitled',currentPeriodEnd:iso(100000),lastVerifiedAt:iso(-500),expiresAt:iso(80000),
          restoreAvailable:true,errorCategory:'none',verificationSource:'gridly_server_store_api',nonce:JSON.parse(init.body).nonce};
        const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
        const input=encode({alg:'ES256',typ:'gridly-entitlement-v1'})+'.'+encode(claims);
        const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,Buffer.from(input));
        return Response.json({proof:mode==='forged'?'invalid':input+'.'+Buffer.from(sig).toString('base64url')});
      }
      if(url==='https://www.arcgis.com/sharing/rest/oauth2/token'){
        calls.push('oauth');return Response.json({access_token:'synthetic',expires_in:1800});
      }
      assert.equal(url,'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/14/6756/3877');
      assert.equal(init.headers.authorization,'Bearer synthetic');
      calls.push('tile');
      return new Response(mode==='broken'?'unavailable':png,{headers:{'content-type':'image/png'}});
    }});
  return {run,calls,env};
}

test('signed native packet and fresh paid proof yield only the fixed image; concurrent replay cannot dispatch twice',async()=>{
  const {run,calls}=setup();
  const results=await Promise.all([run(event),run(event)]);
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,503]);
  assert.equal(results.find(r=>r.statusCode===200).body,png.toString('base64'));
  assert.deepEqual(calls.filter(c=>c!=='verify'),['ssm','oauth','tile']);
});
test('disabled, expired, wrong device and alternate route stop before the verifier',async()=>{
  for(const field of ['LABELS_ENABLED','LABELS_END_MS','LABELS_DEVICE_SHA256','route']){
    const {run,calls,env}=setup();
    if(field!=='route')env[field]='0';
    assert.notEqual((await run(field==='route'?{...event,rawPath:'/other'}:event)).statusCode,200);
    assert.deepEqual(calls,[]);
  }
});
for(const mode of ['unauthorized','forged','timeout','broken'])test(mode+' fails closed without retry or diagnostics',async()=>{
  const {run,calls,env}=setup(mode);
  if(mode==='timeout')env.LABELS_END_MS=env.LABELS_START_MS+90;
  const keeper=setTimeout(()=>{},5000);
  try {
    const response=await run(event);
    assert.notEqual(response.statusCode,200);assert.equal(response.body,'');
    assert.deepEqual(calls,mode==='broken'?['verify','ssm','oauth','tile']:['verify']);
  } finally {clearTimeout(keeper);}
});

test('native HTTPS has a fixed path, refuses other hosts and disables redirects',async()=>{
  const approvedOrigin='https://'+'a'.repeat(32)+'.lambda-url.us-east-1.on.aws';
  const capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',isPluginAvailable:()=>true,
    nativePromise:async (_,__,options)=>{
      assert.equal(options.url,approvedOrigin+'/pilot/liberty-labels');assert.equal(options.disableRedirects,true);
      return {status:503};
    }};
  assert.throws(()=>nativeTileSubmit({approvedOrigin:'https://example.com',capacitor}));
  assert.equal(await nativeTileSubmit({approvedOrigin,capacitor})({}),null);
});

test('Standard, imagery and markers survive a failed overlay; returning to Satellite cannot resend',async()=>{
  const standard={},satellite={},marker={},layers=new Set([standard,marker]),events={};
  const map={hasLayer:l=>layers.has(l),addLayer(l){layers.add(l);events.layeradd?.({layer:l});},
    removeLayer(l){layers.delete(l);events.layerremove?.({layer:l});},on(k,f){events[k]=f;return this;},
    off(k){delete events[k];return this;}};
  const layer={};let calls=0;
  const stop=installPrivateOverlay({map,L:{gridLayer:()=>layer},satellite,attribution:'fixture',
    doc:{createElement:()=>({style:{}})},decode:async()=>null,requestTile:async()=>{calls++;throw Error();}});
  assert.equal(map.hasLayer(layer),false);
  map.removeLayer(standard);map.addLayer(satellite);
  layer.createTile({z:14,x:3876,y:6756});
  assert.equal(calls,0);
  const tile={z:14,x:3877,y:6756};
  assert.equal(layer.createTile(tile).style.pointerEvents,'none');await new Promise(setImmediate);
  assert.ok(map.hasLayer(satellite)&&map.hasLayer(marker));
  map.removeLayer(satellite);map.addLayer(standard);assert.equal(map.hasLayer(layer),false);
  map.removeLayer(standard);map.addLayer(satellite);layer.createTile(tile);await new Promise(setImmediate);
  assert.equal(calls,1);stop();assert.ok(map.hasLayer(satellite)&&map.hasLayer(marker)&&!map.hasLayer(layer));
});
