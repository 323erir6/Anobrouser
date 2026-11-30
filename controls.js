function make(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

const permissionKeys = new Set(['geolocation', 'media', 'capture', 'idle']);

function protectionStatus(text, key, enabled) {
  if (key === 'clipboard') return enabled ? text.privatePaste : text.normalPaste;
  if (permissionKeys.has(key)) {
    if (enabled) return text.denied;
    return key === 'capture' ? text.capturePicker : text.allowed;
  }
  if (key === 'webRtc') return enabled ? text.limitedUdp : text.browserWebRtc;
  return enabled ? text.guarded : text.native;
}

function protectionControls(root, onChange, createEditor) {
  const rows = new Map();
  return ({ protections, draft, text, applying, manual, manualEnabled, refreshEditors = true,
    reading = (key, enabled) => protectionStatus(text, key, enabled) }) => {
    for (const [key, enabled] of Object.entries(protections)) {
      if (!rows.has(key)) {
        const label = make('label', 'switch-row');
        const copy = make('span', 'setting-copy');
        const name = make('span', 'setting-name');
        const value = make('span', 'setting-value');
        const control = make('input', 'switch-input');
        control.type = 'checkbox';
        control.setAttribute('role', 'switch');
        control.dataset.protection = key;
        control.addEventListener('change', () => onChange(key, control.checked));
        name.id = `setting-${key}`;
        control.setAttribute('aria-labelledby', name.id);
        copy.append(name, value);
        label.append(copy, control, make('span', 'switch-track'));
        const editor = createEditor?.(key);
        if (editor) {
          const row = make('div', 'protection-row');
          row.append(label, editor.element);
          root.append(row);
        } else {
          root.append(label);
        }
        rows.set(key, { name, value, control, editor });
      }
      const row = rows.get(key);
      const description = reading(key, enabled);
      if (row.name.textContent !== text[key]) row.name.textContent = text[key];
      if (row.value.textContent !== description) row.value.textContent = description;
      row.control.checked = draft[key];
      row.control.disabled = applying;
      if (refreshEditors) row.editor?.update(manual[key], text, manualEnabled, applying);
    }
  };
}

function updateDraft(draft, previous, next) {
  const changed = !previous || previous.manualEnabled !== next.manualEnabled
    || Object.entries(next.protections).some(([key, enabled]) => enabled !== previous.protections[key]);
  return changed ? { ...next.protections } : draft;
}
