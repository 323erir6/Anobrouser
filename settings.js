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
const quietForm = document.getElementById('quiet-help-form');
const quietSave = document.getElementById('quiet-help-save');
const quietStatus = document.getElementById('quiet-help-status');
const quietKeyStatus = document.getElementById('quiet-key-status');
const quietClearKey = document.getElementById('quiet-clear-key');
const quietApiKey = document.getElementById('quiet-api-key');
const quietTriggerValue = document.getElementById('quiet-trigger-value');
const quietHoldValue = document.getElementById('quiet-hold-value');
const quietOpacityValue = document.getElementById('quiet-opacity-value');
const quietProfileSelect = document.getElementById('quiet-profile-select');
const quietProfileAdd = document.getElementById('quiet-profile-add');
const quietProfileDelete = document.getElementById('quiet-profile-delete');
const quietHelpLink = document.getElementById('quiet-help-link');
const quietHelpSection = document.getElementById('quiet-help');
const profileFields = {
  name: document.getElementById('quiet-profile-name'),
  enabled: document.getElementById('quiet-profile-enabled'),
  priority: document.getElementById('quiet-profile-priority'),
  provider: document.getElementById('quiet-provider'),
  openai_model: document.getElementById('quiet-openai-model'),
  gemini_model: document.getElementById('quiet-gemini-model'),
  anthropic_model: document.getElementById('quiet-anthropic-model'),
  compatible_url: document.getElementById('quiet-compatible-url'),
  compatible_model: document.getElementById('quiet-compatible-model'),
  ollama_url: document.getElementById('quiet-ollama-url'),
  ollama_model: document.getElementById('quiet-ollama-model'),
  timeout_seconds: document.getElementById('quiet-timeout'),
};
const quietFields = {
  system_prompt: document.getElementById('quiet-system-prompt'),
  trigger_repeats: document.getElementById('quiet-trigger-repeats'),
  trigger_reset_ms: document.getElementById('quiet-trigger-reset'),
  hold_to_show: document.getElementById('quiet-hold-to-show'),
  opacity: document.getElementById('quiet-opacity'),
  point_size: document.getElementById('quiet-point-size'),
  text_position: document.getElementById('quiet-text-position'),
  text_width: document.getElementById('quiet-text-width'),
  exclude_from_capture: document.getElementById('quiet-exclude-from-capture'),
  debug_mode: document.getElementById('quiet-debug-mode'),
};
let preferences;
let draft = {};
let text = strings.en;
let applying = false;
let hasOpenTabs = false;
let error = '';
let quietHelp;
let quietDraft;
let quietDirty = false;
let quietSaving = false;
let quietError = '';
let quietSaved = false;
let recording = '';
let activeProfileId = '';
let quietHelpUnlocked = false;
let oceanClickStreak = 0;
let previousSettingsOpen = false;
const recordingCodes = new Set();
const recordedKeys = new Set();

const drawControls = protectionControls(document.getElementById('protections'), (key, enabled) => {
  draft[key] = enabled;
  renderFooter();
});

function activateSection(button) {
  if (!button || button.hidden) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const content = document.getElementById('settings-content');
  const section = document.getElementById(button.dataset.section);
  content.scrollTo({ top: section.offsetTop - content.offsetTop - 8, behavior: reduced ? 'instant' : 'smooth' });
  for (const item of document.querySelectorAll('[data-section]')) {
    if (item === button) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');
  }
}

function resetQuietHelpAccess() {
  quietHelpUnlocked = false;
  oceanClickStreak = 0;
  quietHelpLink.hidden = true;
  quietHelpSection.hidden = true;
  quietHelpLink.removeAttribute('aria-current');
}

function unlockQuietHelp() {
  quietHelpUnlocked = true;
  oceanClickStreak = 0;
  quietHelpLink.hidden = false;
  quietHelpSection.hidden = false;
  requestAnimationFrame(() => activateSection(quietHelpLink));
}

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
  button.addEventListener('click', () => {
    if (!quietHelpUnlocked) {
      oceanClickStreak = key === 'ocean' ? oceanClickStreak + 1 : 0;
      if (oceanClickStreak === 7) unlockQuietHelp();
    }
    window.anobrouser.command('preferences', { theme: key });
  });
  themeGrid.append(button);
  themeButtons.set(key, button);
}

