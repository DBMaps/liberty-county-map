import {createHash} from 'node:crypto';
import {verifyAuthorityProof, accessDecision} from '../../../js/gridly-entitlement.mjs';
import {createEsriProvider} from '../gateway/foundation/esri.mjs';
import {createCredentialLoader} from '../evidence/stage4h/package/ssm-credentials.mjs';

const verifier = 'https://nhwhkbkludzkuyxmkkcj.supabase.co/functions/v1/gridly-verify-apple-subscription';
const sha = value => createHash('sha256').update(value).digest();
const pilotPath = '/pilot/liberty-labels';
const headers = {'cache-control':'no-store', 'x-content-type-options':'nosniff'};
const empty = statusCode => ({statusCode, headers, body:''});

async function readProof(response, signal) {
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    await response.body?.cancel();
    throw Error();
  }
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    signal.throwIfAborted();
    size += part.length;
    if (size > 10000) throw Error();
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString()).proof;
}

export function privateTile({env, fetchImpl=fetch, loadCredentials=createCredentialLoader(), now=Date.now}) {
  // A single owner-approved challenge is atomically consumed in the existing
  // verifier. Each invocation has exactly one provider call site, no retries.
  return async event => {
    try {
      const starts = Number(env.LABELS_START_MS), ends = Number(env.LABELS_END_MS);
      const open = () => env.LABELS_ENABLED === 'true' && Number.isSafeInteger(starts) &&
        Number.isSafeInteger(ends) && ends-starts <= 120000 && starts <= now() && now() < ends;
      if (!open()) return empty(503);
      if (event?.rawPath !== pilotPath || event.requestContext?.http?.method !== 'POST' ||
          event.rawQueryString !== '' || event.isBase64Encoded || event.headers?.['content-type'] !== 'application/json' ||
          typeof event.body !== 'string' || Buffer.byteLength(event.body) > 48000) return empty(400);
      const body = JSON.parse(event.body);
      const challenge = body.nativeChallenge, auth = body.nativeAuthorization;
      if (body.platform !== 'apple' || body.environment !== 'sandbox/test' ||
          body.nativeAuthorizationEnvironment !== 'production' || auth?.type !== 'apple_assertion' ||
          typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
          sha(challenge).toString('hex') !== env.LABELS_CHALLENGE_SHA256 ||
          body.nonce !== sha('gridly-owner-liberty-labels-v1/'+challenge).toString('base64url') ||
          typeof auth.keyId !== 'string' || auth.keyId.length > 128 ||
          sha(Buffer.from(auth.keyId,'base64')).toString('hex') !== env.LABELS_DEVICE_SHA256) return empty(401);
      if (!env.GRIDLY_PUBLIC_API_KEY?.startsWith('sb_publishable_')) return empty(503);
      const deadline = AbortSignal.timeout(Math.min(4500, Math.max(1,ends-now())));
      const key = await crypto.subtle.importKey('spki', Buffer.from(env.GRIDLY_ENTITLEMENT_PUBLIC_SPKI,'base64'),
        {name:'ECDSA', namedCurve:'P-256'}, false, ['verify']);
      const response = await fetchImpl(verifier, {method:'POST', redirect:'error', signal:deadline,
        headers:{'content-type':'application/json', apikey:env.GRIDLY_PUBLIC_API_KEY}, body:event.body});
      const proof = await readProof(response,deadline);
      const context = {platform:'apple', environment:'sandbox/test', nonce:body.nonce};
      const snapshot = await verifyAuthorityProof({...context, proof, publicKey:key, now:now()});
      deadline.throwIfAborted();
      const allowed = () => open() && accessDecision(snapshot,{...context,now:now()}).allowed;
      if (!allowed()) return empty(401);
      const tile = createEsriProvider({enabled:allowed, environment:{GRIDLY_LABELS_ESRI_ENABLED:'true',loadCredentials},
        transport:fetchImpl});
      const result = await tile({level:14,row:6756,column:3877},{signal:AbortSignal.timeout(Math.max(1,ends-now()))});
      if (result.status !== 200 || !allowed()) return empty(503);
      return {statusCode:200, headers:{...headers,'content-type':'image/png'}, isBase64Encoded:true, body:result.body.toString('base64')};
    } catch { return empty(503); }
  };
}

export const handler = privateTile({env:process.env});
