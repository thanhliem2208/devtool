const fs = require('node:fs');
const path = require('node:path');

function validName(name) {
  return typeof name === 'string' && name.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name);
}

function inside(parent, target) {
  const relative = path.relative(fs.realpathSync(parent), fs.realpathSync(target));
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

function resolveDocroot(directory, value) {
  if (typeof value !== 'string' || /[\x00-\x1f"<>]/.test(value) || path.isAbsolute(value) || path.win32.isAbsolute(value)) throw new Error('Document root phải là thư mục con tương đối của site.');
  const target = path.resolve(directory, value || '.');
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory() || !inside(directory, target)) throw new Error('Document root không tồn tại hoặc nằm ngoài thư mục site.');
  return target;
}

function scanSites(www, tld = 'test') {
  if (!fs.existsSync(www)) return [];
  if (!validName(tld)) throw new Error('Đuôi domain không hợp lệ.');
  return fs.readdirSync(www, { withFileTypes: true }).filter(entry => entry.isDirectory() && validName(entry.name) && inside(www, path.join(www, entry.name))).map(entry => {
    const directory = path.join(www, entry.name);
    const docroot = fs.existsSync(path.join(directory, 'public', 'index.php')) ? path.join(directory, 'public') : directory;
    return { name: entry.name, host: `${entry.name}.${tld}`, directory, docroot, type: fs.existsSync(path.join(directory, 'artisan')) ? 'laravel' : fs.existsSync(path.join(directory, 'wp-config.php')) || fs.existsSync(path.join(directory, 'wp-load.php')) ? 'wordpress' : 'php' };
  });
}

function load(file, www, tld, defaultPhp) {
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('Cấu hình sites.json phải là object.');
  const scanned = scanSites(www, tld);
  return scanned.map(site => {
    const value = Object.hasOwn(configured, site.name) ? configured[site.name] : {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cấu hình site không hợp lệ: ' + site.name);
    if (value.php !== undefined && (typeof value.php !== 'string' || !/^[a-zA-Z0-9_-]*$/.test(value.php))) throw new Error('PHP runtime không hợp lệ cho site ' + site.name);
    if (value.https !== undefined && typeof value.https !== 'boolean') throw new Error('HTTPS phải là boolean cho site ' + site.name);
    if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('Trạng thái site phải là boolean cho site ' + site.name);
    return { ...site, php: value.php || defaultPhp, phpOverride: value.php || '', docrootOverride: value.docroot || '', https: value.https === true, enabled: value.enabled !== false, docroot: value.docroot ? resolveDocroot(site.directory, value.docroot) : resolveDocroot(site.directory, path.relative(site.directory, site.docroot)) };
  });
}

function applyHttps(sites, settings) {
  return sites.map(site => ({ ...site, https: settings.httpsAllSites === true || site.https === true }));
}

function save(file, sites) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp';
  try { fs.writeFileSync(temporary, `${JSON.stringify(sites, null, 2)}\n`); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
  return sites;
}

function set(file, www, settings, services, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['name', 'php', 'docroot', 'https', 'enabled'].includes(key))) throw new Error('Cấu hình site không hợp lệ.');
  const site = scanSites(www, settings.tld).find(item => item.name === value.name);
  if (!site) throw new Error('Không tìm thấy site trong www/.');
  if (value.php !== undefined && value.php !== '' && (typeof value.php !== 'string' || services.get(value.php)?.kind !== 'php')) throw new Error('Chọn PHP đã đăng ký.');
  if (value.docroot !== undefined) resolveDocroot(site.directory, value.docroot);
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('Cấu hình sites.json phải là object.');
  const next = { ...(Object.hasOwn(configured, site.name) ? configured[site.name] : {}) };
  for (const key of ['php', 'docroot']) if (value[key] !== undefined) { if (value[key]) next[key] = value[key]; else delete next[key]; }
  if (value.https !== undefined) { if (typeof value.https !== 'boolean') throw new Error('HTTPS phải là boolean.'); next.https = value.https; }
  if (value.enabled !== undefined) { if (typeof value.enabled !== 'boolean') throw new Error('Trạng thái site phải là boolean.'); next.enabled = value.enabled; }
  Object.defineProperty(configured, site.name, { value: next, enumerable: true, configurable: true, writable: true });
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  save(file, configured);
  try { return load(file, www, settings.tld, settings.phpRuntime); }
  catch (error) { if (previous === null) fs.rmSync(file); else fs.writeFileSync(file, previous); throw error; }
}

function create(www, value) {
  const name = typeof value?.name === 'string' ? value.name.trim().toLowerCase() : '';
  if (!validName(name)) throw new Error('Tên site chỉ gồm chữ thường, số và dấu gạch ngang.');
  const directory = path.join(www, name);
  if (fs.existsSync(directory)) throw new Error('Thư mục site đã tồn tại.');
  if (value?.sourceSite) {
    const sourceName = String(value.sourceSite).trim().toLowerCase();
    if (!validName(sourceName)) throw new Error('Site mẫu không hợp lệ.');
    const sourceDir = path.join(www, sourceName);
    if (!fs.existsSync(sourceDir) || !inside(www, sourceDir)) throw new Error('Không tìm thấy site mẫu trong www.');
    fs.cpSync(sourceDir, directory, { recursive: true });
    return name;
  }
  const usePublic = value?.template === 'public';
  const docroot = usePublic ? path.join(directory, 'public') : directory;
  fs.mkdirSync(docroot, { recursive: true });
  fs.writeFileSync(path.join(docroot, 'index.php'), `<?php\nheader('Content-Type: text/html; charset=utf-8');\necho '<h1>${name}</h1><p>PHP ' . PHP_VERSION . '</p>';\n`);
  return name;
}

module.exports = { validName, scanSites, load, applyHttps, save, set, create, resolveDocroot };
