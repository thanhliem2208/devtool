const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sites = require('./sites');
const {
  normalizeProjectName,
  normalizeParentName,
  copyFolder,
  renderEnv,
  computeAccessEnv,
  computeDbName,
  randomKey
} = require('./scaffold');

const DEFAULT_PRESETS = [
  {
    id: 'preset_nasani_standard',
    name: 'NASANI Standard',
    phpRuntime: 'php84',
    sourceType: 'folder',
    sourcePath: '',
    dbMode: 'sample',
    sqlFile: 'database_null.sql',
    accessMode: 'vhost',
    speedMode: 'turbo',
    description: 'Core chuẩn NASANICORE kèm database_null.sql',
    builtIn: true
  },
  {
    id: 'preset_nasani_shop',
    name: 'NASANI Shop',
    phpRuntime: 'php84',
    sourceType: 'folder',
    sourcePath: '',
    dbMode: 'sample',
    sqlFile: 'shop.sql',
    accessMode: 'vhost',
    speedMode: 'turbo',
    description: 'Template bán hàng NASANICORE',
    builtIn: true
  },
  {
    id: 'preset_nasani_landing',
    name: 'NASANI Landing',
    phpRuntime: 'php83',
    sourceType: 'folder',
    sourcePath: '',
    dbMode: 'sample',
    sqlFile: 'landing.sql',
    accessMode: 'vhost',
    speedMode: 'turbo',
    description: 'Landing page nhẹ chạy PHP 8.3',
    builtIn: true
  },
  {
    id: 'preset_wordpress',
    name: 'WordPress',
    phpRuntime: 'php83',
    sourceType: 'folder',
    sourcePath: '',
    dbMode: 'empty',
    sqlFile: '',
    accessMode: 'vhost',
    speedMode: 'full',
    description: 'Dự án WordPress với database rỗng',
    builtIn: true
  }
];

function parseEnvMap(content) {
  const map = {};
  for (const line of String(content || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    map[key] = value;
  }
  return map;
}

function readProjectEnv(directory) {
  if (!directory || !fs.existsSync(directory)) throw new Error('Không tìm thấy thư mục dự án.');
  const envPath = path.join(directory, '.env');
  const examplePath = path.join(directory, '.env.example');
  const filePath = fs.existsSync(envPath) ? envPath : (fs.existsSync(examplePath) ? examplePath : envPath);
  const exists = fs.existsSync(filePath);
  const content = exists ? fs.readFileSync(filePath, 'utf8') : '';
  return {
    path: envPath,
    exists: fs.existsSync(envPath),
    usingExample: !fs.existsSync(envPath) && fs.existsSync(examplePath),
    hasBackup: fs.existsSync(`${envPath}.bak`),
    content,
    parsed: parseEnvMap(content)
  };
}

function writeProjectEnv(directory, content) {
  if (!directory || !fs.existsSync(directory)) throw new Error('Không tìm thấy thư mục dự án.');
  if (typeof content !== 'string') throw new Error('Nội dung .env không hợp lệ.');
  const envPath = path.join(directory, '.env');
  if (fs.existsSync(envPath)) {
    fs.copyFileSync(envPath, `${envPath}.bak`);
  }
  fs.writeFileSync(envPath, content, 'utf8');
  return readProjectEnv(directory);
}

function loadPresets(file) {
  if (!file || !fs.existsSync(file)) return DEFAULT_PRESETS.map(p => ({ ...p }));
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data) || !data.length) return DEFAULT_PRESETS.map(p => ({ ...p }));
    return data;
  } catch {
    return DEFAULT_PRESETS.map(p => ({ ...p }));
  }
}

function savePreset(file, raw = {}) {
  const list = loadPresets(file);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `preset_${Date.now()}`;
  const item = {
    id,
    name: String(raw.name || 'Preset mới').trim().slice(0, 80),
    phpRuntime: String(raw.phpRuntime || 'php84'),
    sourceType: ['folder', 'zip', 'git'].includes(raw.sourceType) ? raw.sourceType : 'folder',
    sourcePath: String(raw.sourcePath || ''),
    dbMode: ['empty', 'sample', 'clone', 'none'].includes(raw.dbMode) ? raw.dbMode : 'empty',
    sqlFile: String(raw.sqlFile || ''),
    accessMode: raw.accessMode === 'path' ? 'path' : 'vhost',
    speedMode: raw.speedMode === 'full' ? 'full' : 'turbo',
    description: String(raw.description || '').slice(0, 200),
    builtIn: Boolean(raw.builtIn)
  };
  const idx = list.findIndex(p => p.id === id);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  return item;
}

