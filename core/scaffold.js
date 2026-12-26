const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { normalizeSiteName, formatStoredPath } = require('./sites');
const { validateName: validateDbName } = require('./database');

const runFile = promisify(execFile);

const IGNORED_PARENTS = new Set(['toolv2', '.well-known', 'node_modules', 'vendor']);
const PROJECT_MARKERS = ['index.php', 'artisan', 'wp-config.php', 'wp-load.php', 'composer.json', 'package.json', '.env'];

function currentMonthFolder(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2);
  const month = date.getMonth() + 1;
  return `${yy}t${month}`;
}

function normalizeProjectName(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeParentName(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .replace(/[\\/]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.') || IGNORED_PARENTS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function hasProjectMarker(directory) {
  return PROJECT_MARKERS.some(file => fs.existsSync(path.join(directory, file))) || fs.existsSync(path.join(directory, 'public', 'index.php'));
}

function listParents(www, date = new Date()) {
  const currentMonth = currentMonthFolder(date);
  if (!fs.existsSync(www)) return { currentMonth, parents: [] };
  const dirs = fs.readdirSync(www, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_PARENTS.has(entry.name.toLowerCase()))
    .map(entry => entry.name)
    .sort((a, b) => {
      if (a === currentMonth) return -1;
      if (b === currentMonth) return 1;
      return a.localeCompare(b);
    });
  return { currentMonth, parents: dirs };
}

function listSqlSamples(sqlSamplesDir) {
  if (!sqlSamplesDir) return [];
  fs.mkdirSync(sqlSamplesDir, { recursive: true });
  const samples = fs.readdirSync(sqlSamplesDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.sql'))
    .map(entry => {
      const resolved = path.resolve(sqlSamplesDir, entry.name);
      return { name: entry.name, label: entry.name, path: resolved };
    });
  samples.sort((a, b) => {
    const ap = a.name.toLowerCase() === 'database_null.sql' ? 0 : 1;
    const bp = b.name.toLowerCase() === 'database_null.sql' ? 0 : 1;
    return ap - bp || a.label.localeCompare(b.label);
  });
  return samples;
}

function listSources(www, toolv2Dir = path.join(www, 'toolv2'), sqlSamplesDir = '') {
  const folders = [];
  if (fs.existsSync(www)) {
    const topEntries = fs.readdirSync(www, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_PARENTS.has(entry.name.toLowerCase()));
    for (const entry of topEntries) {
      const full = path.join(www, entry.name);
      if (hasProjectMarker(full)) {
        folders.push({
          id: entry.name,
          label: entry.name,
          path: full,
          hasVendor: fs.existsSync(path.join(full, 'vendor')),
          hasNodeModules: fs.existsSync(path.join(full, 'node_modules')),
          hasEnv: fs.existsSync(path.join(full, '.env')) || fs.existsSync(path.join(full, '.env.example'))
        });
      }
      const subEntries = fs.readdirSync(full, { withFileTypes: true })
        .filter(sub => sub.isDirectory() && !sub.name.startsWith('.') && !['node_modules', 'vendor', 'caches', 'compiled', 'public', 'assets', 'config', 'src', 'upload', 'bootstrap'].includes(sub.name.toLowerCase()));
      for (const sub of subEntries) {
        const subFull = path.join(full, sub.name);
        if (hasProjectMarker(subFull)) {
          folders.push({
            id: `${entry.name}/${sub.name}`,
            label: `${entry.name}/${sub.name}`,
            path: subFull,
            hasVendor: fs.existsSync(path.join(subFull, 'vendor')),
            hasNodeModules: fs.existsSync(path.join(subFull, 'node_modules')),
            hasEnv: fs.existsSync(path.join(subFull, '.env')) || fs.existsSync(path.join(subFull, '.env.example'))
          });
        }
      }
    }
  }
  const priority = name => (name === 'nasani_85v2' ? 0 : name === 'nasani_85' ? 1 : 2);
  folders.sort((a, b) => priority(a.id) - priority(b.id) || a.label.localeCompare(b.label));

  const zips = [];
  if (toolv2Dir && fs.existsSync(toolv2Dir)) {
    for (const entry of fs.readdirSync(toolv2Dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.zip')) {
        zips.push({ name: entry.name, path: path.join(toolv2Dir, entry.name) });
      }
    }
  }
  zips.sort((a, b) => {
    const ap = a.name.toLowerCase() === 'nasani_85v2.zip' ? 0 : 1;
    const bp = b.name.toLowerCase() === 'nasani_85v2.zip' ? 0 : 1;
    return ap - bp || a.name.localeCompare(b.name);
  });

  const sqlSamples = listSqlSamples(sqlSamplesDir);

  return { folders, zips, sqlSamples, defaultSql: sqlSamples[0]?.path || '' };
}

function randomKey() {
  return crypto.randomBytes(16).toString('hex');
}

function readEnvTemplate(sourceDir) {
  if (sourceDir) {
    for (const name of ['.env', '.env.example']) {
      const file = path.join(sourceDir, name);
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    }
  }
  return [
    'ENVIRONMENT=dev',
    'CACHE_CSS=false',
    'CACHE_JS=false',
    '',
    'RANDOMKEY=',
    '',
    'SITE_PATH=/',
    'APP_URL="https://localhost${SITE_PATH}"',
    'APP_TIMEZONE=Asia/Ho_Chi_Minh',
    'ASSET_URL="${APP_URL}/assets"',
    'APP_PROTOCOL=true',
    '',
    'DB_CONNECTION=mysql',
    'DB_HOST=127.0.0.1',
    'DB_PORT=3306',
    'DB_DATABASE=""',
    'DB_USERNAME="root"',
    'DB_PASSWORD=""',
    'DB_PREFIX=table_'
  ].join('\n') + '\n';
}

function setEnvValue(lines, key, value, quoted = false) {
  const formatted = quoted ? `${key}="${value}"` : `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`);
  const index = lines.findIndex(line => pattern.test(line));
  if (index >= 0) lines[index] = formatted;
  else lines.push(formatted);
}

function renderEnv(templateContent, vars) {
  const base = (templateContent || readEnvTemplate(null)).replace(/\r\n/g, '\n');
  const lines = base.split('\n');
  if (vars.randomKey !== undefined) setEnvValue(lines, 'RANDOMKEY', vars.randomKey);
  if (vars.sitePath !== undefined) setEnvValue(lines, 'SITE_PATH', vars.sitePath);
  if (vars.appUrl !== undefined) setEnvValue(lines, 'APP_URL', vars.appUrl, true);
  if (vars.dbHost !== undefined) setEnvValue(lines, 'DB_HOST', vars.dbHost);
  if (vars.dbPort !== undefined) setEnvValue(lines, 'DB_PORT', String(vars.dbPort));
  if (vars.dbDatabase !== undefined) setEnvValue(lines, 'DB_DATABASE', vars.dbDatabase, true);
  return lines.join('\n').replace(/\n*$/, '\n');
}

function computeAccessEnv({ accessMode = 'vhost', parent = '', projectName = '', tld = 'test', httpsAllSites = true, apachePort = 80, apacheSslPort = 443 } = {}) {
  const normalizedProject = normalizeProjectName(projectName);
  const siteName = normalizeSiteName(normalizedProject);
  const normalizedParent = parent ? normalizeParentName(parent) : '';
  if (accessMode === 'path') {
    const sitePath = normalizedProject ? (normalizedParent ? `/${normalizedParent}/${normalizedProject}/` : `/${normalizedProject}/`) : '/';
    const portSuffix = Number(apachePort) && Number(apachePort) !== 80 ? `:${apachePort}` : '';
    const appUrl = `http://localhost${portSuffix}\${SITE_PATH}`;
    const previewUrl = `http://localhost${portSuffix}${sitePath}`;
    return { sitePath, appUrl, previewUrl };
  }
  const sitePath = '/';
  const useHttps = Boolean(httpsAllSites);
  const scheme = useHttps ? 'https' : 'http';
  const port = useHttps ? Number(apacheSslPort || 443) : Number(apachePort || 80);
  const defaultPort = useHttps ? 443 : 80;
  const portSuffix = port && port !== defaultPort ? `:${port}` : '';
  const host = siteName ? `${siteName}.${tld || 'test'}` : `localhost`;
  const appUrl = `${scheme}://${host}${portSuffix}\${SITE_PATH}`;
  const previewUrl = siteName ? `${scheme}://${host}${portSuffix}/` : '—';
  return { sitePath, appUrl, previewUrl };
}

function computeDbName(parent, projectName) {
  const raw = parent ? `${parent}_${projectName}` : projectName;
  return raw.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 64);
}

function runRobocopy(sourceDir, destDir, excludeDirs) {
  return new Promise((resolve, reject) => {
    const args = [sourceDir, destDir, '/E', '/MT:64', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'];
    if (excludeDirs.length) args.push('/XD', ...excludeDirs);
    const child = spawn('robocopy.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('exit', code => {
      if (code !== null && code <= 7) resolve(code);
      else reject(new Error(stderr.trim() || `Robocopy thất bại với mã ${code}`));
    });
  });
}

async function createJunction(linkPath, targetPath) {
  if (!fs.existsSync(targetPath) || fs.existsSync(linkPath)) return;
  if (process.platform === 'win32') {
    await runFile('cmd.exe', ['/c', 'mklink', '/J', linkPath, targetPath], { windowsHide: true });
  } else {
    fs.symlinkSync(targetPath, linkPath, 'dir');
  }
}

async function copyFolder(sourceDir, destDir, speedMode = 'turbo') {
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error('Không tìm thấy thư mục nguồn để sao chép.');
  }
  const turbo = speedMode === 'turbo';
  const exclude = turbo ? ['node_modules', 'vendor', 'caches', 'compiled', '.git'] : ['.git'];
  if (process.platform === 'win32') {
    await runRobocopy(sourceDir, destDir, exclude);
  } else {
    const excludeSet = new Set(exclude);
    fs.cpSync(sourceDir, destDir, {
      recursive: true,
      filter: src => !excludeSet.has(path.basename(src))
    });
  }
  fs.mkdirSync(path.join(destDir, 'caches'), { recursive: true });
  fs.mkdirSync(path.join(destDir, 'compiled'), { recursive: true });
  if (turbo) {
    for (const dir of ['node_modules', 'vendor']) {
      const target = path.join(sourceDir, dir);
      if (fs.existsSync(target)) await createJunction(path.join(destDir, dir), target);
    }
  }
}

