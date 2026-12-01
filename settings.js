const themes = ['dark', 'light', 'system', 'graphite', 'midnight', 'ocean', 'lavender', 'paper'];
const themeGrid = document.getElementById('themes');
const themeButtons = new Map();
const languageButtons = document.querySelectorAll('[data-language]');
const note = document.getElementById('settings-note');
const footer = document.querySelector('.settings-footer');
const apply = document.getElementById('apply');
const manualMode = document.getElementById('manual-mode');
const nativeCompatibility = document.getElementById('native-compatibility');
const fullscreenResolution = document.getElementById('fullscreen-resolution');
let preferences;
let draft = {};
let text = strings.en;
let applying = false;
let hasOpenTabs = false;
let error = '';

const drawControls = protectionControls(document.getElementById('protections'), (key, enabled) => {
  draft[key] = enabled;
  renderFooter();
});

for (const key of themes) {
  const button = make('button', 'theme-tile');
  button.type = 'button';
  button.dataset.themeChoice = key;
  const preview = make('span', 'theme-preview');
  preview.dataset.theme = key;
  preview.setAttribute('aria-hidden', 'true');
  preview.append(make('i'), make('i'), make('i'));
  const name = make('span', 'theme-name', text[key]);
  name.dataset.text = key;
  button.append(preview, name);
  button.addEventListener('click', () => window.anobrouser.command('preferences', { theme: key }));
  themeGrid.append(button);
  themeButtons.set(key, button);
}

for (const button of languageButtons) {
  button.addEventListener('click', () => window.anobrouser.command('preferences', { language: button.dataset.language }));
}

for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(button.dataset.section).scrollIntoView({ behavior: reduced ? 'instant' : 'smooth' });
    for (const item of document.querySelectorAll('[data-section]')) {
      if (item === button) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  });
}

function renderFooter() {
  const dirty = Object.entries(draft).some(([key, enabled]) => enabled !== preferences.protections[key]);
  footer.hidden = !dirty && !applying && !error;
  note.textContent = error ? text[error] : hasOpenTabs ? text.applyNote : '';
  apply.textContent = applying ? text.applying : text.apply;
  apply.disabled = applying || !dirty;
}

window.anobrouser.onPreferences(({ preferences: next, settingsOpen, panelApplying, error: nextError }) => {
  draft = updateDraft(draft, preferences, next);
  preferences = next;
  applying = panelApplying;
  error = nextError;
  text = localize(preferences);
  document.body.classList.toggle('settings-open', settingsOpen);
  manualMode.checked = preferences.manualEnabled;
  manualMode.disabled = applying || preferences.nativeCompatibility;
  nativeCompatibility.checked = preferences.nativeCompatibility;
  nativeCompatibility.disabled = applying;
  fullscreenResolution.value = preferences.fullscreenResolution;
  fullscreenResolution.disabled = applying;
  for (const [key, button] of themeButtons) {
    button.setAttribute('aria-pressed', String(preferences.theme === key));
    button.disabled = applying;
  }
  for (const button of languageButtons) {
    button.setAttribute('aria-pressed', String(preferences.language === button.dataset.language));
    button.disabled = applying;
  }
  drawControls({ protections: preferences.protections, draft, text, applying: applying || preferences.nativeCompatibility });
  renderFooter();
});
window.anobrouser.onState((state) => {
  hasOpenTabs = state.hasOpenTabs;
  if (preferences) renderFooter();
});
apply.addEventListener('click', () => window.anobrouser.command('preferences', { protections: draft }));
manualMode.addEventListener('change', () => window.anobrouser.command('manual-mode', manualMode.checked));
nativeCompatibility.addEventListener('change', () => window.anobrouser.command('preferences', { nativeCompatibility: nativeCompatibility.checked }));
fullscreenResolution.addEventListener('change', () => window.anobrouser.command('preferences', { fullscreenResolution: fullscreenResolution.value }));
document.getElementById('close-settings').addEventListener('click', () => window.anobrouser.command('close-settings'));
