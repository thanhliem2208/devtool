const { contextBridge, ipcRenderer } = require('electron');
const invoke = (channel, value) => ipcRenderer.invoke(channel, value);
const subscribe = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('api', {
  state: () => invoke('state'),
  health: () => invoke('health'),
  reloadRegistry: () => invoke('registry:reload'),
  exportProfile: () => invoke('profile:export'),
  previewProfile: () => invoke('profile:preview'),
  applyProfile: approved => invoke('profile:apply', { approved }),
  start: id => invoke('start', { id }),
  stop: id => invoke('stop', { id }),
  restart: id => invoke('restart', { id }),
  startAll: () => invoke('startAll'),
  stopAll: () => invoke('stopAll'),
  logs: (id, count) => invoke('logs', { id, count }),
  clearLogs: id => invoke('logs:clear', { id }),
  install: (id, url) => invoke('install', { id, url }),
  setSettings: value => invoke('settings:set', value),
  sites: () => invoke('sites:list'),
  pickZip: () => invoke('dialog:pickZip'),
  pickFolder: () => invoke('dialog:pickFolder'),
  pickSql: () => invoke('dialog:pickSql'),
  scaffoldInfo: () => invoke('scaffold:info'),
  scaffoldEnvTemplate: sourcePath => invoke('scaffold:envTemplate', sourcePath),
  scaffoldCreate: value => invoke('scaffold:create', value),
  createSite: value => invoke('sites:create', value),
  setSite: value => invoke('sites:set', value),
  removeSite: name => invoke('sites:remove', name),
  trustCA: () => invoke('ssl:trust'),
  syncHosts: () => invoke('hosts:sync'),
  openUrl: url => invoke('open:url', url),
  openPath: key => invoke('open:path', key),
  openConfig: key => invoke('open:config', key),
  openSite: name => invoke('open:site', name),
  openTerminal: name => invoke('terminal:open', name),
  databases: () => invoke('database:list'),
  createDatabase: name => invoke('database:create', { name }),
  dropDatabase: (name, confirmation) => invoke('database:drop', { name, confirmation }),
  backupDatabase: name => invoke('database:backup', { name }),
  restoreDatabase: name => invoke('database:restore', { name }),
  quit: () => invoke('quit'),
  onStatus: callback => subscribe('status', callback),
  onProgress: callback => subscribe('progress', callback),
  onDatabaseProgress: callback => subscribe('database-progress', callback),
  onNotice: callback => subscribe('notice', callback)
});
