const { app, BrowserWindow, Menu, WebContentsView, clipboard, desktopCapturer, dialog, ipcMain, screen } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { normalizePreferences, preferencesStore } = require('./preferences');
const { createSiteSession } = require('./site-session');
const { createDock } = require('./dock');
const { manualOptions } = require('./manual-options');
const { sitePolicy } = require('./manual-policy');
const {
  virtualDesktop, virtualViewport, resizeDesktop, fullscreenDesktop, exactWindowBounds,
} = require('./virtual-display');

app.setName('Anobrouser');
if (process.platform === 'win32') {
  app.setAppUserModelId('Anobrouser.Desktop');
  if (app.isPackaged) {
    const data = path.join(path.dirname(process.execPath), 'Data');
    mkdirSync(data, { recursive: true });
    app.setPath('userData', data);
    app.setPath('sessionData', data);
  }
}

const toolbarHeight = 102;
const requestLimit = 40;
const icon = path.join(__dirname, 'assets', 'anobrouser.ico');
const shellFile = path.join(__dirname, 'index.html');
const shellUrl = pathToFileURL(shellFile).href;
const panelFile = path.join(__dirname, 'panel.html');
const panelUrl = pathToFileURL(panelFile).href;
const settingsFile = path.join(__dirname, 'settings.html');
const settingsUrl = pathToFileURL(settingsFile).href;
const activityScript = readFileSync(path.join(__dirname, 'page-activity.js'), 'utf8');
const frameTargets = [{ type: 'iframe' }, { exclude: true }];
const quietHelpExecutable = path.join(__dirname, '..', 'quiet_help', 'QuietHelp.exe');
const quietHelpSystemPrompt = 'You are a careful school-task assistant. Solve the task visible in the screenshot correctly. Follow the user\'s preferred response style while keeping the answer concise and useful.';
const quietHelpDefaults = Object.freeze({
  provider: 'openai', openai_model: 'gpt-5.4-mini', gemini_model: 'gemini-2.5-flash',
  anthropic_model: 'claude-sonnet-4-5', compatible_url: 'https://openrouter.ai/api/v1/chat/completions',
  compatible_model: 'openai/gpt-4o-mini', ollama_url: 'http://127.0.0.1:11434',
  ollama_model: 'qwen2.5vl:3b', system_prompt: quietHelpSystemPrompt,
  trigger_keys: ['alt_r'], trigger_repeats: 3,
  trigger_reset_ms: 850, hold_keys: ['f8'], hold_to_show: false, opacity: 0.72, point_size: 13,
  text_position: 'right', text_width: 420, timeout_seconds: 45,
  exclude_from_capture: false,
  debug_mode: false,
  api_profiles: [],
});
let quietHelpProcess = null;

function quietHelpProfileDefaults(value, index = 0) {
  return {
    id: index ? `profile-${index + 1}` : 'primary',
    name: index ? `API ${index + 1}` : 'Основний API',
    enabled: true,
    priority: index + 1,
    provider: value.provider,
    openai_model: value.openai_model,
    gemini_model: value.gemini_model,
    anthropic_model: value.anthropic_model,
    compatible_url: value.compatible_url,
    compatible_model: value.compatible_model,
    ollama_url: value.ollama_url,
    ollama_model: value.ollama_model,
    timeout_seconds: value.timeout_seconds,
    has_api_key: false,
  };
}

function readQuietHelpProfiles(stored, value) {
  const raw = Array.isArray(stored.api_profiles) && stored.api_profiles.length
    ? stored.api_profiles.slice(0, 12)
    : null;
  if (!raw) {
    const profile = quietHelpProfileDefaults(value);
    profile.has_api_key = typeof stored[`${profile.provider}_api_key`] === 'string'
      && stored[`${profile.provider}_api_key`].length > 0;
    return [profile];
  }
  return raw.map((profile, index) => {
    const defaults = quietHelpProfileDefaults(value, index);
    const result = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (key !== 'has_api_key' && Object.hasOwn(profile, key)) result[key] = profile[key];
    }
    result.has_api_key = typeof profile.api_key === 'string' && profile.api_key.length > 0;
    return result;
  });
}

