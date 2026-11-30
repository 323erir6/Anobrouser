const maxVirtualMonitors = 8;
const additionalResolutions = Object.fromEntries(Array.from({ length: maxVirtualMonitors - 1 }, (_, index) => index + 2)
  .flatMap((monitor) => [
    [`width${monitor}`, { value: 1920, min: 240, max: 7680, step: 1, monitor, label: 'width' }],
    [`height${monitor}`, { value: 1080, min: 180, max: 4320, step: 1, monitor, label: 'height' }],
  ]));

const manualOptions = {
  focus: { modes: ['auto', 'native', 'focused', 'unfocused'] },
  visibility: { modes: ['auto', 'native', 'visible', 'hidden'] },
  geometry: {
    modes: ['auto', 'native', 'custom'],
    fields: {
      monitorCount: { value: 1, min: 1, max: maxVirtualMonitors, step: 1 },
      activeMonitor: { value: 1, min: 1, max: maxVirtualMonitors, step: 1 },
      width: { value: 1280, min: 240, max: 7680, step: 1, monitor: 1 },
      height: { value: 720, min: 180, max: 4320, step: 1, monitor: 1 },
      ...additionalResolutions,
      dpr: { value: 1, min: 0.25, max: 4, step: 'any' },
      x: { value: 0, min: -32768, max: 32768, step: 1 },
      y: { value: 0, min: -32768, max: 32768, step: 1 },
      windowMode: { value: 'fit', choices: ['fit', 'follow', 'sized'] },
      windowWidth: { value: 1024, min: 240, max: 7680, step: 1, sized: true },
      windowHeight: { value: 640, min: 180, max: 4320, step: 1, sized: true },
      windowX: { value: 0, min: 0, max: 7680, step: 1, windowed: true },
      windowY: { value: 0, min: 0, max: 4320, step: 1, windowed: true },
    },
  },
  pointer: { modes: ['auto', 'allow', 'block'], fields: { virtualPointer: { value: true, always: true } } },
  referrer: { modes: ['auto', 'native', 'block', 'custom'], fields: { url: { value: '', maxLength: 2048 } } },
  userAgent: { modes: ['auto', 'native', 'masked', 'custom'], fields: { agent: { value: '', maxLength: 1024 } } },
  webRtc: { modes: ['auto', 'rtcDefault', 'rtcPublic', 'rtcInterfaces', 'rtcRestricted'] },
  geolocation: {
    modes: ['auto', 'allow', 'block', 'custom'],
    fields: {
      latitude: { value: 0, min: -90, max: 90, step: 'any' },
      longitude: { value: 0, min: -180, max: 180, step: 'any' },
      accuracy: { value: 25, min: 0, max: 1000000, step: 'any' },
    },
  },
  media: { modes: ['auto', 'allow', 'block'] },
  capture: { modes: ['auto', 'allow', 'block'] },
  idle: {
    modes: ['auto', 'allow', 'block', 'custom'],
    fields: { isUserActive: { value: true }, isScreenUnlocked: { value: true } },
  },
  clipboard: { modes: ['auto', 'allow', 'block', 'custom'], fields: { clipboardText: { value: '', maxLength: 8192 } } },
};

function manualReferrer(input) {
  const value = input.trim();
  if (!value) return '';
  if (!/^[\x20-\x7e]+$/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    return url.href.length <= manualOptions.referrer.fields.url.maxLength ? url.href : null;
  } catch {
    return null;
  }
}

if (typeof module !== 'undefined') module.exports = { manualOptions, manualReferrer };
