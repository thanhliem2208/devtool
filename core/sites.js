const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_SITE_KEYS = [
  'name',
  'path',
  'php',
  'docroot',
  'https',
  'enabled',
  'tag',
  'color',
  'note',
  'archived',
  'lastOpenedAt',
  'dbName',
  'deployProfileId'
];

function validName(name) {
  return typeof name === 'string' && name.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name);
}

function normalizeSiteName(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
}

function inside(parent, target) {
  const relative = path.relative(fs.realpathSync(parent), fs.realpathSync(target));
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

function resolveSiteDirectory(www, valuePath) {
  if (typeof valuePath !== 'string' || !valuePath.trim() || /[\x00-\x1f"<>|?*]/.test(valuePath)) {
    throw new Error('Đường dẫn thư mục site không hợp lệ.');
  }
  const trimmed = valuePath.trim();
  const isAbs = path.isAbsolute(trimmed) || path.win32.isAbsolute(trimmed);
  const target = isAbs ? path.resolve(trimmed) : path.resolve(www, trimmed);
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error('Thư mục site không tồn tại: ' + trimmed);
  }
  if (!isAbs && !inside(www, target)) {
    throw new Error('Đường dẫn tương đối của site phải nằm trong www.');
  }
  return target;
}

function formatStoredPath(www, directory) {
  if (fs.existsSync(www) && inside(www, directory)) {
    const relative = path.relative(fs.realpathSync(www), fs.realpathSync(directory));
    if (relative && !relative.startsWith('..')) return relative.replaceAll('\\', '/');
  }
  return directory;
}

function isNasaniProject(directory) {
  if (fs.existsSync(path.join(directory, 'config', 'type-photo.php'))) return true;
  const appCfg = path.join(directory, 'config', 'app.php');
  if (fs.existsSync(appCfg)) {
    try {
      const content = fs.readFileSync(appCfg, 'utf8');
      if (/NASANICORE|nasani/i.test(content)) return true;
    } catch {}
  }
  return false;
}

function detectEnvInfo(directory) {
  const info = { dbDatabase: '', appUrl: '', sitePath: '', environment: '', hasEnv: false };
  const envFile = path.join(directory, '.env');
  if (!fs.existsSync(envFile)) return info;
  info.hasEnv = true;
  try {
    const raw = fs.readFileSync(envFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key === 'DB_DATABASE') info.dbDatabase = val;
      if (key === 'APP_URL') info.appUrl = val;
      if (key === 'SITE_PATH') info.sitePath = val;
      if (key === 'ENVIRONMENT' || key === 'APP_ENV') info.environment = val;
    }
  } catch {}
  return info;
}

function detectGroup(www, directory) {
  if (!www || !fs.existsSync(www) || !fs.existsSync(directory)) return 'external';
  if (!inside(www, directory)) return 'external';
  const rel = path.relative(fs.realpathSync(www), fs.realpathSync(directory));
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length >= 2) return parts[0];
  return 'root';
}

function buildSite(name, directory, tld = 'test') {
  const docroot = fs.existsSync(path.join(directory, 'public', 'index.php')) ? path.join(directory, 'public') : directory;
  const type = isNasaniProject(directory)
    ? 'nasani'
    : fs.existsSync(path.join(directory, 'artisan'))
      ? 'laravel'
      : fs.existsSync(path.join(directory, 'wp-config.php')) || fs.existsSync(path.join(directory, 'wp-load.php'))
        ? 'wordpress'
        : 'php';
  return { name, host: `${name}.${tld}`, directory, docroot, type };
}

