import {timingSafeEqual} from 'node:crypto';
import {origin} from '../../stage4f/package/contract.mjs';

const productionRef='nhwhkbkludzkuyxmkkcj';
function secret(get,name){const v=get(name);if(typeof v!=='string'||!v)throw Error('configuration_unavailable');return v;}
function bytes(get,name){const v=secret(get,name),b=Buffer.from(v,'base64');if(b.length!==32||b.toString('base64')!==v)throw Error('configuration_unavailable');return b;}
function trustedDatabase(get,role,ref){
 const url=secret(get,role==='labels_authority_runtime'?'GRIDLY_LABELS_AUTHORITY_DATABASE_URL':'GRIDLY_LABELS_GATEWAY_DATABASE_URL');
 const u=new URL(url);if(!['postgres:','postgresql:'].includes(u.protocol)||u.username!==role||!u.password||u.hostname!==`db.${ref}.supabase.co`||!['','5432'].includes(u.port)||u.pathname!=='/postgres'||u.search||u.hash)throw Error('database_configuration');
 const ca=secret(get,'GRIDLY_LABELS_DATABASE_CA_PEM');if(ca.length>32768||!ca.startsWith('-----BEGIN CERTIFICATE-----'))throw Error('database_configuration');
 return {url,options:{ssl:{rejectUnauthorized:true,ca}}};
}

// Only server-owned, reviewed deployment metadata can open the packaged entrypoints.
// The shipped approval file is disabled with unresolved deployed-code identity.
export async function deploymentConfiguration({get,approval,sourceIdentity,kind,now=Date.now}={}){
 if(!['authority','gateway'].includes(kind)||typeof get!=='function'||!sourceIdentity||approval?.enabled!==true||approval.sourceProvenanceVerified!==true)throw Error('deployment_not_approved');
 const cutoff=Date.parse(approval.authorizedUntil);if(!Number.isSafeInteger(cutoff)||cutoff<=now()||cutoff>now()+300000)throw Error('deployment_not_approved');
 const a=approval.apple;
 if(a?.verifierSourceSha256!==sourceIdentity.appleVerifierSha256||a.sdkVersion!=='3.1.0'||a.nodeMajor!==24||a.alias!=='production'||! /^[1-9][0-9]*$/.test(a.functionVersion??'')||! /^[A-Za-z0-9+/]{43}=$/.test(a.codeSha256??''))throw Error('verifier_provenance_unavailable');
 if(approval.firstLiveMaximumAuthorityRequests!==2||approval.firstLiveMaximumTileDispatches!==1)throw Error('deployment_not_approved');
 const enabledName=kind==='authority'?'GRIDLY_LABELS_AUTHORITY_ENABLED':'GRIDLY_LABELS_PILOT_ENABLED';
 if(get(enabledName)!=='true')throw Error('deployment_disabled');
 const authorityOrigin=origin(secret(get,'GRIDLY_LABELS_AUTHORITY_ORIGIN')),labelOrigin=origin(secret(get,'GRIDLY_LABELS_PUBLIC_ORIGIN'));
 if([new URL(authorityOrigin).hostname,new URL(labelOrigin).hostname].some(h=>h.endsWith('.invalid'))||authorityOrigin===labelOrigin)throw Error('configuration_unavailable');
 if(!/^https:\/\/[a-z0-9-]+\.lambda-url\.us-east-1\.on\.aws\/$/.test(a.url??''))throw Error('verifier_provenance_unavailable');
 const requestKey=bytes(get,'GRIDLY_LABELS_REQUEST_HMAC_KEY'),responseKey=bytes(get,'GRIDLY_LABELS_RESPONSE_HMAC_KEY');
 if(timingSafeEqual(requestKey,responseKey))throw Error('configuration_unavailable');
 const isEnabled=()=>get(enabledName)==='true'&&Date.now()<cutoff;
 const common={authorityOrigin,approvedAuthorities:[authorityOrigin],labelOrigin,origin:labelOrigin,enabled:true,budget:4500,timeout:6000,maxInFlight:2,maxBytes:524288};
 if(kind==='authority'){
  const fingerprintKey=await crypto.subtle.importKey('raw',bytes(get,'GRIDLY_LABELS_FINGERPRINT_KEY'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const appleHmacKey=await crypto.subtle.importKey('raw',bytes(get,'GRIDLY_APPLE_NODE_RESPONSE_HMAC_KEY'),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  return {config:{...common,appleUrl:a.url},database:trustedDatabase(get,'labels_authority_runtime',productionRef),requestKey,responseKey,fingerprintKey,appleHmacKey,appleToken:secret(get,'GRIDLY_APPLE_NODE_INTERNAL_TOKEN'),isEnabled};
 }
 const ref=approval.isolatedGatewayProjectRef;
 if(!/^[a-z]{20}$/.test(ref??'')||ref===productionRef)throw Error('isolated_gateway_database_required');
 const ingressKey=secret(get,'GRIDLY_LABELS_INGRESS_KEY');if(!/^[a-f0-9]{64}$/.test(ingressKey))throw Error('configuration_unavailable');
 const esri = approval.esri;
 const reviewed = esri?.staticTilesPrivilegeVerified === true && esri.paidNativeRelayApproved === true &&
   esri.attributionVerified === true && typeof esri.credentialItemId === 'string' && esri.credentialItemId.length > 0;
 if (get('GRIDLY_LABELS_ESRI_ENABLED') === 'true' && !reviewed) throw Error('provider_approval_unavailable');
 const provider = {
   get GRIDLY_LABELS_ESRI_ENABLED() {
     return reviewed && isEnabled() && get('GRIDLY_LABELS_ESRI_ENABLED') === 'true' ? 'true' : 'false';
   }
 };
 return {config:{...common,ingressKey,provider},database:trustedDatabase(get,'label_pilot_runtime',ref),requestKey,responseKey,isEnabled};
}
