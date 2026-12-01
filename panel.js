const otherValues = document.getElementById('other-values');
const requestsList = document.getElementById('requests');
const footer = document.getElementById('panel-footer');
const note = document.getElementById('apply-note');
const apply = document.getElementById('apply');
const drawControls = protectionControls(document.getElementById('protections'), (key, enabled) => {
  draft[key] = enabled;
  if (preferences.manualEnabled && !preferences.nativeCompatibility) window.anobrouser.command('live-protection', { key, enabled });
  renderFooter();
}, createManualEditor);
const otherRows = new Map();
const requestRows = new Map();
let text = strings.en;
let preferences;
let draft = {};
let values = null;
let applying = false;
let error = '';
let hasPage = false;

function measurement(value, separator = ' × ') {
  return Array.isArray(value) ? value.join(separator) : '—';
}

function reading(key, protectedNow) {
  if (values) switch (key) {
    case 'focus': return `document.hasFocus() = ${values.focused}`;
    case 'visibility': return `${values.visibility} · hidden: ${values.hidden}`;
    case 'geometry': return [
      `${text.screen}: ${measurement(values.screen)}`,
      `${text.monitorCount}: ${monitorCount()}`,
      `${text.available}: ${measurement(values.available)}`,
      `${text.viewport}: ${measurement(values.viewport)}`,
      `${text.outer}: ${measurement(values.outer)}`,
      `${text.position}: ${measurement(values.position, ', ')} · ${values.fullscreen ? text.fullscreenActive : text.notFullscreen}`,
    ].join('\n');
    case 'referrer': return values.referrer || text.emptyReferrer;
    case 'userAgent': return values.agent;
  }
  const mode = preferences.manualEnabled && !preferences.nativeCompatibility ? preferences.manual[key].mode : 'auto';
  if (key === 'capture' && mode === 'allow') return text.capturePicker;
  if (key === 'clipboard' && mode !== 'auto' && mode !== 'custom') return mode === 'allow' ? text.normalPaste : text.privatePaste;
  return mode === 'auto' ? protectionStatus(text, key, protectedNow) : text[mode];
}

function monitorCount() {
  if (preferences.manualEnabled && !preferences.nativeCompatibility && preferences.manual.geometry.mode === 'custom') {
    return preferences.manual.geometry.monitorCount;
  }
  if (values.extended === false) return 1;
  return values.extended ? text.multipleDisplays : '—';
}

function renderControls(refreshEditors = false) {
  drawControls({ protections: preferences.protections, manual: preferences.manual,
    manualEnabled: preferences.manualEnabled && !preferences.nativeCompatibility,
    draft, text, applying, reading, refreshEditors });
}

function renderOtherValues() {
  const readings = [
    ['ip', text.serverVisible],
    ['browserLanguage', values?.languages],
    ['timezone', values?.timezone],
    ['platform', values?.platform],
    ['pixelRatio', values?.scale],
    ['cores', values?.cores],
    ['memory', typeof values?.memory === 'number' ? `${values.memory} ${text.gib}` : null],
    ['touchPoints', values?.touchPoints],
    ['siteStorage', typeof values?.cookies === 'boolean' ? `${values.cookies ? text.cookiesOn : text.cookiesOff} · ${text.memoryOnly}` : text.memoryOnly],
    ['pageInput', text.pageVisible],
    ['otherPermissions', text.denied],
  ];
  for (const [key, value] of readings) {
    if (!otherRows.has(key)) {
      const row = make('div', 'reading-row');
      const label = make('dt');
      const data = make('dd');
      row.append(label, data);
      otherValues.append(row);
      otherRows.set(key, { label, data });
    }
    const { label, data } = otherRows.get(key);
    if (label.textContent !== text[key]) label.textContent = text[key];
    const next = String(value ?? '—');
    if (data.textContent !== next) data.textContent = next;
  }
}

function renderFooter() {
  const dirty = (!preferences.manualEnabled || preferences.nativeCompatibility)
    && Object.entries(draft).some(([key, enabled]) => enabled !== preferences.protections[key]);
  footer.hidden = !dirty && !applying && !error;
  note.textContent = error ? text[error] : hasPage ? text.applyNote : '';
  note.hidden = !note.textContent;
  apply.textContent = applying ? text.applying : text.apply;
  apply.disabled = applying || !dirty;
}

function renderRequests(requests) {
  document.getElementById('request-empty').hidden = requests.length > 0;
  const visible = new Set(requests.map((request) => request.sequence));
  for (const [sequence, row] of requestRows) {
    if (visible.has(sequence)) continue;
    row.remove();
    requestRows.delete(sequence);
  }
  requests.forEach((request, index) => {
    let details = requestRows.get(request.sequence);
    if (!details) {
      details = make('details', 'request');
      const summary = make('summary');
      summary.append(make('b', 'method', request.method), make('span', 'request-url', request.url));
      summary.title = request.url;
      const headers = make('dl', 'request-headers');
      for (const [name, value] of request.headers) headers.append(make('dt', '', name), make('dd', '', value));
      details.append(summary, headers);
      requestRows.set(request.sequence, details);
    }
    if (requestsList.children[index] !== details) requestsList.insertBefore(details, requestsList.children[index] ?? null);
  });
}

window.anobrouser.onPreferences(({ preferences: next, panelOpen, panelApplying, error: nextError }) => {
  draft = updateDraft(draft, preferences, next);
  preferences = next;
  applying = panelApplying;
  error = nextError;
  text = localize(preferences);
  document.body.classList.toggle('dock-open', panelOpen);
  renderControls(true);
  renderOtherValues();
  renderFooter();
});
window.anobrouser.onState((state) => {
  hasPage = state.hasOpenTabs;
  if (preferences) renderFooter();
});
window.anobrouser.onValues((next) => {
  values = next;
  if (!preferences) return;
  renderControls();
  renderOtherValues();
});
window.anobrouser.onRequests(renderRequests);

apply.addEventListener('click', () => window.anobrouser.command('preferences', { protections: draft }));
document.getElementById('close-panel').addEventListener('click', () => window.anobrouser.command('close-panel'));
