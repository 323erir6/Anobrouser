const assert = require('node:assert/strict');
const { mkdtempSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { preferencesStore } = require('../preferences');

const profile = mkdtempSync(path.join(tmpdir(), 'anobrouser-geometry-'));
app.setPath('userData', profile);
const store = preferencesStore(profile);
store.save({ ...store.load(), nativeCompatibility: false });
require('../main.js');

const probe = `
  function devicePixels(axis) {
    let minimum = 0;
    let maximum = 32768;
    while (minimum < maximum) {
      const middle = Math.ceil((minimum + maximum) / 2);
      if (matchMedia('(min-device-' + axis + ': ' + middle + 'px)').matches) minimum = middle;
      else maximum = middle - 1;
    }
    return minimum;
  }
  function geometry() {
    return {
      screen: [screen.width, screen.height, screen.availWidth, screen.availHeight],
      screenOrigin: [screen.availLeft, screen.availTop],
      viewport: [innerWidth, innerHeight, outerWidth, outerHeight, visualViewport.width, visualViewport.height],
      layout: [document.documentElement.clientWidth, document.documentElement.clientHeight, visualViewport.scale],
      gap: [screen.width - innerWidth, screen.height - innerHeight],
      mediaSize: [devicePixels('width'), devicePixels('height')],
      fullscreenMedia: matchMedia('(display-mode: fullscreen)').matches,
      dpr: devicePixelRatio,
    };
  }
  window.firstGeometry = geometry();
  window.samples = new Set();
  window.resizeEvents = [];
  function sample() { samples.add(JSON.stringify(geometry())); }
  function frameSample() { sample(); requestAnimationFrame(frameSample); }
  addEventListener('resize', () => { resizeEvents.push('window'); sample(); });
  visualViewport.addEventListener('resize', () => { resizeEvents.push('visual viewport'); sample(); });
  screen.addEventListener('change', () => { resizeEvents.push('screen'); sample(); });
  requestAnimationFrame(frameSample);
`;

const server = http.createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  const frame = request.url === '/' ? `<iframe src="http://localhost:${server.address().port}/frame"></iframe>` : '';
  response.end(`<!doctype html><html><head><script>${probe}</script></head><body>${frame}</body></html>`);
});

