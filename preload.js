const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel) {
  return (callback) => ipcRenderer.on(`anobrouser:${channel}`, (_event, value) => callback(value));
}

contextBridge.exposeInMainWorld('anobrouser', {
  command: (name, value) => ipcRenderer.send('anobrouser:command', name, value),
  onState: subscribe('state'),
  onFocusAddress: subscribe('focus-address'),
  onPreferences: subscribe('preferences'),
  onRequests: subscribe('requests'),
  onValues: subscribe('values'),
});
