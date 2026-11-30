import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {ownerLayer}=await import(pathToFileURL(resolve(process.env.BUILD19_APP,'js/gridly-owner-mode.mjs')));
function fixture(){
  const events={},panels=[],context={clearRect(){}};
  const element=()=>({style:{},append(...children){this.children=children;},remove(){this.removed=true;},getContext:()=>context});
  globalThis.document={createElement:element};
  const L={gridLayer:options=>({options,on(name,callback){events[name]=callback;return this;}}),DomEvent:{disableClickPropagation(){}}};
  const map={getContainer:()=>({querySelector:()=>({append:panel=>panels.push(panel)})})};
  let calls=0;
  const capacitor={getPlatform:()=>'ios',isNativePlatform:()=>true,isPluginAvailable:()=>true,nativePromise(){calls++;throw Error();}};
  const layer=ownerLayer(L,map,capacitor,'https://'+'x'.repeat(32)+'.lambda-url.us-east-1.on.aws');
  return {layer,events,panels,calls:()=>calls};
}
test('off-target cells finish transparent without UI or network',async()=>{
  const f=fixture();let complete=0;
  const tile=f.layer.createTile({z:15,x:3878,y:6756},()=>complete++);
  await Promise.resolve();
  assert.equal(complete,1); assert.equal(tile.width,512);assert.equal(f.panels.length,0);assert.equal(f.calls(),0);
});
test('approved tile finishes immediately; removing it dismisses controls before any native call',async()=>{
  const f=fixture();let complete=0;
  const tile=f.layer.createTile({z:15,x:3877,y:6756},()=>complete++);
  await Promise.resolve();
  assert.equal(f.layer.options.tileSize,512);assert.equal(complete,1);assert.equal(f.panels[0].children[0].textContent,'Prepare private labels test');
  f.events.tileunload({tile});assert.equal(f.panels[0].removed,true);assert.equal(f.calls(),0);
});

