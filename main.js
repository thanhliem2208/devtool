const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, dialog } = require('electron');
const { createPaths } = require('./core/paths');
const { load: loadSettings, save: saveSettings, validate: validateSettings } = require('./core/settings');
const { load: loadRegistry } = require('./core/registry');
const { ServiceManager, resolveCommand } = require('./core/manager');
const { render } = require('./core/template');
const { installZip, installPhar, applyPostInstall, downloadArchive } = require('./core/installer');
const { isRecord, validateServiceId, validateUrl, validateLogRequest } = require('./core/electron');
const sites = require('./core/sites');
const scaffold = require('./core/scaffold');
const vhosts = require('./core/vhosts');
const { syncHosts } = require('./core/hosts');
const { openTerminal } = require('./core/terminal');
const { createDatabaseApi, backupFilename, connectionOptions } = require('./core/database');
const { prepareCertificates, existingCertificates, trustCA } = require('./core/ssl');
const { exportProfile, importProfile, previewProfile, applyProfile: saveProfile } = require('./core/profile');
const { runHealth } = require('./core/health');
const { cleanupOrphans, rememberProcesses } = require('./core/ports');

const root = process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged ? path.dirname(process.execPath) : __dirname);
const paths = createPaths(root, __dirname);
const hostsPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
const pageUrl = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
let settings, registry, services, manager, windowInstance, tray, timer;
let quitting = false;
let quitReady = false;
let busy = false;
let health = null;
let pendingProfile = null;
let startupNotice = '';
let tracking = null;

