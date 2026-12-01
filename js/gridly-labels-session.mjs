import {approvedLabelsOrigin} from './gridly-labels-config.mjs';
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
export function nativeLabelsSession(capacitor,origin,googleEnvironment='production') {
  if(!approvedLabelsOrigin(origin) ||
      !capacitor?.isNativePlatform?.() || !['ios','android'].includes(capacitor.getPlatform()))throw Error('labels_unavailable');
  const apple=capacitor.getPlatform()==='ios';
  const platform=apple?'apple':'google';
  const transport=createNativeEdgeTransport({capacitor,googleEnvironment});
  const plugin=name=>capacitor.Plugins?.[name]??capacitor.registerPlugin?.(name);
  const store=plugin(apple?'GridlyStoreKit':'GridlyPlayBilling');
  const attest=plugin(apple?'GridlyAppAttest':'GridlyPlayIntegrity');
  if(!transport || !store || !attest)throw Error('labels_unavailable');
  async function open(signal,post) {
    const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    const spki=b64(await crypto.subtle.exportKey('spki',pair.publicKey));
    const native=await store.refreshEntitlement();
    if(native?.productId!=='com.gridlygo.gridly.monthly')throw Error();
    if(apple ? native.result!=='verified'||native.revoked : native.result!=='purchased'||native.basePlanId!=='monthly')throw Error();
    signal.throwIfAborted();
    const reply=await transport.requestChallenge({platform});
    const challenge=reply?.data?.challenge;
    const nonce=await digest(JSON.stringify(['gridly-labels-session-v1',origin,spki,challenge]));
    const body=storeVerificationRequest(apple
      ? {platform,environment:native.environment,nativeAuthorizationEnvironment:'production',nonce,evidence:{signedTransactions:[native.signedTransaction]}}
      : {platform,environment:googleEnvironment,nonce,evidence:{purchaseTokens:[native.purchaseToken]}});
    const invoke=createNativeAttestedInvoke({platform,googleEnvironment,nativeAttestation:attest,requestChallenge:async()=>reply,
      invoke:async(_,{body:packet})=>{
        signal.throwIfAborted();
        if(packet.nativeAuthorization.type!==(apple?'apple_assertion':'google_standard'))throw Error();
        const response=await post('/v1/labels/lease',JSON.stringify({spki,packet}),{},signal);
        return JSON.parse(await (await bounded(response,1024)).text());
      }});
    const verifier=apple?'gridly-verify-apple-subscription':googleEnvironment==='sandbox/test'?'gridly-verify-google-sandbox-subscription':'gridly-verify-google-subscription';
    const result=await invoke(verifier,{body});
    signal.throwIfAborted();
    if(!/^[a-f0-9-]{36}$/.test(result?.leaseId)||result.scope!=='imagery-labels:read' ||
        !Number.isSafeInteger(result.expiresAt)||result.expiresAt<=Date.now()||result.expiresAt>Date.now()+300000)throw Error();
    return {...result,key:pair.privateKey};
  }
  return signedLabelsSession(origin,open);
}

// WKWebView on iOS 16.4 predates AbortSignal.any. Both call sites include a deadline.
function combineSignals(signals) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const combined = new AbortController();
  function abort(event) {
    combined.abort(event.target.reason);
    for (const signal of signals) signal.removeEventListener('abort', abort);
  }
  for (const signal of signals) {
    if (signal.aborted) { combined.abort(signal.reason); return combined.signal; }
  }
  for (const signal of signals) signal.addEventListener('abort', abort, {once:true});
  return combined.signal;
}

export function signedLabelsSession(origin,open,send=fetch) {
  let controller=new AbortController(), pending, lease, cooldown=0;
  const post=(route,body,headers,signal)=>send(origin+route,{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
    referrerPolicy:'no-referrer',headers:{'content-type':'application/json',...headers},body,signal});
  function close(){controller.abort();controller=new AbortController();lease=pending=undefined;cooldown=0;}
  return {close,async tile(coords,caller){
    const signal=combineSignals([controller.signal,caller,AbortSignal.timeout(10000)]);
    signal.throwIfAborted();
    if(Date.now()<cooldown)throw Error('labels_unavailable');
    if(!lease || lease.expiresAt<=Date.now()+1000){
      if(!pending){
        const lifetime=controller.signal;
        const work=open(combineSignals([lifetime,AbortSignal.timeout(9000)]),post).then(value=>{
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