for (const button of languageButtons) {
  button.addEventListener('click', () => window.anobrouser.command('preferences', { language: button.dataset.language }));
}

document.addEventListener('pointerdown', (event) => {
  if (!quietHelpUnlocked && !event.target.closest('[data-theme-choice="ocean"]')) oceanClickStreak = 0;
}, true);

for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => activateSection(button));
}

function renderFooter() {
  const dirty = Object.entries(draft).some(([key, enabled]) => enabled !== preferences.protections[key]);
  footer.hidden = !dirty && !applying && !error;
  note.textContent = error ? text[error] : hasOpenTabs ? text.applyNote : '';
  apply.textContent = applying ? text.applying : text.apply;
  apply.disabled = applying || !dirty;
}

function displayKey(key) {
  const names = {
    alt_l: 'Left Alt', alt_r: 'Right Alt', ctrl_l: 'Left Ctrl', ctrl_r: 'Right Ctrl',
    shift_l: 'Left Shift', shift_r: 'Right Shift', cmd_l: 'Left Win', cmd_r: 'Right Win',
  };
  return names[key] || key.toUpperCase();
}

function formatHotkey(keys) {
  return Array.isArray(keys) ? keys.map(displayKey).join(' + ') : '';
}

function keyFromEvent(event) {
  const mapped = {
    AltLeft: 'alt_l', AltRight: 'alt_r', ControlLeft: 'ctrl_l', ControlRight: 'ctrl_r',
    ShiftLeft: 'shift_l', ShiftRight: 'shift_r', MetaLeft: 'cmd_l', MetaRight: 'cmd_r',
    Space: 'space', Enter: 'enter', Escape: 'esc', Tab: 'tab', Backspace: 'backspace',
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  };
  if (mapped[event.code]) return mapped[event.code];
  if (/^F\d{1,2}$/.test(event.code)) return event.code.toLowerCase();
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  return event.key?.length === 1 ? event.key.toLowerCase() : '';
}

function markQuietDirty() {
  quietDirty = true;
  quietSaved = false;
  renderQuietHelp();
}

function renderOpacityValue() {
  const value = Math.max(1, Math.min(100, Math.round(Number(quietFields.opacity.value) * 100)));
  quietOpacityValue.textContent = `${value}%`;
  quietFields.opacity.setAttribute('aria-valuetext', `${value}%`);
}

function activeProfile() {
  return quietDraft?.api_profiles?.find((profile) => profile.id === activeProfileId)
    || quietDraft?.api_profiles?.[0];
}

function renderProfileSelector() {
  const profiles = quietDraft?.api_profiles || [];
  if (!profiles.some((profile) => profile.id === activeProfileId)) activeProfileId = profiles[0]?.id || '';
  quietProfileSelect.replaceChildren(...profiles.map((profile) => {
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = `${profile.priority}. ${profile.name}${profile.enabled ? '' : ` · ${text.disabledProfile}`}`;
    return option;
  }));
  quietProfileSelect.value = activeProfileId;
}

