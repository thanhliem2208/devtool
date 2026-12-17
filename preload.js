const { contextBridge, ipcRenderer } = require('electron');
const invoke = (channel, value) => ipcRenderer.invoke(channel, value);
const subscribe = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('api', {
  state: () => invoke('state'),
  start: id => invoke('start', { id }),
  stop: id => invoke('stop', { id }),
  restart: id => invoke('restart', { id }),
  startAll: () => invoke('startAll'),
  stopAll: () => invoke('stopAll'),
  logs: (id, count) => invoke('logs', { id, count }),
  install: (id, url) => invoke('install', { id, url }),
  setSettings: value => invoke('settings:set', value),
  sites: () => invoke('sites:list'),
  setSite: value => invoke('sites:set', value),
  syncHosts: () => invoke('hosts:sync'),
  openUrl: url => invoke('open:url', url),
  openPath: key => invoke('open:path', key),
  openSite: name => invoke('open:site', name),
  quit: () => invoke('quit'),
  onStatus: callback => subscribe('status', callback),
  onProgress: callback => subscribe('progress', callback),
  onNotice: callback => subscribe('notice', callback)
});
