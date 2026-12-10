const { BrowserWindow, screen } = require('electron');

const desiredWidth = 378;
const gap = 8;

function createDock(parent, webPreferences, icon) {
  const window = new BrowserWindow({
    parent, icon, webPreferences,
    title: 'Anobrouser', width: desiredWidth, height: 600,
    frame: false, show: false, skipTaskbar: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    backgroundColor: '#141414',
  });
  let open = false;
  let shown = false;
  let reducedMotion = false;
  let positioning = false;
  let animation;

  function setBoundsInsideArea(requested, area) {
    let target = { ...requested };
    const right = area.x + area.width;
    const bottom = area.y + area.height;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      window.setBounds(target);
      const actual = window.getBounds();
      const leftOverflow = Math.max(0, area.x - actual.x);
      const topOverflow = Math.max(0, area.y - actual.y);
      const rightOverflow = Math.max(0, actual.x + actual.width - right);
      const bottomOverflow = Math.max(0, actual.y + actual.height - bottom);
      if (!leftOverflow && !topOverflow && !rightOverflow && !bottomOverflow) return;
      target = {
        x: target.x + leftOverflow - rightOverflow,
        y: target.y + topOverflow - bottomOverflow,
        width: Math.max(1, target.width - Math.max(0, actual.width - area.width)),
        height: Math.max(1, target.height - Math.max(0, actual.height - area.height)),
      };
    }
  }

  function position(makeRoom) {
    if (positioning) return false;
    positioning = true;
    try {
      let bounds = parent.getBounds();
      const dockX = bounds.x + bounds.width + gap;
      const current = screen.getDisplayMatching(bounds).workArea;
      const space = screen.getAllDisplays().map((display) => display.workArea).find((area) => (
        dockX >= area.x && dockX + desiredWidth <= area.x + area.width
        && bounds.y < area.y + area.height && bounds.y + bounds.height > area.y
      ));
      const area = space ?? current;
      if (!space && !makeRoom) return false;
      const [minWidth] = parent.getMinimumSize();
      if (!space && area.width <= minWidth + gap) return false;
      const width = space ? desiredWidth : Math.min(desiredWidth, Math.max(1, area.width - minWidth - gap));

      if (!space) {
        const browserWidth = Math.min(bounds.width, area.width - width - gap);
        const x = Math.max(area.x, area.x + area.width - width - gap - browserWidth);
        if (parent.isMaximized()) parent.unmaximize();
        parent.setBounds({ ...bounds, x, width: browserWidth });
        bounds = parent.getBounds();
      }

      const height = Math.min(bounds.height, area.height);
      const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
      const next = { x: bounds.x + bounds.width + gap, y, width, height };
      const currentPanel = window.getBounds();
      if (Object.keys(next).some((key) => next[key] !== currentPanel[key])) setBoundsInsideArea(next, area);
      return true;
    } finally {
      positioning = false;
    }
  }

  function visibility(show, instant = false) {
    if (shown === show) return;
    shown = show;
    clearInterval(animation);
    const from = window.isVisible() ? window.getOpacity() : 0;
    const to = show ? 1 : 0;
    if (show && !window.isVisible()) {
      window.setOpacity(instant || reducedMotion ? 1 : 0);
      window.showInactive();
    }
    const finish = () => {
      window.setOpacity(to);
      if (!show) window.hide();
    };
    if (instant || reducedMotion) {
      finish();
      return;
    }
    const start = performance.now();
    animation = setInterval(() => {
      const progress = Math.min((performance.now() - start) / 155, 1);
      window.setOpacity(from + (to - from) * (1 - (1 - progress) ** 3));
      if (progress !== 1) return;
      clearInterval(animation);
      finish();
    }, 16);
  }

  function refresh(makeRoom = false) {
    if (positioning || window.isDestroyed() || parent.isDestroyed()) return;
    const suspended = parent.isFullScreen() || parent.isMinimized() || !parent.isVisible();
    const fits = open && !suspended && position(makeRoom);
    visibility(fits, suspended || (open && !fits));
  }

  const follow = () => refresh();
  for (const event of ['move', 'resize', 'maximize', 'unmaximize', 'minimize', 'restore',
    'enter-full-screen', 'leave-full-screen', 'show', 'hide']) parent.on(event, follow);
  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, follow);
  window.on('closed', () => {
    clearInterval(animation);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.off(event, follow);
  });

  return {
    window,
    setOpen(value) {
      open = value;
      refresh(value);
    },
    setReducedMotion(value) { reducedMotion = value; },
  };
}

module.exports = { createDock };