function readQuietHelpSettings() {
  let stored = {};
  try {
    const parsed = JSON.parse(readFileSync(path.join(app.getPath('userData'), 'quiet-help.json'), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed;
  } catch { /* The defaults are the settings state until the first save. */ }
  const value = {};
  for (const [key, fallback] of Object.entries(quietHelpDefaults)) {
    value[key] = Object.hasOwn(stored, key) ? stored[key] : fallback;
  }
  value.api_profiles = readQuietHelpProfiles(stored, value);
  value.hasApiKeys = Object.fromEntries(['openai', 'gemini', 'anthropic', 'compatible'].map((provider) => [
    provider, typeof stored[`${provider}_api_key`] === 'string' && stored[`${provider}_api_key`].length > 0,
  ]));
  return value;
}

function persistQuietHelpSettings(value) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32' || !existsSync(quietHelpExecutable)) {
      reject(new Error('Quiet Help is unavailable'));
      return;
    }
    const payload = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const helper = spawn(quietHelpExecutable, ['--save-config-env'], {
      cwd: path.dirname(quietHelpExecutable), windowsHide: true, stdio: 'ignore',
      env: { ...process.env, ANOBROUSER_QUIET_HELP_UPDATE: payload },
    });
    helper.once('error', reject);
    helper.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Quiet Help exited with ${code}`)));
  });
}

function startQuietHelp() {
  if (process.platform !== 'win32' || !existsSync(quietHelpExecutable) || quietHelpProcess) return;
  quietHelpProcess = spawn(quietHelpExecutable, [String(process.pid)], {
    cwd: path.dirname(quietHelpExecutable), windowsHide: true, stdio: 'ignore',
  });
  quietHelpProcess.once('exit', () => { quietHelpProcess = null; });
  quietHelpProcess.unref();
}

function stopQuietHelp() {
  if (!quietHelpProcess) return;
  const pid = quietHelpProcess.pid;
  quietHelpProcess = null;
  const killer = spawn('taskkill.exe', ['/pid', String(pid), '/t', '/f'], {
    windowsHide: true, stdio: 'ignore',
  });
  killer.unref();
}

const readPageValues = `(() => ({
  focused: document.hasFocus(), hidden: document.hidden, visibility: document.visibilityState,
  screen: [screen.width, screen.height], available: [screen.availWidth, screen.availHeight],
  extended: typeof screen.isExtended === 'boolean' ? screen.isExtended : null,
  viewport: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], position: [screenX, screenY],
  fullscreen: Boolean(document.fullscreenElement), scale: devicePixelRatio,
  referrer: document.referrer, agent: navigator.userAgent,
  languages: navigator.languages.join(', '), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  platform: navigator.platform, cores: navigator.hardwareConcurrency,
  memory: navigator.deviceMemory ?? null, touchPoints: navigator.maxTouchPoints, cookies: navigator.cookieEnabled,
}))()`;

function webUrl(input, addScheme = false) {
  if (typeof input !== 'string' || !input.trim()) return null;
  let address = input.trim();
  if (addScheme && !/^[a-z][a-z\d+.-]*:\/\//i.test(address)) address = `https://${address}`;
  try {
    const url = new URL(address);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function htmlFileUrl(input, asPath = false) {
  if (typeof input !== 'string') return null;
  try {
    const url = asPath ? pathToFileURL(input) : new URL(input);
    if (url.protocol !== 'file:' || url.hostname) return null;
    const extension = path.extname(fileURLToPath(url)).toLowerCase();
    return extension === '.html' || extension === '.htm' ? url.href : null;
  } catch {
    return null;
  }
}

function pageUrl(input) {
  return webUrl(input) ?? htmlFileUrl(input);
}

function addressUrl(input) {
  if (typeof input !== 'string') return null;
  const address = input.trim();
  const wrapped = ['"', "'"].some((quote) => address.startsWith(quote) && address.endsWith(quote));
  const localPath = wrapped ? address.slice(1, -1) : address;
  if (path.isAbsolute(localPath)) return htmlFileUrl(localPath, true);
  if (/^file:/i.test(localPath)) return htmlFileUrl(localPath);
  return webUrl(address, true);
}

async function prepareActivity(page, reportFailure) {
  const { contents } = page;
  const protocol = contents.debugger;
  protocol.attach('1.3');
  const scripts = new Map();
  const binding = `__anobrouser_${randomBytes(12).toString('hex')}`;
  let sensorPolicy;
  let geolocationOverridden = false;
  let idleOverridden = false;
  const autoAttach = {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: frameTargets,
  };

  const source = () => `const ${binding} = (${activityScript})(${JSON.stringify(page.policy)});`;

  async function replaceScript(sessionId, immediate = false) {
    const old = scripts.get(sessionId);
    if (old) await protocol.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: old }, sessionId);
    const { identifier } = await protocol.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
      source: source(),
      runImmediately: immediate,
    }, sessionId);
    scripts.set(sessionId, identifier);
  }

  async function setUpFrame(sessionId) {
    await protocol.sendCommand('Page.enable', {}, sessionId);
    await replaceScript(sessionId, true);
    await protocol.sendCommand('Target.setAutoAttach', autoAttach, sessionId);
  }

  protocol.on('detach', () => {
    if (!contents.isDestroyed()) reportFailure();
  });
  protocol.on('message', async (_event, method, params) => {
    if (method === 'Target.detachedFromTarget') scripts.delete(params.sessionId);
    if (method !== 'Target.attachedToTarget' || params.targetInfo.type !== 'iframe') return;
    try {
      await setUpFrame(params.sessionId);
    } catch (error) {
      if (!contents.isDestroyed() && !/session.*(not found|closed)|target closed/i.test(error.message)) {
        reportFailure();
      }
    } finally {
      await protocol.sendCommand('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
    }
  });

  async function applySensors(next) {
    const previous = sensorPolicy;
    const changed = (key) => JSON.stringify(next[key]) !== JSON.stringify(previous?.[key] ?? null)
      || next.permissions[key] !== previous?.permissions[key];
    if (changed('geolocation') && (next.geolocation || geolocationOverridden || (previous?.permissions.geolocation && !next.permissions.geolocation))) {
      geolocationOverridden = Boolean(next.geolocation || !next.permissions.geolocation);
      if (geolocationOverridden) await protocol.sendCommand('Emulation.setGeolocationOverride', next.geolocation ?? {});
      else await protocol.sendCommand('Emulation.clearGeolocationOverride');
    }
    if (changed('idle') && (next.idle || idleOverridden || (previous?.permissions.idle && !next.permissions.idle))) {
      idleOverridden = Boolean(next.idle || !next.permissions.idle);
      if (idleOverridden) await protocol.sendCommand('Emulation.setIdleOverride', next.idle ?? { isUserActive: true, isScreenUnlocked: true });
      else await protocol.sendCommand('Emulation.clearIdleOverride');
    }
    sensorPolicy = next;
  }

  const applyFocus = () => protocol.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: page.policy.focus.guarded });
  await applySensors(page.policy);
  await applyFocus();
  await setUpFrame(undefined);
  async function update(live) {
    await applyFocus();
    for (const sessionId of scripts.keys()) {
      try {
        await replaceScript(sessionId);
      } catch (error) {
        if (sessionId === undefined || scripts.has(sessionId)) throw error;
      }
    }
    if (!live || contents.isDestroyed()) return;
    const config = JSON.stringify(page.policy);
    const current = `typeof ${binding} === 'function' && (${binding}(${config}), true)`;
    await Promise.all(contents.mainFrame.framesInSubtree.map(async (frame) => {
      try {
        if (!await frame.executeJavaScript(current)) await frame.executeJavaScript(source());
      } catch (error) {
        if (!contents.isDestroyed() && !frame.detached) throw error;
      }
    }));
  }
  async function resetPointer() {
    const reset = `typeof ${binding} === 'function' && (${binding}(null), true)`;
    await Promise.all(contents.mainFrame.framesInSubtree.map(async (frame) => {
      try {
        await frame.executeJavaScript(reset);
      } catch (error) {
        if (!contents.isDestroyed() && !frame.detached) throw error;
      }
    }));
  }
  return { applySensors, update, resetPointer };
}

