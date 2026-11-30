def wire_modes(source):
    old='''  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform() === "ios") {'''
    new='''  const nativeConsumerLabels = window.Capacitor?.isNativePlatform?.() === true && window.Capacitor.getPlatform() === "ios";
  if (nativeConsumerLabels) {'''
    edits=[(old,new),('''      if (mode !== "owner" || !origin || disposed) return;
      const { ownerLayer } = await import("./gridly-owner-mode.mjs");
      if (disposed) return;
      const layer = ownerLayer(L, map, window.Capacitor, origin);''','''      if (!origin || disposed) return;
      let layer;
      if (mode === "owner") {
        const { ownerLayer } = await import("./gridly-owner-mode.mjs");
        if (disposed) return;
        layer = ownerLayer(L, map, window.Capacitor, origin);
      } else if (mode === "consumer") {
        const [{ viewportLabels }, { nativeLabelsSession }] = await Promise.all([
          import("./gridly-labels-viewport.mjs"), import("./gridly-labels-session.mjs")
        ]);
        if (disposed) return;
        layer = viewportLabels(L, map, nativeLabelsSession(window.Capacitor, origin));
      } else return;'''),('satelliteLabelStatus: !arcgisStaticBasemapApiKey','satelliteLabelStatus: !(nativeConsumerLabels ? activeSatelliteLabelsLayer : arcgisStaticBasemapApiKey)'),('labelConfigured: Boolean(arcgisStaticBasemapApiKey)','labelConfigured: Boolean(nativeConsumerLabels ? activeSatelliteLabelsLayer : arcgisStaticBasemapApiKey)')]
    for old,new in edits:
        if source.count(old)!=1:raise ValueError('Map integration anchor mismatch')
        source=source.replace(old,new)
    return source

