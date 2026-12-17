const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { createPaths } = require('./core/paths');
const { load: loadSettings, save: saveSettings } = require('./core/settings');
const { load: loadRegistry } = require('./core/registry');
const { ServiceManager } = require('./core/manager');

const root = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const paths = createPaths(root).ensureData();
const settings = loadSettings(paths.settings);
const registry = loadRegistry(paths);
const services = new Map(registry.services.map(service => [service.id, service]));
const manager = new ServiceManager({ paths, services, variables: settings });
let windowInstance;

function state() {
  return {
    settings,
    services: registry.services.map(service => ({ ...service, state: manager.state(service.id), tail: manager.loggers.get(service.id)?.tail(20) ?? [] })),
    registryErrors: registry.errors
  };
}

function respond(handler) {
  return async (_event, value) => {
    try { return { ok: true, data: await handler(value) }; } catch (error) { return { ok: false, error: error.message }; }
  };
}

function registerIpc() {
  ipcMain.handle('state', respond(() => state()));
  ipcMain.handle('start', respond(({ id }) => manager.start(id)));
  ipcMain.handle('stop', respond(({ id }) => manager.stop(id)));
  ipcMain.handle('restart', respond(({ id }) => manager.restart(id)));
  ipcMain.handle('startAll', respond(async () => { for (const service of registry.services.filter(item => item.type === 'service')) await manager.start(service.id); return state(); }));
  ipcMain.handle('stopAll', respond(async () => { await manager.stopAll(); return state(); }));
  ipcMain.handle('settings:set', respond(value => { const next = saveSettings(paths.settings, value); Object.assign(settings, next); return settings; }));
  ipcMain.handle('open:url', respond(url => { if (!/^https?:\/\//i.test(url)) throw new Error('Only http and https URLs are allowed'); return shell.openExternal(url); }));
}

function createWindow() {
  windowInstance = new BrowserWindow({ width: 1180, height: 760, minWidth: 820, minHeight: 560, webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js') } });
  windowInstance.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

app.whenReady().then(() => { registerIpc(); createWindow(); app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); }); });
app.on('before-quit', async event => { if (manager.children.size) { event.preventDefault(); await manager.stopAll(); app.quit(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
