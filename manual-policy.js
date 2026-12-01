const { manualOptions, manualReferrer } = require('./manual-options');
const { virtualDesktop } = require('./virtual-display');

function validateField(name, input, spec, fallback) {
  if (typeof input !== typeof spec.value) return fallback;
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= spec.min && input <= spec.max
      && (spec.step !== 1 || Number.isInteger(input)) ? input : fallback;
  }
  if (typeof input === 'boolean') return input;
  if (spec.choices) return spec.choices.includes(input) ? input : fallback;
  if (input.length > spec.maxLength) return fallback;
  if (name === 'clipboardText') return input;
  if (name === 'url') return manualReferrer(input) ?? fallback;
  const value = input.trim();
  return /^[\x20-\x7e]*$/.test(value) ? value : fallback;
}

function normalizeManual(input, previous) {
  return Object.fromEntries(Object.entries(manualOptions).map(([key, spec]) => {
    const candidate = input?.[key];
    const old = previous?.[key];
    const mode = spec.modes.includes(candidate?.mode) ? candidate.mode : old?.mode ?? 'auto';
    const fields = Object.fromEntries(Object.entries(spec.fields ?? {}).map(([name, field]) => [
      name, validateField(name, candidate?.[name], field, old?.[name] ?? field.value),
    ]));
    return [key, { mode, ...fields }];
  }));
}

function sitePolicy(preferences, virtualScreen) {
  const { protections, manual, manualEnabled, nativeCompatibility } = preferences;
  const mode = (key) => manualEnabled ? manual[key].mode : 'auto';
  const fields = (key) => Object.fromEntries(Object.keys(manualOptions[key].fields).map((field) => [field, manual[key][field]]));
  const guarded = (key) => mode(key) === 'auto' ? protections[key] : mode(key) !== 'native' && mode(key) !== 'allow';
  const focusMode = mode('focus');
  const agentMode = mode('userAgent');
  const rtc = {
    rtcDefault: 'default', rtcPublic: 'default_public_interface_only',
    rtcInterfaces: 'default_public_and_private_interfaces', rtcRestricted: 'disable_non_proxied_udp',
  };
  const permissions = Object.fromEntries(['geolocation', 'media', 'capture', 'idle'].map((key) => [
    key, mode(key) === 'custom' || !guarded(key),
  ]));
  if (nativeCompatibility) {
    return {
      nativeCompatibility: true,
      nativeGeometry: true,
      nativeActive: true,
      focus: { guarded: true, value: null },
      visibility: null,
      geometry: virtualDesktop(virtualScreen, null),
      pointer: true,
      virtualPointer: false,
      referrer: protections.referrer ? '' : null,
      agent: { mode: protections.userAgent ? 'masked' : 'native' },
      webRtc: protections.webRtc ? rtc.rtcRestricted : 'default',
      geolocation: null,
      idle: null,
      clipboardText: null,
      privatePaste: protections.clipboard,
      permissions: Object.fromEntries(['geolocation', 'media', 'capture', 'idle'].map((key) => [
        key, !protections[key],
      ])),
    };
  }
  return {
    nativeCompatibility: false,
    nativeGeometry: false,
    nativeActive: false,
    focus: { guarded: guarded('focus'), value: focusMode === 'unfocused' ? false : focusMode === 'focused' ? true : null },
    visibility: guarded('visibility') ? mode('visibility') === 'hidden' ? 'hidden' : 'visible' : null,
    geometry: guarded('geometry') ? virtualDesktop(virtualScreen, mode('geometry') === 'custom' ? manual.geometry : null) : null,
    pointer: guarded('pointer'),
    virtualPointer: !manualEnabled || manual.pointer.virtualPointer,
    referrer: guarded('referrer') ? mode('referrer') === 'custom' ? manual.referrer.url : '' : null,
    agent: agentMode === 'custom' && manual.userAgent.agent
      ? { mode: 'custom', value: manual.userAgent.agent }
      : { mode: guarded('userAgent') ? 'masked' : 'native' },
    webRtc: rtc[mode('webRtc')] ?? (protections.webRtc ? rtc.rtcRestricted : 'default'),
    geolocation: mode('geolocation') === 'custom' ? fields('geolocation') : null,
    idle: mode('idle') === 'custom' ? fields('idle') : null,
    clipboardText: mode('clipboard') === 'custom' ? manual.clipboard.clipboardText : null,
    privatePaste: guarded('clipboard'),
    permissions,
  };
}

module.exports = { normalizeManual, sitePolicy };
