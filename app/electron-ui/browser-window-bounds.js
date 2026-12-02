function normalizeScaleFactor(value) {
  const scaleFactor = Number(value);
  return Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
}

function centeredBrowserWindowBounds(workArea, deviceScaleFactor = 1) {
  const scaleFactor = normalizeScaleFactor(deviceScaleFactor);
  const area = {
    x: Number(workArea?.x) || 0,
    y: Number(workArea?.y) || 0,
    width: Math.max(1, Math.floor(Number(workArea?.width) || 1)),
    height: Math.max(1, Math.floor(Number(workArea?.height) || 1)),
  };

  // Chromium interprets --window-size and CDP window bounds in its own logical
  // coordinate space. With a forced device scale factor, those values occupy
  // scaleFactor times as many Windows pixels. Keep the existing logical window
  // size where it fits, but centre it using the real physical footprint.
  const baseWidth = Math.min(area.width, Math.max(960, Math.min(1440, Math.floor(area.width * 0.82))));
  const baseHeight = Math.min(area.height, Math.max(700, Math.min(960, Math.floor(area.height * 0.82))));
  const width = Math.min(baseWidth, Math.max(1, Math.floor(area.width / scaleFactor)));
  const height = Math.min(baseHeight, Math.max(1, Math.floor(area.height / scaleFactor)));
  const physicalWidth = width * scaleFactor;
  const physicalHeight = height * scaleFactor;
  const physicalX = area.x + Math.max(0, area.width - physicalWidth) / 2;
  const physicalY = area.y + Math.max(0, area.height - physicalHeight) / 2;

  return {
    x: Math.round(physicalX / scaleFactor),
    y: Math.round(physicalY / scaleFactor),
    width,
    height,
  };
}

function nativeBrowserWindowBounds(bounds, deviceScaleFactor = 1) {
  const scaleFactor = normalizeScaleFactor(deviceScaleFactor);
  return {
    x: Math.round(Number(bounds?.x || 0) * scaleFactor),
    y: Math.round(Number(bounds?.y || 0) * scaleFactor),
    width: Math.max(1, Math.round(Number(bounds?.width || 1) * scaleFactor)),
    height: Math.max(1, Math.round(Number(bounds?.height || 1) * scaleFactor)),
  };
}

module.exports = {
  centeredBrowserWindowBounds,
  nativeBrowserWindowBounds,
  normalizeScaleFactor,
};