function removePreset(file, id) {
  const list = loadPresets(file).filter(p => p.id !== id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  return list;
}

async function cloneProject({ paths, settings, services, sourceName, targetName, targetParent = '', cloneDb = false, speedMode = 'turbo', dbApi = null }) {
  const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
  const sourceSite = allSites.find(s => s.name === sourceName);
  if (!sourceSite) throw new Error('Không tìm thấy dự án nguồn.');
  const normalizedTarget = normalizeProjectName(targetName);
  if (!normalizedTarget) throw new Error('Tên dự án đích không hợp lệ.');
  const siteName = sites.normalizeSiteName(normalizedTarget);
  if (!sites.validName(siteName)) throw new Error('Tên site đích không hợp lệ.');
  const normalizedParent = targetParent ? normalizeParentName(targetParent) : (sourceSite.group && sourceSite.group !== 'root' && sourceSite.group !== 'external' ? sourceSite.group : '');
  const parentDir = normalizedParent ? path.join(paths.www, normalizedParent) : paths.www;
  fs.mkdirSync(parentDir, { recursive: true });
  const destDir = path.join(parentDir, normalizedTarget);
  if (fs.existsSync(destDir)) throw new Error('Thư mục dự án đích đã tồn tại.');

  await copyFolder(sourceSite.directory, destDir, speedMode === 'full' ? 'full' : 'turbo');

  let newDbName = '';
  if (cloneDb && sourceSite.dbName && dbApi) {
    newDbName = computeDbName(normalizedParent, normalizedTarget);
    await dbApi.cloneDatabase(sourceSite.dbName, newDbName);
  }

  const access = computeAccessEnv({
    accessMode: 'vhost',
    parent: normalizedParent,
    projectName: normalizedTarget,
    tld: settings.tld,
    httpsAllSites: settings.httpsAllSites,
    apachePort: settings.apachePort,
    apacheSslPort: settings.apacheSslPort
  });

  const envFile = path.join(destDir, '.env');
  if (fs.existsSync(envFile)) {
    const rawEnv = fs.readFileSync(envFile, 'utf8');
    const updatedEnv = renderEnv(rawEnv, {
      randomKey: randomKey(),
      sitePath: access.sitePath,
      appUrl: access.appUrl,
      ...(newDbName ? { dbDatabase: newDbName } : {})
    });
    fs.writeFileSync(envFile, updatedEnv, 'utf8');
  }

  sites.set(paths.sites, paths.www, settings, services, {
    name: siteName,
    ...(normalizedParent ? { path: destDir } : {}),
    php: sourceSite.phpOverride || '',
    https: sourceSite.https,
    enabled: false,
    ...(newDbName ? { dbName: newDbName } : {})
  });

  return {
    sourceName,
    siteName,
    destDir,
    relativePath: sites.formatStoredPath(paths.www, destDir),
    dbName: newDbName
  };
}

function renameProject({ paths, settings, services, oldName, newName, renameFolder = false }) {
  const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
  const existing = allSites.find(s => s.name === oldName);
  if (!existing) throw new Error('Không tìm thấy dự án cần đổi tên.');
  const targetSiteName = sites.normalizeSiteName(newName);
  if (!sites.validName(targetSiteName)) throw new Error('Tên dự án mới không hợp lệ.');
  if (allSites.some(s => s.name === targetSiteName && s.name !== oldName)) {
    throw new Error('Tên site mới đã tồn tại.');
  }

  let newDir = existing.directory;
  if (renameFolder) {
    const parentDir = path.dirname(existing.directory);
    const candidate = path.join(parentDir, targetSiteName);
    if (candidate !== existing.directory) {
      if (fs.existsSync(candidate)) throw new Error('Thư mục mới đã tồn tại.');
      fs.renameSync(existing.directory, candidate);
      newDir = candidate;
    }
  }

  const envFile = path.join(newDir, '.env');
  if (fs.existsSync(envFile)) {
    const access = computeAccessEnv({
      accessMode: 'vhost',
      projectName: targetSiteName,
      tld: settings.tld,
      httpsAllSites: settings.httpsAllSites || existing.https,
      apachePort: settings.apachePort,
      apacheSslPort: settings.apacheSslPort
    });
    const updatedEnv = renderEnv(fs.readFileSync(envFile, 'utf8'), { appUrl: access.appUrl });
    fs.writeFileSync(envFile, updatedEnv, 'utf8');
  }

  sites.remove(paths.sites, paths.www, settings, oldName);
  sites.set(paths.sites, paths.www, settings, services, {
    name: targetSiteName,
    path: newDir,
    php: existing.phpOverride || '',
    docroot: existing.docrootOverride || '',
    https: existing.https,
    enabled: existing.enabled,
    tag: existing.tag || '',
    color: existing.color || '',
    note: existing.note || '',
    archived: existing.archived === true,
    dbName: existing.dbName || '',
    deployProfileId: existing.deployProfileId || ''
  });

  return { oldName, newName: targetSiteName, directory: newDir };
}

function runComposerCommand(paths, settings, services, siteName, args = ['install'], onData) {
  const site = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(s => s.name === siteName);
  if (!site) throw new Error('Không tìm thấy dự án.');
  const runtime = services.get(site.php);
  const phpDir = runtime?.installDir ? path.resolve(paths.root, runtime.installDir) : path.join(paths.bin, 'php', site.php);
  const phpExe = path.join(phpDir, 'php.exe');
  const composerPhar = path.join(paths.bin, 'composer', 'composer.phar');
  if (!fs.existsSync(phpExe)) throw new Error(`Chưa cài PHP ${site.php}.`);
  if (!fs.existsSync(composerPhar)) throw new Error('Chưa cài Composer (bin/composer/composer.phar).');
  const safeArgs = (Array.isArray(args) ? args : [String(args)]).map(String).filter(Boolean);
  return new Promise((resolve, reject) => {
    const child = spawn(phpExe, [composerPhar, ...safeArgs, '--no-interaction'], {
      cwd: site.directory,
      env: { ...process.env, PHPRC: phpDir },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    const onChunk = chunk => {
      const text = chunk.toString('utf8');
      output += text;
      onData?.(text);
    };
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.once('error', reject);
    child.once('exit', code => {
      if (code === 0) resolve({ ok: true, code: 0, output });
      else reject(new Error(output.trim().slice(-600) || `Composer exited with code ${code}`));
    });
  });
}

module.exports = {
  DEFAULT_PRESETS,
  parseEnvMap,
  readProjectEnv,
  writeProjectEnv,
  loadPresets,
  savePreset,
  removePreset,
  cloneProject,
  renameProject,
  runComposerCommand
};
