import {createNativeEdgeTransport} from './gridly-native-edge-transport.mjs';
import {createNativeAttestedInvoke} from './gridly-native-attested-invoke.mjs';
import {storeVerificationRequest} from './gridly-store-verification.mjs';

const b64 = bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const encode=s=>new TextEncoder().encode(s);
const digest=async s=>b64(await crypto.subtle.digest('SHA-256',encode(s)));
const path='/v1/imagery-labels/tile';
async function bounded(response, limit) {
  if(!response.ok || !response.body){await response.body?.cancel();throw Error('labels_unavailable');}
  const reader=response.body.getReader(),parts=[];let total=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;
      total+=value.length;if(total>limit)throw Error('labels_unavailable');parts.push(value);}
    return new Blob(parts);
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function nativeLabelsSession(capacitor,origin) {
  if(!/^https:\/\/[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws$/.test(origin) ||
      !capacitor?.isNativePlatform?.() || capacitor.getPlatform()!=='ios')throw Error('labels_unavailable');
  const transport=createNativeEdgeTransport({capacitor});
  const store=capacitor.Plugins?.GridlyStoreKit, attest=capacitor.Plugins?.GridlyAppAttest;
  let controller=new AbortController(), pending, lease, cooldown=0;
  const post=(route,body,headers,signal)=>fetch(origin+route,{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
    referrerPolicy:'no-referrer',headers:{'content-type':'application/json',...headers},body,signal});
  async function open(signal) {
    const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    const spki=b64(await crypto.subtle.exportKey('spki',pair.publicKey));
    const native=await store.refreshEntitlement();
    if(native?.result!=='verified'||native.revoked || native.productId!=='com.gridlygo.gridly.monthly')throw Error();
    signal.throwIfAborted();
    const reply=await transport.requestChallenge({platform:'apple'});
    const challenge=reply?.data?.challenge;
    const nonce=await digest(JSON.stringify(['gridly-labels-session-v1',origin,spki,challenge]));
    const body=storeVerificationRequest({platform:'apple',environment:native.environment,nativeAuthorizationEnvironment:'production',
      nonce,evidence:{signedTransactions:[native.signedTransaction]}});
    const invoke=createNativeAttestedInvoke({platform:'apple',nativeAttestation:attest,requestChallenge:async()=>reply,
      invoke:async(_,{body:packet})=>{
        signal.throwIfAborted();
        if(packet.nativeAuthorization.type!=='apple_assertion')throw Error();
        const response=await post('/v1/labels/lease',JSON.stringify({spki,packet}),{},signal);
        return JSON.parse(await (await bounded(response,1024)).text());
      }});
    const result=await invoke('gridly-verify-apple-subscription',{body});
    signal.throwIfAborted();
    if(!/^[a-f0-9-]{36}$/.test(result?.leaseId)||result.scope!=='imagery-labels:read' ||
        !Number.isSafeInteger(result.expiresAt)||result.expiresAt<=Date.now()||result.expiresAt>Date.now()+300000)throw Error();
    return {...result,key:pair.privateKey};
  }
  function close(){controller.abort();controller=new AbortController();lease=pending=undefined;cooldown=0;}
  return {close,async tile(coords,caller){
    const signal=AbortSignal.any([controller.signal,caller,AbortSignal.timeout(10000)]);
    signal.throwIfAborted();
    if(Date.now()<cooldown)throw Error('labels_unavailable');
    if(!lease || lease.expiresAt<=Date.now()+1000){
      if(!pending){
        const lifetime=controller.signal;
        const work=open(AbortSignal.any([lifetime,AbortSignal.timeout(9000)])).then(value=>{
          lifetime.throwIfAborted();return lease=value;
        }).catch(()=>{
          if(!lifetime.aborted)cooldown=Date.now()+5000;
          throw Error('labels_unavailable');
        }).finally(()=>{if(pending===work)pending=undefined;});pending=work;
      }
      let stop;
      try {
        await Promise.race([pending,new Promise((_,reject)=>{
          stop=()=>reject(Error('labels_unavailable'));
          signal.addEventListener('abort',stop,{once:true});
          if(signal.aborted)stop();
        })]);
      } finally {signal.removeEventListener('abort',stop);}
    }
    signal.throwIfAborted();
    const current=lease,body=JSON.stringify(coords),timestamp=Date.now(),id=crypto.randomUUID();
    const message=JSON.stringify(['gridly-labels-pilot-v1','gridly-labels-tile-body-v1','POST',origin+path,
      await digest(body),current.leaseId,timestamp,id]);
    const signature=b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},current.key,encode(message)));
    const response=await post(path,body,{'x-gridly-labels-lease':current.leaseId,'x-gridly-labels-request':id,
      'x-gridly-labels-timestamp':String(timestamp),'x-gridly-labels-signature':signature},signal);
    if(response.status===401 && lease===current)lease=undefined;
    if(response.status===429 || response.status===503)cooldown=Date.now()+5000;
    if(response.headers.get('content-type')!=='image/png'){await response.body?.cancel();throw Error('labels_unavailable');}
    return (await bounded(response,524288)).slice(0,undefined,'image/png');
  }};
}
