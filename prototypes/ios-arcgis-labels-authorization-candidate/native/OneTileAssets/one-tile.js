function mountOneTile(doc) {
  const base = doc.getElementById('base');
  const labels = doc.getElementById('labels');
  const request = doc.getElementById('request');
  const attribution = doc.getElementById('credits');
  let spent = false;
  const urls = {
    satellite:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/14/6756/3877',
    standard:'https://tile.openstreetmap.org/14/3877/6756.png'
  };
  function select(layer) {
    base.src = urls[layer];
    labels.hidden = layer === 'standard';
    request.disabled = spent || labels.hidden || !attribution.textContent.trim();
  }
  request.onclick = () => {
    if (spent || request.disabled) return;
    spent = true;
    request.disabled = true;
    labels.src = 'gridly-label://pilot/tile/14/6756/3877';
  };
  doc.getElementById('standard').onclick = () => select('standard');
  doc.getElementById('satellite').onclick = () => select('satellite');
  select('satellite');
  return function disable() {
    spent = true;
    request.disabled = true;
    labels.removeAttribute('src');
  };
}

window.disableTrial = mountOneTile(document);
