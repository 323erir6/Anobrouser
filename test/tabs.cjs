const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { preferencesStore } = require('../preferences');

const directory = mkdtempSync(path.join(tmpdir(), 'anobrouser-tabs-'));
app.setPath('userData', directory);
const store = preferencesStore(directory);
store.save({ ...store.load(), nativeCompatibility: false });
require('../main.js');

const visits = new Map();
const server = http.createServer((request, response) => {
  if (!['/first', '/second'].includes(request.url)) {
    response.writeHead(404).end();
    return;
  }
  visits.set(request.url, (visits.get(request.url) ?? 0) + 1);
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><title>${request.url.slice(1)}</title><input><script>
    window.framesDrawn = 0;
    window.intervalTicks = 0;
    window.signals = [];
    function draw() { framesDrawn++; requestAnimationFrame(draw); }
    requestAnimationFrame(draw);
    setInterval(() => intervalTicks++, 20);
    for (const type of ['blur', 'focus', 'resize', 'visibilitychange', 'fullscreenchange', 'freeze']) {
      addEventListener(type, () => signals.push(type), true);
    }
    window.activity = () => ({
      frames: framesDrawn, ticks: intervalTicks, value: document.querySelector('input').value,
      focused: document.hasFocus(), visible: document.visibilityState, active: document.activeElement.tagName,
      size: [innerWidth, innerHeight], signals: signals.slice(),
    });
  </script>`);
});

async function until(check, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function press(contents, keyCode) {
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode, modifiers: ['control'] });
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await app.whenReady();
  const shell = await until(() => BrowserWindow.getAllWindows().find((window) => !window.getParentWindow() && window.isVisible()), 'browser');
  const ui = shell.webContents;
  const shellCode = (code) => ui.executeJavaScript(code);
  const tabTitle = () => shellCode("document.querySelector('[aria-selected=true]')?.textContent");
  const address = () => shellCode("document.querySelector('#address').value");
  const open = async (route) => {
    const url = origin + route;
    await shellCode(`
      document.querySelector('#address').value = ${JSON.stringify(url)};
      document.querySelector('#address-form').requestSubmit();
    `);
    const view = await until(() => shell.contentView.children.find(({ webContents }) =>
      webContents.getURL() === url && !webContents.isLoading()), url);
    await until(async () => await tabTitle() === route.slice(1), 'tab title');
    return view;
  };

  const first = await open('/first');
  const a = first.webContents;
  const read = () => a.executeJavaScript('activity()');
  await a.executeJavaScript("document.querySelector('input').focus(); document.querySelector('input').value = 'kept'; signals.length = 0;");
  const beforeSwitch = await read();
  press(a, 'T');
  await until(async () => await tabTitle() === 'New tab' && await address() === '', 'Ctrl+T opens an empty tab');
  const second = await open('/second');
  assert.equal(first.getVisible(), false);
  assert.equal(second.getVisible(), true);
  await delay(450);
  const hidden = await read();
  assert(hidden.frames - beforeSwitch.frames > 5, 'background animation frames continue');
  assert(hidden.ticks - beforeSwitch.ticks > 5, 'background timers continue');
  assert.deepEqual([hidden.focused, hidden.visible, hidden.active, hidden.value], [true, 'visible', 'INPUT', 'kept']);
  assert.deepEqual(hidden.signals, []);
  assert.deepEqual(hidden.size, beforeSwitch.size);
  const b = second.webContents;
  const readSecond = () => b.executeJavaScript('activity()');
  await b.executeJavaScript('signals.length = 0');
  press(b, 'Tab');
  await until(() => first.getVisible() && !second.getVisible(), 'Ctrl+Tab selects the first page');
  await until(async () => await address() === origin + '/first', 'address follows the selected tab');
  assert.deepEqual((await read()).signals, []);
  assert.deepEqual((await readSecond()).signals, []);
  assert.deepEqual([...visits], [['/first', 1], ['/second', 1]]);

  await shellCode("document.querySelector('[data-command=settings]').click()");
  const settings = await until(() => shell.contentView.children.find((view) =>
    view.getVisible() && view.webContents.getURL().endsWith('/settings.html')), 'settings');
  await settings.webContents.executeJavaScript(`
    document.querySelector('#fullscreen-resolution').value = '1920x1080';
    document.querySelector('#fullscreen-resolution').dispatchEvent(new Event('change'));
  `);
  await until(() => preferencesStore(directory).load().fullscreenResolution === '1920x1080', 'saved fullscreen preset');
  await settings.webContents.executeJavaScript("document.querySelector('#close-settings').click()");
  const beforeFullscreen = shell.getBounds();
  await a.executeJavaScript('document.documentElement.requestFullscreen()', true);
  const standard = `screen.width === 1920 && innerWidth === 1920 && outerWidth === 1920 &&
    screen.height === 1080 && innerHeight === 1080 && visualViewport.height === 1080 &&
    matchMedia('(width: 1920px) and (height: 1080px)').matches &&
    matchMedia('(device-width: 1920px) and (device-height: 1080px)').matches`;
  await until(() => a.executeJavaScript(`Boolean(document.fullscreenElement) && ${standard}`), '1920 × 1080 HTML fullscreen');
  assert.equal(shell.isFullScreen(), false);
  assert.notDeepEqual(shell.getBounds(), beforeFullscreen, 'native window fits the fullscreen aspect ratio');
  assert(Math.abs(first.getBounds().width / first.getBounds().height - 16 / 9) < 0.01);
  await a.executeJavaScript('signals.length = 0');
  shell.setSize(913, 721);
  await delay(150);
  const manualNativeSize = shell.getSize();
  assert.equal(await a.executeJavaScript(standard), true);
  assert.deepEqual((await read()).signals, [], 'physical resizing in HTML fullscreen stays private');
  await shellCode("document.querySelectorAll('.tab-title')[1].click()");
  await until(() => second.getVisible(), 'button selects the second tab while first is fullscreen');
  assert.equal(await a.executeJavaScript(`Boolean(document.fullscreenElement) && ${standard}`), true);
  assert.deepEqual((await read()).signals, []);
  assert.deepEqual((await readSecond()).signals, []);
  press(b, 'W');
  await until(() => b.isDestroyed() && first.getVisible(), 'Ctrl+W closes just the selected tab');
  await a.executeJavaScript('document.exitFullscreen()');
  await until(async () => (await read()).size[0] === beforeSwitch.size[0], 'windowed site dimensions restored');
  assert.deepEqual(shell.getSize(), manualNativeSize, 'manual native sizing survives leaving HTML fullscreen');
  assert.equal((await read()).value, 'kept');
  await shellCode("document.querySelector('.tab-close').click()");
  await until(async () => a.isDestroyed() && await tabTitle() === 'New tab', 'closing the final tab leaves an empty one');
  console.log('Tabs preserve page activity, focus, state and fullscreen across switches. Preset dimensions stay stable during native resizing.');
}

run().then(() => {
  server.closeAllConnections();
  server.close();
  app.quit();
}, (error) => {
  console.error(error);
  app.exit(1);
});
