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

function fullscreenDesktop(display, preset) {
  const sizes = fullscreenPresets.map((id) => {
    const [width, height] = id.split('x').map(Number);
    return { id, width, height };
  });
  let selected = sizes.find(({ id }) => id === preset);
  if (!selected) {
    const portrait = display.height > display.width;
    const distance = ({ width, height }) => Math.hypot(
      Math.log(display.width / (portrait ? height : width)),
      Math.log(display.height / (portrait ? width : height)),
    );
    const nearest = sizes.reduce((best, size) => distance(size) < distance(best) ? size : best);
    selected = portrait ? { width: nearest.height, height: nearest.width } : nearest;
  }
  const { width, height } = selected;
  const monitors = display.monitors.map((monitor, index) => {
    if (index === display.activeMonitor) return { ...monitor, width, height };
    if (index > display.activeMonitor) return { ...monitor, x: monitor.x + width - display.width };
    return monitor;
  });
  return { ...display, width, height, monitors, windowMode: 'fit', windowX: 0, windowY: 0 };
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

module.exports = { virtualDesktop, virtualViewport, fullscreenDesktop, fullscreenPresets };
