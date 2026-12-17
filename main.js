const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, dialog } = require('electron');
const { createPaths } = require('./core/paths');
const { load: loadSettings, save: saveSettings } = require('./core/settings');
const { load: loadRegistry } = require('./core/registry');
const { ServiceManager, resolveCommand } = require('./core/manager');
const { installZip, applyPostInstall, downloadArchive } = require('./core/installer');
const { isRecord, validateServiceId, validateUrl, validateLogRequest } = require('./core/electron');

const root = process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged ? path.dirname(process.execPath) : __dirname);
const paths = createPaths(root);
const pageUrl = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
let settings, registry, services, manager, windowInstance, tray, timer;
let quitting = false;
let quitReady = false;
let busy = false;

function state() {
  return { settings, busy, services: registry.services.map(service => ({
    id: service.id, name: service.name || service.id, type: service.type || 'service', kind: service.kind,
    state: manager.state(service.id), installed: fs.existsSync(resolveCommand(service, settings, root).exe)
  })), registryErrors: registry.errors };
}
function send(channel, data) { if (windowInstance && !windowInstance.isDestroyed()) windowInstance.webContents.send(channel, data); }
async function exclusive(action) {
  if (busy || quitting) throw new Error('Đang xử lý thao tác trước. Vui lòng đợi.');
  busy = true; send('status', state());
  try { return await action(); } finally { busy = false; send('status', state()); }
}
async function startAll() {
  const errors = [];
  for (const service of registry.services.filter(item => (item.type || 'service') === 'service')) {
    try { await manager.start(service.id); } catch (error) { errors.push(error.message); }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
function respond(handler) {
  return async (event, value) => {
    try {
      if (event.sender !== windowInstance?.webContents || event.senderFrame?.url !== pageUrl) throw new Error('Untrusted IPC sender');
      return { ok: true, data: await handler(value) };
    } catch (error) { return { ok: false, error: error.message }; }
  };
}
async function install(value) {
  const id = validateServiceId(value?.id, services);
  if (manager.children.size) throw new Error('Dừng các dịch vụ trước khi cài thành phần.');
  const service = services.get(id);
  const destination = path.join(paths.bin, id);
  if (fs.existsSync(destination) && fs.readdirSync(destination).length) throw new Error('Thành phần đã có dữ liệu. Di chuyển bản cũ trước khi cài lại.');
  let archive;
  if (value.url) {
    archive = path.join(paths.downloads, id + '-' + Date.now() + '.zip');
    let last = 0;
    await downloadArchive(value.url, archive, progress => {
      if (Date.now() - last > 200) { last = Date.now(); send('progress', { id, stage: 'download', ...progress }); }
    });
  } else {
    const result = await dialog.showOpenDialog(windowInstance, { properties: ['openFile'], filters: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    if (result.canceled) return null;
    archive = result.filePaths[0];
  }
  send('progress', { id, stage: 'extract' });
  const candidates = Array.isArray(service.exe) ? service.exe : [service.exe];
  const check = candidates.map(file => path.relative(destination, path.resolve(root, file))).filter(file => !file.startsWith('..') && !path.isAbsolute(file));
  if (!check.length) throw new Error('Manifest không có binary bên trong bin/' + id);
  await installZip(archive, destination, { zipRoot: service.zipRoot, check });
  let warning = '';
  try { await applyPostInstall(service, root, settings); } catch (error) { warning = 'Đã cài binary; cấu hình bổ sung chưa xong: ' + error.message; }
  send('progress', { id, stage: 'done' });
  return { warning };
}
function registerIpc() {
  ipcMain.handle('state', respond(() => state()));
  for (const action of ['start', 'stop', 'restart']) ipcMain.handle(action, respond(value => exclusive(() => manager[action](validateServiceId(value?.id, services)))));
  ipcMain.handle('startAll', respond(() => exclusive(startAll)));
  ipcMain.handle('stopAll', respond(() => exclusive(() => manager.stopAll())));
  ipcMain.handle('install', respond(value => exclusive(() => install(value))));
  ipcMain.handle('logs', respond(value => {
    const { id, count } = validateLogRequest(value, services);
    const file = path.join(paths.logs, id + '.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-count) : [];
  }));
  ipcMain.handle('settings:set', respond(value => exclusive(() => {
    if (!isRecord(value)) throw new Error('Settings must be an object');
    if (manager.children.size) throw new Error('Dừng dịch vụ trước khi đổi cài đặt.');
    const next = { ...settings, ...value };
    if (services.get(next.phpRuntime)?.kind !== 'php') throw new Error('Chọn phiên bản PHP đã đăng ký.');
    Object.assign(settings, saveSettings(paths.settings, next));
    return settings;
  })));
  ipcMain.handle('open:url', respond(url => shell.openExternal(validateUrl(url))));
  ipcMain.handle('open:path', respond(key => {
    if (!['root', 'logs', 'www', 'downloads'].includes(key)) throw new Error('Unknown folder');
    return shell.openPath(paths[key]);
  }));
  ipcMain.handle('quit', respond(() => { app.quit(); }));
}
function showWindow() {
  if (!windowInstance || windowInstance.isDestroyed()) return;
  if (windowInstance.isMinimized()) windowInstance.restore();
  windowInstance.show(); windowInstance.focus();
}
function createWindow() {
  windowInstance = new BrowserWindow({ width: 1180, height: 760, minWidth: 640, minHeight: 480, show: false, icon: path.join(__dirname, 'assets', 'icon.ico'), webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') } });
  windowInstance.removeMenu();
  windowInstance.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  windowInstance.webContents.on('will-navigate', event => event.preventDefault());
  windowInstance.on('close', event => {
    if (busy) { event.preventDefault(); send('notice', 'Đợi thao tác hiện tại hoàn tất trước khi đóng cửa sổ.'); }
    else if (!quitting && settings.closeToTray && tray) { event.preventDefault(); windowInstance.hide(); }
  });
  windowInstance.once('ready-to-show', () => { if (!settings.startMinimized || !tray) showWindow(); });
  windowInstance.loadURL(pageUrl);
}
function trayAction(action) { exclusive(action).catch(error => { send('notice', error.message); showWindow(); }); }
function createTray() {
  tray = new Tray(path.join(__dirname, 'assets', 'tray.png'));
  tray.setToolTip('MyStack');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Mở MyStack', click: showWindow }, { type: 'separator' },
    { label: 'Chạy tất cả', click: () => trayAction(startAll) },
    { label: 'Dừng tất cả', click: () => trayAction(() => manager.stopAll()) },
    { type: 'separator' }, { label: 'Thoát', click: () => app.quit() }
  ]));
  tray.on('double-click', showWindow);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    paths.ensureData(); settings = loadSettings(paths.settings); registry = loadRegistry(paths);
    services = new Map(registry.services.map(service => [service.id, service]));
    manager = new ServiceManager({ paths, services, variables: settings });
    registerIpc(); createTray(); createWindow();
    timer = setInterval(() => send('status', state()), 1000);
    app.on('activate', showWindow);
  }).catch(error => { dialog.showErrorBox('MyStack', error.message); quitReady = true; app.quit(); });
  app.on('before-quit', event => {
    if (quitReady) return;
    if (quitting) return;
    event.preventDefault();
    if (busy) { send('notice', 'Đợi thao tác hiện tại hoàn tất trước khi thoát.'); showWindow(); return; }
    quitting = true; clearInterval(timer);
    Promise.resolve(manager?.stopAll()).then(() => { quitReady = true; tray?.destroy(); app.quit(); }).catch(error => { quitting = false; dialog.showErrorBox('Không thể dừng dịch vụ', error.message); showWindow(); });
  });
  app.on('window-all-closed', () => { if (!tray || !settings.closeToTray) app.quit(); });
}
