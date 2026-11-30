import {createNativeAttestedInvoke} from './gridly-native-attested-invoke.mjs';
import {storeVerificationRequest} from './gridly-store-verification.mjs';

// Supply this origin from the private build configuration, never a map link.
export function nativeTileSubmit({approvedOrigin, capacitor}) {
  if (!/^https:\/\/[a-z0-9]{32}\.lambda-url\.us-east-1\.on\.aws$/.test(approvedOrigin) ||
      capacitor?.isNativePlatform?.() !== true || capacitor.getPlatform?.() !== 'ios' ||
      !capacitor.isPluginAvailable?.('CapacitorHttp')) throw Error('pilot_unavailable');
  const url = approvedOrigin + '/pilot/liberty-labels';
  return async packet => {
    const result = await capacitor.nativePromise('CapacitorHttp','request',{
      url, method:'POST', disableRedirects:true, connectTimeout:4500, readTimeout:11000,
      headers:{'Content-Type':'application/json','Cache-Control':'no-store'},
      responseType:'arraybuffer',data:JSON.stringify(packet)
    });
    const type = Object.entries(result?.headers ?? {}).find(([k])=>k.toLowerCase()==='content-type')?.[1];
    if (result?.status !== 200 || type !== 'image/png' || (result.url && result.url !== url) ||
        typeof result.data !== 'string' || result.data.length > 699052 || !result.data.startsWith('iVBORw0KGgo'))
      return null;
    return 'data:image/png;base64,'+result.data;
  };
}

// Trial-only. Pass the challenge from the normal first-party challenge route
// after its SHA-256 has been approved. submit is the fixed pilot HTTPS port.
export async function requestOwnerTile({challengeReply, signedTransaction, nativeAttestation, submit}) {
  try {
    const challenge = challengeReply?.data?.challenge;
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge ?? '')) return null;
    const bytes = new TextEncoder().encode('gridly-owner-liberty-labels-v1/'+challenge);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const nonce = btoa(String.fromCharCode(...hash)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    const body = storeVerificationRequest({platform:'apple',environment:'sandbox/test',
      nativeAuthorizationEnvironment:'production',nonce,evidence:{signedTransactions:[signedTransaction]}});
    const invoke = createNativeAttestedInvoke({platform:'apple',nativeAttestation,requestChallenge:async()=>challengeReply,
      invoke:async (_,{body:packet}) => packet.nativeAuthorization.type === 'apple_assertion' ? submit(packet) : null});
    return await invoke('gridly-verify-apple-subscription',{body});
  } catch { return null; }
}

