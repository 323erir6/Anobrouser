const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { normalizeManual } = require('./manual-policy');
const { fullscreenPresets } = require('./virtual-display');

const protections = Object.freeze({
  focus: true,
  visibility: true,
  geometry: true,
  pointer: true,
  referrer: true,
  userAgent: true,
  webRtc: true,
  geolocation: true,
  media: true,
  capture: true,
  idle: true,
  clipboard: true,
});

const themes = ['dark', 'light', 'system', 'graphite', 'midnight', 'ocean', 'lavender', 'paper'];
const languages = ['en', 'uk', 'ru'];

function normalizePreferences(value, current = { theme: 'dark', language: 'en', protections }) {
  const compatibilityVersion = Number.isInteger(value?.compatibilityVersion)
    ? value.compatibilityVersion : current.compatibilityVersion ?? 0;
  return {
    theme: themes.includes(value?.theme) ? value.theme : current.theme,
    language: languages.includes(value?.language) ? value.language : current.language,
    fullscreenResolution: ['auto', ...fullscreenPresets].includes(value?.fullscreenResolution)
      ? value.fullscreenResolution : current.fullscreenResolution ?? 'auto',
    compatibilityVersion: 1,
    nativeCompatibility: compatibilityVersion < 1
      ? true
      : typeof value?.nativeCompatibility === 'boolean'
        ? value.nativeCompatibility : current.nativeCompatibility ?? true,
    manualEnabled: typeof value?.manualEnabled === 'boolean' ? value.manualEnabled : current.manualEnabled ?? false,
    manual: normalizeManual(value?.manual, current.manual),
    protections: Object.fromEntries(Object.entries(current.protections).map(([key, enabled]) => [
      key, typeof value?.protections?.[key] === 'boolean' ? value.protections[key] : enabled,
    ])),
  };
}

function preferencesStore(directory) {
  const file = path.join(directory, 'preferences.json');
  return {
    load() {
      try {
        return normalizePreferences(JSON.parse(readFileSync(file, 'utf8')));
      } catch {
        return normalizePreferences(null);
      }
    },
    save(preferences) {
      mkdirSync(directory, { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(preferences, null, 2), 'utf8');
      renameSync(temporary, file);
    },
  };
}

module.exports = { normalizePreferences, preferencesStore };
