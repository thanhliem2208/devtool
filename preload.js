const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, value) => ipcRenderer.invoke(channel, value);
contextBridge.exposeInMainWorld('api', {
  state: () => invoke('state'),
  start: id => invoke('start', { id }),
  stop: id => invoke('stop', { id }),
  restart: id => invoke('restart', { id }),
  startAll: () => invoke('startAll'),
  stopAll: () => invoke('stopAll'),
  setSettings: value => invoke('settings:set', value),
  openUrl: url => invoke('open:url', url)
});