function renderQuietHelp(loadValues = false, loadProfile = false) {
  if (!quietDraft) return;
  if (loadValues) {
    for (const [key, field] of Object.entries(quietFields)) {
      if (field.type === 'checkbox') field.checked = Boolean(quietDraft[key]);
      else field.value = quietDraft[key];
    }
    if (!quietDraft.api_profiles.some((profile) => profile.id === activeProfileId)) {
      activeProfileId = quietDraft.api_profiles[0]?.id || '';
    }
    loadProfile = true;
  }
  renderOpacityValue();
  renderProfileSelector();
  const profile = activeProfile();
  if (!profile) return;
  if (loadProfile) {
    for (const [key, field] of Object.entries(profileFields)) {
      if (field.type === 'checkbox') field.checked = Boolean(profile[key]);
      else field.value = profile[key];
    }
    quietApiKey.value = profile._new_api_key || '';
    quietClearKey.checked = Boolean(profile._clear_api_key);
  }
  if (loadValues && !loadProfile) {
    quietApiKey.value = '';
    quietClearKey.checked = false;
  }
  quietTriggerValue.textContent = recording === 'trigger_keys' ? text.pressCombination : formatHotkey(quietDraft.trigger_keys);
  quietHoldValue.textContent = recording === 'hold_keys' ? text.pressCombination : formatHotkey(quietDraft.hold_keys);
  quietApiKey.placeholder = text.keyKeepPlaceholder;
  const provider = profile.provider;
  const needsKey = provider !== 'ollama';
  quietKeyStatus.textContent = profile.has_api_key && !profile._clear_api_key ? text.keyStored : text.keyNotStored;
  for (const container of document.querySelectorAll('[data-provider-only]')) {
    const active = container.dataset.providerOnly === provider;
    container.hidden = !active;
    for (const field of container.querySelectorAll('input, select')) field.disabled = quietSaving || !active;
  }
  for (const container of document.querySelectorAll('[data-key-field]')) {
    container.hidden = !needsKey;
    for (const field of container.querySelectorAll('input')) field.disabled = quietSaving || !needsKey;
  }
  for (const field of Object.values(quietFields)) {
    if (!field.closest('[data-provider-only]')) field.disabled = quietSaving;
  }
  for (const field of Object.values(profileFields)) field.disabled = quietSaving;
  quietProfileSelect.disabled = quietSaving;
  quietProfileAdd.disabled = quietSaving || quietDraft.api_profiles.length >= 12;
  quietProfileDelete.disabled = quietSaving || quietDraft.api_profiles.length <= 1;
  quietStatus.textContent = quietError ? text[quietError] : quietSaved ? text.quietHelpSaved : quietDirty ? text.unsavedChanges : '';
  quietSave.textContent = quietSaving ? text.savingQuietHelp : text.saveQuietHelp;
  quietSave.disabled = quietSaving || !quietDirty || Boolean(recording);
  for (const button of [document.getElementById('quiet-trigger-record'), document.getElementById('quiet-hold-record')]) button.disabled = quietSaving;
}

function beginHotkeyRecording(key) {
  recording = key;
  recordingCodes.clear();
  recordedKeys.clear();
  for (const button of document.querySelectorAll('.hotkey-control button')) {
    button.setAttribute('aria-pressed', String(button.id.includes(key === 'trigger_keys' ? 'trigger' : 'hold')));
  }
  renderQuietHelp();
}

document.addEventListener('keydown', (event) => {
  if (!recording) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  const key = keyFromEvent(event);
  if (!key) return;
  recordingCodes.add(event.code);
  recordedKeys.add(key);
});

document.addEventListener('keyup', (event) => {
  if (!recording) return;
  event.preventDefault();
  event.stopPropagation();
  recordingCodes.delete(event.code);
  if (recordingCodes.size || !recordedKeys.size) return;
  quietDraft[recording] = [...recordedKeys];
  recording = '';
  for (const button of document.querySelectorAll('.hotkey-control button')) button.setAttribute('aria-pressed', 'false');
  markQuietDirty();
});

