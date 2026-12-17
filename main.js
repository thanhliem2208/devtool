const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, dialog } = require('electron');
const { createPaths } = require('./core/paths');
const { load: loadSettings, save: saveSettings, validate: validateSettings } = require('./core/settings');
const { load: loadRegistry } = require('./core/registry');
const { ServiceManager, resolveCommand } = require('./core/manager');
const { installZip, installPhar, applyPostInstall, downloadArchive } = require('./core/installer');
const { isRecord, validateServiceId, validateUrl, validateLogRequest } = require('./core/electron');
const sites = require('./core/sites');
const vhosts = require('./core/vhosts');
const { syncHosts } = require('./core/hosts');
const { openTerminal } = require('./core/terminal');
const { createDatabaseApi, backupFilename, connectionOptions } = require('./core/database');
const { prepareCertificates, existingCertificates, trustCA } = require('./core/ssl');

const root = process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged ? path.dirname(process.execPath) : __dirname);
const paths = createPaths(root);
const hostsPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
const pageUrl = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
let settings, registry, services, manager, windowInstance, tray, timer;
let quitting = false;
let quitReady = false;
let busy = false;

function state() {
  let siteData = [], hosts = [], siteError = '', hostsError = '', apacheNeedsRestart = false;
  try {
    siteData = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    const certificates = existingCertificates(paths, siteData);
    const renderableSites = siteData.map(site => site.https && !certificates.has(site.name) ? { ...site, https: false } : site);
    const desired = vhosts.renderVhosts([{ name: 'localhost', host: 'localhost', docroot: paths.www, php: settings.phpRuntime }, ...renderableSites], settings, paths.bin, certificates) + '\n';
    apacheNeedsRestart = manager.state('apache') === 'running' && manager.apacheConfig !== desired;
  } catch (error) { siteError = error.message; }
  try { hosts = vhosts.hostsStatus(fs.readFileSync(hostsPath, 'utf8'), siteData); }
  catch (error) { hostsError = 'Không đọc được file hosts: ' + error.message; }
  return { settings, busy, sites: siteData, hosts, siteError, hostsError, apacheNeedsRestart, services: registry.services.map(service => ({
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
    if (['mysql', 'mariadb'].includes(service.id) && service.id !== settings.databaseServer) continue;
    try { await manager.start(service.id); } catch (error) { errors.push(error.message); }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
function regenerateVhosts() {
  return vhosts.writeVhosts(paths, settings, services).sites;
}
function databaseApi() {
  const server = settings.databaseServer;
  if (manager.state(server) !== 'running') throw new Error(`Hãy khởi động ${server === 'mysql' ? 'MySQL' : 'MariaDB'} trước.`);
  return createDatabaseApi(connectionOptions(paths, settings));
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
  const destination = path.resolve(root, service.installDir || path.join('bin', id));
  if (fs.existsSync(destination) && (fs.statSync(destination).isFile() || fs.readdirSync(destination).length)) throw new Error('Thành phần đã có dữ liệu. Di chuyển bản cũ trước khi cài lại.');
  if (service.format === 'phar') {
    const source = value.url || service.downloadUrl;
    if (!source) throw new Error('Thành phần này cần đường dẫn tải HTTPS.');
    await installPhar(source, destination, progress => send('progress', { id, stage: 'download', ...progress }));
    send('progress', { id, stage: 'done' });
    return { warning: '' };
  }
  if (service.format === 'file') {
    const sourceUrl = value.url || service.downloadUrl;
    if (!sourceUrl) throw new Error('Thành phần này cần đường dẫn tải HTTPS.');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || new URL(response.url).protocol !== 'https:') throw new Error('Tải thành phần thất bại.');
    fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
    send('progress', { id, stage: 'done' });
    return { warning: '' };
  }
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
  const candidates = service.check ? [service.check] : Array.isArray(service.exe) ? service.exe : [service.exe];
  const check = candidates.map(file => {
    const relative = path.relative(destination, path.resolve(root, file));
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : path.basename(file);
  }).filter(Boolean);
  if (!check.length) throw new Error('Manifest không có binary bên trong bin/' + id);
  await installZip(archive, destination, { zipRoot: service.zipRoot, check });
  let warning = '';
  try { await applyPostInstall(service, root, settings); } catch (error) { warning = 'Đã cài binary; cấu hình bổ sung chưa xong: ' + error.message; }
  send('progress', { id, stage: 'done' });
  return { warning };
}
function registerIpc() {
  ipcMain.handle('state', respond(() => state()));
  for (const action of ['start', 'stop', 'restart']) ipcMain.handle(action, respond(value => exclusive(() => {
    const id = validateServiceId(value?.id, services);
    if (action !== 'stop' && ['mysql', 'mariadb'].includes(id) && id !== settings.databaseServer) throw new Error('Chọn kiểu máy chủ này trong Cài đặt trước khi chạy.');
    return manager[action](id);
  })));
  ipcMain.handle('startAll', respond(() => exclusive(startAll)));
  ipcMain.handle('stopAll', respond(() => exclusive(() => manager.stopAll())));
  ipcMain.handle('install', respond(value => exclusive(() => install(value))));
  ipcMain.handle('logs', respond(value => {
    const { id, count } = validateLogRequest(value, services);
    const file = path.join(paths.logs, id + '.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-count) : [];
  }));
  ipcMain.handle('settings:set', respond(value => exclusive(async () => {
    if (!isRecord(value)) throw new Error('Settings must be an object');
    if (manager.children.size) throw new Error('Dừng dịch vụ trước khi đổi cài đặt.');
    const next = { ...settings, ...value };
    if (services.get(next.phpRuntime)?.kind !== 'php') throw new Error('Chọn phiên bản PHP đã đăng ký.');
    const databaseService = services.get(next.databaseServer);
    if (databaseService?.kind !== 'mysql-compatible' || (next.databaseServer !== settings.databaseServer && !fs.existsSync(resolveCommand(databaseService, next, root).exe))) throw new Error('Cài kiểu máy chủ đã chọn trước khi lưu.');
    validateSettings(next);
    await prepareCertificates(paths, sites.applyHttps(sites.load(paths.sites, paths.www, next.tld, next.phpRuntime), next));
    vhosts.writeVhosts(paths, next, services);
    Object.assign(settings, saveSettings(paths.settings, next));
    return settings;
  })));
  ipcMain.handle('sites:list', respond(() => state().sites));
  ipcMain.handle('sites:set', respond(value => exclusive(async () => {
    const php = value?.php || settings.phpRuntime;
    const runtime = services.get(php);
    if (runtime?.kind !== 'php' || !fs.existsSync(resolveCommand(runtime, settings, root).exe)) throw new Error('Cài PHP được chọn trong Dịch vụ trước khi lưu site.');
    const previous = fs.existsSync(paths.sites) ? fs.readFileSync(paths.sites) : null;
    const result = sites.set(paths.sites, paths.www, settings, services, value);
    try {
      await prepareCertificates(paths, sites.applyHttps(result, settings));
      regenerateVhosts(); return result;
    } catch (error) {
      if (previous === null) fs.rmSync(paths.sites, { force: true }); else fs.writeFileSync(paths.sites, previous);
      throw error;
    }
  })));
  ipcMain.handle('ssl:trust', respond(() => exclusive(() => trustCA(paths))));
  ipcMain.handle('hosts:sync', respond(() => exclusive(async () => {
    await prepareCertificates(paths, sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings));
    const siteData = regenerateVhosts();
    const current = fs.readFileSync(hostsPath, 'utf8');
    vhosts.updateHosts(current, siteData);
    await syncHosts(hostsPath, vhosts.hostsBlock(siteData));
    const status = vhosts.hostsStatus(fs.readFileSync(hostsPath, 'utf8'), siteData);
    if (status.some(item => item.status !== 'ready')) throw new Error('Đã cập nhật block MyStack nhưng có domain trùng ngoài block. Hãy sửa các dòng hosts xung đột.');
    return status;
  })));
  ipcMain.handle('open:url', respond(url => shell.openExternal(validateUrl(url))));
  ipcMain.handle('open:path', respond(key => {
    if (!['root', 'logs', 'www', 'downloads', 'backups'].includes(key)) throw new Error('Unknown folder');
    return shell.openPath(paths[key]);
  }));
  ipcMain.handle('open:site', respond(name => {
    if (typeof name !== 'string' || !sites.validName(name)) throw new Error('Tên site không hợp lệ.');
    const site = sites.scanSites(paths.www, settings.tld).find(item => item.name === name);
    if (!site) throw new Error('Không tìm thấy site.');
    const error = shell.openPath(site.directory);
    return error.then(message => { if (message) throw new Error(message); });
  }));
  ipcMain.handle('terminal:open', respond(name => {
    if (manager.children.size) throw new Error('Dừng các dịch vụ trước khi mở terminal.');
    return openTerminal(paths, settings, services, name);
  }));
  ipcMain.handle('database:list', respond(() => databaseApi().list()));
  ipcMain.handle('database:create', respond(value => exclusive(async () => (await databaseApi().create(value?.name)).trim())));
  ipcMain.handle('database:drop', respond(value => exclusive(async () => (await databaseApi().drop(value?.name, value?.confirmation)).trim())));
  ipcMain.handle('database:backup', respond(value => exclusive(async () => {
    const file = path.join(paths.backups, backupFilename(value?.name));
    const result = await databaseApi().backup(value?.name, file, progress => send('database-progress', { operation: 'backup', ...progress }));
    return { file: path.relative(root, result) };
  })));
  ipcMain.handle('database:restore', respond(value => exclusive(async () => {
    const result = await dialog.showOpenDialog(windowInstance, { properties: ['openFile'], filters: [{ name: 'SQL dump', extensions: ['sql'] }] });
    if (result.canceled) return null;
    await databaseApi().restore(value?.name, result.filePaths[0], progress => send('database-progress', { operation: 'restore', ...progress }));
    return { name: value?.name };
  })));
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