function updatePageMetrics(page) {
  if (page.metricsUpdate) return page.metricsUpdate;
  const wanted = () => {
    const screen = page.policy.geometry;
    return screen && {
      ...page.viewport, scale: page.scale,
      screenWidth: screen.width, screenHeight: screen.height,
      positionX: screen.x + screen.windowX, positionY: screen.y + screen.windowY,
      deviceScaleFactor: screen.dpr, mobile: false,
      screenOrientation: { type: screen.width >= screen.height ? 'landscapePrimary' : 'portraitPrimary', angle: 0 },
    };
  };
  if (page.appliedMetrics === JSON.stringify(wanted())) return Promise.resolve();

  // Keep one command in flight while a native window resize produces successive bounds.
  page.metricsUpdate = (async () => {
    const protocol = page.contents.debugger;
    while (!page.contents.isDestroyed()) {
      const metrics = wanted();
      const key = JSON.stringify(metrics);
      if (page.appliedMetrics === key) break;
      if (metrics) await protocol.sendCommand('Emulation.setDeviceMetricsOverride', metrics);
      else await protocol.sendCommand('Emulation.clearDeviceMetricsOverride');
      page.appliedMetrics = key;
    }
  })().finally(() => { page.metricsUpdate = null; });
  return page.metricsUpdate;
}

