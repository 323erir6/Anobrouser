const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, clipboard } = require('electron');
const { preferencesStore } = require('../preferences');

const profile = mkdtempSync(path.join(tmpdir(), 'anobrouser-live-'));
app.setPath('userData', profile);
const store = preferencesStore(profile);
store.save({ ...store.load(), nativeCompatibility: false });
clipboard.readText = () => 'private paste fixture';
require('../main.js');

let pageLoads = 0;
const server = http.createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (request.url === '/headers') {
    response.end(JSON.stringify(request.headers));
    return;
  }
  response.setHeader('Content-Type', 'text/html');
  if (request.url.startsWith('/frame')) {
    response.end('<!doctype html><script>window.firstVisibility = document.visibilityState</script><p>Frame</p>');
    return;
  }
  pageLoads++;
  response.end(`<!doctype html><script>window.marker = ${pageLoads}</script><input id="paste-test">
    <iframe src="http://localhost:${server.address().port}/frame"></iframe>`);
});

async function until(check, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  await app.whenReady();
  const browser = await until(() => BrowserWindow.getAllWindows().find((item) => !item.getParentWindow() && item.isVisible()), 'browser');
  const ui = (code) => browser.webContents.executeJavaScript(code);
  const dock = browser.getChildWindows()[0];
  const panel = (code) => dock.webContents.executeJavaScript(code);
  await ui(`window.anobrouser.command('open', ${JSON.stringify(url)})`);
  const site = await until(() => browser.contentView.children.map((view) => view.webContents)
    .find((contents) => contents.getURL() === url && !contents.isLoading()), 'test page');
  const frame = await until(() => site.mainFrame.frames.find((item) => item.url.endsWith('/frame')), 'cross-site frame');
  const page = (code, gesture) => site.executeJavaScript(code, gesture);
  const original = await page('[innerWidth, innerHeight, navigator.userAgent, window.marker]');

  async function listenForMouse(execute) {
    await execute(`(() => {
      window.mouseProbe = [];
      for (const type of ['mousemove', 'pointermove', 'click', 'wheel']) addEventListener(type, (event) => {
        const sample = (value) => ({ client: [value.clientX, value.clientY], screen: [value.screenX, value.screenY],
          movement: [value.movementX, value.movementY] });
        mouseProbe.push({ type, ...sample(event), coalesced: event.getCoalescedEvents?.().map(sample) ?? [] });
      });
    })()`);
  }
  async function mouse(execute, type, x, y) {
    await execute('mouseProbe.length = 0');
    const params = { x, y };
    if (type === 'click') {
      for (const action of ['mousePressed', 'mouseReleased']) {
        await site.debugger.sendCommand('Input.dispatchMouseEvent', { ...params, type: action, button: 'left', clickCount: 1 });
      }
    } else {
      await site.debugger.sendCommand('Input.dispatchMouseEvent', {
        ...params, type: type === 'wheel' ? 'mouseWheel' : 'mouseMoved',
        ...(type === 'wheel' ? { deltaX: 0, deltaY: 1 } : {}),
      });
    }
    return until(() => execute(`mouseProbe.findLast((event) => event.type === ${JSON.stringify(type)})`), type);
  }
  await listenForMouse(page);
  const iframe = (code) => frame.executeJavaScript(code);
  await listenForMouse(iframe);
  const iframePoint = await page(`(() => {
    const rect = document.querySelector('iframe').getBoundingClientRect();
    return [Math.round(rect.left + 43), Math.round(rect.top + 42)];
  })()`);
  const start = await mouse(page, 'mousemove', 120, 80);
  assert.deepEqual(start.screen, start.client);
  const [left, top] = browser.getPosition();
  browser.setPosition(left + 130, top + 45);
  await delay(100);
  const afterMove = await mouse(page, 'mousemove', 120, 80);
  assert.deepEqual(afterMove.screen, start.screen);
  assert.deepEqual(afterMove.movement, [0, 0]);
  const pointerBeforeLocalMove = await page("mouseProbe.findLast((event) => event.type === 'pointermove').client");
  const localMove = await mouse(page, 'pointermove', 137, 95);
  assert.deepEqual(localMove.movement, [
    localMove.client[0] - pointerBeforeLocalMove[0],
    localMove.client[1] - pointerBeforeLocalMove[1],
  ]);
  assert.deepEqual(localMove.screen, localMove.client);
  assert(localMove.coalesced.every((sample) => JSON.stringify(sample.screen) === JSON.stringify(sample.client)));
  for (const type of ['click', 'wheel']) {
    const input = await mouse(page, type, 137, 95);
    assert.deepEqual(input.screen, input.client);
  }
  const framed = await mouse(iframe, 'mousemove', ...iframePoint);
  assert.deepEqual(framed.screen, framed.client);

  const displays = () => page(`getScreenDetails().then((details) => ({
    screens: details.screens.map(({width, height}) => [width, height]),
    active: details.screens.indexOf(details.currentScreen), extended: screen.isExtended,
  }))`);
  assert.deepEqual(await displays(), { screens: [original.slice(0, 2)], active: 0, extended: false });
  await page("getScreenDetails().then((details) => { window.firstDisplay = details.currentScreen; window.displayList = details; })");
  assert.equal(await page("navigator.permissions.query({name:'window-management'}).then(({state})=>state)"), 'granted');
  assert.equal(await page("navigator.clipboard.readText().then(()=>false,()=>true)"), true);
  await page(`(() => {
    const field = document.querySelector('#paste-test');
    window.pasteSignals = [];
    for (const type of ['paste', 'beforeinput', 'input', 'keydown', 'keyup']) field.addEventListener(type, (event) => {
      window.pasteSignals.push([type, event.inputType ?? '', event.key ?? '', Boolean(event.clipboardData || event.dataTransfer)]);
    });
    field.focus();
  })()`);
  site.focus();
  for (const type of ['keyDown', 'keyUp']) site.sendInputEvent({ type, keyCode: 'V', modifiers: ['control'] });
  await until(() => page("document.querySelector('#paste-test').value === 'private paste fixture'"), 'private text arrives');
  const pasteSignals = await page('window.pasteSignals');
  assert(pasteSignals.some(([type, inputType]) => type === 'input' && inputType === 'insertText'));
  assert(!pasteSignals.some(([type, inputType, key, transfer]) => type === 'paste' || /insertFromPaste/.test(inputType)
    || key.toLowerCase() === 'v' || transfer));
  await page("document.querySelector('#paste-test').select(); window.pasteSignals.length = 0");
  for (const type of ['keyDown', 'keyUp']) site.sendInputEvent({ type, keyCode: 'Insert', modifiers: ['shift'] });
  await until(() => page("window.pasteSignals.some(([type, inputType]) => type === 'input' && inputType === 'insertText')"), 'Shift+Insert uses private paste');
  assert.equal(await page("window.pasteSignals.some(([type, inputType, key]) => type === 'paste' || /insertFromPaste/.test(inputType) || key === 'Insert')"), false);
  site.focus();
  await frame.executeJavaScript(`(() => {
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    editable.id = 'editable';
    window.pasteTypes = [];
    for (const type of ['paste', 'beforeinput', 'input']) editable.addEventListener(type, (event) => {
      window.pasteTypes.push(event.inputType || type);
    });
    document.body.append(editable);
    editable.focus();
  })()`);
  await until(() => site.focusedFrame?.processId === frame.processId, 'editable iframe has native focus');
  for (const type of ['keyDown', 'keyUp']) site.sendInputEvent({ type, keyCode: 'V', modifiers: ['control'] });
  try {
    await until(() => frame.executeJavaScript("document.querySelector('#editable').textContent === 'private paste fixture'"), 'private paste in iframe');
  } catch (error) {
    console.log('Iframe paste probe', await ui("document.querySelector('#status').textContent"), site.isDestroyed(), frame.detached);
    throw error;
  }
  const framePasteTypes = await frame.executeJavaScript('window.pasteTypes');
  assert(framePasteTypes.length > 0 && framePasteTypes.every((type) => type === 'insertText'));
  await ui("window.anobrouser.command('privacy'); window.anobrouser.command('settings')");
  const settingsView = browser.contentView.children.find((view) => view.webContents.getURL().endsWith('/settings.html'));
  const settings = (code) => settingsView.webContents.executeJavaScript(code);
  assert.equal(await settings("document.querySelector('#manual-mode').checked"), false);
  assert.equal(await panel("document.querySelectorAll('.manual-editor:not([hidden])').length"), 0);
  await settings("document.querySelector('#manual-mode').click(); document.querySelector('#close-settings').click()");
  await until(() => panel("document.querySelectorAll('.manual-editor:not([hidden])').length === 12"), 'one editor per protection');

  const choose = (key, mode) => panel(`(() => {
    const select = document.querySelector('[data-mode=${key}]');
    select.value = ${JSON.stringify(mode)};
    select.dispatchEvent(new Event('change'));
  })()`);
  const assign = (key, name, value) => panel(`(() => {
    const input = document.querySelector('[data-manual=${key}] [data-value=${name}]');
    if (input.type === 'checkbox') input.checked = ${JSON.stringify(value)};
    else input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change'));
  })()`);
  const check = (code, description) => until(() => page(code), description);

  assert.equal(await panel(`(() => {
    const toggle = document.querySelector('[data-value=virtualPointer]');
    return toggle.checked && !toggle.closest('label').hidden && !toggle.closest('.manual-fields').hidden;
  })()`), true);
  await assign('pointer', 'virtualPointer', false);
  await check("String(Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'screenX').get).includes('[native code]')", 'native coordinate access restored');
  assert.equal(preferencesStore(profile).load().manual.pointer.virtualPointer, false);
  await page('mouseProbe.length = 0');
  await site.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 260, y: 160 });
  const nativeMouse = await until(() => page("mouseProbe.findLast((event) => event.type === 'mousemove')"), 'native mousemove');
  assert.notDeepEqual(nativeMouse.screen, nativeMouse.client);
  await assign('pointer', 'virtualPointer', true);
  await check("!String(Object.getOwnPropertyDescriptor(MouseEvent.prototype, 'screenX').get).includes('[native code]')", 'virtual pointer restored');
  const restoredMouse = await mouse(page, 'mousemove', 300, 180);
  assert.deepEqual(restoredMouse.screen, restoredMouse.client);

  await choose('focus', 'unfocused');
  await check('document.hasFocus() === false', 'active document sees custom focus');
  await choose('visibility', 'hidden');
  await check("document.hidden && document.visibilityState === 'hidden'", 'active document sees custom visibility');
  await until(() => frame.executeJavaScript('document.hidden'), 'existing frame updated too');
  await page(`(() => {
    const child = document.createElement('iframe');
    child.src = 'http://localhost:${server.address().port}/frame?new';
    document.body.append(child);
  })()`);
  const newFrame = await until(() => site.mainFrame.frames.find((item) => item.url.endsWith('/frame?new')), 'new frame');
  await until(() => newFrame.executeJavaScript("window.firstVisibility === 'hidden'"), 'new frame gets current settings before page script');
  await choose('geometry', 'custom');
  await assign('geometry', 'width', 1366);
  await assign('geometry', 'height', 820);
  await assign('geometry', 'dpr', 1.25);
  await assign('geometry', 'x', 37);
  try {
    await check('screen.width === 1366 && screen.height === 820 && innerWidth === 1366 && innerHeight === 820 && Math.abs(devicePixelRatio - 1.25) < 1e-6 && screenX === 37', 'live custom geometry');
  } catch (error) {
    console.log('Geometry probe', await page('[screen.width, screen.height, innerWidth, innerHeight, devicePixelRatio, screenX]'));
    throw error;
  }
  assert.equal(await page("matchMedia('(device-width: 1366px)').matches"), true);
  await assign('geometry', 'monitorCount', 2);
  await until(() => panel("!document.querySelector('[data-value=width2]').closest('label').hidden"), 'second resolution editor');
  await assign('geometry', 'width2', 1800);
  await assign('geometry', 'height2', 1000);
  await assign('geometry', 'activeMonitor', 2);
  await check('screen.width === 1800 && screen.height === 1000 && screen.isExtended', 'selected virtual monitor');
  assert.deepEqual(await displays(), { screens: [[1366, 820], [1800, 1000]], active: 1, extended: true });
  assert.equal(await page('window.firstDisplay === window.displayList.screens[0] && window.firstDisplay.width === 1366'), true);
  await assign('geometry', 'windowMode', 'sized');
  await until(() => panel("!document.querySelector('[data-value=windowWidth]').closest('label').hidden"), 'window size editors');
  await assign('geometry', 'windowWidth', 900);
  await assign('geometry', 'windowHeight', 600);
  await assign('geometry', 'windowX', 65);
  await assign('geometry', 'windowY', 78);
  await check('innerWidth === 900 && innerHeight === 600 && screenX === 1468 && screenY === 78', 'window fits inside virtual monitor');
  const virtualClick = await mouse(page, 'click', 124, 81);
  assert.deepEqual(virtualClick.screen, [1468 + virtualClick.client[0], 78 + virtualClick.client[1]]);
  assert.equal(await page("matchMedia('(device-width: 1800px)').matches && matchMedia('(width: 900px)').matches"), true);
  await site.executeJavaScript('document.documentElement.requestFullscreen()', true);
  await check('Boolean(document.fullscreenElement) && screen.width === 1800 && screen.height === 1000 && innerWidth === 1800 && innerHeight === 1000 && screenX === 1403', 'site fullscreen uses the automatic size of the active virtual monitor');
  await page('document.exitFullscreen()');
  await check('innerWidth === 900 && innerHeight === 600', 'virtual window restored after site fullscreen');
  await assign('geometry', 'windowMode', 'follow');
  browser.setSize(1050, 740);
  const [resizedWidth] = browser.getContentSize();
  await check(`innerWidth === ${resizedWidth} && screen.width === 1800 && screenX + outerWidth <= 3203`, 'opt-in resizing within the virtual monitor');
  await choose('pointer', 'allow');
  await check(`(() => {
    let delivered = false;
    const observe = () => delivered = true;
    window.addEventListener('mouseout', observe);
    window.dispatchEvent(new MouseEvent('mouseout'));
    window.removeEventListener('mouseout', observe);
    return delivered;
  })()`, 'live pointer policy');

  const referrer = 'https://example.test/custom-path';
  const agent = 'SyntheticBrowser/2026.11';
  await choose('referrer', 'custom');
  await assign('referrer', 'url', referrer);
  await choose('userAgent', 'custom');
  await assign('userAgent', 'agent', agent);
  await check(`document.referrer === ${JSON.stringify(referrer)} && navigator.userAgent === ${JSON.stringify(agent)}`, 'active document sees custom headers');
  const headers = () => page("fetch('/headers').then((response) => response.json())");
  assert.equal((await headers()).referer, referrer);
  assert.equal((await headers())['user-agent'], agent);
  await choose('webRtc', 'rtcPublic');
  await until(() => site.getWebRTCIPHandlingPolicy() === 'default_public_interface_only', 'live WebRTC policy');

  await choose('geolocation', 'custom');
  await assign('geolocation', 'latitude', 50.25);
  await assign('geolocation', 'longitude', 30.75);
  const coordinates = () => page(`new Promise((resolve) => navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve([coords.latitude, coords.longitude]), () => resolve(null), { timeout: 1000 }
  ))`);
  await until(async () => JSON.stringify(await coordinates()) === '[50.25,30.75]', 'live coordinates');
  await choose('media', 'allow');
  await check("navigator.permissions.query({name:'camera'}).then(({state})=>state==='granted')", 'camera permission changes live');
  await choose('capture', 'allow');
  await until(() => preferencesStore(profile).load().manual.capture.mode === 'allow', 'capture preference');
  await choose('idle', 'custom');
  await assign('idle', 'isUserActive', false);
  await assign('idle', 'isScreenUnlocked', false);
  await check("navigator.permissions.query({name:'idle-detection'}).then(({state})=>state==='granted')", 'idle permission changes live');
  await until(async () => {
    const state = await page(`(async () => {
      const detector = new IdleDetector();
      const controller = new AbortController();
      try {
        await detector.start({ threshold: 60000, signal: controller.signal });
        return [detector.userState, detector.screenState];
      } finally {
        controller.abort();
      }
    })()`, true);
    return state[0] === 'idle' && state[1] === 'locked';
  }, 'site observes chosen idle state');
  await choose('clipboard', 'custom');
  await assign('clipboard', 'clipboardText', 'synthetic fixture');
  await check("navigator.clipboard.readText().then((text)=>text==='synthetic fixture',()=>false)", 'custom API clipboard');
  assert.equal(await page(`navigator.clipboard.read().then(async ([item]) =>
    (await item.getType('text/plain')).text())`), 'synthetic fixture');
  await choose('clipboard', 'allow');
  await check("navigator.clipboard.readText().then(()=>false,()=>true)", 'standard paste still blocks direct clipboard access');
  assert.equal(await page('window.marker'), original[3]);
  assert.equal(pageLoads, 1);

  await ui("window.anobrouser.command('settings')");
  await settings("document.querySelector('#manual-mode').click(); document.querySelector('#close-settings').click()");
  await until(() => panel("document.querySelectorAll('.manual-editor:not([hidden])').length === 0"), 'editors hide');
  await check(`innerWidth === ${original[0]} && innerHeight === ${original[1]} && navigator.userAgent === ${JSON.stringify(original[2])}
    && document.referrer === '' && !document.hidden`, 'previous protections restored without a reload');
  assert.equal((await headers()).referer, undefined);
  assert.equal((await headers())['user-agent'], original[2]);
  assert.deepEqual(await displays(), { screens: [original.slice(0, 2)], active: 0, extended: false });
  assert.equal(site.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp');
  const permissions = await page(`Promise.all(['geolocation', 'camera', 'idle-detection', 'clipboard-read'].map(async (name) =>
    (await navigator.permissions.query({ name })).state))`);
  assert.deepEqual(permissions, ['denied', 'denied', 'denied', 'denied']);
  assert.equal(await page('window.marker'), original[3]);
  assert.equal(pageLoads, 1);
  const saved = preferencesStore(profile).load();
  assert.equal(saved.manualEnabled, false);
  assert.equal(saved.manual.userAgent.agent, agent);
  assert.equal(saved.manual.geometry.width, 1366);
  console.log('Live controls, pointer coordinates, virtual displays, bounded resizing and private text paste passed without reloading.');
}

run().then(() => {
  server.closeAllConnections();
  server.close();
  app.quit();
}, (error) => {
  console.error(error);
  app.exit(1);
});