function clearSiteCache(directory) {
  if (!directory || !fs.existsSync(directory)) {
    throw new Error('Không tìm thấy thư mục site.');
  }
  const cacheDirs = ['thumbs', 'caches', 'cache', path.join('storage', 'framework', 'views')];
  let clearedDirs = 0;
  let removedFiles = 0;
  for (const rel of cacheDirs) {
    const full = path.join(directory, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) continue;
    clearedDirs += 1;
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (entry.name === '.gitkeep' || entry.name === '.htaccess' || entry.name === 'index.html') continue;
      const itemPath = path.join(full, entry.name);
      if (entry.isDirectory()) {
        fs.rmSync(itemPath, { recursive: true, force: true });
        removedFiles += 1;
      } else {
        fs.rmSync(itemPath, { force: true });
        removedFiles += 1;
      }
    }
  }
  return { clearedDirs, removedFiles };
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
  const entries = fs.readdirSync(www, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && inside(www, path.join(www, entry.name)));
  const byName = new Map();
  for (const entry of entries) {
    if (!validName(entry.name)) continue;
    byName.set(entry.name, buildSite(entry.name, path.join(www, entry.name), tld));
  }
  for (const entry of entries) {
    if (validName(entry.name)) continue;
    const normalized = normalizeSiteName(entry.name);
    if (!validName(normalized) || byName.has(normalized)) continue;
    byName.set(normalized, buildSite(normalized, path.join(www, entry.name), tld));
  }
  return [...byName.values()];
}

