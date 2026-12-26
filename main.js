const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, dialog, Notification } = require('electron');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('disable-extensions');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-translate');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('metrics-recording-only');
app.commandLine.appendSwitch('no-first-run');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=128');
const { createPaths } = require('./core/paths');
const {
  VIP_ONLINE_VERIFY_URL,
  load: loadSettings,
  save: saveSettings,
  validate: validateSettings,
  isValidOfflineVipKey,
  loadVipCache,
  verifyOnlineVipKey,
  getVipStatus,
  hasVipAccess
} = require('./core/settings');
const { load: loadRegistry } = require('./core/registry');
const { ServiceManager, resolveCommand } = require('./core/manager');
const { render } = require('./core/template');
const { isRecord, validateServiceId, validateUrl, validateLogRequest } = require('./core/electron');
const sites = require('./core/sites');
const vhosts = require('./core/vhosts');
const { syncHosts } = require('./core/hosts');
const { createDatabaseApi, backupFilename, connectionOptions } = require('./core/database');
const { prepareCertificates, existingCertificates, trustCA } = require('./core/ssl');
const { runHealth } = require('./core/health');
const { cleanupOrphans, rememberProcesses } = require('./core/ports');
const { registerExtraIpc } = require('./core/ipc-extra');
const activityMod = require('./core/activity');
const terminalHub = require('./core/terminal-hub');
const { createJobQueue } = require('./core/jobs');
const { createBackupScheduler } = require('./core/backup-scheduler');

let installerMod, scaffoldMod, profileMod, terminalMod, multilangMod, assistantMod, assistantToolsMod, deployMod;
const getInstaller = () => (installerMod ??= require('./core/installer'));
const getScaffold = () => (scaffoldMod ??= require('./core/scaffold'));
const getProfile = () => (profileMod ??= require('./core/profile'));
const getTerminal = () => (terminalMod ??= require('./core/terminal'));
const getMultilang = () => (multilangMod ??= require('./core/multilang'));
const getAssistant = () => (assistantMod ??= require('./core/assistant'));
const getAssistantTools = () => (assistantToolsMod ??= require('./core/assistant-tools'));
const getDeploy = () => (deployMod ??= require('./core/deploy'));

