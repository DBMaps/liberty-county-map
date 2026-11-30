import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,copyFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {tileProofBytes} from '../gateway/tile-wire.mjs';

test('staged native client signs one lease per map session and cancels a tile waiting on admission',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'gridly-labels-client-'));
  const fetchBefore=globalThis.fetch;
  try {
    for(const name of ['gridly-native-attested-invoke','gridly-native-edge-transport','gridly-native-verification-binding','gridly-store-verification']){
      await copyFile(new URL('../../../js/'+name+'.mjs',import.meta.url),join(directory,name+'.mjs'));
    }
    await copyFile(new URL('./session.mjs',import.meta.url),join(directory,'session.mjs'));
    const {nativeLabelsSession}=await import(pathToFileURL(join(directory,'session.mjs')));
    const origin='https://'+'c'.repeat(32)+'.lambda-url.us-east-1.on.aws';
    const challenge='c'.repeat(43),leaseId=randomUUID(),calls=[];
    let unlock,spki;
    const barrier=new Promise(done=>{unlock=done;});
    const cap={isNativePlatform:()=>true,getPlatform:()=>'ios',isPluginAvailable:()=>true,
      nativePromise:async(_,__,opts)=>{
        assert.equal(opts.url,'https://gridlygo.com/subscription-challenge');calls.push('challenge');
        return {status:200,data:{challenge,expiresAt:new Date(Date.now()+90000).toISOString(),protocolVersion:'gridly-subscription-verification-v1'}};
      },Plugins:{GridlyStoreKit:{async refreshEntitlement(){calls.push('store');await barrier;return {result:'verified',
        signedTransaction:'a.b.c',environment:'sandbox/test',productId:'com.gridlygo.gridly.monthly'};}},
      GridlyAppAttest:{async authorize(){calls.push('assert');return {type:'apple_assertion',keyId:'fixture'};}}}};
    globalThis.fetch=async(url,init)=>{
      assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.cache,'no-store');
      if(url===origin+'/v1/labels/lease'){
        calls.push('grant');const packet=JSON.parse(init.body);spki=packet.spki;
        assert.equal(packet.packet.nonce,createHash('sha256').update(JSON.stringify(['gridly-labels-session-v1',origin,spki,challenge])).digest('base64url'));
        return Response.json({leaseId,expiresAt:Date.now()+100000,scope:'imagery-labels:read'});
      }
      assert.equal(url,origin+'/v1/imagery-labels/tile');calls.push('tile');
      const h=init.headers,key=await crypto.subtle.importKey('spki',Buffer.from(spki,'base64url'),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,Buffer.from(h['x-gridly-labels-signature'],'base64url'),
        tileProofBytes({leaseId,timestamp:Number(h['x-gridly-labels-timestamp']),requestId:h['x-gridly-labels-request'],body:init.body},origin)));
      assert.deepEqual(Object.keys(JSON.parse(init.body)),['level','row','column']);
      return new Response('fixture',{headers:{'content-type':'image/png'}});
    };
    const session=nativeLabelsSession(cap,origin);
    const cancel=new AbortController(), live=new AbortController(),coords={level:14,row:6756,column:3877};
    const cancelled=session.tile(coords,cancel.signal),success=session.tile(coords,live.signal);
    cancel.abort();await assert.rejects(cancelled);unlock();await success;await session.tile({...coords,column:3878},live.signal);
    assert.deepEqual(calls,['store','challenge','assert','grant','tile','tile']);session.close();
  } finally {globalThis.fetch=fetchBefore;await rm(directory,{recursive:true,force:true});}
});

