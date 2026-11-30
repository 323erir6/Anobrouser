const address = document.getElementById('address');
const form = document.getElementById('address-form');
const status = document.getElementById('status');
const tabStrip = document.getElementById('tab-strip');
const tabElements = new Map();
const commands = Object.fromEntries(
  Array.from(document.querySelectorAll('[data-command]'), (button) => [button.dataset.command, button]),
);
const state = { url: '', tabs: [], hasPage: false, loading: false, error: '', inputError: '' };
let text = strings.en;
let editingAddress = false;

form.addEventListener('submit', (event) => {
  event.preventDefault();
  editingAddress = false;
  window.anobrouser.command('open', address.value);
});
for (const [command, button] of Object.entries(commands)) {
  button.addEventListener('click', () => {
    if (command === 'clear') editingAddress = false;
    window.anobrouser.command(command);
  });
}

function updateStatus() {
  const error = state.inputError || state.error;
  const detail = error === 'loadError' && state.errorDetail ? ` (${state.errorDetail})` : '';
  status.textContent = error ? `${text[error]}${detail}` : state.loading ? text.loading : '';
  status.hidden = !status.textContent;
  status.dataset.kind = error ? 'error' : state.loading ? 'loading' : '';
  address.setAttribute('aria-invalid', String(Boolean(state.inputError)));
}

function updateTabs() {
  const ids = new Set(state.tabs.map(({ id }) => id));
  for (const [id, tab] of tabElements) {
    if (ids.has(id)) continue;
    tab.element.remove();
    tabElements.delete(id);
  }
  for (const { id, title, loading } of state.tabs) {
    if (!tabElements.has(id)) {
      const element = document.createElement('div');
      const open = document.createElement('button');
      const close = document.createElement('button');
      element.className = 'tab';
      element.setAttribute('role', 'presentation');
      open.className = 'tab-title';
      open.type = 'button';
      open.setAttribute('role', 'tab');
      close.className = 'tab-close';
      close.type = 'button';
      close.textContent = '×';
      open.addEventListener('click', () => window.anobrouser.command('select-tab', id));
      close.addEventListener('click', () => window.anobrouser.command('close-tab', id));
      element.append(open, close);
      tabStrip.append(element);
      tabElements.set(id, { element, open, close });
    }
    const { element, open, close } = tabElements.get(id);
    const active = id === state.selectedTab;
    const label = title || text.newTab;
    element.classList.toggle('active', active);
    element.classList.toggle('loading', loading);
    open.textContent = label;
    open.title = label;
    open.setAttribute('aria-selected', String(active));
    open.setAttribute('aria-busy', String(loading));
    close.title = text.closeTab;
    close.setAttribute('aria-label', `${text.closeTab} · ${label}`);
  }
}

address.addEventListener('input', (event) => {
  editingAddress = true;
  state.inputError = '';
  state.error = '';
  updateStatus();
  if (!address.value.trim()) {
    address.value = '';
    window.anobrouser.command('close-address');
  } else if (event.inputType === 'insertFromPaste') {
    form.requestSubmit();
  }
});
window.anobrouser.onState((next) => {
  const tabChanged = state.selectedTab !== next.selectedTab;
  if (tabChanged) editingAddress = false;
  Object.assign(state, next);
  document.body.classList.toggle('fullscreen', Boolean(state.fullscreen));
  document.body.classList.toggle('has-page', state.hasPage);
  if (Object.hasOwn(next, 'url') && !editingAddress) {
    address.value = next.url;
  }
  commands.back.disabled = !state.canGoBack;
  commands.forward.disabled = !state.canGoForward;
  for (const command of ['reload', 'fullscreen', 'clear']) commands[command].disabled = !state.hasPage;
  updateTabs();
  if (tabChanged) tabElements.get(state.selectedTab)?.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  updateStatus();
});
window.anobrouser.onPreferences(({ preferences, panelOpen, settingsOpen }) => {
  text = localize(preferences);
  updateTabs();
  commands.privacy.setAttribute('aria-expanded', String(panelOpen));
  commands.settings.setAttribute('aria-expanded', String(settingsOpen));
  updateStatus();
});
window.anobrouser.onFocusAddress(() => {
  if (!editingAddress) address.value = state.url;
  address.focus();
  address.select();
});
