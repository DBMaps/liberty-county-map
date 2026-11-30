export function viewportLabels(L, map, session) {
  const layer = L.gridLayer({tileSize:512,minZoom:1,maxZoom:20,keepBuffer:0,
    pane:'arcgisImageryLabelsPane',className:'gridly-arcgis-imagery-labels',
    updateWhenIdle:true,updateWhenZooming:false,noWrap:true});
  const cells = new Map(), jobs = new Map();
  let active = 0, enabled = false, zooming = false;
  function visible(c) {
    if (!enabled || zooming || map.getZoom() !== c.z) return false;
    const bounds = map.getPixelBounds();
    return c.x*512 < bounds.max.x && (c.x+1)*512 > bounds.min.x &&
      c.y*512 < bounds.max.y && (c.y+1)*512 > bounds.min.y;
  }
  function pump() {
    for (const job of jobs.values()) {
      if (!Array.from(job.cells).some(c=>visible(c.coords))) job.controller?.abort();
    }
    for (const cell of cells.values()) {
      if (cell.done || !visible(cell.coords)) continue;
      const {x,y,z} = cell.coords, id = [z,x,y].join('/');
      let job = jobs.get(id);
      if (!job) {
        if (active >= 4) continue;
        const controller = new AbortController();
        job = {controller,cells:new Set()};
        jobs.set(id,job);
        active++;
        const current = job;
        Promise.resolve().then(async()=>{
          controller.signal.throwIfAborted();
          const blob = await session.tile({level:z-1,row:y,column:x},controller.signal);
          controller.signal.throwIfAborted();
          const image = await createImageBitmap(blob);
          try {
            if (image.width!==512 || image.height!==512) throw Error();
            for (const c of current.cells) if (!controller.signal.aborted && visible(c.coords))
              c.canvas.getContext('2d').drawImage(image,0,0);
          } finally { image.close(); }
        }).catch(()=>{}).finally(()=>{
          jobs.delete(id);active--;
          for (const c of current.cells) {
            if (cells.has(c.canvas) && !controller.signal.aborted) {
              c.done=true;c.finish(null,c.canvas);
            }
          }
          pump();
        });
      }
      job.cells.add(cell);
    }
  }
  layer.createTile = (coords,finish)=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=512;canvas.style.pointerEvents='none';
    const n=2**(coords.z-1);
    if (![coords.x,coords.y,coords.z].every(Number.isInteger) || coords.z<1 || coords.z>20 ||
        coords.x<0 || coords.y<0 || coords.x>=n || coords.y>=n || cells.size>=64) {
      queueMicrotask(()=>finish(null,canvas));return canvas;
    }
    cells.set(canvas,{canvas,coords,finish,done:false});queueMicrotask(pump);return canvas;
  };
  const zoomStart=()=>{zooming=true;pump();}, zoomEnd=()=>{zooming=false;pump();};
  layer.on('add',()=>{enabled=true;map.on('move moveend',pump).on('zoomstart',zoomStart).on('zoomend',zoomEnd);pump();});
  layer.on('tileunload',({tile})=>{
    const cell=cells.get(tile);cells.delete(tile);
    for (const job of jobs.values()) job.cells.delete(cell);
    tile.width=tile.height=0;pump();
  });
  layer.on('remove',()=>{
    enabled=false;zooming=false;map.off('move moveend',pump).off('zoomstart',zoomStart).off('zoomend',zoomEnd);
    for(const job of jobs.values())job.controller.abort();
    cells.clear();session.close();
  });
  return layer;
}
