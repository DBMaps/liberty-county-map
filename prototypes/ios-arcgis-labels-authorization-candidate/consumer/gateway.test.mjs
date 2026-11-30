import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {consumerGateway} from './gateway.mjs';
import {tileProofBytes,tilePath} from '../gateway/tile-wire.mjs';

const origin='https://'+'a'.repeat(32)+'.lambda-url.us-east-1.on.aws';
const keys=()=>crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const issuer=await keys(), phone=await keys(), thief=await keys();
const b64=b=>Buffer.from(b).toString('base64url');
const png=await readFile(new URL('../reference/prototypes/ios-arcgis-labels-integration/Tests/TileCoreTests/Fixtures/valid.png',import.meta.url));
async function harness(mode){
  const spki=b64(await crypto.subtle.exportKey('spki',phone.publicKey));
  const challenge='x'.repeat(43),nonce=createHash('sha256').update(JSON.stringify(['gridly-labels-session-v1',origin,spki,challenge])).digest('base64url');
  const packet={platform:'apple',environment:'sandbox/test',nativeAuthorizationEnvironment:'production',nativeChallenge:challenge,
    nativeAuthorization:{type:'apple_assertion',keyId:'fixture'},nonce};
  const env={LABELS_ENABLED:'true',LABELS_ORIGIN:origin,LABELS_STORE_ENVIRONMENT:'sandbox/test',GRIDLY_PUBLIC_API_KEY:'sb_publishable_fixture'};
  const records=new Map(),seen=new Set(),calls=[];
  const run=consumerGateway({env,publicKey:async()=>issuer.publicKey,load:async()=>{calls.push('parameter');return {client_id:'fixture',client_secret:'fixture'};},
    call:async(op,args)=>{
      if(op==='issue'){records.set(args.id,args);return true;}
      if(op==='get')return records.get(args.id);
      if(op==='reserve'){if(mode==='exhausted')return 'limited';if(seen.has(args.request))return 'denied';seen.add(args.request);return 'ok';}
      if(op==='finish')return 'ok';
      return true;
    },send:async(url,init)=>{
      assert.equal(init.redirect,'error');
      if(url.endsWith('/functions/v1/gridly-verify-apple-subscription')){
        calls.push('verify');assert.ok(init.signal instanceof AbortSignal);
        if(mode==='timeout')return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error()),{once:true}));
        const date=n=>new Date(Date.now()+n).toISOString();
        const claims={platform:'apple',productId:'com.gridlygo.gridly.monthly',subscriptionState:'active',entitlementState:'entitled',
          currentPeriodEnd:date(120000),lastVerifiedAt:date(-1000),expiresAt:date(100000),verificationSource:'gridly_server_store_api',
          environment:'sandbox/test',restoreAvailable:true,errorCategory:'none',nonce,audience:'com.gridlygo.gridly'};
        const head=b64(JSON.stringify({alg:'ES256',typ:'gridly-entitlement-v1'}))+'.'+b64(JSON.stringify(claims));
        const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},issuer.privateKey,Buffer.from(head));
        return Response.json({proof:mode==='denied'?'bad':head+'.'+b64(sig)});
      }
      if(url==='https://www.arcgis.com/sharing/rest/oauth2/token'){calls.push('oauth');return Response.json({access_token:'fixture',expires_in:7200});}
      assert.match(url,/^https:\/\/static-map-tiles-api\.arcgis\.com\/arcgis\/rest\/services\/static-basemap-tiles-service\/v1\/arcgis\/imagery\/labels\/static\/tile\/14\/6756\/387[78]$/);
      calls.push('tile');return new Response(mode==='invalid'?'blank':png,{headers:{'content-type':'image/png'}});
    }});
  function post(rawPath,body,headers={}){return run({rawPath,rawQueryString:'',requestContext:{http:{method:'POST'}},
    headers:{'content-type':'application/json',...headers},body});}
  const grant=()=>post('/v1/labels/lease',JSON.stringify({packet,spki}));
  async function tile(leaseId,column,key=phone,requestId=randomUUID()){
    const timestamp=Date.now(),body=JSON.stringify({level:14,row:6756,column});
    const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,tileProofBytes({leaseId,timestamp,requestId,body},origin));
    return post(tilePath,body,{'x-gridly-labels-signature':b64(sig),'x-gridly-labels-lease':leaseId,'x-gridly-labels-timestamp':String(timestamp),'x-gridly-labels-request':requestId});
  }
  return {grant,tile,calls,env,records,packet};
}
test('one paid decision and cached OAuth serve two separately signed visible tiles',async()=>{
  const h=await harness();const grant=await h.grant();assert.equal(grant.statusCode,201);
  const {leaseId,scope}=JSON.parse(grant.body);assert.equal(scope,'imagery-labels:read');
  for(const x of [3877,3878]){const r=await h.tile(leaseId,x);assert.equal(r.body,png.toString('base64'));}
  assert.deepEqual(h.calls,['verify','parameter','oauth','tile','tile']);
});
test('copied lease, duplicate request, invalid coordinate, expiry and kill switch fail closed',async()=>{
  const h=await harness(),{leaseId}=JSON.parse((await h.grant()).body),request=randomUUID();
  assert.equal((await h.tile(leaseId,3877,thief)).statusCode,401);
  assert.equal((await h.tile(leaseId,16384)).statusCode,400);
  assert.equal((await h.tile(leaseId,3877,phone,request)).statusCode,200);
  assert.equal((await h.tile(leaseId,3877,phone,request)).statusCode,401);
  h.records.get(leaseId).expiresAt=0;assert.equal((await h.tile(leaseId,3877)).statusCode,401);
  h.env.LABELS_ENABLED='false';assert.equal((await h.tile(leaseId,3877)).statusCode,503);
  assert.equal(h.calls.filter(x=>x==='tile').length,1);
});
test('invalid payer or unbound nonce cannot issue a lease',async()=>{
  const h=await harness('denied');assert.equal((await h.grant()).statusCode,401);
  h.packet.nonce='wrong';assert.equal((await h.grant()).statusCode,401);
  assert.deepEqual(h.calls,['verify']);
});
test('bad provider PNG produces an empty failure and no retry',async()=>{
  const h=await harness('invalid'),{leaseId}=JSON.parse((await h.grant()).body);
  const r=await h.tile(leaseId,3877);assert.equal(r.statusCode,502);assert.equal(r.body,'');
  assert.deepEqual(h.calls,['verify','parameter','oauth','tile']);
});
test('exhausted shared reservation prevents both OAuth and tile dispatch',async()=>{
  const h=await harness('exhausted'),{leaseId}=JSON.parse((await h.grant()).body);
  assert.equal((await h.tile(leaseId,3877)).statusCode,429);assert.deepEqual(h.calls,['verify']);
});
test('slow authority cannot issue a session after its independent deadline',async()=>{
  const h=await harness('timeout'),timer=setTimeout(()=>{},6000);
  try{assert.equal((await h.grant()).statusCode,503);assert.equal(h.records.size,0);assert.deepEqual(h.calls,['verify']);}
  finally{clearTimeout(timer);}
});

