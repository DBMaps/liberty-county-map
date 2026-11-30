import {createLabelsAuthority} from '../../stage4f/package/authority.mjs';
import {existingAppleProviderFactory} from '../../stage4f/package/existing-apple.mjs';
import {contract as c,failure,live,until} from '../../stage4f/package/contract.mjs';
import {createLabelsRpcPorts} from '../../../server/labels-rpc-ports.mjs';
import {restrictedCall} from './database.mjs';
import {appleTransport} from './transports.mjs';

// Real wiring only: no provider/verdict override and no registration or subscription handler.
export function integratedAuthority({config,connect,fetchImpl,requestKey,responseKey,fingerprintKey,appleHmacKey,appleToken,isEnabled=()=>false,now=Date.now}={}){
 try{
  if(!config||typeof connect!=='function'||typeof fetchImpl!=='function'||!appleHmacKey||typeof appleToken!=='string'||! /^[A-Za-z0-9_-]{43,128}$/.test(appleToken))throw Error();
  const enabled=()=>config.enabled===true&&isEnabled()===true;
  const call=restrictedCall(connect,'labels_auth_verifier');
  const available=async signal=>(await call('select labels_auth.integration_enabled() as result',[],signal)).rows[0]?.result===true;
  const original=createLabelsRpcPorts({connect});
  const registry=Object.fromEntries(['issue','read','consume'].map(name=>[name,async input=>{
   live(input.signal);if(!enabled()||!await available(input.signal))throw Error('verification_unavailable');return original[name](input);
  }]));
  const replay={claim:async({namespace,id,expiresAt,signal})=>{
   if(namespace!=='labels-request')return false;
   return (await call('select labels_auth.claim_request($1,$2) as result',[id,expiresAt],signal)).rows[0]?.result===true;
  }};
  const createProvider=existingAppleProviderFactory({url:config.appleUrl,token:appleToken,hmacKey:appleHmacKey,
   fetchImpl:appleTransport(fetchImpl,config.appleUrl,enabled),now});
  const handler=createLabelsAuthority({...config,requestKey,responseKey,fingerprintKey,registry,replay,createProvider,isEnabled:enabled,maxInFlight:2,now});
  return async request=>{
   if(!enabled()||request.url!==config.authorityOrigin+c.path||request.method!=='POST')return failure();
   const signal=AbortSignal.any([request.signal,AbortSignal.timeout(config.budget??4500)]);
   const work=(async()=>{
    const response=await handler(new Request(request,{signal}));live(signal);
    if(response.status!==200)return response;
    if(!enabled()||!await available(signal))return failure();return response;
   })();
   try{return await until(work,signal);}catch{return failure();}
  };
 }catch{return async()=>failure();}
}
