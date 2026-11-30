import {randomUUID,createHash} from 'node:crypto';
import {verifyAuthorityProof,accessDecision} from '../../../js/gridly-entitlement.mjs';
import {importProductionEntitlementKey} from '../../../js/gridly-entitlement-public-key.mjs';
import {createEsriProvider} from '../gateway/foundation/esri.mjs';
import {createCredentialLoader} from '../evidence/stage4h/package/ssm-credentials.mjs';
import {p256Key} from '../gateway/foundation/protocol.mjs';
import {createLabelsGateway} from '../gateway/web-gateway.mjs';
import {tilePath} from '../gateway/tile-wire.mjs';

const platform='https://nhwhkbkludzkuyxmkkcj.supabase.co';
const digest=s=>createHash('sha256').update(s).digest('base64url');
const noStore={'cache-control':'no-store','x-content-type-options':'nosniff'};
const empty=statusCode=>({statusCode,headers:noStore,body:''});
async function json(response,max){
  if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'){
    await response.body?.cancel();throw Error();}
  const chunks=[];let length=0;
  for await(const part of response.body){length+=part.length;if(length>max)throw Error();chunks.push(part);}
  return JSON.parse(Buffer.concat(chunks));
}
export function platformState(env,send=fetch){
  return async (op,args={})=>{
    if(!env.GRIDLY_PUBLIC_API_KEY?.startsWith('sb_publishable_')||!/^\w{64}$/.test(env.LABELS_STATE_CAPABILITY??''))throw Error();
    return json(await send(platform+'/rest/v1/rpc/gridly_labels_state_v1',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(1500),headers:{'content-type':'application/json',apikey:env.GRIDLY_PUBLIC_API_KEY,
        'x-gridly-labels-cap':env.LABELS_STATE_CAPABILITY},body:JSON.stringify({op,args})}),2048);
  };
}
export function consumerGateway({env,send=fetch,call=platformState(env,send),load=createCredentialLoader(),
  publicKey=importProductionEntitlementKey,now=Date.now}){
  const origin=env.LABELS_ORIGIN;
  const enabled=()=>env.LABELS_ENABLED==='true' && /^https:\/\/[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws$/.test(origin);
  if(!enabled())return async()=>empty(503);
  // get, reserve and finish each enforce the shared kill switch in PostgreSQL.
  // A reservation already granted can finish its bounded transport.
  const state={isEnabled:async()=>enabled(),get:id=>call('get',{id}),
    reserve:(id,request)=>call('reserve',{id,request}),finish:(id,request)=>call('finish',{id,request})};
  const provider=createEsriProvider({environment:{GRIDLY_LABELS_ESRI_ENABLED:'true',loadCredentials:load},enabled,
    transport:async(url,init)=>{
      if(init.method==='POST' && await call('oauth')!==true)throw Error();
      init.signal.throwIfAborted();return send(url,init);
    }});
  const tiles=createLabelsGateway({state,provider,origin,appId:'com.gridlygo.gridly',enabled,now});
  let active=0;
  return async event=>{
    if(!enabled())return empty(503);
    if(active>=4)return empty(429);
    active++;
    try {
      const h=event.headers??{};
      if(event.requestContext?.http?.method!=='POST'||event.rawQueryString!==''||event.isBase64Encoded ||
        h['content-type']!=='application/json'||typeof event.body!=='string')return empty(400);
      if(event.rawPath===tilePath){
        if(event.body.length>64)return empty(400);
        const result=await tiles.requestTile({method:'POST',target:tilePath,body:event.body,
          leaseId:h['x-gridly-labels-lease'],requestId:h['x-gridly-labels-request'],signature:h['x-gridly-labels-signature'],
          timestamp:Number(h['x-gridly-labels-timestamp'])});
        return result.status===200?{statusCode:200,headers:{...noStore,'content-type':'image/png'},isBase64Encoded:true,
          body:result.body.toString('base64')}:empty(result.status);
      }
      if(event.rawPath!=='/v1/labels/lease'||Buffer.byteLength(event.body)>48000)return empty(400);
      const signal=AbortSignal.timeout(4500);
      const {packet,spki}=JSON.parse(event.body),key=p256Key(spki);
      if(!key||packet?.platform!=='apple'||packet.environment!==env.LABELS_STORE_ENVIRONMENT ||
        !['production','sandbox/test'].includes(packet.environment)||packet.nativeAuthorizationEnvironment!=='production' ||
        packet.nativeAuthorization?.type!=='apple_assertion'||typeof packet.nativeAuthorization.keyId!=='string'||
        !/^[\w-]{43}$/.test(packet.nativeChallenge)||packet.nonce!==digest(JSON.stringify(['gridly-labels-session-v1',origin,spki,packet.nativeChallenge])))return empty(401);
      if(await call('verify')!==true)return empty(429);
      const proof=(await json(await send(platform+'/functions/v1/gridly-verify-apple-subscription',{
        method:'POST',redirect:'error',signal,headers:{'content-type':'application/json',apikey:env.GRIDLY_PUBLIC_API_KEY},
        body:JSON.stringify(packet)}),10000)).proof;
      const context={platform:'apple',environment:packet.environment,nonce:packet.nonce};
      const snapshot=await verifyAuthorityProof({...context,proof,publicKey:await publicKey(),now:now()});
      signal.throwIfAborted();
      if(!accessDecision(snapshot,{...context,now:now()}).allowed)return empty(401);
      const leaseId=randomUUID(),expiresAt=Math.min(Date.parse(snapshot.expiresAt),Date.parse(snapshot.currentPeriodEnd),now()+300000);
      if(await call('issue',{id:leaseId,spki,expiresAt,device:digest(Buffer.from(packet.nativeAuthorization.keyId,'base64'))})!==true)return empty(429);
      signal.throwIfAborted();
      return {statusCode:201,headers:{...noStore,'content-type':'application/json'},body:JSON.stringify({leaseId,scope:'imagery-labels:read',expiresAt})};
    } catch{return empty(503);}finally{active--;}
  };
}
export const handler=consumerGateway({env:process.env});