const root = process.env.PORTABLE_EXECUTABLE_DIR || (app.isPackaged ? path.dirname(process.execPath) : __dirname);
const paths = createPaths(root, __dirname);
const hostsPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
const pageUrl = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
let settings, registry, services, manager, windowInstance, tray, timer, processTimer, jobQueue, backupScheduler;
let quitting = false;
let quitReady = false;
let busy = false;
let health = null;
let pendingProfile = null;
let startupNotice = '';
let tracking = null;
let mysqlVersionsCache = null;
let mysqlVersionsCacheAt = 0;
let activeAssistantAbort = null;
let vipCache = null;
let activeDeployJobId = '';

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
  const vipStatus = getVipStatus(settings, vipCache);
  return { settings, vipActive: vipStatus.active, vipMode: vipStatus.mode, busy, health, startupNotice, sites: siteData, hosts, siteError, hostsError, apacheNeedsRestart, mysqlVersions: discoverMysqlVersions(), services: registry.services.map(service => ({
    id: service.id, name: service.name || service.id, type: service.type || 'service', kind: service.kind, format: service.format || '', downloadUrl: service.downloadUrl || '',
    state: manager.state(service.id), installed: isInstalled(service)
  })), registryErrors: registry.errors };
}
function send(channel, data) { if (windowInstance && !windowInstance.isDestroyed()) windowInstance.webContents.send(channel, data); }
function sendJobsUpdate() { if (jobQueue) send('jobs-update', jobQueue.list(50)); }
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
function invalidateMysqlVersionsCache() {
  mysqlVersionsCache = null;
  mysqlVersionsCacheAt = 0;
}
function discoverMysqlVersions() {
  if (mysqlVersionsCache && Date.now() - mysqlVersionsCacheAt < 5000) return mysqlVersionsCache;
  const mysqlRoot = path.join(paths.bin, 'mysql');
  if (!fs.existsSync(mysqlRoot)) {
    mysqlVersionsCache = ['mysql84'];
    mysqlVersionsCacheAt = Date.now();
    return mysqlVersionsCache;
  }
  const found = fs.readdirSync(mysqlRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.includes('..') && /^[a-zA-Z0-9._-]+$/.test(entry.name))
    .filter(entry => fs.existsSync(path.join(mysqlRoot, entry.name, 'bin', 'mysqld.exe')) || fs.existsSync(path.join(mysqlRoot, entry.name, 'mysqld.exe')))
    .map(entry => entry.name);
  mysqlVersionsCache = found.length ? found : ['mysql84'];
  mysqlVersionsCacheAt = Date.now();
  return mysqlVersionsCache;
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
    await getInstaller().downloadArchive(mod.downloadUrl, archive);
    await getInstaller().installZip(archive, path.resolve(root, mod.installDir || 'bin/mod_fcgid'), { zipRoot: mod.zipRoot, check: ['mod_fcgid.so'] });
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
  const configuredSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
  for (const site of configuredSites.filter(item => item.enabled !== false)) {
    const rt = services.get(site.php);
    const exePath = rt?.installDir ? path.join(root, rt.installDir, 'php-cgi.exe') : path.join(phpBase, site.php, 'php-cgi.exe');
    if (rt?.kind !== 'php' || !fs.existsSync(exePath)) {
      throw new Error(`Site "${site.name}" đang chọn PHP "${site.php}" chưa được cài đặt hoặc thiếu php-cgi.exe.`);
    }
  }
  const sessionsDir = path.join(paths.runtime, 'php-sessions');
  const tmpDir = path.join(paths.runtime, 'php-tmp');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const requiredExts = ['curl', 'fileinfo', 'gd', 'intl', 'mbstring', 'mysqli', 'openssl', 'pdo_mysql', 'zip'];
  const phpIniTplPath = path.join(paths.templates, 'php.ini.tpl');
  for (const runtime of registry.services.filter(item => item.kind === 'php')) {
    const phpDir = runtime.installDir ? path.join(root, runtime.installDir) : path.join(phpBase, runtime.id);
    if (!fs.existsSync(path.join(phpDir, 'php-cgi.exe'))) continue;
    const phpIni = path.join(phpDir, 'php.ini');
    if (!fs.existsSync(phpIni)) {
      const devIni = path.join(phpDir, 'php.ini-development');
      const prodIni = path.join(phpDir, 'php.ini-production');
      if (fs.existsSync(devIni)) fs.copyFileSync(devIni, phpIni);
      else if (fs.existsSync(prodIni)) fs.copyFileSync(prodIni, phpIni);
      else if (fs.existsSync(phpIniTplPath)) {
        fs.writeFileSync(phpIni, render(fs.readFileSync(phpIniTplPath, 'utf8'), { ...settings, root, bin: paths.bin, data: paths.data, runtime: paths.runtime, logs: paths.logs, www: paths.www, phpRuntime: runtime.id }));
      } else continue;
    }
    let iniText = fs.readFileSync(phpIni, 'utf8');
    const additions = [];
    if (!/^\s*cgi\.fix_pathinfo\s*=/m.test(iniText)) additions.push('cgi.fix_pathinfo=1');
    if (!/^\s*session\.save_path\s*=/m.test(iniText)) additions.push(`session.save_path="${sessionsDir.replaceAll('\\', '/')}"`);
    if (!/^\s*upload_tmp_dir\s*=/m.test(iniText)) additions.push(`upload_tmp_dir="${tmpDir.replaceAll('\\', '/')}"`);
    if (!/^\s*extension_dir\s*=/m.test(iniText)) additions.push('extension_dir="ext"');
    for (const ext of requiredExts) {
      if (!new RegExp(`^\\s*extension\\s*=\\s*${ext}\\b`, 'm').test(iniText) && fs.existsSync(path.join(phpDir, 'ext', 'php_' + ext + '.dll'))) {
        additions.push(`extension=${ext}`);
      }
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
  pendingProfile = getProfile().importProfile(result.filePaths[0]);
  const preview = getProfile().previewProfile(pendingProfile, new Set(registry.services.filter(isInstalled).map(service => service.id)));
  const custom = new Set(preview.services.filter(service => service.requiresApproval).map(service => service.id));
  preview.needsInstall = [...new Set([...preview.needsInstall, ...[pendingProfile.settings.phpRuntime, ...Object.values(pendingProfile.sites || {}).map(site => site.php)].filter(id => id && !registry.services.some(service => service.id === id && isInstalled(service)))])];
  preview.missingManifests = preview.needsInstall.filter(id => !services.has(id) && !custom.has(id));
  return preview;
}
async function applyProfile(value) {
  if (manager.children.size) throw new Error('Dừng dịch vụ trước khi nhập profile.');
  if (!pendingProfile || !Array.isArray(value?.approved) || value.approved.some(id => typeof id !== 'string')) throw new Error('Chọn và xem trước profile trước khi nhập.');
  Object.assign(settings, getProfile().applyProfile(paths, settings, pendingProfile, value.approved));
  syncLoginItem(settings.launchAtLogin);
  pendingProfile = null;
  invalidateMysqlVersionsCache();
  reloadRegistry();
  await refreshHealth();
  return state();
}
function reloadRegistry() {
  if (manager.children.size) throw new Error('Dừng dịch vụ trước khi nạp lại manifest.');
  invalidateMysqlVersionsCache();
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
    await getInstaller().installPhar(source, destination, progress => send('progress', { id, stage: 'download', ...progress }));
    send('progress', { id, stage: 'done' });
    invalidateMysqlVersionsCache();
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
    invalidateMysqlVersionsCache();
    return { warning: '' };
  }
  let archive;
  if (value.url) {
    archive = path.join(paths.downloads, id + '-' + Date.now() + '.zip');
    let last = 0;
    await getInstaller().downloadArchive(value.url, archive, progress => {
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
  await getInstaller().installZip(archive, destination, { zipRoot: service.zipRoot, check });
  let warning = '';
  try { await getInstaller().applyPostInstall(service, root, settings, service.source && path.dirname(service.source) === paths.services ? __dirname : root); } catch (error) { warning = 'Đã cài binary; cấu hình bổ sung chưa xong: ' + error.message; }
  send('progress', { id, stage: 'done' });
  invalidateMysqlVersionsCache();
  return { warning };
}
function resolveLogFiles(rawId) {
  const id = String(rawId || 'apache').trim().toLowerCase();
  if (id === 'php') return [path.join(paths.logs, 'php-error.log')];
  const validId = validateServiceId(id, services);
  if (validId === 'apache') return [path.join(paths.logs, 'apache-error.log'), path.join(paths.logs, 'apache.log')];
  if (validId === 'mysql') return [path.join(paths.logs, 'mysql-error.log'), path.join(paths.logs, 'mysql.log')];
  if (validId === 'mariadb') return [path.join(paths.logs, 'mariadb-error.log'), path.join(paths.logs, 'mariadb.log')];
  return [path.join(paths.logs, validId + '.log')];
}
function getConfigPathMap() {
  const activePhp = services.get(settings.phpRuntime);
  const phpIni = activePhp?.installDir ? path.join(root, activePhp.installDir, 'php.ini') : path.join(paths.bin, 'php', settings.phpRuntime, 'php.ini');
  const dbIni = path.join(paths.runtime, settings.databaseServer === 'mysql' ? 'mysql' : 'mariadb', 'my.ini');
  return {
    'php.ini': phpIni,
    'httpd.conf': path.join(paths.runtime, 'apache', 'httpd.conf'),
    'vhosts.conf': path.join(paths.runtime, 'apache', 'vhosts.conf'),
    'my.ini': dbIni,
    'hosts': hostsPath
  };
}
async function applySiteConfig(value) {
  const prevSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
  const prevSite = prevSites.find(item => item.name === value?.name);
  const php = value?.php !== undefined ? (value.php || settings.phpRuntime) : (prevSite?.php || settings.phpRuntime);
  const runtime = services.get(php);
  if (runtime?.kind !== 'php' || !fs.existsSync(resolveCommand(runtime, settings, root).exe)) throw new Error('Cài PHP được chọn trong Dịch vụ trước khi lưu site.');
  const previous = fs.existsSync(paths.sites) ? fs.readFileSync(paths.sites) : null;
  const result = sites.set(paths.sites, paths.www, settings, services, value);
  let written;
  try {
    await prepareCertificates(paths, sites.applyHttps(result, settings));
    written = vhosts.writeVhosts(paths, settings, services);
  } catch (error) {
    if (previous === null) fs.rmSync(paths.sites, { force: true }); else fs.writeFileSync(paths.sites, previous);
    throw error;
  }
  const updatedSite = result.find(item => item.name === value?.name);
  const wasEnabled = prevSite ? prevSite.enabled !== false : false;
  const nowEnabled = updatedSite ? updatedSite.enabled !== false : false;
  if (manager.state('apache') === 'running' && manager.apacheConfig !== written.content) {
    await manager.stop('apache');
    await startService('apache');
  } else if (manager.state('apache') !== 'running' && !wasEnabled && nowEnabled && isInstalled(services.get('apache'))) {
    await startService('apache');
  }
  return result;
}
async function syncHostsAll() {
  await prepareCertificates(paths, sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings));
  const siteData = regenerateVhosts();
  const current = fs.readFileSync(hostsPath, 'utf8');
  vhosts.updateHosts(current, siteData);
  await syncHosts(hostsPath, vhosts.hostsBlock(siteData));
  const status = vhosts.hostsStatus(fs.readFileSync(hostsPath, 'utf8'), siteData);
  if (status.some(item => item.status !== 'ready')) throw new Error('Đã cập nhật block MyStack nhưng có domain trùng ngoài block. Hãy sửa các dòng hosts xung đột.');
  return status;
}
function registerIpc() {
  ipcMain.handle('state', respond(() => state()));
  ipcMain.handle('health', respond(() => exclusive(refreshHealth)));
  ipcMain.handle('registry:reload', respond(() => exclusive(async () => { reloadRegistry(); await refreshHealth(); return state(); })));
  ipcMain.handle('profile:export', respond(async () => {
    const result = await dialog.showSaveDialog(windowInstance, { defaultPath: path.join(paths.root, 'mystack-profile.json'), filters: [{ name: 'MyStack profile', extensions: ['json'] }] });
    if (result.canceled) return null;
    getProfile().exportProfile(result.filePath, { settings, sites: fs.existsSync(paths.sites) ? JSON.parse(fs.readFileSync(paths.sites, 'utf8')) : {}, services: serviceProfile() });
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
    const next = { ...settings, ...value };
    validateSettings(next);

    const uiOnlyKeys = new Set(['vipKey', 'theme', 'compactMode', 'sidebarCollapsed', 'pinnedNav', 'defaultEditor', 'customEditorPath', 'autoRestartServices', 'backupRetention', 'lastView']);
    const changedKeys = Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(settings[k]));
    const uiOnlyChange = changedKeys.every(k => uiOnlyKeys.has(k));
    const vipChanged = changedKeys.includes('vipKey') || changedKeys.includes('vipVerifyUrl');
    if (!uiOnlyChange && manager.children.size) {
      throw new Error('Dừng dịch vụ trước khi đổi cài đặt.');
    }

    if (vipChanged) {
      const trimmedKey = String(next.vipKey || '').trim();
      const onlineUrl = String(next.vipVerifyUrl || VIP_ONLINE_VERIFY_URL || '').trim();
      if (!trimmedKey) {
        vipCache = null;
        fs.rmSync(vipCacheFile, { force: true });
      } else if (isValidOfflineVipKey(trimmedKey)) {
        vipCache = null;
        fs.rmSync(vipCacheFile, { force: true });
      } else if (onlineUrl) {
        vipCache = await verifyOnlineVipKey(trimmedKey, onlineUrl, vipCacheFile);
      } else {
        vipCache = null;
        fs.rmSync(vipCacheFile, { force: true });
        throw new Error('Key VIP không hợp lệ.');
      }
    }

    if (!uiOnlyChange) {
      if (services.get(next.phpRuntime)?.kind !== 'php') throw new Error('Chọn phiên bản PHP đã đăng ký.');
      const databaseService = services.get(next.databaseServer);
      if (databaseService?.kind !== 'mysql-compatible' || (next.databaseServer !== settings.databaseServer && !fs.existsSync(resolveCommand(databaseService, next, root).exe))) throw new Error('Cài kiểu máy chủ đã chọn trước khi lưu.');
      if (next.autostart.some(id => (services.get(id)?.type || 'service') !== 'service' || !services.has(id))) throw new Error('Autostart chỉ nhận id dịch vụ đã đăng ký.');
      await prepareCertificates(paths, sites.applyHttps(sites.load(paths.sites, paths.www, next.tld, next.phpRuntime), next));
      vhosts.writeVhosts(paths, next, services);
    }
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
      sites.set(paths.sites, paths.www, settings, services, { name, path: String(value.existingPath), enabled: false });
    } else if (value?.zipPath) {
      name = typeof value.name === 'string' ? value.name.trim().toLowerCase() : '';
      if (!sites.validName(name)) throw new Error('Tên site chỉ gồm chữ thường, số và dấu gạch ngang.');
      if (typeof value.zipPath !== 'string' || !fs.existsSync(value.zipPath)) throw new Error('Không tìm thấy tệp ZIP đã chọn.');
      const parentDir = value.parentPath ? sites.resolveSiteDirectory(paths.www, value.parentPath) : paths.www;
      const destination = path.join(parentDir, name);
      if (fs.existsSync(destination)) throw new Error('Thư mục site đã tồn tại.');
      await getInstaller().installZip(value.zipPath, destination);
      sites.set(paths.sites, paths.www, settings, services, {
        name,
        ...(path.resolve(parentDir) !== path.resolve(paths.www) ? { path: destination } : {}),
        enabled: false
      });
    } else {
      const source = value?.sourceSite
        ? sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === String(value.sourceSite).trim().toLowerCase())
        : null;
      const created = sites.create(paths.www, { ...value, sourceDir: source?.directory });
      name = created.name;
      sites.set(paths.sites, paths.www, settings, services, {
        name,
        ...(path.resolve(path.dirname(created.directory)) !== path.resolve(paths.www) ? { path: created.directory } : {}),
        enabled: false
      });
    }
    const list = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    await prepareCertificates(paths, list);
    regenerateVhosts();
    return { name, sites: list };
  })));
  ipcMain.handle('sites:remove', respond(name => exclusive(async () => {
    const result = sites.remove(paths.sites, paths.www, settings, name);
    await prepareCertificates(paths, sites.applyHttps(result, settings));
    const written = vhosts.writeVhosts(paths, settings, services);
    if (manager.state('apache') === 'running' && manager.apacheConfig !== written.content) {
      await manager.stop('apache');
      await startService('apache');
    }
    return result;
  })));
  ipcMain.handle('sites:clearCache', respond(name => {
    const site = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === name);
    if (!site) throw new Error('Không tìm thấy site.');
    return sites.clearSiteCache(site.directory);
  }));
  ipcMain.handle('dialog:pickSql', respond(async () => {
    const result = await dialog.showOpenDialog(windowInstance, { defaultPath: paths.www, properties: ['openFile'], filters: [{ name: 'SQL file', extensions: ['sql'] }] });
    return result.canceled ? null : result.filePaths[0];
  }));
  ipcMain.handle('scaffold:info', respond(() => ({
    www: paths.www,
    sqlSamplesDir: paths.sqlSamples,
    ...getScaffold().listParents(paths.www),
    sources: getScaffold().listSources(paths.www, path.join(paths.www, 'toolv2'), paths.sqlSamples),
    randomKey: getScaffold().randomKey(),
    mysqlPort: settings.mysqlPort,
    apachePort: settings.apachePort,
    apacheSslPort: settings.apacheSslPort,
    httpsAllSites: Boolean(settings.httpsAllSites),
    tld: settings.tld
  })));
  ipcMain.handle('scaffold:envTemplate', respond(sourcePath => getScaffold().readEnvTemplate(typeof sourcePath === 'string' ? sourcePath : '')));
  ipcMain.handle('scaffold:create', respond(value => exclusive(async () => {
    const result = await getScaffold().scaffoldProject({
      www: paths.www,
      parent: value?.parent || '',
      projectName: value?.projectName || '',
      sourceType: value?.sourceType || 'folder',
      sourcePath: value?.sourcePath || '',
      gitUrl: value?.gitUrl || '',
      speedMode: value?.speedMode || 'turbo',
      overwrite: Boolean(value?.overwrite),
      overwriteDb: Boolean(value?.overwriteDb),
      envVars: value?.envVars || {},
      dbApi: value?.dbMode && value.dbMode !== 'none' ? databaseApi() : null,
      dbName: value?.dbName || '',
      dbMode: value?.dbMode || 'none',
      sqlFile: value?.sqlFile || '',
      cloneFromDb: value?.cloneFromDb || '',
      onProgress: p => send('scaffold-progress', p)
    });
    sites.set(paths.sites, paths.www, settings, services, {
      name: result.siteName,
      ...(result.parent ? { path: result.destDir } : {}),
      ...(value?.phpRuntime ? { php: value.phpRuntime } : {}),
      ...(typeof value?.https === 'boolean' ? { https: value.https } : {}),
      enabled: false
    });
    activityMod.appendActivity(paths.activity, { category: 'scaffold', action: 'Tạo nhanh dự án', target: result.siteName, status: 'ok' });
    const list = sites.applyHttps(sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime), settings);
    await prepareCertificates(paths, list);
    regenerateVhosts();
    return { result, sites: list };
  })));
  ipcMain.handle('sites:set', respond(value => exclusive(() => applySiteConfig(value))));
  ipcMain.handle('ssl:trust', respond(() => exclusive(() => trustCA(paths))));
  ipcMain.handle('hosts:sync', respond(() => exclusive(() => syncHostsAll())));
  ipcMain.handle('open:url', respond(url => shell.openExternal(validateUrl(url))));
  ipcMain.handle('open:path', respond(key => {
    if (!['root', 'logs', 'www', 'downloads', 'backups', 'sqlSamples'].includes(key)) throw new Error('Unknown folder');
    if (key === 'sqlSamples') fs.mkdirSync(paths.sqlSamples, { recursive: true });
    return shell.openPath(paths[key]);
  }));
  ipcMain.handle('open:config', respond(key => {
    const file = getConfigPathMap()[key];
    if (!file) throw new Error('Tệp cấu hình không hợp lệ.');
    if (!fs.existsSync(file)) throw new Error('Chưa tìm thấy tệp ' + key + '. Hãy cài đặt hoặc chạy dịch vụ trước.');
    return shell.openPath(file);
  }));
  function siteDirectory(name) {
    if (typeof name !== 'string' || !sites.validName(name)) throw new Error('Tên site không hợp lệ.');
    const site = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(item => item.name === name);
    if (!site) throw new Error('Không tìm thấy site.');
    return site.directory;
  }
  ipcMain.handle('open:editor', respond(name => require('./core/editor').openInCode(siteDirectory(name), settings)));
  ipcMain.handle('open:site', respond(name => {
    const error = shell.openPath(siteDirectory(name));
    return error.then(message => { if (message) throw new Error(message); });
  }));
  ipcMain.handle('terminal:open', respond(name => getTerminal().openTerminal(paths, settings, services, name)));
  ipcMain.handle('database:list', respond(() => databaseApi().list()));
  ipcMain.handle('database:exists', respond(value => databaseApi().exists(value?.name)));
  ipcMain.handle('database:create', respond(value => exclusive(async () => (await databaseApi().create(value?.name)).trim())));
  ipcMain.handle('database:recreate', respond(value => exclusive(async () => (await databaseApi().recreate(value?.name)).trim())));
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
  ipcMain.handle('multilang:databases', respond(async value => {
    const ml = getMultilang();
    const clientExe = ml.resolveClientExecutable(paths, settings);
    const conn = { port: settings.mysqlPort || 3306, ...(isRecord(value) ? value : {}) };
    const result = await ml.listDatabases(clientExe, conn);
    return { ...result, defaultPort: settings.mysqlPort || 3306 };
  }));
  ipcMain.handle('multilang:scan', respond(async value => {
    const ml = getMultilang();
    const req = isRecord(value) ? value : {};
    let clientExe = '';
    try { clientExe = ml.resolveClientExecutable(paths, settings); } catch {}
    const conn = { port: settings.mysqlPort || 3306, ...(isRecord(req.conn) ? req.conn : {}) };
    const fallbackSqlPath = path.join(paths.sqlSamples, 'database_null.sql');
    return ml.scanLanguageFields({
      clientExe,
      conn,
      database: req.database || '',
      sourceLang: req.sourceLang || 'vi',
      fallbackSqlPath
    });
  }));
  ipcMain.handle('multilang:execute', respond(value => exclusive(async () => {
    const ml = getMultilang();
    const req = isRecord(value) ? value : {};
    const clientExe = ml.resolveClientExecutable(paths, settings);
    const conn = { port: settings.mysqlPort || 3306, ...(isRecord(req.conn) ? req.conn : {}) };
    return ml.executeMultiLanguage({
      clientExe,
      conn,
      database: req.database,
      sourceLang: req.sourceLang,
      targetLang: req.targetLang,
      selectedTables: req.selectedTables
    });
  })));
  ipcMain.handle('assistant:config:get', respond(() => {
    const ai = getAssistant();
    const cfg = ai.loadAiConfig(path.join(paths.data, 'ai-config.json'));
    return ai.maskAiConfig(cfg);
  }));
  ipcMain.handle('assistant:config:set', respond(value => {
    const ai = getAssistant();
    const file = path.join(paths.data, 'ai-config.json');
    const prev = ai.loadAiConfig(file);
    const req = isRecord(value) ? value : {};
    const next = ai.saveAiConfig(file, {
      provider: req.provider ?? prev.provider,
      apiKey: typeof req.apiKey === 'string' && req.apiKey.trim() ? req.apiKey.trim() : (req.clearKey ? '' : prev.apiKey),
      model: req.model ?? prev.model,
      baseUrl: req.baseUrl ?? prev.baseUrl
    });
    return ai.maskAiConfig(next);
  }));
  ipcMain.handle('assistant:config:test', respond(async value => {
    const ai = getAssistant();
    const prev = ai.loadAiConfig(path.join(paths.data, 'ai-config.json'));
    const req = isRecord(value) ? value : {};
    return ai.testLlmConfig({
      provider: req.provider ?? prev.provider,
      apiKey: typeof req.apiKey === 'string' && req.apiKey.trim() ? req.apiKey.trim() : (req.clearKey ? '' : prev.apiKey),
      model: req.model ?? prev.model,
      baseUrl: req.baseUrl ?? prev.baseUrl
    });
  }));
  ipcMain.handle('assistant:abort', respond(() => {
    if (activeAssistantAbort) {
      activeAssistantAbort.abort();
      activeAssistantAbort = null;
      return true;
    }
    return false;
  }));
  ipcMain.handle('assistant:chat', respond(async value => {
    const ai = getAssistant();
    const tools = getAssistantTools();
    const req = isRecord(value) ? value : {};
    const cfg = ai.loadAiConfig(path.join(paths.data, 'ai-config.json'));
    const deps = {
      fs, path, root, paths, settings, services, registry, manager, hostsPath,
      sites, vhosts, state, exclusive, startService, startAll, isInstalled,
      applySiteConfig, syncHostsAll, getConfigPathMap, resolveLogFiles,
      prepareCertificates, regenerateVhosts, trustCA, runHealth, resolveCommand,
      validateServiceId, validateUrl, databaseApi, backupFilename,
      getMultilang, getTerminal, getDeploy, shell, ai
    };
    const executeTool = tools.createAssistantExecutor(deps);
    if (req.confirmTool) {
      return executeTool(req.confirmTool, req.confirmArgs || {}, true);
    }

    const prompt = String(req.prompt || '').trim();
    const st = state();
    const phpRuntimes = st.services.filter(s => s.kind === 'php');

    if (ai.canUseRemoteLlm(cfg)) {
      if (activeAssistantAbort) activeAssistantAbort.abort();
      const controller = new AbortController();
      activeAssistantAbort = controller;
      try {
        const contextSummary = tools.buildAssistantContext(deps);
        return await ai.runRemoteAgent(cfg, prompt, req.history || [], contextSummary, executeTool, {
          signal: controller.signal,
          onProgress: info => send('assistant-progress', info)
        });
      } finally {
        if (activeAssistantAbort === controller) activeAssistantAbort = null;
      }
    }

    const decision = ai.parseLocalPlan(prompt, { sites: st.sites, phpRuntimes });
    if (decision.type === 'reply') {
      return { type: 'reply', message: decision.message, suggestions: decision.suggestions || [] };
    }
    if (decision.type === 'plan') {
      const outputs = [];
      const toolNames = [];
      const mergedSuggestions = [];
      for (const step of decision.steps) {
        const res = await executeTool(step.tool, step.args, false);
        toolNames.push(step.tool);
        if (res.message) outputs.push(res.message);
        if (Array.isArray(res.suggestions)) mergedSuggestions.push(...res.suggestions);
      }
      return {
        type: 'result',
        tool: toolNames.join(' → '),
        message: outputs.join('\n\n'),
        suggestions: [...new Set(mergedSuggestions)].slice(0, 3)
      };
    }

    const execRes = await executeTool(decision.tool, decision.args, false);
    if (decision.preface && execRes.message) {
      execRes.message = `${decision.preface}\n\n${execRes.message}`;
    }
    return execRes;
  }));
  ipcMain.handle('multilang:syncConfig', respond(value => {
    const req = isRecord(value) ? value : {};
    if (!req.directory) return { updated: false, reason: 'Chưa chọn site.' };
    return getMultilang().syncConfigAppLangs(path.resolve(req.directory), req.targetLang || '', req.label || '');
  }));
  const vipCacheFile = path.join(paths.data, 'vip-license.json');
  const requireVip = () => {
    if (!hasVipAccess(settings, vipCache)) {
      throw new Error('Tính năng Deploy FTP yêu cầu Key VIP. Vào Cài đặt để nhập Key VIP.');
    }
  };
  let deployAbortController = null;
  ipcMain.handle('deploy:profiles:list', respond(() => { requireVip(); return getDeploy().loadProfiles(path.join(paths.data, 'deploy-profiles.json')); }));
  ipcMain.handle('deploy:profiles:save', respond(value => { requireVip(); return getDeploy().upsertProfile(path.join(paths.data, 'deploy-profiles.json'), isRecord(value) ? value : {}); }));
  ipcMain.handle('deploy:profiles:remove', respond(id => { requireVip(); return getDeploy().removeProfile(path.join(paths.data, 'deploy-profiles.json'), id); }));
  ipcMain.handle('deploy:meta', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    if (!req.directory) throw new Error('Thiếu đường dẫn dự án.');
    return getDeploy().readProjectDeployMeta(path.resolve(req.directory));
  }));
  ipcMain.handle('deploy:preview', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    if (!req.projectDir) throw new Error('Vui lòng chọn dự án cần xem trước.');
    return getDeploy().previewDeploy({
      projectDir: path.resolve(req.projectDir),
      profileId: typeof req.profileId === 'string' ? req.profileId : '',
      manifestsDir: path.join(paths.data, 'deploy-manifests'),
      options: isRecord(req.options) ? req.options : {}
    });
  }));
  ipcMain.handle('jobs:list', respond(() => (jobQueue ? jobQueue.list(50) : [])));
  ipcMain.handle('jobs:logs', respond(value => {
    const id = typeof value === 'string' ? value : value?.id;
    return jobQueue ? jobQueue.getLogs(id) : [];
  }));
  ipcMain.handle('jobs:cancel', respond(value => {
    const id = typeof value === 'string' ? value : value?.id;
    if (!jobQueue) throw new Error('Hàng đợi tác vụ chưa sẵn sàng.');
    return jobQueue.cancel(id);
  }));
  ipcMain.handle('jobs:clear', respond(() => (jobQueue ? jobQueue.clearFinished() : [])));
  ipcMain.handle('deploy:abort', respond(() => {
    if (activeDeployJobId && jobQueue) {
      try {
        jobQueue.cancel(activeDeployJobId);
        return { aborted: true, jobId: activeDeployJobId };
      } catch (err) {
        return { aborted: false, error: err.message };
      }
    }
    if (deployAbortController) {
      deployAbortController.abort();
      return { aborted: true };
    }
    return { aborted: false };
  }));
  ipcMain.handle('deploy:test', respond(value => { requireVip(); return getDeploy().testFtpConnection(isRecord(value) ? value : {}); }));
  ipcMain.handle('deploy:checkRemoteDb', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    let clientExe = '';
    try { clientExe = getMultilang().resolveClientExecutable(paths, settings); } catch {}
    return getDeploy().checkRemoteDatabase({
      projectDir: req.projectDir ? path.resolve(req.projectDir) : '',
      ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
      dbConfig: isRecord(req.dbConfig) ? req.dbConfig : {},
      options: isRecord(req.options) ? req.options : {},
      clientExe
    });
  }));
  ipcMain.handle('deploy:remote:list', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().listRemoteDirectory(isRecord(req.ftpConfig) ? req.ftpConfig : {}, typeof req.remoteDir === 'string' ? req.remoteDir : '/');
  }));
  ipcMain.handle('deploy:remote:scanDomains', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().scanRemoteDomains(isRecord(req.ftpConfig) ? req.ftpConfig : {});
  }));
  ipcMain.handle('deploy:remote:mkdir', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().createRemoteFolder(isRecord(req.ftpConfig) ? req.ftpConfig : {}, req.parentDir || '/', req.name || '');
  }));
  ipcMain.handle('deploy:remote:mkfile', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().createRemoteFile(isRecord(req.ftpConfig) ? req.ftpConfig : {}, req.parentDir || '/', req.name || '', req.content ?? '');
  }));
  ipcMain.handle('deploy:remote:delete', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().deleteRemoteEntry(isRecord(req.ftpConfig) ? req.ftpConfig : {}, req.remotePath || '', Boolean(req.isDirectory));
  }));
  ipcMain.handle('deploy:run', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    if (!req.projectDir) throw new Error('Vui lòng chọn dự án cần đẩy lên host.');
    const opts = isRecord(req.options) ? req.options : {};
    const projectDir = path.resolve(req.projectDir);
    const projectName = path.basename(projectDir);
    const ftpConfig = isRecord(req.ftpConfig) ? req.ftpConfig : {};
    const dbConfig = isRecord(req.dbConfig) ? req.dbConfig : {};
    const queued = jobQueue.enqueue({
      type: 'deploy',
      project: projectName,
      label: `Deploy ${projectName} → ${ftpConfig.host || ftpConfig.name || 'host'}`,
      dedupeKey: `deploy:${projectName}:${ftpConfig.host || ''}:${ftpConfig.remotePath || ''}`,
      cancellable: true,
      meta: {
        projectDir,
        profileId: req.profileId || '',
        host: ftpConfig.host || '',
        remotePath: ftpConfig.remotePath || '/public_html',
        environment: ftpConfig.environment || 'demo',
        mode: opts.quickMode || (opts.incremental ? 'changed' : 'full')
      },
      runner: async ctx => {
        activeDeployJobId = ctx.jobId;
        deployAbortController = null;
        let clientExe = '';
        try { clientExe = getMultilang().resolveClientExecutable(paths, settings); } catch {}
        try {
          const res = await getDeploy().deployProject({
            projectDir,
            ftpConfig,
            dbConfig,
            options: opts,
            databaseApi: opts.exportDb && opts.localDbName ? databaseApi() : null,
            backupsDir: paths.backups,
            deployBackupsDir: paths.deployBackups,
            baselinesDir: paths.deployBaselines,
            conflictDecisions: isRecord(req.conflictDecisions) ? req.conflictDecisions : null,
            manifestsDir: path.join(paths.data, 'deploy-manifests'),
            profileId: typeof req.profileId === 'string' ? req.profileId : '',
            clientExe,
            verifyUrlAfterDeploy: Boolean(req.verifyUrlAfterDeploy && ftpConfig.demoUrl),
            signal: ctx.signal,
            onProgress: progress => {
              send('deploy-progress', progress);
              ctx.setProgress(progress);
            }
          });
          const status = (res.failedFiles?.length || 0) > 0 || (res.urlCheck && !res.urlCheck.ok) ? 'partial' : 'ok';
          getDeploy().appendDeployHistory(paths.deployHistory, {
            id: res.deployId,
            project: projectName,
            projectDir,
            profileId: req.profileId || '',
            profileName: ftpConfig.name || ftpConfig.host || '',
            host: res.host || ftpConfig.host || '',
            remoteBase: res.remoteBase || ftpConfig.remotePath || '',
            environment: ftpConfig.environment || 'demo',
            mode: opts.quickMode || (opts.incremental ? 'changed' : 'full'),
            uploadedFiles: Number(res.uploadedCount || 0),
            changedFiles: res.uploadedList || [],
            failedFiles: res.failedFiles || [],
            dbSynced: Boolean(opts.exportDb && opts.autoImportDb),
            backupReady: Boolean(res.backupReady),
            backupDir: res.backupDir || '',
            overwrittenCount: Number(res.overwrittenCount || 0),
            newCount: Number(res.newCount || 0),
            steps: res.steps || [],
            urlCheck: res.urlCheck || null,
            demoUrl: ftpConfig.demoUrl || '',
            durationMs: Number(res.durationMs || 0),
            status,
            detail: res.urlCheck && !res.urlCheck.ok ? 'Kiểm tra URL sau deploy thất bại.' : ''
          });
          activityMod.appendActivity(paths.activity, { category: 'deploy', action: 'Deploy Hosting', target: projectName, status: status === 'ok' ? 'ok' : 'warn' });
          try {
            if (Notification.isSupported() && (!windowInstance || !windowInstance.isFocused())) {
              new Notification({ title: 'MyStack Deploy hoàn tất', body: `Đã đẩy ${projectName} lên host.` }).show();
            }
          } catch {}
          return {
            ...res,
            exportedSqlFile: res.exportedSqlFile ? path.relative(root, res.exportedSqlFile) : ''
          };
        } catch (err) {
          const report = err?.deployReport || null;
          if (report) {
            getDeploy().appendDeployHistory(paths.deployHistory, {
              id: report.deployId,
              project: projectName,
              projectDir,
              profileId: req.profileId || '',
              profileName: ftpConfig.name || ftpConfig.host || '',
              host: report.host || ftpConfig.host || '',
              remoteBase: report.remoteBase || ftpConfig.remotePath || '',
              environment: ftpConfig.environment || 'demo',
              mode: opts.quickMode || (opts.incremental ? 'changed' : 'full'),
              uploadedFiles: Number(report.uploadedCount || 0),
              changedFiles: report.uploadedFiles || [],
              failedFiles: report.failedFiles || [],
              dbSynced: false,
              backupReady: Boolean(report.backupReady),
              backupDir: report.backupDir || '',
              overwrittenCount: Number(report.overwrittenCount || 0),
              newCount: Number(report.newCount || 0),
              steps: report.steps || [],
              demoUrl: ftpConfig.demoUrl || '',
              durationMs: Number(report.durationMs || 0),
              status: 'error',
              detail: err.message
            });
          }
          activityMod.appendActivity(paths.activity, { category: 'deploy', action: 'Deploy Hosting thất bại', target: projectName, status: 'error', detail: err.message });
          throw err;
        } finally {
          activeDeployJobId = '';
        }
      }
    });
    return queued.promise;
  }));
  ipcMain.handle('deploy:syncDb', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const opts = isRecord(req.options) ? req.options : {};
    const ftpConfig = isRecord(req.ftpConfig) ? req.ftpConfig : {};
    const dbConfig = isRecord(req.dbConfig) ? req.dbConfig : {};
    const projectDir = req.projectDir ? path.resolve(req.projectDir) : '';
    const projectName = projectDir ? path.basename(projectDir) : (opts.localDbName || 'database');
    const queued = jobQueue.enqueue({
      type: 'deploy_sync_db',
      project: projectName,
      label: `Đồng bộ DB: ${opts.localDbName || projectName}`,
      dedupeKey: `deploy-db:${ftpConfig.host || ''}:${dbConfig.name || ''}`,
      cancellable: true,
      meta: {
        projectDir,
        host: ftpConfig.host || '',
        environment: ftpConfig.environment || 'demo'
      },
      runner: async ctx => {
        activeDeployJobId = ctx.jobId;
        let clientExe = '';
        try { clientExe = getMultilang().resolveClientExecutable(paths, settings); } catch {}
        try {
          const res = await getDeploy().syncDatabaseToHost({
            projectDir,
            ftpConfig,
            dbConfig,
            options: opts,
            databaseApi: databaseApi(),
            backupsDir: paths.backups,
            clientExe,
            signal: ctx.signal,
            onProgress: progress => {
              send('deploy-progress', progress);
              ctx.setProgress(progress);
            }
          });
          getDeploy().appendDeployHistory(paths.deployHistory, {
            project: projectName,
            projectDir,
            profileId: req.profileId || '',
            profileName: ftpConfig.name || ftpConfig.host || '',
            host: ftpConfig.host || '',
            remoteBase: ftpConfig.remotePath || '',
            environment: ftpConfig.environment || 'demo',
            mode: 'database',
            uploadedFiles: 0,
            failedFiles: [],
            dbSynced: true,
            demoUrl: ftpConfig.demoUrl || '',
            durationMs: Number(res.durationMs || 0),
            status: 'ok'
          });
          activityMod.appendActivity(paths.activity, { category: 'deploy', action: 'Đồng bộ DB lên Host', target: projectName, status: 'ok' });
          return {
            ...res,
            exportedSqlFile: res.exportedSqlFile ? path.relative(root, res.exportedSqlFile) : ''
          };
        } finally {
          activeDeployJobId = '';
        }
      }
    });
    return queued.promise;
  }));
  ipcMain.handle('app:checkUpdate', respond(async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    const currentVersion = String(pkg.version || '0.0.0');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch('https://auracode.io.vn/version.json', { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const latestVersion = String(data?.version || currentVersion);
      const toNums = v => v.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
      const a = toNums(latestVersion);
      const b = toNums(currentVersion);
      let hasUpdate = false;
      for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        if ((a[i] || 0) > (b[i] || 0)) { hasUpdate = true; break; }
        if ((a[i] || 0) < (b[i] || 0)) break;
      }
      return {
        currentVersion,
        latestVersion,
        hasUpdate,
        downloadUrl: data?.downloadUrl || 'https://auracode.io.vn/',
        notes: data?.notes || ''
      };
    } finally {
      clearTimeout(timer);
    }
  }));
  ipcMain.handle('quit', respond(() => { app.quit(); }));
  registerExtraIpc({
    ipcMain,
    respond,
    exclusive,
    send,
    getWindow: () => windowInstance,
    paths,
    root,
    settings,
    getServices: () => services,
    getRegistry: () => registry,
    manager,
    sites,
    databaseApi,
    getConfigPathMap,
    getDeploy,
    requireVip,
    saveSettings,
    jobQueue,
    backupScheduler,
    startService,
    applySiteConfig,
    isInstalled,
    getTerminal
  });
}
function syncLoginItem(enabled) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
}
function showWindow() {
  if (!windowInstance || windowInstance.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (windowInstance.isMinimized()) windowInstance.restore();
  windowInstance.show(); windowInstance.focus();
}
function createWindow(showNow = false) {
  windowInstance = new BrowserWindow({ width: 1180, height: 760, minWidth: 640, minHeight: 480, show: false, backgroundColor: '#070a11', titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0e16', symbolColor: '#94a3b8', height: 34 }, icon: path.join(__dirname, 'assets', 'icon.ico'), webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, enableWebSQL: false, preload: path.join(__dirname, 'preload.js') } });
  windowInstance.removeMenu();
  windowInstance.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  windowInstance.webContents.on('will-navigate', event => event.preventDefault());
  windowInstance.on('close', event => {
    if (busy || jobQueue?.hasRunning()) { event.preventDefault(); send('notice', 'Đợi tác vụ hiện tại hoàn tất hoặc hủy an toàn trước khi đóng cửa sổ.'); }
  });
  windowInstance.on('closed', () => { windowInstance = null; });
  windowInstance.once('ready-to-show', () => { if (showNow || !settings.startMinimized || !tray) showWindow(); });
  windowInstance.loadURL(pageUrl);
}
function trayAction(action) { exclusive(action).catch(error => { showWindow(); send('notice', error.message); }); }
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
    paths.ensureData(); settings = loadSettings(paths.settings); vipCache = loadVipCache(path.join(paths.data, 'vip-license.json')); migrateAllLegacyDirs(); syncLoginItem(settings.launchAtLogin); registry = loadRegistry(paths);
    services = new Map(registry.services.map(service => [service.id, service]));
    try { await cleanupOrphans(paths.processes, paths.bin); } catch (error) { throw new Error('Không dọn được tiến trình cũ. Đóng các tiến trình MyStack còn chạy rồi mở lại: ' + error.message); }
    manager = new ServiceManager({
      paths,
      services,
      variables: settings,
      onSpawn: trackProcesses,
      onCrash: (id, code) => {
        activityMod.appendActivity(paths.activity, { category: 'service', action: 'Dịch vụ bị crash', target: `${id} (code ${code})`, status: 'error' });
        send('notice', `Dịch vụ ${id} đã dừng đột ngột (mã ${code}).`);
        if (settings.autoRestartServices && !quitting) {
          setTimeout(() => {
            if (!quitting && manager.state(id) === 'error') {
              startService(id).catch(() => {});
            }
          }, 2000);
        }
      }
    });
    jobQueue = createJobQueue({
      file: paths.jobs,
      onChange: () => sendJobsUpdate()
    });
    backupScheduler = createBackupScheduler({
      paths,
      loadSites: () => sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime),
      getDbApi: () => { try { return databaseApi(); } catch { return null; } },
      jobQueue,
      onUpdate: doc => send('backup-schedule-update', doc),
      onActivity: entry => { try { activityMod.appendActivity(paths.activity, entry); } catch {} }
    });
    registerIpc(); createTray();
    if (!settings.startMinimized || !tray) createWindow();
    timer = setInterval(() => {
      if (windowInstance && !windowInstance.isDestroyed() && windowInstance.isVisible() && !windowInstance.isMinimized()) {
        send('status', state());
      }
    }, 5000);
    processTimer = setInterval(() => {
      if (!busy && !quitting && manager.children.size > 0) trackProcesses();
    }, 60000);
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
    backupScheduler.start();
  }).catch(error => { dialog.showErrorBox('MyStack', error.message); quitReady = true; app.quit(); });
  app.on('before-quit', event => {
    if (quitReady) return;
    if (quitting) return;
    event.preventDefault();
    if (busy || jobQueue?.hasRunning()) { showWindow(); send('notice', 'Đợi tác vụ hiện tại hoàn tất hoặc hủy an toàn trước khi thoát.'); return; }
    quitting = true; clearInterval(timer); clearInterval(processTimer); backupScheduler?.stop(); terminalHub.closeAllSessions();
    Promise.resolve(manager?.stopAll()).then(async () => { await tracking; await cleanupOrphans(paths.processes, paths.bin); quitReady = true; tray?.destroy(); app.quit(); }).catch(error => { quitting = false; dialog.showErrorBox('Không thể dừng dịch vụ', error.message); showWindow(); });
  });
  app.on('window-all-closed', () => { if (!tray || !settings.closeToTray) app.quit(); });
}