async function createWindow() {
  const store = preferencesStore(app.getPath('userData'));
  let preferences = store.load();
  const webPreferences = {
    preload: path.join(__dirname, 'preload.js'),
    sandbox: true,
    contextIsolation: true,
    devTools: false,
    spellcheck: false,
  };
  const window = new BrowserWindow({
    title: 'Anobrouser',
    icon,
    width: 1120,
    height: 760,
    minWidth: 560,
    minHeight: 440,
    backgroundColor: '#101010',
    show: false,
    webPreferences,
  });
  const ui = window.webContents;
  const dock = createDock(window, webPreferences, icon);
  const panelUi = dock.window.webContents;
  const settings = new WebContentsView({ webPreferences });
  const settingsUi = settings.webContents;
  window.contentView.addChildView(settings);
  settings.setVisible(false);
  const chromePages = new Map([[ui, shellUrl], [panelUi, panelUrl], [settingsUi, settingsUrl]]);
  const shellKeys = new Set();
  let nextTabId = 1;
  const blankState = () => ({ url: '', loading: false, error: '', errorDetail: '', inputError: '' });
  const makeTab = () => ({ id: nextTabId++, page: null, title: '', navigation: 0, state: blankState() });
  let selected = makeTab();
  const tabs = [selected];
  let panelOpen = false;
  let settingsOpen = false;
  let closing = false;
  let panelApplying = false;
  let requestsDirty = false;
  let sampling = false;
  let requestSequence = 0;
  let quietHelpSaving = false;
  let quietHelpError = '';
  let preferenceUpdates = Promise.resolve();
  let compatibilityWindowControls = null;
  let pointerReset;
  function syncToolbar(extra = {}, tab = selected) {
    Object.assign(tab.state, extra);
    if (ui.isDestroyed()) return;
    const page = selected.page;
    const history = page?.contents.navigationHistory;
    const state = {
      ...selected.state,
      hasPage: Boolean(page),
      hasOpenTabs: tabs.some((item) => item.page),
      canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false,
      fullscreen: window.isFullScreen(),
      selectedTab: selected.id,
      tabs: tabs.map(({ id, title, state }) => ({ id, title: title || state.url, loading: state.loading })),
    };
    for (const chrome of chromePages.keys()) {
      if (!chrome.isDestroyed()) chrome.send('anobrouser:state', state);
    }
  }

  function syncPreferences(error = '') {
    for (const chrome of chromePages.keys()) {
      if (!chrome.isDestroyed()) chrome.send('anobrouser:preferences', {
        preferences, panelOpen, settingsOpen, panelApplying, error,
        quietHelp: readQuietHelpSettings(), quietHelpSaving, quietHelpError,
      });
    }
  }

  function syncRequests(force = false) {
    if (!panelOpen || panelUi.isDestroyed() || (!force && !requestsDirty)) return;
    requestsDirty = false;
    panelUi.send('anobrouser:requests', selected.page?.requests ?? []);
  }

  function syncValues(values = null) {
    if (panelOpen && !panelUi.isDestroyed()) panelUi.send('anobrouser:values', values);
  }

  async function samplePage() {
    const active = selected.page;
    if (!panelOpen || dock.window.isDestroyed() || !dock.window.isVisible() || sampling || !active || active.contents.isDestroyed()
      || !pageUrl(active.contents.getURL()) || active.contents.isLoading()) return;
    const address = active.contents.getURL();
    sampling = true;
    try {
      const values = await active.contents.executeJavaScript(readPageValues);
      if (selected.page === active && active.contents.getURL() === address) syncValues(values);
    } catch {
      if (selected.page === active) syncValues();
    } finally {
      sampling = false;
    }
  }

  function showPanel(open) {
    panelOpen = open;
    dock.setOpen(open);
    syncPreferences();
    syncRequests(true);
    if (open) void samplePage();
    else {
      window.focus();
      if (settingsOpen) settingsUi.focus();
      else ui.focus();
    }
  }

  function showSettings(open) {
    settingsOpen = open;
    layout();
    syncPreferences();
    if (open) settingsUi.focus();
    else if (selected.page?.view.getVisible()) selected.page.contents.focus();
    else ui.focus();
  }

  function windowedBounds() {
    const [width, height] = window.getContentSize();
    return { x: 0, y: toolbarHeight, width, height: Math.max(0, height - toolbarHeight) };
  }

  function layout(updateNormalArea = false) {
    const full = window.isFullScreen();
    const [width, height] = window.getContentSize();
    settings.setBounds({ x: 0, y: 0, width, height });
    settings.setVisible(settingsOpen);
    const active = selected.page;
    if (!active) return;
    const area = full ? { x: 0, y: 0, width, height } : windowedBounds();
    if (updateNormalArea && !full && !active.htmlFullscreen && area.width > 0 && area.height > 0) active.normalArea = area;
    layoutPage(active, area);
  }

  function layoutPage(active, area = active.layoutArea) {
    active.layoutArea = area;
    if (active.policy.geometry && area.width > 0 && area.height > 0) {
      active.viewport = virtualViewport(active.policy.geometry, active.normalArea);
      const base = active.viewport;
      active.scale = Math.min(area.width / base.width, area.height / base.height, 10);
      const viewWidth = Math.round(base.width * active.scale);
      const viewHeight = Math.round(base.height * active.scale);
      active.view.setBounds({
        x: area.x + Math.floor((area.width - viewWidth) / 2),
        y: area.y + Math.floor((area.height - viewHeight) / 2),
        width: viewWidth,
        height: viewHeight,
      });
    } else {
      active.view.setBounds(area);
    }
    if (active.activity) void updatePageMetrics(active).catch(active.activityError);
  }

  function showPage(page, showing) {
    page.showing = showing;
    page.view.setVisible(showing && page.tab === selected);
  }

  function clearPage(tab = selected) {
    const old = tab.page;
    if (!old) return;
    tab.page = null;
    tab.navigation++;
    updateCompatibilityWindowControls();
    window.contentView.removeChildView(old.view);
    if (!old.contents.isDestroyed()) old.contents.close({ waitForBeforeUnload: false });
    void Promise.allSettled([
      old.profile.clearStorageData(),
      old.profile.closeAllConnections(),
    ]);
    if (tab === selected) {
      restoreSiteWindow(old);
      syncRequests(true);
      syncValues();
    }
  }

  function selectTab(tab) {
    if (!tab || tab === selected) return;
    if (selected.page) selected.page.view.setVisible(false);
    selected = tab;
    if (settingsOpen) showSettings(false);
    if (!tab.page && window.isFullScreen()) setFullscreen(false);
    layout();
    if (tab.page) showPage(tab.page, tab.page.showing);
    syncToolbar();
    syncValues();
    syncRequests(true);
    void samplePage();
    if (tab.page?.showing) tab.page.contents.focus();
    else focusAddress();
  }

  function newTab() {
    const tab = makeTab();
    tabs.push(tab);
    selectTab(tab);
  }

  function closeTab(tab) {
    if (!tab) return;
    const index = tabs.indexOf(tab);
    clearPage(tab);
    tabs.splice(index, 1);
    if (!tabs.length) tabs.push(makeTab());
    if (tab === selected) selectTab(tabs[Math.min(index, tabs.length - 1)]);
    else syncToolbar();
  }

  function setFullscreen(enabled) {
    if (enabled === window.isFullScreen()) return;
    if (enabled && (settingsOpen || panelApplying || !pageUrl(selected.page?.contents.getURL()))) return;
    try {
      window.setFullScreen(enabled);
    } catch {
      syncToolbar({ error: 'fullscreenError' });
    }
  }

  function focusAddress() {
    if (settingsOpen) showSettings(false);
    if (window.isFullScreen()) setFullscreen(false);
    window.focus();
    ui.focus();
    ui.send('anobrouser:focus-address');
  }

  function shortcuts(event, input, source = ui) {
    if (input.type === 'keyUp' && shellKeys.delete(input.code)) {
      event.preventDefault();
      return;
    }
    if (input.type !== 'keyDown') return;
    if (input.isAutoRepeat) {
      if (shellKeys.has(input.code)) event.preventDefault();
      return;
    }
    shellKeys.delete(input.code);
    const key = input.key.toLowerCase();
    const page = selected.page;
    const pasteModifier = process.platform === 'darwin' ? input.meta : input.control;
    const paste = !input.alt && ((key === 'v' && pasteModifier) || (key === 'insert' && input.shift && !input.control));
    const pageZoom = source === page?.contents && pasteModifier && !input.alt
      && ['+', '-', '=', '0', 'add', 'subtract'].includes(key);
    if (pageZoom) {
      if (page.contents.getZoomFactor() !== 1) page.contents.setZoomFactor(1);
    } else if (paste && source === page?.contents && page.policy.privatePaste) {
      const text = clipboard.readText();
      if (text) void source.debugger.sendCommand('Input.insertText', { text }).catch(() => {});
    } else if (input.control && !input.alt && !input.shift && key === 't') {
      newTab();
    } else if (input.control && !input.alt && !input.shift && key === 'w') {
      closeTab(selected);
    } else if (input.control && key === 'tab') {
      const next = tabs.indexOf(selected) + (input.shift ? -1 : 1);
      selectTab(tabs[(next + tabs.length) % tabs.length]);
    } else if (key === 'f11' && page) {
      setFullscreen(!window.isFullScreen());
    } else if (key === 'l' && input.control && !input.alt && !input.shift) {
      focusAddress();
    } else if ((key === 'f5' || (key === 'r' && input.control)) && page) {
      page.contents.reload();
    } else if (key === 'escape' && window.isFullScreen()) {
      setFullscreen(false);
    } else if (key === 'escape' && source === panelUi && panelOpen) {
      showPanel(false);
    } else if (key === 'escape' && source === settingsUi && settingsOpen) {
      showSettings(false);
    } else {
      return;
    }
    shellKeys.add(input.code);
    event.preventDefault();
  }

  async function selectScreen(origin) {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    if (!sources.length || window.isDestroyed()) return null;
    const prompt = {
      uk: ['Поділитися екраном із сайтом?', 'Скасувати'],
      ru: ['Поделиться экраном с сайтом?', 'Отмена'],
      en: ['Share a screen with this site?', 'Cancel'],
    }[preferences.language];
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      title: 'Anobrouser',
      message: prompt[0],
      detail: origin,
      buttons: [prompt[1], ...sources.map((source) => source.name)],
      defaultId: 0,
      cancelId: 0,
    });
    return sources[response - 1] ?? null;
  }

  function setBrowserProtections(active) {
    const { contents, policy, nativeAgent } = active;
    const masked = nativeAgent.replace(/\s+(?:Electron|Anobrouser)\/\S+/gi, '');
    policy.wireAgent = policy.agent.mode === 'native' ? nativeAgent : policy.agent.value ?? masked;
    contents.backgroundThrottling = !(policy.visibility !== null || policy.nativeActive);
    if (contents.getUserAgent() !== policy.wireAgent) contents.setUserAgent(policy.wireAgent);
    if (contents.getWebRTCIPHandlingPolicy() !== policy.webRtc) contents.setWebRTCIPHandlingPolicy(policy.webRtc);
  }

  function policyFor(active, prefs) {
    if (active.htmlFullscreen) active.virtualScreen = currentVirtualScreen();
    const policy = sitePolicy(prefs, active.virtualScreen);
    if (active.htmlFullscreen) {
      policy.geometry = fullscreenDesktop(
        policy.geometry ?? virtualDesktop(active.virtualScreen),
        prefs.fullscreenResolution,
      );
    }
    return policy;
  }

  function currentVirtualScreen() {
    const display = screen.getDisplayMatching(window.getBounds());
    return {
      width: Math.max(1, Math.round(display.bounds.width)),
      height: Math.max(1, Math.round(display.bounds.height)),
      dpr: Number.isFinite(display.scaleFactor) && display.scaleFactor > 0 ? display.scaleFactor : 1,
    };
  }

  function updateCompatibilityWindowControls() {
    const locked = tabs.some((tab) => tab.page?.htmlFullscreen && tab.page.policy.nativeCompatibility);
    if (locked && !compatibilityWindowControls) {
      compatibilityWindowControls = {
        resizable: window.isResizable(),
        maximizable: window.isMaximizable(),
        minimizable: window.isMinimizable(),
      };
      window.setResizable(false);
      window.setMaximizable(false);
      window.setMinimizable(false);
    } else if (!locked && compatibilityWindowControls) {
      const controls = compatibilityWindowControls;
      compatibilityWindowControls = null;
      window.setResizable(controls.resizable);
      window.setMaximizable(controls.maximizable);
      window.setMinimizable(controls.minimizable);
    }
  }

  function fitSiteWindow(active) {
    const current = window.getBounds();
    const wasMaximized = window.isMaximized();
    const before = wasMaximized ? window.getNormalBounds() : current;
    if (active.policy.nativeCompatibility) {
      const { width, height } = active.policy.geometry;
      if (window.isFullScreen()) {
        active.policy.geometry = resizeDesktop(active.policy.geometry, current.width, current.height);
        active.siteWindowFit = null;
        return;
      }
      if (wasMaximized) window.unmaximize();
      const [minimumWidth, minimumHeight] = window.getMinimumSize();
      const targetWidth = Math.max(width, minimumWidth);
      const targetHeight = Math.max(height, minimumHeight);
      if (targetWidth !== width || targetHeight !== height) {
        active.policy.geometry = resizeDesktop(active.policy.geometry, targetWidth, targetHeight);
      }
      const area = screen.getDisplayMatching(current).bounds;
      window.setBounds(exactWindowBounds(area, current, targetWidth, targetHeight));
      const fitted = window.getBounds();
      if (fitted.width !== targetWidth || fitted.height !== targetHeight) {
        active.policy.geometry = resizeDesktop(active.policy.geometry, fitted.width, fitted.height);
      }
      active.siteWindowFit = { before, fitted, wasMaximized };
      return;
    }
    if (window.isFullScreen() || wasMaximized) return;
    const [contentWidth, contentHeight] = window.getContentSize();
    const frameWidth = before.width - contentWidth;
    const frameHeight = before.height - contentHeight + toolbarHeight;
    const { width, height } = active.policy.geometry;
    const area = screen.getDisplayMatching(before).workArea;
    const [minWidth, minHeight] = window.getMinimumSize();
    const scale = Math.min(
      (area.width - frameWidth) / width,
      (area.height - frameHeight) / height,
      Math.max(contentWidth / width, (contentHeight - toolbarHeight) / height,
        (minWidth - frameWidth) / width, (minHeight - frameHeight) / height),
    );
    if (scale <= 0) return;
    const fittedWidth = Math.round(width * scale) + frameWidth;
    const fittedHeight = Math.round(height * scale) + frameHeight;
    window.setBounds({
      width: fittedWidth,
      height: fittedHeight,
      x: Math.max(area.x, Math.min(before.x, area.x + area.width - fittedWidth)),
      y: Math.max(area.y, Math.min(before.y, area.y + area.height - fittedHeight)),
    });
    active.siteWindowFit = { before, fitted: window.getBounds() };
  }

  function restoreSiteWindow(active) {
    const fit = active.siteWindowFit;
    active.siteWindowFit = null;
    if (!fit || closing || window.isFullScreen() || window.isMaximized()) return;
    const bounds = window.getBounds();
    if (Object.keys(bounds).every((key) => bounds[key] === fit.fitted[key])) {
      window.setBounds(fit.before);
      if (fit.wasMaximized) window.maximize();
    }
  }

  function queuePageUpdate(active, update) {
    active.ready = active.ready.then(() => {
      if (active.tab.page === active) return update();
    }).catch(active.activityError);
    return active.ready;
  }

  function applySiteFullscreen(active, enabled) {
    if (active.htmlFullscreen === enabled) return;
    active.htmlFullscreen = enabled;
    void queuePageUpdate(active, async () => {
      if (active.htmlFullscreen !== enabled) return;
      active.policy = policyFor(active, preferences);
      setBrowserProtections(active);
      updateCompatibilityWindowControls();
      if (selected.page === active) {
        if (enabled) fitSiteWindow(active);
        else restoreSiteWindow(active);
        layout(!enabled);
      } else {
        if (!enabled) active.siteWindowFit = null;
        layoutPage(active);
      }
      await updatePageMetrics(active);
      if (active.tab.page === active) await active.activity.update(true);
    });
  }

  function createPage(tab) {
    const requests = [];
    const profile = createSiteSession(() => active.policy, (record) => {
      if (active !== tab.page) return;
      requests.unshift({ sequence: ++requestSequence, ...record });
      if (requests.length > requestLimit) requests.pop();
      if (tab === selected) requestsDirty = true;
    }, selectScreen);
    const view = new WebContentsView({
      webPreferences: {
        session: profile,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
        spellcheck: false,
        backgroundThrottling: !preferences.protections.visibility,
        disableHtmlFullscreenWindowResize: true,
        navigateOnDragDrop: false,
        safeDialogs: true,
      },
    });
    const contents = view.webContents;
    const layoutArea = windowedBounds();
    const { width, height } = layoutArea;
    const virtualScreen = currentVirtualScreen();
    const active = {
      tab, view, contents, profile, requests, virtualScreen, layoutArea, showing: false,
      policy: sitePolicy(preferences, virtualScreen), nativeAgent: contents.getUserAgent(),
      viewport: { width, height }, normalArea: { width, height }, htmlFullscreen: false,
      scale: 1, appliedMetrics: undefined, metricsUpdate: null, siteWindowFit: null,
      ready: null, activity: null, activityError,
    };
    contents.setZoomFactor(1);
    tab.page = active;
    window.contentView.addChildView(view, 0);
    showPage(active, false);
    layoutPage(active);

    setBrowserProtections(active);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', (event) => {
      if (!event.isMainFrame || webUrl(event.url)) return;
      if (htmlFileUrl(event.url) && htmlFileUrl(event.initiator?.url)) return;
      event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame && !webUrl(event.url)) event.preventDefault();
    });
    contents.on('before-input-event', (event, input) => {
      if (tab === selected) shortcuts(event, input, contents);
    });
    contents.on('enter-html-full-screen', () => {
      if (tab.page === active) applySiteFullscreen(active, true);
    });
    contents.on('leave-html-full-screen', () => {
      if (tab.page === active) applySiteFullscreen(active, false);
    });
    contents.on('will-prevent-unload', (event) => event.preventDefault());

    function syncAddress() {
      if (tab.page !== active) return;
      const url = pageUrl(contents.getURL());
      if (url) syncToolbar({ url }, tab);
    }
    contents.on('did-navigate', syncAddress);
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) syncAddress();
    });
    contents.on('did-start-navigation', (event) => {
      if (tab.page !== active || !event.isMainFrame || event.isSameDocument) return;
      requests.length = 0;
      tab.title = '';
      if (tab === selected) {
        requestsDirty = true;
        syncValues();
      }
    });
    contents.on('page-title-updated', (_event, title) => {
      if (tab.page !== active || !pageUrl(contents.getURL())) return;
      tab.title = title;
      syncToolbar({}, tab);
    });
    contents.on('did-start-loading', () => {
      if (tab.page === active) syncToolbar({ loading: true, error: '' }, tab);
    });
    contents.on('did-stop-loading', () => {
      if (tab.page === active) syncToolbar({ loading: false }, tab);
    });
    contents.on('did-finish-load', () => {
      if (tab.page !== active || !pageUrl(contents.getURL())) return;
      showPage(active, true);
      syncAddress();
      if (tab === selected) void samplePage();
    });
    contents.on('did-fail-load', (_event, code, reason, _url, isMainFrame) => {
      if (!isMainFrame || code === -3 || tab.page !== active) return;
      showPage(active, false);
      if (tab === selected && window.isFullScreen()) setFullscreen(false);
      syncToolbar({ loading: false, error: 'loadError', errorDetail: reason }, tab);
    });
    contents.on('render-process-gone', () => {
      if (tab.page !== active) return;
      clearPage(tab);
      if (tab === selected && window.isFullScreen()) setFullscreen(false);
      syncToolbar({ loading: false, error: 'rendererError' }, tab);
    });

    function activityError() {
      if (tab.page !== active) return;
      clearPage(tab);
      if (tab === selected && window.isFullScreen()) setFullscreen(false);
      syncToolbar({ loading: false, error: 'protectionError' }, tab);
    }
    active.ready = contents.loadURL('about:blank')
      .then(async () => {
        active.activity = await prepareActivity(active, activityError);
        await updatePageMetrics(active);
      })
      .catch(activityError);
    return active;
  }

  function closeAddress() {
    clearPage();
    selected.title = '';
    syncToolbar(blankState());
  }

  async function open(address) {
    if (typeof address === 'string' && !address.trim()) {
      closeAddress();
      return;
    }
    const url = addressUrl(address);
    if (!url) {
      syncToolbar({ inputError: 'addressError' });
      return;
    }
    const tab = selected;
    const active = tab.page ?? createPage(tab);
    const navigation = ++tab.navigation;
    tab.title = '';
    syncToolbar({ url, inputError: '', error: '', loading: true });
    await active.ready;
    if (active !== tab.page || navigation !== tab.navigation) return;
    try {
      showPage(active, true);
      await active.contents.loadURL(url);
      if (tab === selected && active === tab.page && navigation === tab.navigation && !settingsOpen) active.contents.focus();
    } catch (error) {
      if (active !== tab.page || navigation !== tab.navigation || error.code === 'ERR_ABORTED') return;
      showPage(active, false);
      syncToolbar({ loading: false, error: 'loadError', errorDetail: error.code ?? '' }, tab);
    }
  }

  async function changePreferences(value, live = false) {
    const next = normalizePreferences(value, preferences);
    const protectionChanged = Object.keys(next.protections).some((key) => next.protections[key] !== preferences.protections[key]);
    const manualChanged = next.manualEnabled !== preferences.manualEnabled
      || (next.manualEnabled && JSON.stringify(next.manual) !== JSON.stringify(preferences.manual));
    const compatibilityChanged = next.nativeCompatibility !== preferences.nativeCompatibility;
    const fullscreenChanged = next.fullscreenResolution !== preferences.fullscreenResolution;
    try {
      store.save(next);
    } catch {
      syncPreferences('saveError');
      return;
    }
    preferences = next;
    const affected = tabs.map((tab) => tab.page).filter((active) =>
      active && (protectionChanged || manualChanged || compatibilityChanged || (fullscreenChanged && active.htmlFullscreen)));
    const reload = !live && (protectionChanged || compatibilityChanged);
    panelApplying = reload && affected.length > 0;
    syncPreferences();
    if (!affected.length) return;
    syncValues();
    await Promise.all(affected.map((active) => {
      const { tab } = active;
      const navigation = tab.navigation;
      return queuePageUpdate(active, async () => {
        const policy = policyFor(active, next);
        await active.activity.applySensors(policy);
        if (active !== tab.page) return;
        const wasCompatible = active.policy.nativeCompatibility;
        active.policy = policy;
        setBrowserProtections(active);
        if (active.htmlFullscreen && policy.nativeCompatibility && !wasCompatible && active === selected.page) {
          fitSiteWindow(active);
        }
        updateCompatibilityWindowControls();
        await active.activity.update(!reload);
        if (active !== tab.page) return;
        if (active === selected.page) layout();
        else layoutPage(active);
        await updatePageMetrics(active);
        if (reload && active === tab.page && tab.navigation === navigation && pageUrl(active.contents.getURL())) active.contents.reload();
      });
    }));
    panelApplying = false;
    syncPreferences();
    void samplePage();
  }

  function queuePreferences(operation) {
    preferenceUpdates = preferenceUpdates.then(operation).catch(() => syncPreferences('saveError'));
  }

  async function changeQuietHelpSettings(value) {
    if (quietHelpSaving || !value || typeof value !== 'object' || Array.isArray(value)) return;
    quietHelpSaving = true;
    quietHelpError = '';
    syncPreferences();
    try {
      await persistQuietHelpSettings(value);
    } catch {
      quietHelpError = 'quietHelpSaveError';
    } finally {
      quietHelpSaving = false;
      syncPreferences();
    }
  }

  ipcMain.on('anobrouser:command', (event, command, value) => {
    const sender = event.sender;
    if (!chromePages.has(sender) || event.senderFrame !== sender.mainFrame || event.senderFrame.url !== chromePages.get(sender)) return;
    const page = selected.page;
    const history = page?.contents.navigationHistory;
    switch (command) {
      case 'new-tab': newTab(); break;
      case 'select-tab': selectTab(tabs.find((tab) => tab.id === value)); break;
      case 'close-tab': closeTab(tabs.find((tab) => tab.id === value)); break;
      case 'open': void open(value); break;
      case 'close-address': closeAddress(); break;
      case 'back': if (history?.canGoBack()) history.goBack(); break;
      case 'forward': if (history?.canGoForward()) history.goForward(); break;
      case 'reload': page?.contents.reload(); break;
      case 'fullscreen': setFullscreen(!window.isFullScreen()); break;
      case 'privacy': showPanel(!panelOpen || !dock.window.isVisible()); break;
      case 'settings': showSettings(!settingsOpen); break;
      case 'close-panel': showPanel(false); break;
      case 'close-settings': showSettings(false); break;
      case 'preferences': queuePreferences(() => changePreferences(value)); break;
      case 'quiet-help-settings':
        if (sender === settingsUi) void changeQuietHelpSettings(value);
        break;
      case 'manual-mode':
        if (sender === settingsUi && typeof value === 'boolean') queuePreferences(() => changePreferences({ manualEnabled: value }, true));
        break;
      case 'manual-value':
        if (sender === panelUi && Object.hasOwn(manualOptions, value?.key)) queuePreferences(() => {
          if (preferences.manualEnabled) return changePreferences({ manual: { [value.key]: value.options } }, true);
        });
        break;
      case 'live-protection':
        if (sender === panelUi && Object.hasOwn(manualOptions, value?.key) && typeof value.enabled === 'boolean') queuePreferences(() => {
          if (preferences.manualEnabled) return changePreferences({ protections: { [value.key]: value.enabled } }, true);
        });
        break;
      case 'clear':
        closeAddress();
        focusAddress();
        break;
    }
  });

  for (const chrome of chromePages.keys()) {
    chrome.setWindowOpenHandler(() => ({ action: 'deny' }));
    chrome.on('will-navigate', (event) => event.preventDefault());
    chrome.on('before-input-event', (event, input) => shortcuts(event, input, chrome));
  }
  window.on('resize', () => layout(true));
  window.on('move', () => {
    clearTimeout(pointerReset);
    pointerReset = setTimeout(() => {
      for (const tab of tabs) {
        if (tab.page?.activity) void tab.page.activity.resetPointer().catch(tab.page.activityError);
      }
    }, 75);
  });
  window.on('minimize', (event) => {
    if (!compatibilityWindowControls) return;
    event.preventDefault();
    window.restore();
  });
  for (const event of ['enter-full-screen', 'leave-full-screen']) {
    window.on(event, () => {
      layout();
      syncToolbar();
    });
  }
  const updatePanel = setInterval(() => {
    syncRequests();
    void samplePage();
  }, 650);
  app.once('before-quit', () => { closing = true; });
  window.on('close', () => {
    closing = true;
    clearTimeout(pointerReset);
    clearInterval(updatePanel);
    for (const tab of tabs) clearPage(tab);
    if (!dock.window.isDestroyed()) dock.window.destroy();
    if (!settingsUi.isDestroyed()) settingsUi.close();
  });
  dock.window.on('close', (event) => {
    if (closing) return;
    event.preventDefault();
    showPanel(false);
  });
  await Promise.all([window.loadFile(shellFile), dock.window.loadFile(panelFile), settingsUi.loadFile(settingsFile)]);
  dock.setReducedMotion(await ui.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches"));
  syncPreferences();
  syncToolbar();
  window.show();
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  startQuietHelp();
  return createWindow();
}).catch((error) => {
  console.error(error);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', stopQuietHelp);
