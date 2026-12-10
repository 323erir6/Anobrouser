function virtualDesktop(base, custom) {
  if (!custom) {
    const screen = { ...base, x: 0, y: 0 };
    return { ...screen, monitors: [screen], activeMonitor: 0, windowMode: 'fit', windowX: 0, windowY: 0 };
  }

  let x = custom.x;
  const monitors = Array.from({ length: custom.monitorCount }, (_, index) => {
    const suffix = index ? String(index + 1) : '';
    const monitor = { width: custom[`width${suffix}`], height: custom[`height${suffix}`], dpr: custom.dpr, x, y: custom.y };
    x += monitor.width;
    return monitor;
  });
  const activeMonitor = Math.min(custom.activeMonitor, monitors.length) - 1;
  return {
    ...monitors[activeMonitor], monitors, activeMonitor, windowMode: custom.windowMode,
    windowWidth: custom.windowWidth, windowHeight: custom.windowHeight,
    windowX: custom.windowX, windowY: custom.windowY,
  };
}

const fullscreenPresets = ['1280x720', '1600x900', '1920x1080', '2560x1440', '3840x2160'];

function resizeDesktop(display, width, height) {
  const monitors = display.monitors.map((monitor, index) => {
    if (index === display.activeMonitor) return { ...monitor, width, height };
    if (index > display.activeMonitor) return { ...monitor, x: monitor.x + width - display.width };
    return monitor;
  });
  return { ...display, width, height, monitors, windowMode: 'fit', windowX: 0, windowY: 0 };
}

function fullscreenDesktop(display, preset) {
  if (!fullscreenPresets.includes(preset)) return resizeDesktop(display, display.width, display.height);
  let [width, height] = preset.split('x').map(Number);
  if (display.height > display.width) [width, height] = [height, width];
  return resizeDesktop(display, width, height);
}

function exactWindowBounds(display, current, width, height) {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));
  const x = targetWidth <= display.width
    ? Math.max(display.x, Math.min(current.x, display.x + display.width - targetWidth))
    : display.x + Math.floor((display.width - targetWidth) / 2);
  const y = targetHeight <= display.height
    ? Math.max(display.y, Math.min(current.y, display.y + display.height - targetHeight))
    : display.y + Math.floor((display.height - targetHeight) / 2);
  return { x, y, width: targetWidth, height: targetHeight };
}

function virtualViewport(display, nativeArea) {
  const screen = { width: display.width, height: display.height };
  if (display.windowMode === 'fit') return screen;
  const requested = display.windowMode === 'follow' ? nativeArea : { width: display.windowWidth, height: display.windowHeight };
  return {
    width: Math.max(1, Math.min(requested.width, screen.width)),
    height: Math.max(1, Math.min(requested.height, screen.height)),
  };
}

module.exports = {
  virtualDesktop, virtualViewport, resizeDesktop, fullscreenDesktop, fullscreenPresets, exactWindowBounds,
};