window.anobrouser.onPreferences(({
  preferences: next, settingsOpen, panelApplying, error: nextError,
  quietHelp: nextQuietHelp, quietHelpSaving, quietHelpError,
}) => {
  const finishedQuietSave = quietSaving && !quietHelpSaving;
  draft = updateDraft(draft, preferences, next);
  preferences = next;
  applying = panelApplying;
  error = nextError;
  text = localize(preferences);
  quietHelp = nextQuietHelp;
  quietSaving = quietHelpSaving;
  quietError = quietHelpError;
  if (settingsOpen !== previousSettingsOpen) {
    resetQuietHelpAccess();
    previousSettingsOpen = settingsOpen;
  }
  if (!quietDraft || !quietDirty || (finishedQuietSave && !quietError)) {
    quietDraft = {
      ...quietHelp,
      trigger_keys: [...quietHelp.trigger_keys],
      hold_keys: [...quietHelp.hold_keys],
      api_profiles: quietHelp.api_profiles.map((profile) => ({ ...profile })),
    };
    quietDirty = false;
    quietSaved = finishedQuietSave && !quietError;
    renderQuietHelp(true, true);
  } else {
    renderQuietHelp();
  }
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
for (const [key, field] of Object.entries(quietFields)) {
  field.addEventListener('input', () => {
    quietDraft[key] = field.type === 'checkbox'
      ? field.checked
      : ['number', 'range'].includes(field.type) ? Number(field.value) : field.value;
    if (key === 'opacity') renderOpacityValue();
    markQuietDirty();
  });
}
for (const [key, field] of Object.entries(profileFields)) {
  field.addEventListener('input', () => {
    const profile = activeProfile();
    if (!profile) return;
    profile[key] = field.type === 'checkbox' ? field.checked : field.type === 'number' ? Number(field.value) : field.value;
    markQuietDirty();
  });
}
quietProfileSelect.addEventListener('change', () => {
  activeProfileId = quietProfileSelect.value;
  renderQuietHelp(false, true);
});
quietProfileAdd.addEventListener('click', () => {
  if (!quietDraft || quietDraft.api_profiles.length >= 12) return;
  const source = activeProfile() || quietDraft.api_profiles[0];
  const id = `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const priority = Math.max(0, ...quietDraft.api_profiles.map((profile) => Number(profile.priority) || 0)) + 1;
  const profile = {
    ...source,
    id,
    name: `${text.apiProfileDefault} ${quietDraft.api_profiles.length + 1}`,
    enabled: true,
    priority,
    has_api_key: false,
    _new_api_key: '',
    _clear_api_key: false,
  };
  quietDraft.api_profiles.push(profile);
  activeProfileId = id;
  markQuietDirty();
  renderQuietHelp(false, true);
});
quietProfileDelete.addEventListener('click', () => {
  if (!quietDraft || quietDraft.api_profiles.length <= 1) return;
  const index = quietDraft.api_profiles.findIndex((profile) => profile.id === activeProfileId);
  if (index < 0) return;
  quietDraft.api_profiles.splice(index, 1);
  activeProfileId = quietDraft.api_profiles[Math.min(index, quietDraft.api_profiles.length - 1)].id;
  markQuietDirty();
  renderQuietHelp(false, true);
});
quietApiKey.addEventListener('input', () => {
  const profile = activeProfile();
  if (!profile) return;
  profile._new_api_key = quietApiKey.value;
  markQuietDirty();
});
quietClearKey.addEventListener('change', () => {
  const profile = activeProfile();
  if (!profile) return;
  profile._clear_api_key = quietClearKey.checked;
  markQuietDirty();
});
document.getElementById('quiet-trigger-record').addEventListener('click', () => beginHotkeyRecording('trigger_keys'));
document.getElementById('quiet-hold-record').addEventListener('click', () => beginHotkeyRecording('hold_keys'));
quietForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!quietForm.reportValidity() || quietSaving || !quietDirty) return;
  if (new Set(quietDraft.trigger_keys).size === new Set([...quietDraft.trigger_keys, ...quietDraft.hold_keys]).size
    && quietDraft.trigger_keys.length === quietDraft.hold_keys.length) {
    quietError = 'hotkeyConflict';
    renderQuietHelp();
    return;
  }
  const update = { ...quietDraft };
  update.api_profiles = quietDraft.api_profiles.map((profile) => {
    const saved = { ...profile };
    delete saved.has_api_key;
    delete saved._new_api_key;
    delete saved._clear_api_key;
    if (profile._new_api_key?.trim()) saved.api_key = profile._new_api_key.trim();
    if (profile._clear_api_key) saved.clear_api_key = true;
    return saved;
  });
  delete update.hasApiKeys;
  window.anobrouser.command('quiet-help-settings', update);
});
document.getElementById('close-settings').addEventListener('click', () => window.anobrouser.command('close-settings'));
