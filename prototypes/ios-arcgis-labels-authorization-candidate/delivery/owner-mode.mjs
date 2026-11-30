import {nativeTileSubmit,requestOwnerTile} from './gridly-owner-tile.mjs';
import {createNativeEdgeTransport} from './gridly-native-edge-transport.mjs';

async function hex(bytes){
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
// Installed only by the endpoint-pinned owner build, after paid admission.
export function ownerLayer(L,map,capacitor,origin){
  const submit=nativeTileSubmit({approvedOrigin:origin,capacitor});
  const transport=createNativeEdgeTransport({capacitor});
  const layer=L.gridLayer({tileSize:512,minZoom:15,maxZoom:15,noWrap:true,keepBuffer:0,
    pane:'arcgisImageryLabelsPane',attribution:'Powered by Esri'});
  const targets=new Set();
  let panel, packet, deadline, expiry, image, generation=0, spent=false;
  const clear=()=>{
    generation++;packet=null;clearTimeout(expiry);panel?.remove();panel=null;
    image?.close();image=null;
    for(const canvas of targets)canvas.getContext('2d')?.clearRect(0,0,512,512);
  };
  function controls(){
    if(panel||spent||!targets.size)return;
    const generationAtStart=generation;
    panel=document.createElement('div');panel.className='leaflet-control';
    const output=document.createElement('output'),button=document.createElement('button');
    output.style.cssText='display:block;overflow-wrap:anywhere;max-width:65vw;background:white;color:black';
    button.type='button';button.textContent='Prepare private labels test';
    panel.append(button,output);map.getContainer().querySelector('.leaflet-top.leaflet-left').append(panel);
    L.DomEvent.disableClickPropagation(panel);
    button.onclick=async()=>{
      button.disabled=true;
      try{
        if(!packet){
          const store=await capacitor.Plugins.GridlyStoreKit.refreshEntitlement();
          if(store.result!=='verified'||store.environment!=='sandbox/test'||store.revoked||store.productId!=='com.gridlygo.gridly.monthly')throw Error();
          const challengeReply=await transport.requestChallenge({platform:'apple'});
          const prepared=await requestOwnerTile({challengeReply,signedTransaction:store.signedTransaction,
            nativeAttestation:capacitor.Plugins.GridlyAppAttest,submit:async value=>value});
          if(!prepared||generation!==generationAtStart)throw Error();
          const ch=await hex(new TextEncoder().encode(prepared.nativeChallenge));
          const device=await hex(Uint8Array.from(atob(prepared.nativeAuthorization.keyId.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0)));
          deadline=Math.min(Date.parse(challengeReply.data.expiresAt),Date.now()+120000);
          if(generation!==generationAtStart||!(deadline>Date.now()))throw Error();
          packet=prepared;output.textContent='Device '+device+'  Challenge '+ch+'  Expires (ms) '+deadline;
          expiry=setTimeout(clear,deadline-Date.now());button.textContent='Send approved tile request';button.disabled=false;
        }else{
          if(Date.now()>=deadline)throw Error();
          const value=packet;packet=null;spent=true;
          const data=await submit(value);
          if(!data||generation!==generationAtStart)throw Error();
          const bytes=Uint8Array.from(atob(data.slice(22)),c=>c.charCodeAt(0));
          const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
          if(generation!==generationAtStart||bitmap.width!==512||bitmap.height!==512){bitmap.close();throw Error();}
          image=bitmap;
          for(const canvas of targets)canvas.getContext('2d')?.drawImage(image,0,0);
          panel?.remove();panel=null;
        }
      }catch{if(generation===generationAtStart){spent=true;clear();}}
    };
  }
  layer.createTile=(c,done)=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=512;canvas.style.pointerEvents='none';
    // A 512-pixel grid at Leaflet 15 covers Esri level 14.
    queueMicrotask(()=>done(null,canvas));
    if(c.z!==15||c.x!==3877||c.y!==6756)return canvas;
    targets.add(canvas);
    if(image)canvas.getContext('2d')?.drawImage(image,0,0);
    else queueMicrotask(controls);
    return canvas;
  };
  layer.on('tileunload',({tile})=>{targets.delete(tile);if(!targets.size)clear();});
  layer.on('remove',()=>{clear();targets.clear();});
  return layer;
}

