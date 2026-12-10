const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, nativeImage, screen } = require('electron');
const { preferencesStore } = require('../preferences');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anobrouser-interface-'));
const fixture = path.join(directory, 'example # 100%.HTML');
fs.writeFileSync(fixture, '<!doctype html><link rel="stylesheet" href="page.css"><script src="page.js"></script><h1>Local HTML</h1>');
fs.writeFileSync(path.join(directory, 'page.css'), 'h1 { color: rgb(41, 62, 83); }');
fs.writeFileSync(path.join(directory, 'page.js'), 'window.localFixture = true;');
app.setPath('userData', directory);
require('../main.js');

const server = http.createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end('<!doctype html><title>Fixture</title><p>Remote test page</p>');
});

async function until(check, description) {
  for (let attempt = 0; attempt < 110; attempt++) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await app.whenReady();
  const shell = await until(() => BrowserWindow.getAllWindows().find((item) => !item.getParentWindow() && item.isVisible()), 'browser');
  const ui = shell.webContents;
  const shellCode = (code) => ui.executeJavaScript(code);
  const panel = shell.getChildWindows()[0];
  const guest = () => shell.contentView.children.map((view) => view.webContents)
    .find((contents) => !contents.getURL().endsWith('/settings.html'));
  const url = (expected) => until(() => guest()?.getURL() === expected && !guest().isLoading(), expected);
  const edit = (value, inputType = 'insertText') => shellCode(`(() => {
    const field = document.querySelector('#address');
    field.focus();
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new InputEvent('input', { inputType: ${JSON.stringify(inputType)} }));
  })()`);

  assert.equal(await shellCode('document.documentElement.lang'), 'en');
  assert.equal(await shellCode("document.querySelector('.toolbar-brand').naturalWidth"), 256);
  assert.equal(nativeImage.createFromPath(path.join(__dirname, '../assets/anobrouser.ico')).isEmpty(), false);
  await edit(`${origin}/first`, 'insertFromPaste');
  await url(`${origin}/first`);

  await edit(`"${fixture}"`);
  // A real click moves focus off the field before the form submits.
  shell.focus();
  ui.focus();
  const point = await shellCode(`(() => {
    const { x, y, width, height } = document.querySelector('button[type=submit]').getBoundingClientRect();
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
  })()`);
  for (const type of ['mouseDown', 'mouseUp']) ui.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  await url(pathToFileURL(fixture).href);
  assert.deepEqual(await guest().executeJavaScript(`[
    document.querySelector('h1').textContent, getComputedStyle(document.querySelector('h1')).color, window.localFixture
  ]`), ['Local HTML', 'rgb(41, 62, 83)', true]);

  await edit(`${origin}/replacement`, 'insertFromPaste');
  await url(`${origin}/replacement`);
  const previous = guest();
  await edit('', 'deleteContentBackward');
  await until(() => previous.isDestroyed(), 'site closes when the field is emptied');
  await shellCode("document.querySelector('#address').blur()");
  assert.equal(await shellCode("document.querySelector('#address').value"), '');
  assert.equal(guest(), undefined);
  await edit(`${origin}/next`, 'insertFromPaste');
  await url(`${origin}/next`);

  const before = await guest().executeJavaScript('[innerWidth, innerHeight]');
  await shellCode("document.querySelector('[data-command=privacy]').click()");
  await until(() => panel.isVisible() && panel.getOpacity() === 1, 'external dock opens');
  assert(!shell.contentView.children.some((child) => child.webContents === panel.webContents));
  function dockIsOutside() {
    const browser = shell.getBounds();
    const side = panel.getBounds();
    return side.x >= browser.x + browser.width;
  }
  assert(dockIsOutside());
  assert.deepEqual(await guest().executeJavaScript('[innerWidth, innerHeight]'), before);
  const original = shell.getBounds();
  const work = screen.getDisplayMatching(original).workArea;
  const atEdge = { ...original, x: work.x + work.width - original.width };
  shell.setBounds(atEdge);
  await until(() => !panel.isVisible(), 'dock gets out of the way at the edge');
  assert.deepEqual(shell.getBounds(), atEdge, 'dock does not move the browser back');
  shell.setBounds(original);
  await until(() => panel.isVisible() && dockIsOutside(), 'dock follows again when space returns');
  const firstDisplay = screen.getDisplayMatching(original);
  const otherDisplay = screen.getAllDisplays().find(({ id }) => id !== firstDisplay.id);
  if (otherDisplay) {
    const virtualMetrics = () => guest().executeJavaScript(
      '[screen.width, screen.height, screen.isExtended, innerWidth, innerHeight, devicePixelRatio]',
    );
    const firstMetrics = await virtualMetrics();
    await guest().executeJavaScript(`(() => {
      window.moveSignals = [];
      addEventListener('resize', () => moveSignals.push('resize'));
      visualViewport.addEventListener('resize', () => moveSignals.push('visualViewport'));
      screen.addEventListener('change', () => moveSignals.push('screen'));
    })()`);
    const other = otherDisplay.workArea;
    const width = Math.max(560, Math.min(850, other.width - 400));
    shell.setBounds({ x: other.x + 10, y: other.y + 10, width, height: Math.min(original.height, other.height - 20) });
    await until(() => screen.getDisplayMatching(shell.getBounds()).id === otherDisplay.id, 'browser reaches the other physical monitor');
    if (other.width >= width + 400) await until(() => panel.isVisible() && dockIsOutside(), 'dock follows to the other monitor');
    assert.deepEqual(await virtualMetrics(), firstMetrics);
    shell.setBounds(original);
    await until(() => screen.getDisplayMatching(shell.getBounds()).id === firstDisplay.id && panel.isVisible(), 'browser and dock return');
    assert.deepEqual(await guest().executeJavaScript('window.moveSignals'), []);
    console.log('Dock followed the browser between two physical monitors without exposing a virtual geometry change.');
  }
  await shellCode("document.querySelector('[data-command=privacy]').click()");
  await until(() => !panel.isVisible(), 'dock closes before maximizing');
  shell.maximize();
  await until(() => shell.isMaximized(), 'maximize browser before opening dock');
  await shellCode("document.querySelector('[data-command=privacy]').click()");
  let maximizedDockState;
  try {
    await until(() => {
      maximizedDockState = {
        browser: shell.getBounds(), panel: panel.getBounds(), work,
        visible: panel.isVisible(), maximized: shell.isMaximized(), outside: dockIsOutside(),
      };
      return maximizedDockState.visible && maximizedDockState.outside
        && maximizedDockState.panel.x + maximizedDockState.panel.width <= work.x + work.width;
    }, 'external dock fits next to a maximized browser');
  } catch (error) {
    error.message += `: ${JSON.stringify(maximizedDockState)}`;
    throw error;
  }
  assert.deepEqual(await guest().executeJavaScript('[innerWidth, innerHeight]'), before);

  await shellCode("document.querySelector('[data-command=settings]').click()");
  const settings = await until(() => shell.contentView.children.find((view) => view.getVisible() && view.webContents.getURL().endsWith('/settings.html')), 'separate settings page');
  const [width, height] = shell.getContentSize();
  assert.deepEqual(settings.getBounds(), { x: 0, y: 0, width, height });
  const settingsCode = (code) => settings.webContents.executeJavaScript(code);
  assert.equal(await settingsCode("document.querySelector('#address') === null"), true);
  assert.equal(await settingsCode("document.querySelectorAll('[data-theme-choice]').length"), 8);
  assert.deepEqual(await settingsCode("[...document.querySelectorAll('[data-language]')].map(item => item.dataset.language)"), ['en', 'uk', 'ru']);
  await settingsCode("document.querySelector('[data-theme-choice=ocean]').click()");
  await until(() => shellCode("document.documentElement.dataset.theme === 'ocean'"), 'theme applied');
  await settingsCode("document.querySelector('[data-language=ru]').click()");
  await until(() => shellCode("document.documentElement.lang === 'ru'"), 'Russian UI');
  assert.equal(await settingsCode("document.querySelector('h1').textContent"), 'Настройки');
  assert.equal(await panel.webContents.executeJavaScript("document.querySelector('h1').textContent"), 'Данные сайта');
  await settingsCode("document.querySelector('[data-language=uk]').click()");
  await until(() => shellCode("document.documentElement.lang === 'uk'"), 'Ukrainian UI');
  assert.equal(await settingsCode("document.querySelector('#native-compatibility').checked"), true);
  assert.equal(await settingsCode("document.querySelector('#manual-mode').disabled"), true);
  await settingsCode("document.querySelector('#native-compatibility').click()");
  await until(() => !preferencesStore(directory).load().nativeCompatibility, 'disabled native API compatibility');
  await until(async () => !await settingsCode("document.querySelector('#native-compatibility').disabled"), 'compatibility change applied');
  await settingsCode("document.querySelector('#native-compatibility').click()");
  await until(() => preferencesStore(directory).load().nativeCompatibility, 'persisted native API compatibility');
  assert.equal(await settingsCode("document.querySelector('#manual-mode').disabled"), true);
  await until(async () => !await settingsCode("document.querySelector('#native-compatibility').disabled"), 'compatibility enable applied');
  await settingsCode("document.querySelector('#native-compatibility').click()");
  await until(() => !preferencesStore(directory).load().nativeCompatibility, 'restored manual protection mode');
  await until(async () => !await settingsCode("document.querySelector('[data-protection=referrer]').disabled"), 'standard protections restored');
  await settingsCode("document.querySelector('[data-protection=referrer]').click(); document.querySelector('#apply').click()");
  await until(() => {
    const saved = preferencesStore(directory).load();
    return saved.theme === 'ocean' && saved.language === 'uk' && !saved.protections.referrer;
  }, 'persisted theme, language and protection');
  await settingsCode("document.querySelector('#close-settings').click()");
  await until(() => !settings.getVisible(), 'return to browser');
  await panel.webContents.executeJavaScript("document.querySelector('#close-panel').click()");
  await until(() => !panel.isVisible(), 'external dock closes');
  console.log('Local HTML, address edits, external dock, full settings, icons and saved preferences passed.');
}

run().then(() => {
  server.closeAllConnections();
  server.close();
  app.quit();
}, (error) => {
  console.error(error);
  app.exit(1);
});
