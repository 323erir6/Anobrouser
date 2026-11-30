const { session } = require('electron');
const { randomUUID } = require('node:crypto');

const permissionProtections = new Map([
  ['geolocation', 'geolocation'],
  ['geolocation-approximate', 'geolocation'],
  ['media', 'media'],
  ['display-capture', 'capture'],
  ['idle-detection', 'idle'],
]);

function createSiteSession(getPolicy, onRequest, selectScreen) {
  const profile = session.fromPartition(`anobrouser:${randomUUID()}`, { cache: false });

  function allowed(permission) {
    if (permission === 'fullscreen' || permission === 'clipboard-sanitized-write') return true;
    const protection = permissionProtections.get(permission);
    return protection !== undefined && getPolicy().permissions[protection];
  }

  profile.setPermissionCheckHandler((_contents, permission) => allowed(permission));
  profile.setPermissionRequestHandler((_contents, permission, reply) => reply(allowed(permission)));
  profile.setDisplayMediaRequestHandler((request, reply) => {
    if (!allowed('display-capture') || !request.videoRequested) {
      reply(null);
      return;
    }
    selectScreen(request.securityOrigin).then(
      (source) => reply(source && allowed('display-capture') ? { video: source } : null),
      () => reply(null),
    );
  });
  profile.on('will-download', (event) => event.preventDefault());
  profile.webRequest.onBeforeSendHeaders((details, reply) => {
    const headers = details.requestHeaders;
    const { referrer, wireAgent } = getPolicy();
    if (referrer !== null) {
      for (const name of Object.keys(headers)) {
        if (name.toLowerCase() === 'referer') delete headers[name];
      }
      if (referrer) headers.Referer = referrer;
    }
    if (wireAgent) {
      for (const name of Object.keys(headers)) {
        if (name.toLowerCase() === 'user-agent') delete headers[name];
      }
      headers['User-Agent'] = wireAgent;
    }
    reply({ requestHeaders: headers });
  });
  profile.webRequest.onSendHeaders((details) => {
    if (!/^(https?|wss?):/i.test(details.url)) return;
    onRequest({
      method: details.method,
      url: details.url,
      type: details.resourceType,
      headers: Object.entries(details.requestHeaders).sort(([a], [b]) => a.localeCompare(b)),
    });
  });
  return profile;
}

module.exports = { createSiteSession };
