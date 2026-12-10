const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { mkdtempSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { preferencesStore } = require('../preferences');

const profile = mkdtempSync(path.join(tmpdir(), 'anobrouser-native-compatibility-'));
app.setPath('userData', profile);
const store = preferencesStore(profile);
assert.equal(store.load().nativeCompatibility, true, 'native compatibility is enabled for a new profile');
const legacyProfile = mkdtempSync(path.join(tmpdir(), 'anobrouser-legacy-preferences-'));
const legacyStore = preferencesStore(legacyProfile);
const { compatibilityVersion: _version, ...legacyPreferences } = legacyStore.load();
writeFileSync(path.join(legacyProfile, 'preferences.json'), JSON.stringify({
  ...legacyPreferences,
  nativeCompatibility: false,
}));
assert.equal(legacyStore.load().nativeCompatibility, true, 'legacy preferences migrate to native compatibility');
legacyStore.save({ ...legacyStore.load(), nativeCompatibility: false });
assert.equal(legacyStore.load().nativeCompatibility, false, 'an explicit post-migration choice is retained');
store.save({ ...store.load(), nativeCompatibility: true });
require('../main.js');

const fixture = String.raw`
  <!doctype html>
  <script>
    const originalToString = Function.prototype.toString;
    function descriptor(object, key) {
      for (let current = object; current; current = Object.getPrototypeOf(current)) {
        const value = Object.getOwnPropertyDescriptor(current, key);
        if (value) return value;
      }
      return null;
    }
    const watches = [
      ['visibilityState', document], ['hidden', document],
      ['outerWidth', window], ['outerHeight', window],
      ['width', screen], ['height', screen],
    ].map(([key, object]) => ({ key, object, value: descriptor(object, key) }));
    window.signals = [];
    for (const type of ['blur', 'visibilitychange', 'pointerleave', 'fullscreenchange']) {
      addEventListener(type, () => {
        if (type !== 'fullscreenchange' || !document.fullscreenElement) signals.push(type);
      }, true);
    }
    window.inspectCompatibility = () => ({
      integrity: watches.every(({ key, object, value }) => {
        const current = descriptor(object, key);
        const fn = current?.get || (typeof current?.value === 'function' ? current.value : null);
        return current && current.get === value.get && current.set === value.set
          && (typeof value.value !== 'function' || current.value === value.value)
          && (!fn || originalToString.call(fn).includes('[native code]'));
      }),
      geometry: [screen.width, screen.height, innerWidth, innerHeight, outerWidth, outerHeight],
      position: [screenX, screenY],
      active: [document.hidden, document.visibilityState, document.hasFocus()],
      full: document.fullscreenElement === document.documentElement,
      signals: signals.slice(),
    });
  </script>
`;

const server = http.createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(fixture);
});

async function until(check, description) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await app.whenReady();
  const shell = await until(
    () => BrowserWindow.getAllWindows().find((window) => !window.getParentWindow() && window.isVisible()),
    'browser',
  );
  const ui = shell.webContents;
  const url = `http://127.0.0.1:${server.address().port}/`;
  await ui.executeJavaScript(`
    document.querySelector('#address').value = ${JSON.stringify(url)};
    document.querySelector('#address-form').requestSubmit();
  `);
  const view = await until(
    () => shell.contentView.children.find(({ webContents }) => webContents.getURL() === url && !webContents.isLoading()),
    'compatibility fixture',
  );
  const contents = view.webContents;
  await contents.executeJavaScript('document.documentElement.requestFullscreen()', true);
  await until(async () => (await contents.executeJavaScript('inspectCompatibility().full')), 'HTML fullscreen');
  try {
    await until(async () => {
      const values = await contents.executeJavaScript('inspectCompatibility()');
      return values.geometry.every((value) => value > 0)
        && values.geometry[0] === values.geometry[2]
        && values.geometry[0] === values.geometry[4]
        && values.geometry[1] === values.geometry[3]
        && values.geometry[1] === values.geometry[5];
    }, 'native geometry alignment');
  } catch (error) {
    error.message += `: ${JSON.stringify(await contents.executeJavaScript('inspectCompatibility().geometry'))}`;
    throw error;
  }
  let values = await contents.executeJavaScript('inspectCompatibility()');
  assert.equal(values.integrity, true);
  assert.deepEqual(values.active, [false, 'visible', true]);
  const fullscreenPosition = values.position;

  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'F11' });
  await until(() => shell.isFullScreen(), 'shell fullscreen');
  await delay(300);
  values = await contents.executeJavaScript('inspectCompatibility()');
  assert.deepEqual(values.position, fullscreenPosition, 'shell fullscreen keeps native screen position stable');
  assert.equal(values.integrity, true);
  assert.deepEqual(values.active, [false, 'visible', true]);
  assert.equal(values.full, true);

  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'F11' });
  await until(() => !shell.isFullScreen(), 'shell fullscreen exit');
  await delay(300);
  values = await contents.executeJavaScript('inspectCompatibility()');
  assert.deepEqual(values.position, fullscreenPosition, 'shell fullscreen exit keeps native screen position stable');

  shell.minimize();
  await delay(1000);
  assert.equal(shell.isMinimized(), false, 'site fullscreen compatibility keeps native outer geometry stable');
  await ui.executeJavaScript("document.querySelector('[data-command=new-tab]').click()");
  await delay(500);
  await ui.executeJavaScript("document.querySelectorAll('.tab-title')[0].click()");
  await delay(500);
  values = await contents.executeJavaScript('inspectCompatibility()');
  assert.equal(values.integrity, true);
  assert.deepEqual(values.active, [false, 'visible', true]);
  assert.equal(values.full, true);
  assert.deepEqual(values.signals, []);
  console.log('Native API compatibility preserves integrity, focus, visibility, fullscreen and geometry across tab changes.');
}

run().then(() => {
  server.closeAllConnections();
  server.close();
  app.quit();
}, (error) => {
  console.error(error);
  app.exit(1);
});
