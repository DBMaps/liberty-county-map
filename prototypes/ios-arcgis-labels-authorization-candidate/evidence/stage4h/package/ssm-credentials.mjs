import {SSMClient, GetParameterCommand} from '@aws-sdk/client-ssm';

const name = '/gridly/pilot/satellite-labels/esri-oauth';
const ttl = 300_000;
const fail = () => new Error('credential_unavailable');

function parse(parameter) {
  if (parameter?.Name !== name || parameter.Type !== 'SecureString' ||
      typeof parameter.Value !== 'string' || Buffer.byteLength(parameter.Value) > 4096) throw fail();
  const pair = JSON.parse(parameter.Value);
  if (!pair || Array.isArray(pair) || typeof pair !== 'object' ||
      Object.keys(pair).length !== 2 || !['client_id','client_secret'].every(key =>
        Object.hasOwn(pair,key) && typeof pair[key] === 'string' && pair[key].trim() === pair[key] &&
        pair[key].length > 0 && pair[key].length <= 2048)) throw fail();
  return Object.freeze(pair);
}

export function createCredentialLoader({makeClient = options => new SSMClient(options),
  now = () => performance.now()} = {}) {
  let client, pending, cached, expires, eviction;
  function discard() { cached = undefined; clearTimeout(eviction); }
  return async function credentials(signal) {
    if (signal.aborted) throw fail();
    if (cached && now() < expires) return cached;
    discard();
    if (!pending) {
      const operation = AbortSignal.any([signal, AbortSignal.timeout(1000)]);
      pending = Promise.resolve().then(async () => {
        operation.throwIfAborted();
        client ??= makeClient({region:'us-east-1', maxAttempts:1});
        const reply = await client.send(new GetParameterCommand({Name:name, WithDecryption:true}),
          {abortSignal:operation});
        operation.throwIfAborted();
        cached = parse(reply.Parameter);
        expires = now() + ttl;
        eviction = setTimeout(discard, ttl);
        eviction.unref();
        return cached;
      }).catch(() => { throw fail(); }).finally(() => { pending = undefined; });
      // Keep the slot occupied if an aborted transport takes longer to settle.
      pending.catch(() => {});
    }
    const wait = AbortSignal.any([signal, AbortSignal.timeout(1000)]);
    let stop;
    try {
      return await Promise.race([pending, new Promise((_,reject) => {
        stop = () => reject(fail());
        wait.addEventListener('abort',stop,{once:true});
        if (wait.aborted) stop();
      })]);
    } finally { wait.removeEventListener('abort',stop); }
  };
}
