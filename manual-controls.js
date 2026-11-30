function createManualEditor(key) {
  const spec = manualOptions[key];
  const element = make('div', 'manual-editor');
  element.hidden = true;
  element.dataset.manual = key;
  const modeLabel = make('label', 'manual-field manual-mode');
  const caption = make('span');
  const selected = make('select');
  selected.dataset.mode = key;
  const options = new Map(spec.modes.map((mode) => {
    const option = make('option');
    option.value = mode;
    selected.append(option);
    return [mode, option];
  }));
  modeLabel.append(caption, selected);
  const fields = make('div', 'manual-fields');
  element.append(modeLabel, fields);

  const controls = new Map();
  const hasAlwaysVisibleField = Object.values(spec.fields ?? {}).some(({ always }) => always);
  let pendingMode;
  let labels = strings.en;
  const send = (options) => window.anobrouser.command('manual-value', { key, options });
  selected.addEventListener('change', () => {
    pendingMode = selected.value;
    fields.hidden = pendingMode !== 'custom' && !hasAlwaysVisibleField;
    send({ mode: pendingMode });
  });

  for (const [name, definition] of Object.entries(spec.fields ?? {})) {
    const label = make('label', 'manual-field');
    const title = make('span');
    const input = make(definition.choices ? 'select' : name === 'clipboardText' ? 'textarea' : 'input');
    input.dataset.value = name;
    let pending;
    if (definition.choices) {
      label.classList.add('manual-wide');
      for (const choice of definition.choices) {
        const option = make('option');
        option.value = choice;
        input.append(option);
      }
    } else if (typeof definition.value === 'boolean') {
      input.type = 'checkbox';
      label.classList.add('manual-checkbox');
    } else if (typeof definition.value === 'number') {
      input.type = 'number';
      input.min = definition.min;
      input.max = definition.max;
      input.step = definition.step;
      input.required = true;
    } else {
      input.maxLength = definition.maxLength;
      input.spellcheck = false;
      if (name !== 'clipboardText') input.type = name === 'url' ? 'url' : 'text';
      if (name === 'agent') input.pattern = '[ -~]*';
      label.classList.add('manual-wide');
    }
    const commit = () => {
      clearTimeout(pending);
      if (name === 'url') input.setCustomValidity(manualReferrer(input.value) === null ? labels.invalidReferrer : '');
      if (element.hidden || (!definition.always && selected.value !== 'custom') || !input.checkValidity()) return;
      const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value;
      send({ [name]: value });
    };
    if (input.type !== 'checkbox') {
      input.addEventListener('input', () => {
        clearTimeout(pending);
        pending = setTimeout(commit, 220);
      });
    }
    input.addEventListener('change', commit);
    label.append(title, input);
    fields.append(label);
    controls.set(name, { title, input, label, definition });
  }

  return {
    element,
    update(setting, text, enabled, applying) {
      labels = text;
      element.hidden = !enabled;
      if (!enabled) {
        pendingMode = undefined;
        return;
      }
      if (pendingMode === setting.mode) pendingMode = undefined;
      caption.textContent = text.manualValue;
      selected.setAttribute('aria-label', `${text[key]} · ${text.manualValue}`);
      selected.disabled = applying;
      selected.value = pendingMode ?? setting.mode;
      fields.hidden = selected.value !== 'custom' && !hasAlwaysVisibleField;
      for (const [mode, option] of options) option.textContent = key === 'clipboard' && mode === 'allow' ? text.normalPaste : text[mode];
      for (const [name, { title, input, label, definition }] of controls) {
        const titleText = text[definition.label ?? name] ?? text[key];
        title.textContent = definition.monitor ? `${text.monitor} ${definition.monitor} · ${titleText}` : titleText;
        label.hidden = Boolean((hasAlwaysVisibleField && !definition.always && selected.value !== 'custom')
          || (definition.monitor && definition.monitor > setting.monitorCount)
          || (definition.sized && setting.windowMode !== 'sized') || (definition.windowed && setting.windowMode === 'fit'));
        if (name === 'activeMonitor') input.max = setting.monitorCount;
        if (definition.choices) {
          for (const option of input.options) option.textContent = text[option.value];
        }
        input.disabled = applying;
        if (input.type === 'checkbox') input.checked = setting[name];
        else if (document.activeElement !== input) {
          input.value = name === 'activeMonitor' ? Math.min(setting[name], setting.monitorCount) : setting[name];
          input.setCustomValidity('');
        }
      }
    },
  };
}
