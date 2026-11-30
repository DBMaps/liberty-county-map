import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registerHooks} from 'node:module';
import {resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=resolve(process.argv[2]);
const pkg=resolve(root,'prototypes/ios-arcgis-labels-authorization-candidate/evidence/stage4h/package');
registerHooks({load(url,context,next) {
  if(url.startsWith('file:')) assert.ok(resolve(fileURLToPath(url)).startsWith(root+sep),'unpackaged import');
  return next(url,context);
}});
test('standalone package keeps SSM uninitialized for closed authority and gateway',async()=>{
  let ssmImports=0;
  const hook=registerHooks({resolve(specifier,context,next){
    if(specifier.includes('ssm-credentials')||specifier==='@aws-sdk/client-ssm')ssmImports++;
    return next(specifier,context);
  }});
  try {
    const entry=await import(pathToFileURL(resolve(pkg,'entry.mjs')));
    assert.equal((await entry.authorityHandler({})).statusCode,503);
    assert.equal((await entry.gatewayHandler({})).statusCode,503);
    assert.equal(ssmImports,0);
  } finally {hook.deregister();}
  const binding=await import(pathToFileURL(resolve(pkg,'ssm-credentials.mjs')));
  const load=binding.createCredentialLoader({makeClient:()=>({send:async()=>({})})});
  await assert.rejects(load(new AbortController().signal),{message:'credential_unavailable'});
});
