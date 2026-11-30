import test from 'node:test';
import assert from 'node:assert/strict';
import {viewportLabels} from './viewport.mjs';

const tick=()=>new Promise(setImmediate);
function setup(){
  globalThis.document={createElement:()=>({style:{},getContext:()=>({drawImage(){}})})};
  globalThis.createImageBitmap=async()=>({width:512,height:512,close(){}});
  const events={}, mapEvents={}, calls=[];
  let left=0, zoom=5, closed=0, active=0, peak=0;
  const map={getZoom:()=>zoom,getPixelBounds:()=>({min:{x:left,y:0},max:{x:left+4096,y:1024}}),
    on(n,f){for(const k of n.split(' '))mapEvents[k]=f;return this;},off(n){for(const k of n.split(' '))delete mapEvents[k];return this;}};
  const L={gridLayer:options=>({options,on(n,f){events[n]=f;return this;}})};
  const layer=viewportLabels(L,map,{close(){closed++;},tile:async(coords,signal)=>{
    active++;peak=Math.max(active,peak);
    try{return await new Promise((resolve,reject)=>{
      calls.push({coords,signal,resolve,reject});
      signal.addEventListener('abort',()=>reject(Error()),{once:true});
    });}finally{active--;}
  }});
  return {layer,events,mapEvents,calls,stats:()=>({peak,closed}),pan:x=>{left=x;mapEvents.move();},
    zoom:z=>{mapEvents.zoomstart();zoom=z;mapEvents.zoomend();}};
}
test('map grid requests only intersecting Satellite tiles, mapping z-1/y/x, with four active and one transfer per key',async()=>{
  const h=setup(), finish=()=>{};
  for(let x=0;x<9;x++)h.layer.createTile({z:5,x,y:1},finish);
  h.layer.createTile({z:5,x:0,y:1},finish);
  await tick();assert.equal(h.calls.length,0);
  h.events.add();await tick();assert.equal(h.calls.length,4);
  assert.deepEqual(h.calls[0].coords,{level:4,row:1,column:0});
  for(let i=0;i<2;i++){for(const c of [...h.calls])c.resolve(new Blob());await tick();}
  assert.equal(h.calls.length,8);assert.equal(h.stats().peak,4);
  assert.equal(h.layer.options.pane,'arcgisImageryLabelsPane');assert.equal(h.layer.options.keepBuffer,0);h.events.remove();
});
test('pan, zoom, unload and Standard selection cancel obsolete work without touching other layers',async()=>{
  const h=setup();h.events.add();const tile=h.layer.createTile({z:5,x:0,y:0},()=>{});
  await tick();h.pan(512);await tick();assert.equal(h.calls[0].signal.aborted,true);
  h.pan(0);await tick();assert.equal(h.calls.length,2);
  h.zoom(6);await tick();assert.equal(h.calls[1].signal.aborted,true);
  h.events.tileunload({tile});assert.equal(tile.width,0);
  const next=h.layer.createTile({z:6,x:1,y:0},()=>{});await tick();
  assert.equal(next.style.pointerEvents,'none');h.events.remove();await tick();
  assert.equal(h.calls.at(-1).signal.aborted,true);assert.equal(h.stats().closed,1);
});
test('individual failed tile stays transparent and is not automatically retried',async()=>{
  const h=setup();h.events.add();let finished=0;
  h.layer.createTile({z:5,x:1,y:0},()=>finished++);await tick();h.calls[0].reject(Error());await tick();
  h.pan(0);assert.equal(finished,1);assert.equal(h.calls.length,1);h.events.remove();
});