function state() {
  let siteData = [], hosts = [], siteError = '', hostsError = '', apacheNeedsRestart = false;
  try {
    siteData = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    const certificates = existingCertificates(paths, siteData);
    const renderableSites = siteData.filter(site => site.enabled !== false).map(site => site.https && !certificates.has(site.name) ? { ...site, https: false } : site);
    const defaultRuntime = services.get(settings.phpRuntime);
    const defaultPhpDir = defaultRuntime?.installDir ? vhosts.configPath(path.resolve(root, defaultRuntime.installDir)) : `${vhosts.configPath(paths.bin)}/php/${settings.phpRuntime}`;
    const mappedSites = renderableSites.map(site => {
      const rt = services.get(site.php);
      const phpDir = rt?.installDir ? vhosts.configPath(path.resolve(root, rt.installDir)) : `${vhosts.configPath(paths.bin)}/php/${site.php}`;
      return { ...site, phpDir };
    });
    const desired = vhosts.renderVhosts([{ name: 'localhost', host: 'localhost', docroot: paths.www, php: settings.phpRuntime, phpDir: defaultPhpDir }, ...mappedSites], settings, paths.bin, certificates) + '\n';
    apacheNeedsRestart = manager.state('apache') === 'running' && manager.apacheConfig !== desired;
  } catch (error) { siteError = error.message; }
  try { hosts = vhosts.hostsStatus(fs.readFileSync(hostsPath, 'utf8'), siteData); }
  catch (error) { hostsError = 'Không đọc được file hosts: ' + error.message; }
  return { settings, busy, health, startupNotice, sites: siteData, hosts, siteError, hostsError, apacheNeedsRestart, mysqlVersions: discoverMysqlVersions(), services: registry.services.map(service => ({
    id: service.id, name: service.name || service.id, type: service.type || 'service', kind: service.kind, format: service.format || '', downloadUrl: service.downloadUrl || '',
    state: manager.state(service.id), installed: isInstalled(service)
  })), registryErrors: registry.errors };
}
function send(channel, data) { if (windowInstance && !windowInstance.isDestroyed()) windowInstance.webContents.send(channel, data); }
async function exclusive(action) {
  if (busy || quitting) throw new Error('Đang xử lý thao tác trước. Vui lòng đợi.');
  busy = true; send('status', state());
  try { return await action(); } finally { await trackProcesses(); busy = false; send('status', state()); }
}
function isInstalled(service) { return Boolean(service.system || service.command || fs.existsSync(resolveCommand(service, settings, root).exe)); }
async function trackProcesses() {
  if (!manager || process.platform !== 'win32') return;
  if (tracking) return tracking;
  tracking = rememberProcesses(paths.processes, paths.bin, manager.children).catch(error => { startupNotice = 'Không ghi được danh sách tiến trình để phục hồi khi crash: ' + error.message; }).finally(() => { tracking = null; });
  return tracking;
}
async function refreshHealth() { health = await runHealth({ paths, settings, services: registry.services, manager, hostsPath }); send('status', state()); return health; }
function discoverMysqlVersions() {
  const mysqlRoot = path.join(paths.bin, 'mysql');
  if (!fs.existsSync(mysqlRoot)) return ['mysql84'];
  const found = fs.readdirSync(mysqlRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.includes('..') && /^[a-zA-Z0-9._-]+$/.test(entry.name))
    .filter(entry => fs.existsSync(path.join(mysqlRoot, entry.name, 'bin', 'mysqld.exe')) || fs.existsSync(path.join(mysqlRoot, entry.name, 'mysqld.exe')))
    .map(entry => entry.name);
  return found.length ? found : ['mysql84'];
}
function migrateLegacyDir(baseDir, targetName, markerRel) {
  fs.mkdirSync(baseDir, { recursive: true });
  const targetDir = path.join(baseDir, targetName);
  if (fs.existsSync(targetDir)) return;
  if (!fs.existsSync(path.join(baseDir, markerRel))) return;
  const entries = fs.readdirSync(baseDir);
  if (!entries.length) return;
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of entries) {
    if (entry === targetName) continue;
    try { fs.renameSync(path.join(baseDir, entry), path.join(targetDir, entry)); } catch {}
  }
}
function migrateAllLegacyDirs() {
  const phpBase = path.join(paths.bin, 'php');
  fs.mkdirSync(phpBase, { recursive: true });
  for (const id of ['php82', 'php83', 'php84']) {
    const legacy = path.join(paths.bin, id);
    const modern = path.join(phpBase, id);
    if (fs.existsSync(legacy) && !fs.existsSync(modern)) {
      try { fs.renameSync(legacy, modern); } catch {}
    }
  }
  const brokenMysql = path.join(paths.bin, 'mysql', '{{mysqlVersion}}');
  const mysql84 = path.join(paths.bin, 'mysql', 'mysql84');
  if (fs.existsSync(brokenMysql)) {
    if (!fs.existsSync(mysql84)) {
      try { fs.renameSync(brokenMysql, mysql84); } catch {}
    } else {
      try { fs.rmSync(brokenMysql, { recursive: true, force: true }); } catch {}
    }
  }
  migrateLegacyDir(path.join(paths.bin, 'apache'), 'apache24', path.join('bin', 'httpd.exe'));
  migrateLegacyDir(path.join(paths.bin, 'mariadb'), 'mariadb11', path.join('bin', 'mariadbd.exe'));
  migrateLegacyDir(path.join(paths.bin, 'mysql'), 'mysql84', path.join('bin', 'mysqld.exe'));
  migrateLegacyDir(path.join(paths.bin, 'nodejs'), 'node22', 'node.exe');
}
async function ensureApacheDeps() {
  const fcgidPath = path.join(root, 'bin', 'mod_fcgid', 'mod_fcgid.so');
  if (!fs.existsSync(fcgidPath)) {
    const mod = services.get('mod_fcgid');
    if (!mod?.downloadUrl) throw new Error('Thiếu mod_fcgid (bin/mod_fcgid/mod_fcgid.so). Hãy cài mod_fcgid trước khi chạy Apache.');
    const archive = path.join(paths.downloads, 'mod_fcgid-' + Date.now() + '.zip');
    await downloadArchive(mod.downloadUrl, archive);
    await installZip(archive, path.resolve(root, mod.installDir || 'bin/mod_fcgid'), { zipRoot: mod.zipRoot, check: ['mod_fcgid.so'] });
  }
  const phpBase = path.join(paths.bin, 'php');
  fs.mkdirSync(phpBase, { recursive: true });
  migrateLegacyDir(path.join(paths.bin, 'apache'), 'apache24', path.join('bin', 'httpd.exe'));
  migrateLegacyDir(path.join(paths.bin, 'mariadb'), 'mariadb11', path.join('bin', 'mariadbd.exe'));
  migrateLegacyDir(path.join(paths.bin, 'mysql'), 'mysql84', path.join('bin', 'mysqld.exe'));
  migrateLegacyDir(path.join(paths.bin, 'nodejs'), 'node22', 'node.exe');
  for (const runtime of registry.services.filter(item => item.kind === 'php')) {
    const legacy = path.join(paths.bin, runtime.id);
    const modern = path.join(phpBase, runtime.id);
    if (fs.existsSync(legacy) && !fs.existsSync(modern)) {
      try { fs.renameSync(legacy, modern); } catch {}
    }
  }
  const activePhp = services.get(settings.phpRuntime);
  const phpExe = activePhp?.installDir ? path.join(root, activePhp.installDir, 'php-cgi.exe') : path.join(phpBase, settings.phpRuntime, 'php-cgi.exe');
  if (!fs.existsSync(phpExe)) throw new Error('Chưa cài ' + settings.phpRuntime + '. Hãy chọn ' + settings.phpRuntime + ' ở mục Cài thêm thành phần bên dưới rồi bấm Tải và cài.');
  const sessionsDir = path.join(paths.runtime, 'php-sessions');
  const tmpDir = path.join(paths.runtime, 'php-tmp');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const requiredExts = ['curl', 'fileinfo', 'gd', 'intl', 'mbstring', 'mysqli', 'openssl', 'pdo_mysql', 'zip'];
  for (const runtime of registry.services.filter(item => item.kind === 'php')) {
    const phpDir = runtime.installDir ? path.join(root, runtime.installDir) : path.join(phpBase, runtime.id);
    const phpIni = path.join(phpDir, 'php.ini');
    if (!fs.existsSync(phpIni)) continue;
    let iniText = fs.readFileSync(phpIni, 'utf8');
    const additions = [];
    if (!/^\s*session\.save_path\s*=/m.test(iniText)) additions.push(`session.save_path="${sessionsDir.replaceAll('\\', '/')}"`);
    if (!/^\s*upload_tmp_dir\s*=/m.test(iniText)) additions.push(`upload_tmp_dir="${tmpDir.replaceAll('\\', '/')}"`);
    if (!/^\s*extension_dir\s*=/m.test(iniText)) additions.push('extension_dir="ext"');
    for (const ext of requiredExts) {
      if (!new RegExp(`^\\s*extension\\s*=\\s*${ext}\\b`, 'm').test(iniText)) additions.push(`extension=${ext}`);
    }
    if (additions.length) fs.appendFileSync(phpIni, '\n' + additions.join('\n') + '\n');
  }
}
async function startService(id) {
  const result = await refreshHealth();
  const vc = result.results.find(item => item.id === 'visualCpp');
  if (!vc.ok) throw new Error(vc.detail + ' Mở Cài đặt → Kiểm tra sức khỏe để tải.');
  if (id === 'apache') await ensureApacheDeps();
  return manager.start(id);
}
async function startAll() {
  const errors = [];
  for (const service of registry.services.filter(item => (item.type || 'service') === 'service')) {
    if (['mysql', 'mariadb'].includes(service.id) && service.id !== settings.databaseServer) continue;
    if (!isInstalled(service)) continue;
    try { await startService(service.id); } catch (error) { errors.push(error.message); }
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
function serviceProfile() {
  return registry.services.map(({ source, ...service }) => source && path.dirname(source) === paths.servicesCustom ? service : service.id);
}
async function openProfile() {
  const result = await dialog.showOpenDialog(windowInstance, { properties: ['openFile'], filters: [{ name: 'MyStack profile', extensions: ['json'] }] });
  if (result.canceled) return null;
  pendingProfile = importProfile(result.filePaths[0]);
  const preview = previewProfile(pendingProfile, new Set(registry.services.filter(isInstalled).map(service => service.id)));
  const custom = new Set(preview.services.filter(service => service.requiresApproval).map(service => service.id));
  preview.needsInstall = [...new Set([...preview.needsInstall, ...[pendingProfile.settings.phpRuntime, ...Object.values(pendingProfile.sites || {}).map(site => site.php)].filter(id => id && !registry.services.some(service => service.id === id && isInstalled(service)))])];
  preview.missingManifests = preview.needsInstall.filter(id => !services.has(id) && !custom.has(id));
  return preview;
}
async function applyProfile(value) {
  if (manager.children.size) throw new Error('Dừng dịch vụ trước khi nhập profile.');
  if (!pendingProfile || !Array.isArray(value?.approved) || value.approved.some(id => typeof id !== 'string')) throw new Error('Chọn và xem trước profile trước khi nhập.');
  Object.assign(settings, saveProfile(paths, settings, pendingProfile, value.approved));
  syncLoginItem(settings.launchAtLogin);
  pendingProfile = null;
  reloadRegistry();
  await refreshHealth();
  return state();
}
function reloadRegistry() {
  if (manager.children.size) throw new Error('Dừng dịch vụ trước khi nạp lại manifest.');
  registry = loadRegistry(paths); services = new Map(registry.services.map(service => [service.id, service]));
  manager.services = services; manager.states.clear();
  for (const service of registry.services) manager.states.set(service.id, 'stopped');
  return state();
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
  const destination = path.resolve(root, render(service.installDir || path.join('bin', id), settings));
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
    const relative = path.relative(destination, path.resolve(root, render(file, settings)));
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : path.basename(file);
  }).filter(Boolean);
  if (!check.length) throw new Error('Manifest không có binary bên trong bin/' + id);
  await installZip(archive, destination, { zipRoot: service.zipRoot, check });
  let warning = '';
  try { await applyPostInstall(service, root, settings, service.source && path.dirname(service.source) === paths.services ? __dirname : root); } catch (error) { warning = 'Đã cài binary; cấu hình bổ sung chưa xong: ' + error.message; }
  send('progress', { id, stage: 'done' });
  return { warning };
}
function registerIpc() {
  ipcMain.handle('state', respond(() => state()));
  ipcMain.handle('health', respond(() => exclusive(refreshHealth)));
  ipcMain.handle('registry:reload', respond(() => exclusive(async () => { reloadRegistry(); await refreshHealth(); return state(); })));
  ipcMain.handle('profile:export', respond(async () => {
    const result = await dialog.showSaveDialog(windowInstance, { defaultPath: path.join(paths.root, 'mystack-profile.json'), filters: [{ name: 'MyStack profile', extensions: ['json'] }] });
    if (result.canceled) return null;
    exportProfile(result.filePath, { settings, sites: fs.existsSync(paths.sites) ? JSON.parse(fs.readFileSync(paths.sites, 'utf8')) : {}, services: serviceProfile() });
    return result.filePath;
  }));
  ipcMain.handle('profile:preview', respond(() => openProfile()));
  ipcMain.handle('profile:apply', respond(value => exclusive(() => applyProfile(value))));
  for (const action of ['start', 'stop', 'restart']) ipcMain.handle(action, respond(value => exclusive(() => {
    const id = validateServiceId(value?.id, services);
    if (action !== 'stop' && ['mysql', 'mariadb'].includes(id) && id !== settings.databaseServer) throw new Error('Chọn kiểu máy chủ này trong Cài đặt trước khi chạy.');
    if (action === 'stop') return manager.stop(id);
    return (async () => { if (action === 'restart') await manager.stop(id); return startService(id); })();
  })));
  ipcMain.handle('startAll', respond(() => exclusive(startAll)));
  ipcMain.handle('stopAll', respond(() => exclusive(() => manager.stopAll())));
  ipcMain.handle('install', respond(value => exclusive(() => install(value))));
  ipcMain.handle('logs', respond(value => {
    const { id, count } = validateLogRequest(value, services);
    const file = path.join(paths.logs, id + '.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-count) : [];
  }));
  ipcMain.handle('logs:clear', respond(value => {
    const id = validateServiceId(value?.id, services);
    const file = path.join(paths.logs, id + '.log');
    if (fs.existsSync(file)) fs.writeFileSync(file, '');
    return true;
  }));
  ipcMain.handle('settings:set', respond(value => exclusive(async () => {
    if (!isRecord(value)) throw new Error('Settings must be an object');
    if (manager.children.size) throw new Error('Dừng dịch vụ trước khi đổi cài đặt.');
    const next = { ...settings, ...value };
    if (services.get(next.phpRuntime)?.kind !== 'php') throw new Error('Chọn phiên bản PHP đã đăng ký.');
    const databaseService = services.get(next.databaseServer);
    if (databaseService?.kind !== 'mysql-compatible' || (next.databaseServer !== settings.databaseServer && !fs.existsSync(resolveCommand(databaseService, next, root).exe))) throw new Error('Cài kiểu máy chủ đã chọn trước khi lưu.');
    validateSettings(next);
    if (next.autostart.some(id => (services.get(id)?.type || 'service') !== 'service' || !services.has(id))) throw new Error('Autostart chỉ nhận id dịch vụ đã đăng ký.');
    await prepareCertificates(paths, sites.applyHttps(sites.load(paths.sites, paths.www, next.tld, next.phpRuntime), next));
    vhosts.writeVhosts(paths, next, services);
    Object.assign(settings, saveSettings(paths.settings, next));
    syncLoginItem(settings.launchAtLogin);
    return settings;
  })));
  ipcMain.handle('sites:list', respond(() => state().sites));
  ipcMain.handle('dialog:pickZip', respond(async () => {
    const result = await dialog.showOpenDialog(windowInstance, { properties: ['openFile'], filters: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    return result.canceled ? null : result.filePaths[0];
  }));
  ipcMain.handle('dialog:pickFolder', respond(async () => {
    const result = await dialog.showOpenDialog(windowInstance, { defaultPath: paths.www, properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const picked = result.filePaths[0];
    return {
      path: picked,
      relative: sites.formatStoredPath(paths.www, picked),
      suggestedName: sites.normalizeSiteName(path.basename(picked))
    };
  }));
  ipcMain.handle('sites:create', respond(value => exclusive(async () => {
    let name;
    if (value?.existingPath) {
      name = typeof value.name === 'string' ? value.name.trim().toLowerCase() : '';
      if (!sites.validName(name)) throw new Error('Tên site chỉ gồm chữ thường, số và dấu gạch ngang.');
      sites.set(paths.sites, paths.www, settings, services, { name, path: String(value.existingPath) });
    } else if (value?.zipPath) {
      name = typeof value.name === 'string' ? value.name.trim().toLowerCase() : '';
      if (!sites.validName(name)) throw new Error('Tên site chỉ gồm chữ thường, số và dấu gạch ngang.');
      if (typeof value.zipPath !== 'string' || !fs.existsSync(value.zipPath)) throw new Error('Không tìm thấy tệp ZIP đã chọn.');
      const parentDir = value.parentPath ? sites.resolveSiteDirectory(paths.www, value.parentPath) : paths.www;
      const destination = path.join(parentDir, name);
      if (fs.existsSync(destination)) throw new Error('Thư mục site đã tồn tại.');
      await installZip(value.zipPath, destination);
      if (path.resolve(parentDir) !== path.resolve(paths.www)) {
        sites.set(paths.sites, paths.www, settings, services, { name, path: destination });
      }
    } else {
      const source = value?.sourceSite
        ? sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === String(value.sourceSite).trim().toLowerCase())
        : null;
      const created = sites.create(paths.www, { ...value, sourceDir: source?.directory });
      name = created.name;
      if (path.resolve(path.dirname(created.directory)) !== path.resolve(paths.www)) {
        sites.set(paths.sites, paths.www, settings, services, { name, path: created.directory });
      }
    }
    const list = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    await prepareCertificates(paths, list);
    regenerateVhosts();
    return { name, sites: list };
  })));
  ipcMain.handle('sites:remove', respond(name => exclusive(async () => {
    const result = sites.remove(paths.sites, paths.www, settings, name);
    await prepareCertificates(paths, sites.applyHttps(result, settings));
    regenerateVhosts();
    return result;
  })));
  ipcMain.handle('dialog:pickSql', respond(async () => {
    const result = await dialog.showOpenDialog(windowInstance, { defaultPath: paths.www, properties: ['openFile'], filters: [{ name: 'SQL file', extensions: ['sql'] }] });
    return result.canceled ? null : result.filePaths[0];
  }));
  ipcMain.handle('scaffold:info', respond(() => ({
    www: paths.www,
    sqlSamplesDir: paths.sqlSamples,
    ...scaffold.listParents(paths.www),
    sources: scaffold.listSources(paths.www, path.join(paths.www, 'toolv2'), paths.sqlSamples),
    randomKey: scaffold.randomKey(),
    mysqlPort: settings.mysqlPort,
    apachePort: settings.apachePort,
    apacheSslPort: settings.apacheSslPort,
    httpsAllSites: Boolean(settings.httpsAllSites),
    tld: settings.tld
  })));
  ipcMain.handle('scaffold:envTemplate', respond(sourcePath => scaffold.readEnvTemplate(typeof sourcePath === 'string' ? sourcePath : '')));
  ipcMain.handle('scaffold:create', respond(value => exclusive(async () => {
    const result = await scaffold.scaffoldProject({
      www: paths.www,
      parent: value?.parent || '',
      projectName: value?.projectName || '',
      sourceType: value?.sourceType || 'folder',
      sourcePath: value?.sourcePath || '',
      speedMode: value?.speedMode || 'turbo',
      overwrite: Boolean(value?.overwrite),
      envVars: value?.envVars || {},
      dbApi: value?.dbMode && value.dbMode !== 'none' ? databaseApi() : null,
      dbName: value?.dbName || '',
      dbMode: value?.dbMode || 'none',
      sqlFile: value?.sqlFile || ''
    });
    if (result.parent) {
      sites.set(paths.sites, paths.www, settings, services, { name: result.siteName, path: result.destDir });
    }
    const list = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    await prepareCertificates(paths, list);
    regenerateVhosts();
    return { result, sites: list };
  })));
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
    if (!['root', 'logs', 'www', 'downloads', 'backups', 'sqlSamples'].includes(key)) throw new Error('Unknown folder');
    if (key === 'sqlSamples') fs.mkdirSync(paths.sqlSamples, { recursive: true });
    return shell.openPath(paths[key]);
  }));
  ipcMain.handle('open:config', respond(key => {
    const activePhp = services.get(settings.phpRuntime);
    const phpIni = activePhp?.installDir ? path.join(root, activePhp.installDir, 'php.ini') : path.join(paths.bin, 'php', settings.phpRuntime, 'php.ini');
    const dbIni = path.join(paths.runtime, settings.databaseServer === 'mysql' ? 'mysql' : 'mariadb', 'my.ini');
    const map = {
      'php.ini': phpIni,
      'httpd.conf': path.join(paths.runtime, 'apache', 'httpd.conf'),
      'vhosts.conf': path.join(paths.runtime, 'apache', 'vhosts.conf'),
      'my.ini': dbIni,
      'hosts': hostsPath
    };
    const file = map[key];
    if (!file) throw new Error('Tệp cấu hình không hợp lệ.');
    if (!fs.existsSync(file)) throw new Error('Chưa tìm thấy tệp ' + key + '. Hãy cài đặt hoặc chạy dịch vụ trước.');
    return shell.openPath(file);
  }));
  ipcMain.handle('open:site', respond(name => {
    if (typeof name !== 'string' || !sites.validName(name)) throw new Error('Tên site không hợp lệ.');
    const site = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === name);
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
function syncLoginItem(enabled) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
}
function showWindow() {
  if (!windowInstance || windowInstance.isDestroyed()) return;
  if (windowInstance.isMinimized()) windowInstance.restore();
  windowInstance.show(); windowInstance.focus();
}
function createWindow() {
  windowInstance = new BrowserWindow({ width: 1180, height: 760, minWidth: 640, minHeight: 480, show: false, backgroundColor: '#070a11', titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0e16', symbolColor: '#94a3b8', height: 34 }, icon: path.join(__dirname, 'assets', 'icon.ico'), webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') } });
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
  tray = new Tray(path.join(__dirname, 'assets', 'icon.ico'));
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
  app.whenReady().then(async () => {
    paths.ensureData(); settings = loadSettings(paths.settings); migrateAllLegacyDirs(); syncLoginItem(settings.launchAtLogin); registry = loadRegistry(paths);
    services = new Map(registry.services.map(service => [service.id, service]));
    try { await cleanupOrphans(paths.processes, paths.bin); } catch (error) { throw new Error('Không dọn được tiến trình cũ. Đóng các tiến trình MyStack còn chạy rồi mở lại: ' + error.message); }
    manager = new ServiceManager({ paths, services, variables: settings, onSpawn: trackProcesses });
    registerIpc(); createTray(); createWindow();
    timer = setInterval(() => { send('status', state()); if (!busy && !quitting) trackProcesses(); }, 2000);
    app.on('activate', showWindow);
    await exclusive(async () => {
      const result = await refreshHealth();
      const errors = [];
      const vc = result.results.find(item => item.id === 'visualCpp');
      for (const service of registry.services.filter(service => settings.autostart.includes(service.id) && (service.type || 'service') === 'service')) {
        if (['mysql', 'mariadb'].includes(service.id) && service.id !== settings.databaseServer) continue;
        if (!isInstalled(service)) { errors.push(service.id + ': chưa cài.'); continue; }
        if (!vc.ok) { errors.push(vc.detail); break; }
        try { if (service.id === 'apache') await ensureApacheDeps(); await manager.start(service.id); await trackProcesses(); } catch (error) { errors.push(service.id + ': ' + error.message); }
      }
      startupNotice = errors.length ? 'Tự chạy dịch vụ: ' + errors.join('\n') : '';
      if (startupNotice || !vc.ok) showWindow();
    });
  }).catch(error => { dialog.showErrorBox('MyStack', error.message); quitReady = true; app.quit(); });
  app.on('before-quit', event => {
    if (quitReady) return;
    if (quitting) return;
    event.preventDefault();
    if (busy) { send('notice', 'Đợi thao tác hiện tại hoàn tất trước khi thoát.'); showWindow(); return; }
    quitting = true; clearInterval(timer);
    Promise.resolve(manager?.stopAll()).then(async () => { await tracking; await cleanupOrphans(paths.processes, paths.bin); quitReady = true; tray?.destroy(); app.quit(); }).catch(error => { quitting = false; dialog.showErrorBox('Không thể dừng dịch vụ', error.message); showWindow(); });
  });
  app.on('window-all-closed', () => { if (!tray || !settings.closeToTray) app.quit(); });
}