function load(file, www, tld, defaultPhp) {
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('Cấu hình sites.json phải là object.');
  if (!validName(tld)) throw new Error('Đuôi domain không hợp lệ.');
  const byName = new Map(scanSites(www, tld).map(site => [site.name, site]));
  for (const [name, value] of Object.entries(configured)) {
    if (!validName(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cấu hình site không hợp lệ: ' + name);
    if (typeof value.path === 'string' && value.path.trim()) {
      try {
        const directory = resolveSiteDirectory(www, value.path);
        byName.set(name, buildSite(name, directory, tld));
      } catch {}
    }
  }
  return [...byName.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(site => {
      const value = Object.hasOwn(configured, site.name) ? configured[site.name] : {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cấu hình site không hợp lệ: ' + site.name);
      if (value.php !== undefined && (typeof value.php !== 'string' || !/^[a-zA-Z0-9_-]*$/.test(value.php))) throw new Error('PHP runtime không hợp lệ cho site ' + site.name);
      if (value.https !== undefined && typeof value.https !== 'boolean') throw new Error('HTTPS phải là boolean cho site ' + site.name);
      if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('Trạng thái site phải là boolean cho site ' + site.name);
      if (value.path !== undefined && typeof value.path !== 'string') throw new Error('Đường dẫn site không hợp lệ cho site ' + site.name);
      const envInfo = detectEnvInfo(site.directory);
      const adminPath = site.type === 'wordpress' ? '/wp-admin' : (site.type === 'nasani' || site.type === 'laravel') ? '/admin' : '';
      return {
        ...site,
        php: value.php || defaultPhp,
        phpOverride: value.php || '',
        docrootOverride: value.docroot || '',
        pathOverride: value.path || '',
        https: value.https === true,
        enabled: value.enabled !== false,
        tag: typeof value.tag === 'string' ? value.tag : '',
        color: typeof value.color === 'string' ? value.color : '',
        note: typeof value.note === 'string' ? value.note : '',
        archived: value.archived === true,
        lastOpenedAt: typeof value.lastOpenedAt === 'string' ? value.lastOpenedAt : '',
        deployProfileId: typeof value.deployProfileId === 'string' ? value.deployProfileId : '',
        detectedDb: envInfo.dbDatabase || '',
        dbName: (typeof value.dbName === 'string' && value.dbName) || envInfo.dbDatabase || '',
        hasEnv: envInfo.hasEnv,
        appUrl: envInfo.appUrl || '',
        group: detectGroup(www, site.directory),
        adminPath,
        hasGit: fs.existsSync(path.join(site.directory, '.git')),
        docroot: value.docroot ? resolveDocroot(site.directory, value.docroot) : resolveDocroot(site.directory, path.relative(site.directory, site.docroot))
      };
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
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !ALLOWED_SITE_KEYS.includes(key))) {
    throw new Error('Cấu hình site không hợp lệ.');
  }
  if (!validName(value.name) || ['__proto__', 'constructor', 'prototype'].includes(value.name)) throw new Error('Tên site không hợp lệ.');
  const existing = load(file, www, settings.tld, settings.phpRuntime).find(item => item.name === value.name);
  let customDir = '';
  if (value.path !== undefined) {
    if (typeof value.path !== 'string') throw new Error('Đường dẫn site không hợp lệ.');
    if (value.path.trim()) customDir = resolveSiteDirectory(www, value.path);
  }
  const site = customDir ? buildSite(value.name, customDir, settings.tld) : existing;
  if (!site) throw new Error('Không tìm thấy site trong www/.');
  if (value.php !== undefined && value.php !== '' && (typeof value.php !== 'string' || services.get(value.php)?.kind !== 'php')) throw new Error('Chọn PHP đã đăng ký.');
  if (value.docroot !== undefined) resolveDocroot(site.directory, value.docroot);
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('Cấu hình sites.json phải là object.');
  const next = { ...(Object.hasOwn(configured, site.name) ? configured[site.name] : {}) };
  if (value.path !== undefined) {
    if (customDir) next.path = formatStoredPath(www, customDir);
    else delete next.path;
  }
  for (const key of ['php', 'docroot', 'tag', 'color', 'note', 'lastOpenedAt', 'dbName', 'deployProfileId']) {
    if (value[key] !== undefined) {
      if (value[key]) next[key] = String(value[key]).slice(0, key === 'note' ? 1000 : 256);
      else delete next[key];
    }
  }
  for (const key of ['https', 'enabled', 'archived']) {
    if (value[key] !== undefined) {
      if (typeof value[key] !== 'boolean') throw new Error(`${key} phải là boolean.`);
      next[key] = value[key];
    }
  }
  Object.defineProperty(configured, site.name, { value: next, enumerable: true, configurable: true, writable: true });
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  save(file, configured);
  try { return load(file, www, settings.tld, settings.phpRuntime); }
  catch (error) { if (previous === null) fs.rmSync(file); else fs.writeFileSync(file, previous); throw error; }
}

function remove(file, www, settings, name) {
  if (!validName(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('Tên site không hợp lệ.');
  const configured = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('Cấu hình sites.json phải là object.');
  if (Object.hasOwn(configured, name)) {
    delete configured[name];
    save(file, configured);
  }
  return load(file, www, settings.tld, settings.phpRuntime);
}

function create(www, value) {
  const name = typeof value?.name === 'string' ? value.name.trim().toLowerCase() : '';
  if (!validName(name)) throw new Error('Tên site chỉ gồm chữ thường, số và dấu gạch ngang.');
  const parentDir = value?.parentPath ? resolveSiteDirectory(www, value.parentPath) : www;
  const directory = path.join(parentDir, name);
  if (fs.existsSync(directory)) throw new Error('Thư mục site đã tồn tại.');
  if (value?.sourceSite) {
    const sourceName = String(value.sourceSite).trim().toLowerCase();
    if (!validName(sourceName)) throw new Error('Site mẫu không hợp lệ.');
    const sourceDir = value.sourceDir ? resolveSiteDirectory(www, value.sourceDir) : path.join(www, sourceName);
    if (!fs.existsSync(sourceDir) || (!value.sourceDir && !inside(www, sourceDir))) throw new Error('Không tìm thấy site mẫu trong www.');
    fs.cpSync(sourceDir, directory, { recursive: true });
    return { name, directory };
  }
  const usePublic = value?.template === 'public';
  const docroot = usePublic ? path.join(directory, 'public') : directory;
  fs.mkdirSync(docroot, { recursive: true });
  fs.writeFileSync(path.join(docroot, 'index.php'), `<?php\nheader('Content-Type: text/html; charset=utf-8');\necho '<h1>${name}</h1><p>PHP ' . PHP_VERSION . '</p>';\n`);
  return { name, directory };
}

module.exports = {
  validName,
  normalizeSiteName,
  resolveSiteDirectory,
  formatStoredPath,
  detectEnvInfo,
  isNasaniProject,
  scanSites,
  load,
  applyHttps,
  save,
  set,
  remove,
  create,
  resolveDocroot,
  clearSiteCache
};