async function extractZip(zipPath, destDir) {
  if (!fs.existsSync(zipPath) || !fs.statSync(zipPath).isFile()) {
    throw new Error('Không tìm thấy file .zip nguồn.');
  }
  fs.mkdirSync(destDir, { recursive: true });
  try {
    await runFile('tar.exe', ['-xf', zipPath, '-C', destDir], { windowsHide: true, timeout: 120000 });
  } catch {
    if (process.platform !== 'win32') throw new Error('Không thể giải nén file .zip.');
    const quote = v => `'${String(v).replaceAll("'", "''")}'`;
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${quote(zipPath)} -DestinationPath ${quote(destDir)} -Force`], { windowsHide: true, timeout: 120000 });
  }
  const entries = fs.readdirSync(destDir, { withFileTypes: true });
  if (entries.length === 1 && entries[0].isDirectory() && !hasProjectMarker(destDir)) {
    const inner = path.join(destDir, entries[0].name);
    for (const child of fs.readdirSync(inner)) {
      fs.renameSync(path.join(inner, child), path.join(destDir, child));
    }
    fs.rmdirSync(inner);
  }
}

async function cloneGitSource(gitUrl, destDir) {
  const cleanUrl = String(gitUrl || '').trim();
  if (!/^(?:https?:\/\/|git@|ssh:\/\/)/i.test(cleanUrl)) {
    throw new Error('URL Git repository không hợp lệ.');
  }
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  await runFile('git', ['clone', '--depth', '1', cleanUrl, destDir], { windowsHide: true, timeout: 180000 });
}

async function initDatabase(dbApi, { dbName, dbMode, overwrite, overwriteDb, sqlFile, cloneFromDb }) {
  if (dbMode === 'none') return;
  const valid = validateDbName(dbName);
  if (dbMode === 'clone' && cloneFromDb && typeof dbApi.cloneDatabase === 'function') {
    if (overwrite || overwriteDb) {
      await dbApi.drop(valid, valid).catch(() => {});
    }
    await dbApi.cloneDatabase(cloneFromDb, valid);
    return;
  }
  if (overwrite || overwriteDb) {
    await dbApi.drop(valid, valid).catch(() => {});
  }
  await dbApi.create(valid).catch(error => {
    if (!/database exists/i.test(error.message)) throw error;
  });
  if (dbMode === 'sample') {
    if (!sqlFile || !fs.existsSync(sqlFile)) throw new Error('Không tìm thấy file .sql để nạp bảng mẫu.');
    await dbApi.restore(valid, sqlFile);
  }
}

async function scaffoldProject({
  www,
  parent,
  projectName,
  sourceType,
  sourcePath,
  gitUrl,
  speedMode,
  overwrite,
  overwriteDb,
  envVars,
  dbApi,
  dbName,
  dbMode,
  sqlFile,
  cloneFromDb,
  onProgress
}) {
  const emit = (step, label, percent) => {
    onProgress?.({ step, totalSteps: 4, label, percent });
  };
  const normalizedName = normalizeProjectName(projectName);
  if (!normalizedName) throw new Error('Tên dự án không hợp lệ.');
  const siteName = normalizeSiteName(normalizedName);
  if (!siteName) throw new Error('Tên dự án không tạo được domain hợp lệ.');

  const normalizedParent = parent ? normalizeParentName(parent) : '';
  if (parent && !normalizedParent) throw new Error('Tên thư mục cha không hợp lệ.');

  const parentDir = normalizedParent ? path.join(www, normalizedParent) : www;
  fs.mkdirSync(parentDir, { recursive: true });
  const destDir = path.join(parentDir, normalizedName);

  const dirExistedBefore = fs.existsSync(destDir);
  if (dirExistedBefore) {
    if (!overwrite && fs.readdirSync(destDir).length > 0) {
      throw new Error('Thư mục dự án đã tồn tại. Bật "Ghi đè thư mục đã có" để thay thế.');
    }
    if (overwrite) {
      fs.rmSync(destDir, { recursive: true, force: true });
    }
  }

  let createdDir = false;
  let createdDb = '';
  let dbExistedBefore = false;
  if (dbMode && dbMode !== 'none' && dbApi && typeof dbApi.exists === 'function' && dbName) {
    try { dbExistedBefore = await dbApi.exists(dbName); } catch {}
  }

  try {
    emit(1, 'Đang chuẩn bị mã nguồn…', 20);
    if (sourceType === 'zip') {
      createdDir = !dirExistedBefore;
      await extractZip(sourcePath, destDir);
    } else if (sourceType === 'git') {
      createdDir = !dirExistedBefore;
      await cloneGitSource(gitUrl || sourcePath, destDir);
    } else {
      createdDir = !dirExistedBefore;
      await copyFolder(sourcePath, destDir, speedMode || 'turbo');
    }

    emit(2, 'Đang cấu hình tệp .env…', 55);
    const template = readEnvTemplate(sourceType === 'folder' ? sourcePath : destDir);
    const envContent = renderEnv(template, envVars || {});
    fs.writeFileSync(path.join(destDir, '.env'), envContent, 'utf8');

    if (dbMode && dbMode !== 'none' && dbApi) {
      emit(3, 'Đang khởi tạo cơ sở dữ liệu…', 80);
      await initDatabase(dbApi, { dbName, dbMode, overwrite, overwriteDb, sqlFile, cloneFromDb });
      if (!dbExistedBefore) createdDb = dbName;
    }

    emit(4, 'Hoàn tất tạo dự án.', 100);
    return {
      projectName: normalizedName,
      siteName,
      parent: normalizedParent,
      destDir,
      relativePath: formatStoredPath(www, destDir),
      dbName,
      dbMode,
      envContent
    };
  } catch (error) {
    if (createdDir && fs.existsSync(destDir)) {
      try { fs.rmSync(destDir, { recursive: true, force: true }); } catch {}
    }
    if (createdDb && dbApi && typeof dbApi.drop === 'function') {
      try { await dbApi.drop(createdDb, createdDb); } catch {}
    }
    throw error;
  }
}

module.exports = {
  currentMonthFolder,
  normalizeProjectName,
  normalizeParentName,
  listParents,
  listSqlSamples,
  listSources,
  randomKey,
  readEnvTemplate,
  renderEnv,
  computeAccessEnv,
  computeDbName,
  copyFolder,
  extractZip,
  cloneGitSource,
  initDatabase,
  scaffoldProject
};
