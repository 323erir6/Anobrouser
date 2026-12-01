(initial) => {
  let policy = initial;
  const refresh = [];

  function property(target, name, slot, enabled, read) {
    const original = target && Object.getOwnPropertyDescriptor(target, name);
    if (!original?.configurable || typeof original[slot] !== 'function') return;
    const replacement = function (...args) {
      return enabled() ? Reflect.apply(read, this, [original[slot], ...args]) : Reflect.apply(original[slot], this, args);
    };
    let installed = false;
    refresh.push(() => {
      const next = enabled();
      if (next === installed) return;
      Object.defineProperty(target, name, next ? { ...original, [slot]: replacement } : original);
      installed = next;
    });
  }

  function getters(target, enabled, properties) {
    for (const [name, read] of Object.entries(properties)) property(target, name, 'get', enabled, read);
  }

  getters(Document.prototype, () => policy.referrer !== null, { referrer: () => policy.referrer });
  getters(Document.prototype, () => policy.visibility !== null, {
    hidden: () => policy.visibility === 'hidden', visibilityState: () => policy.visibility,
    webkitHidden: () => policy.visibility === 'hidden', webkitVisibilityState: () => policy.visibility,
  });
  property(Document.prototype, 'hasFocus', 'value', () => policy.focus.value !== null, () => policy.focus.value);
  getters(Navigator.prototype, () => policy.agent.mode === 'custom', { userAgent: () => policy.agent.value });

  // Keep native layout and CSS metrics, with a getter fallback for embedded renderers during startup.
  const geometry = () => policy.geometry !== null && !policy.nativeGeometry;
  const screenDetails = new EventTarget();
  let exposedScreens = Object.freeze([]);
  let screenSlots = [];
  let currentScreen = null;
  let previousScreens = '';
  let previousCurrent = '';

  function eventHandler(target, type) {
    let listener = null;
    Object.defineProperty(target, `on${type}`, {
      get: () => listener,
      set(callback) {
        if (listener) target.removeEventListener(type, listener);
        listener = typeof callback === 'function' ? callback : null;
        if (listener) target.addEventListener(type, listener);
      },
    });
  }

  Object.defineProperties(screenDetails, {
    screens: { get: () => exposedScreens },
    currentScreen: { get: () => currentScreen },
  });
  eventHandler(screenDetails, 'screenschange');
  eventHandler(screenDetails, 'currentscreenchange');

  function refreshScreens() {
    const monitors = policy.geometry?.monitors ?? [];
    const active = policy.geometry?.activeMonitor ?? 0;
    const signature = JSON.stringify(monitors);
    const current = JSON.stringify([active, monitors[active]]);
    const screensChanged = signature !== previousScreens;
    const currentChanged = current !== previousCurrent;
    const listChanged = monitors.length !== screenSlots.length;
    const displayChanges = [];
    if (screensChanged) {
      screenSlots = monitors.map((monitor, index) => {
        const fields = {
          width: monitor.width, height: monitor.height, availWidth: monitor.width, availHeight: monitor.height,
          left: monitor.x, top: monitor.y, availLeft: monitor.x, availTop: monitor.y, devicePixelRatio: monitor.dpr,
          isPrimary: index === 0, isInternal: false, isExtended: monitors.length > 1, label: `Display ${index + 1}`,
          colorDepth: 24, pixelDepth: 24,
        };
        const slot = screenSlots[index];
        if (slot) {
          if (Object.keys(fields).some((key) => fields[key] !== slot.fields[key])) displayChanges.push(slot.display);
          slot.fields = fields;
          return slot;
        }
        const display = new EventTarget();
        const newSlot = { display, fields };
        for (const key of Object.keys(fields)) Object.defineProperty(display, key, { get: () => newSlot.fields[key], enumerable: true });
        eventHandler(display, 'change');
        return newSlot;
      });
      if (listChanged) exposedScreens = Object.freeze(screenSlots.map(({ display }) => display));
    }
    currentScreen = exposedScreens[active] ?? null;
    for (const display of displayChanges) display.dispatchEvent(new Event('change'));
    if (previousScreens && listChanged) screenDetails.dispatchEvent(new Event('screenschange'));
    if (previousCurrent && currentChanged) {
      screenDetails.dispatchEvent(new Event('currentscreenchange'));
    }
    if (previousScreens && (currentChanged || listChanged) && geometry()) window.screen.dispatchEvent(new Event('change'));
    previousScreens = signature;
    previousCurrent = current;
  }

  const detailsAllowed = () => geometry() && (document.featurePolicy?.allowsFeature('window-management') ?? true);
  const windowDetails = Object.hasOwn(window, 'getScreenDetails') ? window : Window.prototype;
  property(windowDetails, 'getScreenDetails', 'value', detailsAllowed, () => Promise.resolve(screenDetails));
  if (typeof Permissions === 'function') {
    property(Permissions.prototype, 'query', 'value', geometry, function (native, ...args) {
      const result = Reflect.apply(native, this, args);
      if (args[0]?.name !== 'window-management' || !detailsAllowed() || typeof window.getScreenDetails !== 'function') return result;
      return result.then((status) => {
        Object.defineProperty(status, 'state', { get: () => detailsAllowed() ? 'granted' : 'denied' });
        return status;
      });
    });
  }
  getters(Screen.prototype, geometry, {
    width: () => policy.geometry.width, height: () => policy.geometry.height,
    availWidth: () => policy.geometry.width, availHeight: () => policy.geometry.height,
    availLeft: () => policy.geometry.x, availTop: () => policy.geometry.y,
    isExtended: () => policy.geometry.monitors.length > 1, colorDepth: () => 24, pixelDepth: () => 24,
  });
  const positionX = () => policy.geometry.x + Math.min(policy.geometry.windowX, Math.max(0, policy.geometry.width - innerWidth));
  const positionY = () => policy.geometry.y + Math.min(policy.geometry.windowY, Math.max(0, policy.geometry.height - innerHeight));
  getters(window, geometry, {
    outerWidth: () => window.innerWidth, outerHeight: () => window.innerHeight,
    screenX: positionX, screenY: positionY, screenLeft: positionX, screenTop: positionY,
  });

  const virtualPointer = () => policy.virtualPointer;
  const virtualPoints = new WeakMap();
  const localMotion = new WeakMap();
  const lastMotion = new Map();
  const coalesced = PointerEvent.prototype.getCoalescedEvents;
  const nativePointerLock = Object.getOwnPropertyDescriptor(Document.prototype, 'pointerLockElement')?.get;

  function eventPoint(event) {
    if (!virtualPoints.has(event)) {
      virtualPoints.set(event, [
        event.clientX + (geometry() ? positionX() : 0),
        event.clientY + (geometry() ? positionY() : 0),
      ]);
    }
    return virtualPoints.get(event);
  }

  function trackMotion(event, previous) {
    const position = [event.clientX, event.clientY];
    localMotion.set(event, previous ? [position[0] - previous[0], position[1] - previous[1]] : [0, 0]);
    return position;
  }

  for (const type of ['mousemove', 'pointermove', 'pointerrawupdate']) {
    window.addEventListener(type, (event) => {
      if (!virtualPointer() || !event.isTrusted) return;
      const key = `${type}:${event.pointerId ?? 0}`;
      const previous = lastMotion.get(key);
      lastMotion.set(key, trackMotion(event, previous));
      if (type === 'mousemove' || !coalesced) return;
      let last = previous;
      for (const sample of coalesced.call(event)) last = trackMotion(sample, last);
    }, true);
  }
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, (event) => {
      if (!event.isTrusted || event.pointerType === 'mouse') return;
      lastMotion.delete(`pointermove:${event.pointerId}`);
      lastMotion.delete(`pointerrawupdate:${event.pointerId}`);
    }, true);
  }

  const virtualCoordinates = {
    screenX() { return eventPoint(this)[0]; },
    screenY() { return eventPoint(this)[1]; },
    movementX(native) { return nativePointerLock?.call(document) ? native.call(this) : localMotion.get(this)?.[0] ?? 0; },
    movementY(native) { return nativePointerLock?.call(document) ? native.call(this) : localMotion.get(this)?.[1] ?? 0; },
  };
  for (const type of [MouseEvent, PointerEvent, WheelEvent, DragEvent]) getters(type.prototype, virtualPointer, virtualCoordinates);

  for (const target of [window.screen, window.screen.orientation]) {
    target?.addEventListener('change', (event) => {
      if (geometry() && event.isTrusted) event.stopImmediatePropagation();
    }, true);
  }

  if (typeof Clipboard === 'function') {
    const mockClipboard = () => policy.clipboardText !== null;
    property(Clipboard.prototype, 'readText', 'value', mockClipboard, () => Promise.resolve(policy.clipboardText));
    if (typeof ClipboardItem === 'function') {
      property(Clipboard.prototype, 'read', 'value', mockClipboard, () => Promise.resolve([
        new ClipboardItem({ 'text/plain': new Blob([policy.clipboardText], { type: 'text/plain' }) }),
      ]));
    }
  }

  for (const type of ['paste', 'beforeinput', 'input']) {
    window.addEventListener(type, (event) => {
      if (!policy.privatePaste || (type !== 'paste' && !event.inputType?.startsWith('insertFromPaste'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  for (const type of ['visibilitychange', 'webkitvisibilitychange', 'freeze', 'resume']) {
    window.addEventListener(type, (event) => {
      if (policy.visibility !== null) event.stopImmediatePropagation();
    }, true);
  }
  for (const type of ['focus', 'blur']) {
    window.addEventListener(type, (event) => {
      if (policy.focus.guarded && event.target === window) event.stopImmediatePropagation();
    }, true);
  }
  for (const type of ['mouseout', 'mouseleave', 'pointerout', 'pointerleave']) {
    window.addEventListener(type, (event) => {
      if (policy.pointer && event.relatedTarget === null) event.stopImmediatePropagation();
    }, true);
  }

  const update = (next) => {
    if (next === null) {
      lastMotion.clear();
      return;
    }
    if (policy.virtualPointer !== next.virtualPointer) lastMotion.clear();
    policy = next;
    for (const apply of refresh) apply();
    refreshScreens();
  };
  update(initial);
  return update;
}
