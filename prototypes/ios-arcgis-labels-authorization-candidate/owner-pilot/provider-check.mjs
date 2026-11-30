import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run in owner-authenticated CloudShell beside the previously verified ZIP.
// The only optional output file is the validated image, created exclusively.
const save = process.argv.includes('--retain-permitted-image');
const zip = 'gridly-labels-stage4i-review-package.zip';
const expected = 'ff6c6a217ce371260c61d6d579eb0aa2c1bd840f03574ec3d766f1ec93e63cd9';
let directory;
let stage = 'preflight';
try {
  if (!process.argv.includes('--owner-approved') || Number(process.versions.node.split('.')[0]) < 22 ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || process.env.NODE_DEBUG || process.env.NODE_OPTIONS ||
      process.env.SSLKEYLOGFILE || process.execArgv.length) throw Error();
  if (createHash('sha256').update(await readFile(zip)).digest('hex') !== expected) throw Error();
  directory = await mkdtemp(join(tmpdir(), 'gridly-provider-'));
  execFileSync('unzip', ['-q', zip, '-d', directory], {stdio:'ignore'});
  const moduleUrl = path => pathToFileURL(join(directory, 'prototypes/ios-arcgis-labels-authorization-candidate', path)).href;
  const {createCredentialLoader} = await import(moduleUrl('evidence/stage4h/package/ssm-credentials.mjs'));
  const {createEsriProvider} = await import(moduleUrl('gateway/foundation/esri.mjs'));
  const load = createCredentialLoader();
  let credentialsRead = false, issued = false, requested = false;
  const tile = createEsriProvider({
    environment: {GRIDLY_LABELS_ESRI_ENABLED:'true', async loadCredentials(signal) {
      if (credentialsRead) throw Error();
      credentialsRead = true;
      stage = 'parameter';
      return load(signal);
    }},
    enabled: () => true, tokenTimeout:15000, tileTimeout:10000,
    async transport(url, init) {
      const oauth = init.method === 'POST';
      if (oauth ? issued : !issued || requested) throw Error();
      if (oauth) issued = true;
      else requested = true;
      stage = oauth ? 'oauth' : 'labels';
      const response = await fetch(url, init);
      console.log(stage, 'HTTP', response.status);
      if (!oauth || !response.ok) return response;
      // Read once under the provider deadline. Never echo provider JSON.
      const parts = [];
      let size = 0;
      for await (const part of response.body) {
        size += part.length;
        if (size > 16384) throw Error();
        parts.push(part);
      }
      const bytes = Buffer.concat(parts);
      const metadata = JSON.parse(bytes);
      if (Number.isSafeInteger(metadata.expires_in) && metadata.expires_in > 0 && metadata.expires_in <= 1209600)
        console.log('OAuth expires_in seconds', metadata.expires_in);
      return new Response(bytes, {status:response.status, headers:response.headers});
    }
  });
  const result = await tile({level:14, row:6756, column:3877});
  if (result.status !== 200) throw Error();
  console.log('OAuth token accepted. Valid 512 x 512 PNG. Human label inspection required.');
  if (save) {
    stage = 'image export';
    await writeFile('gridly-owner-labels.png', result.body, {flag:'wx', mode:0o600});
    console.log('Private preview: gridly-owner-labels.png. Inspect with required Esri attribution.');
  }
} catch {
  console.error('Stopped during', stage, 'without retry.');
  process.exitCode = 1;
} finally {
  if (directory) await rm(directory, {recursive:true, force:true});
}