async function until(check, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function press(contents, keyCode) {
  contents.sendInputEvent({ type: 'keyDown', keyCode });
  contents.sendInputEvent({ type: 'keyUp', keyCode });
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await app.whenReady();
  const shell = await until(() => BrowserWindow.getAllWindows().find((item) => item.isVisible()), 'shell');
  const url = `http://127.0.0.1:${server.address().port}/`;
  await shell.webContents.executeJavaScript(`
    document.querySelector('#address').value = ${JSON.stringify(url)};
    document.querySelector('#address-form').requestSubmit();
  `);
  const contents = await until(() => shell.contentView.children.map((child) => child.webContents)
    .find((item) => item?.getURL() === url && !item.isLoading()), 'test site');
  const embedded = await until(() => contents.mainFrame.frames.find((frame) => frame.url.endsWith('/frame')), 'iframe');
  assert.notEqual(embedded.processId, contents.mainFrame.processId, 'test cross-site renderer');
  const observe = (code) => contents.executeJavaScript(code);

  async function cycle(exitKey) {
    const windowed = await observe('geometry()');
    const frameWindowed = await embedded.executeJavaScript('geometry()');
    await observe('samples.clear(); resizeEvents.length = 0;');
    await embedded.executeJavaScript('samples.clear(); resizeEvents.length = 0;');
    contents.focus();
    press(contents, 'F11');
    await until(() => shell.isFullScreen(), 'fullscreen entry');
    await delay(150);
    assert.deepEqual(await observe('geometry()'), windowed, 'top-level geometry in fullscreen');
    assert.deepEqual(await embedded.executeJavaScript('geometry()'), frameWindowed, 'iframe geometry in fullscreen');
    assert.deepEqual(await observe('resizeEvents'), [], 'top-level resize events on fullscreen entry');
    press(contents, exitKey);
    await until(() => !shell.isFullScreen(), 'fullscreen exit');
    await delay(150);
    assert.deepEqual(await observe('[...samples].map(JSON.parse)'), [windowed], 'top-level geometry throughout the transition');
    assert.deepEqual(await embedded.executeJavaScript('[...samples].map(JSON.parse)'), [frameWindowed], 'iframe geometry throughout the transition');
    assert.deepEqual(await observe('resizeEvents'), [], 'top-level resize events after fullscreen exit');
    assert.deepEqual(await embedded.executeJavaScript('resizeEvents'), []);
  }

  await cycle('F11');
  const initial = await observe('firstGeometry');
  const [virtualWidth, virtualHeight] = initial.viewport;
  assert.deepEqual(initial.screen, [virtualWidth, virtualHeight, virtualWidth, virtualHeight], 'virtual screen before the first page script');
  assert.deepEqual(initial.screenOrigin, [0, 0]);
  assert.deepEqual(initial.mediaSize, [virtualWidth, virtualHeight]);
  assert.equal(initial.fullscreenMedia, false);
  assert.deepEqual((await embedded.executeJavaScript('firstGeometry')).screen, initial.screen);

  async function resizeWindow() {
    const geometry = await observe('geometry()');
    const frameGeometry = await embedded.executeJavaScript('geometry()');
    await observe('samples.clear(); resizeEvents.length = 0;');
    await embedded.executeJavaScript('samples.clear(); resizeEvents.length = 0;');
    for (const [width, height] of [[960, 640], [1170, 940], [790, 870], [1430, 820]]) {
      shell.setSize(width, height);
      await delay(55);
    }
    shell.maximize();
    await until(() => shell.isMaximized(), 'native window maximized');
    await delay(150);
    shell.unmaximize();
    await until(() => !shell.isMaximized(), 'native window restored');
    await delay(150);
    assert.deepEqual(await observe('[...samples].map(JSON.parse)'), [geometry], 'top-level geometry throughout manual resizing');
    assert.deepEqual(await embedded.executeJavaScript('[...samples].map(JSON.parse)'), [frameGeometry], 'iframe geometry throughout manual resizing');
    assert.deepEqual(await observe('resizeEvents'), [], 'top-level resize events while resizing native window');
    assert.deepEqual(await embedded.executeJavaScript('resizeEvents'), [], 'iframe resize events while resizing native window');
  }

  await resizeWindow();
  await observe(`(() => {
    const button = document.createElement('button');
    button.style.cssText = 'position:fixed;left:410px;top:360px;width:48px;height:34px';
    button.addEventListener('click', () => { window.scaledClick = true; });
    document.body.append(button);
  })()`);
  const view = shell.contentView.children.find((child) => child.webContents === contents);
  const scale = view.getBounds().height / virtualHeight;
  const point = { x: Math.round(434 * scale), y: Math.round(377 * scale), button: 'left', clickCount: 1 };
  contents.focus();
  contents.sendInputEvent({ type: 'mouseDown', ...point });
  contents.sendInputEvent({ type: 'mouseUp', ...point });
  await until(() => observe('window.scaledClick'), 'click on the resized page');

  await contents.executeJavaScript('document.documentElement.requestFullscreen()', true);
  await until(() => observe('Boolean(document.fullscreenElement) && screen.width === 1280 && innerWidth === 1280'), 'standard HTML fullscreen');
  assert.equal(shell.isFullScreen(), false, 'HTML fullscreen stays inside the shell');
  await resizeWindow();
  assert.equal(await observe('Boolean(document.fullscreenElement)'), true);
  await observe('document.exitFullscreen()');
  await until(() => observe(`screen.width === ${virtualWidth} && innerWidth === ${virtualWidth}`), 'windowed geometry restored');
  await cycle('Escape');

  const resized = await observe('geometry()');
  press(contents, 'F11');
  await until(() => shell.isFullScreen(), 'fullscreen before navigation');
  await contents.loadURL(`http://localhost:${server.address().port}/next`);
  assert.deepEqual(await observe('firstGeometry'), resized, 'first script after cross-site navigation in fullscreen');
  press(contents, 'Escape');
  await until(() => !shell.isFullScreen(), 'fullscreen exit after navigation');

  const settings = shell.contentView.children.find((child) => child.webContents.getURL().endsWith('/settings.html'));
  await shell.webContents.executeJavaScript("document.querySelector('[data-command=settings]').click()");
  await until(() => settings.getVisible(), 'geometry settings');
  const toggleGeometry = () => settings.webContents.executeJavaScript(`
    document.querySelector('[data-protection=geometry]').click();
    document.querySelector('#apply').click();
  `);
  await toggleGeometry();
  await until(() => observe("resizeEvents.length === 0 && String(Object.getOwnPropertyDescriptor(Screen.prototype, 'width').get).includes('[native code]')"), 'unprotected page reloaded');
  const nativeWidth = await observe('innerWidth');
  shell.setSize(1000, 670);
  await until(async () => (await observe('innerWidth')) !== nativeWidth, 'responsive layout when protection is off');
  await toggleGeometry();
  await until(async () => (await observe('firstGeometry.viewport[0]')) === virtualWidth, 'protected page reloaded');
  shell.setSize(1370, 910);
  await delay(150);
  assert.deepEqual(await observe('geometry()'), initial, 'resize protection after re-enabling');
  console.log('Screen geometry is stable across resizing, maximizing, F11 and Escape, including in a cross-site iframe.');
}

run().then(() => {
  server.closeAllConnections();
  server.close();
  app.quit();
}, (error) => {
  console.error(error);
  app.exit(1);
});
