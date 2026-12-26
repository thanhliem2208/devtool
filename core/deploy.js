const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { FtpClient } = require('./ftp');
const { SftpClient } = require('./sftp');
const { backupFilename } = require('./database');
const {
  resolveTargetPort,
  loadBaseline,
  updateBaselineEntries,
  syncBaselineAfterRollback,
  computeOutgoingPayload,
  classifyThreeWay,
  fetchRemoteStatesForFiles,
  inspectDeployConflicts,
  getPreviewFileDiff
} = require('./deploy-conflicts');

function createRemoteClient(ftpConfig = {}, clientFactory = null) {
  if (typeof clientFactory === 'function') {
    return clientFactory(ftpConfig);
  }
  if (String(ftpConfig?.protocol || '').toLowerCase() === 'sftp') {
    return new SftpClient(ftpConfig);
  }
  return new FtpClient(ftpConfig);
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function normalizeDbConfig(dbConfig = {}) {
  return {
    host: String(dbConfig?.host || 'localhost').trim() || 'localhost',
    port: Number(dbConfig?.port) || 3306,
    name: String(dbConfig?.name || '').trim(),
    user: String(dbConfig?.user || '').trim(),
    pass: String(dbConfig?.pass ?? dbConfig?.password ?? '')
  };
}

function normalizeDeployOptions(options = {}) {
  return {
    ...options,
    autoConfigEnv: Boolean(options.autoConfigEnv ?? options.autoEnv),
    zipDeploy: Boolean(options.zipDeploy ?? options.zipMode),
    backupBeforeOverwrite: options.backupBeforeOverwrite !== false
  };
}

const DEFAULT_EXCLUDES = new Set(['.git', '.svn', '.hg', '.idea', '.vscode', 'node_modules', '.DS_Store', 'Thumbs.db']);

function getSafeStorage() {
  try {
    const electron = require('electron');
    if (electron?.safeStorage?.isEncryptionAvailable?.()) {
      return electron.safeStorage;
    }
  } catch {}
  return null;
}

function encryptSecret(value) {
  const plain = String(value ?? '');
  if (!plain) return '';
  if (plain.startsWith('enc:')) return plain;
  const ss = getSafeStorage();
  if (!ss) return plain;
  try {
    return `enc:${ss.encryptString(plain).toString('base64')}`;
  } catch {
    return plain;
  }
}

function decryptSecret(value) {
  const raw = String(value ?? '');
  if (!raw) return '';
  if (!raw.startsWith('enc:')) return raw;
  const ss = getSafeStorage();
  if (!ss) return '';
  try {
    return ss.decryptString(Buffer.from(raw.slice(4), 'base64'));
  } catch {
    return '';
  }
}

function loadProfiles(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data)) return [];
    return data.map(item => ({
      ...item,
      password: decryptSecret(item.password),
      remoteDbPass: decryptSecret(item.remoteDbPass)
    }));
  } catch {
    return [];
  }
}

function saveProfiles(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const encoded = (Array.isArray(list) ? list : []).map(item => ({
    ...item,
    password: encryptSecret(item.password),
    remoteDbPass: encryptSecret(item.remoteDbPass)
  }));
  fs.writeFileSync(file, `${JSON.stringify(encoded, null, 2)}\n`, 'utf8');
  return list;
}

function upsertProfile(file, raw) {
  const list = loadProfiles(file);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `dp_${Date.now()}`;
  const item = {
    id,
    name: String(raw.name || raw.host || 'Host Demo').trim(),
    protocol: ['ftp', 'ftps', 'sftp'].includes(raw.protocol) ? raw.protocol : 'ftp',
    environment: ['demo', 'staging', 'production'].includes(raw.environment) ? raw.environment : 'demo',
    host: String(raw.host || '').trim(),
    port: Number(raw.port) || 21,
    user: String(raw.user || '').trim(),
    password: String(raw.password || ''),
    remotePath: String(raw.remotePath || '/public_html').trim() || '/public_html',
    demoUrl: String(raw.demoUrl || '').trim(),
    remoteDbHost: String(raw.remoteDbHost || 'localhost').trim() || 'localhost',
    remoteDbPort: Number(raw.remoteDbPort) || 3306,
    remoteDbName: String(raw.remoteDbName || '').trim(),
    remoteDbUser: String(raw.remoteDbUser || '').trim(),
    remoteDbPass: String(raw.remoteDbPass || ''),
    importMode: ['auto', 'php_bridge', 'direct_mysql'].includes(raw.importMode) ? raw.importMode : 'auto'
  };
  const idx = list.findIndex(p => p.id === id);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
  saveProfiles(file, list);
  return item;
}

function removeProfile(file, id) {
  const list = loadProfiles(file).filter(p => p.id !== id);
  saveProfiles(file, list);
  return list;
}

function parseEnvValues(rawText) {
  const result = {};
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function readProjectDeployMeta(projectDir) {
  const envPath = path.join(projectDir, '.env');
  const hasEnv = fs.existsSync(envPath) && fs.statSync(envPath).isFile();
  let suggestedDb = '';
  let appUrl = '';
  if (hasEnv) {
    const parsed = parseEnvValues(fs.readFileSync(envPath, 'utf8'));
    suggestedDb = parsed.DB_DATABASE || '';
    appUrl = parsed.APP_URL || '';
  }
  return {
    hasEnv,
    suggestedDb,
    appUrl,
    hasVendor: fs.existsSync(path.join(projectDir, 'vendor'))
  };
}

function formatEnvValue(val) {
  const s = String(val ?? '');
  if (!s) return '';
  if (/[\s#"'$]/.test(s)) return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return s;
}

function transformEnvContent(rawText, overrides = {}) {
  const map = {
    APP_ENV: 'production',
    APP_DEBUG: 'false',
    DB_PORT: '3306'
  };
  if (overrides.appUrl) map.APP_URL = overrides.appUrl;
  if (overrides.dbHost) map.DB_HOST = overrides.dbHost;
  if (overrides.dbName) map.DB_DATABASE = overrides.dbName;
  if (overrides.dbUser) map.DB_USERNAME = overrides.dbUser;
  if (overrides.dbPass !== undefined) map.DB_PASSWORD = overrides.dbPass;

  const seen = new Set();
  const lines = String(rawText || '').split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = line.indexOf('=');
    if (eq <= 0) return line;
    const key = line.slice(0, eq).trim();
    if (Object.hasOwn(map, key)) {
      seen.add(key);
      return `${key}=${formatEnvValue(map[key])}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(map)) {
    if (!seen.has(key)) {
      lines.push(`${key}=${formatEnvValue(val)}`);
    }
  }
  return lines.join('\n');
}

function parseExcludePatterns(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[\r\n,;]+/);
  return list
    .map(item => String(item || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
}

function compileExcludeMatchers(patterns = []) {
  return patterns.map(pat => {
    const escaped = pat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*');
    if (pat.includes('/')) {
      return new RegExp(`^${escaped}(?:/.*)?$`, 'i');
    }
    return new RegExp(`(?:^|/)${escaped}(?:/.*)?$`, 'i');
  });
}

function isExcludedPath(relativePosix, matchers) {
  if (!matchers.length) return false;
  return matchers.some(rx => rx.test(relativePosix));
}

function collectUploadFiles(projectDir, options = {}) {
  const includeVendor = Boolean(options.includeVendor);
  const skipThumbsCache = Boolean(options.skipThumbsCache);
  const patterns = parseExcludePatterns(options.excludePatterns);
  const matchers = compileExcludeMatchers(patterns);
  const files = [];
  let totalBytes = 0;

  function walk(dir, relPrefix) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (DEFAULT_EXCLUDES.has(entry.name)) continue;
      if (!includeVendor && entry.name === 'vendor' && relPrefix === '') continue;
      if (skipThumbsCache && ['thumbs', 'caches', 'cache'].includes(entry.name) && relPrefix === '') continue;
      const full = path.join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (isExcludedPath(rel, matchers)) continue;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        if (rel.startsWith('storage/logs/') && entry.name.endsWith('.log')) continue;
        const stat = fs.statSync(full);
        totalBytes += stat.size;
        files.push({ localPath: full, relativePosix: rel, size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs) });
      }
    }
  }

  if (!fs.existsSync(projectDir)) throw new Error('Không tìm thấy thư mục dự án.');
  walk(projectDir, '');
  return { files, totalBytes };
}

function manifestFilePath(manifestsDir, profileId, projectDir) {
  const key = `${profileId || 'default'}::${path.resolve(projectDir).toLowerCase()}`;
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
  return path.join(manifestsDir, `${hash}.json`);
}

function loadManifest(file) {
  if (!file || !fs.existsSync(file)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function saveManifest(file, entries) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
}

function filterIncrementalFiles(files, manifest, { incremental = false, autoConfigEnv = false } = {}) {
  if (!incremental) {
    return { toUpload: files, skipped: [], hasManifest: Object.keys(manifest).length > 0 };
  }
  const hasManifest = Object.keys(manifest).length > 0;
  if (!hasManifest) {
    return { toUpload: files, skipped: [], hasManifest: false };
  }
  const toUpload = [];
  const skipped = [];
  for (const file of files) {
    if (autoConfigEnv && file.relativePosix === '.env') {
      toUpload.push(file);
      continue;
    }
    const prev = manifest[file.relativePosix];
    if (prev && prev.size === file.size && prev.mtimeMs === file.mtimeMs) {
      skipped.push(file);
    } else {
      toUpload.push(file);
    }
  }
  return { toUpload, skipped, hasManifest: true };
}

function parseGitStatusPorcelain(output) {
  const changed = new Set();
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    let filePart = rawLine.slice(3).trim();
    if (!filePart) continue;
    if (filePart.includes(' -> ')) {
      filePart = filePart.split(' -> ').pop().trim();
    }
    if ((filePart.startsWith('"') && filePart.endsWith('"')) || (filePart.startsWith("'") && filePart.endsWith("'"))) {
      filePart = filePart.slice(1, -1);
    }
    const clean = filePart.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean) changed.add(clean);
  }
  return changed;
}

function collectGitChangedFiles(projectDir) {
  if (!fs.existsSync(path.join(projectDir, '.git'))) {
    throw new Error('Thư mục dự án chưa khởi tạo Git (.git).');
  }
  const stdout = execFileSync('git', ['status', '--porcelain', '-uall'], {
    cwd: projectDir,
    encoding: 'utf8',
    windowsHide: true
  });
  return parseGitStatusPorcelain(stdout);
}

function filterFilesForDeploy(allFiles, manifest, projectDir, options = {}) {
  let working = allFiles;
  let gitFilteredCount = 0;

  if (options.gitOnly) {
    const gitSet = collectGitChangedFiles(projectDir);
    const before = working.length;
    working = working.filter(f => gitSet.has(f.relativePosix) || (options.autoConfigEnv && f.relativePosix === '.env'));
    gitFilteredCount = before - working.length;
  }

  const { toUpload: incFiles, skipped: incSkipped, hasManifest } = filterIncrementalFiles(working, manifest, {
    incremental: Boolean(options.incremental) && !options.gitOnly,
    autoConfigEnv: Boolean(options.autoConfigEnv)
  });

  let toUpload = incFiles;
  if (Array.isArray(options.selectedFiles) && options.selectedFiles.length > 0) {
    const selectedSet = new Set(options.selectedFiles);
    toUpload = toUpload.filter(f => selectedSet.has(f.relativePosix));
  }

  return {
    toUpload,
    skippedCount: incSkipped.length + gitFilteredCount,
    hasManifest
  };
}

function previewDeploy({ projectDir, profileId = '', manifestsDir = '', options = {} }) {
  const { files, totalBytes } = collectUploadFiles(projectDir, {
    includeVendor: options.includeVendor,
    skipThumbsCache: options.skipThumbsCache,
    excludePatterns: options.excludePatterns
  });
  const mFile = manifestsDir ? manifestFilePath(manifestsDir, profileId, projectDir) : '';
  const manifest = mFile ? loadManifest(mFile) : {};
  const { toUpload, skippedCount, hasManifest } = filterFilesForDeploy(files, manifest, projectDir, options);
  const uploadBytes = toUpload.reduce((sum, f) => sum + f.size, 0);
  return {
    totalFiles: files.length,
    totalBytes,
    uploadFiles: toUpload.length,
    uploadBytes,
    skippedFiles: skippedCount,
    hasManifest,
    files: toUpload.slice(0, 400).map(f => ({ path: f.relativePosix, size: f.size })),
    sampleFiles: toUpload.slice(0, 20).map(f => f.relativePosix)
  };
}

async function testFtpConnection(ftpConfig, clientFactory = null) {
  const client = createRemoteClient(ftpConfig, clientFactory);
  try {
    await client.connect();
    if (ftpConfig.remotePath) {
      await client.ensureDir(ftpConfig.remotePath);
    }
    const port = Number(ftpConfig.port) || (ftpConfig.protocol === 'sftp' ? 22 : 21);
    return { ok: true, pwd: ftpConfig.remotePath || '/', message: `Kết nối ${String(ftpConfig.protocol || 'ftp').toUpperCase()} thành công tới ${ftpConfig.host}:${port}` };
  } finally {
    await client.close();
  }
}

function normalizeRemotePosix(remotePath, fallback = '/') {
  const raw = String(remotePath || fallback).replace(/\\/g, '/').trim();
  const normalized = path.posix.normalize('/' + raw).replace(/\/+$/, '');
  return normalized || '/';
}

function validateRemoteEntryName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[\\/\0\r\n]/.test(trimmed)) {
    throw new Error('Tên tệp/thư mục không hợp lệ.');
  }
  return trimmed;
}

async function listRemoteDirectory(ftpConfig, remoteDir = '/') {
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    const target = normalizeRemotePosix(remoteDir, '/');
    return await client.listDir(target);
  } finally {
    await client.close();
  }
}

async function scanRemoteDomains(ftpConfig) {
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    const targets = [];
    const seen = new Set();
    const addTarget = (label, remotePath, kind = 'folder', suggestedUrl = '') => {
      const cleanPath = normalizeRemotePosix(remotePath, '/');
      if (seen.has(cleanPath)) return;
      seen.add(cleanPath);
      targets.push({ label, path: cleanPath, kind, suggestedUrl });
    };

    try {
      const domainsListing = await client.listDir('/domains');
      for (const entry of domainsListing.entries) {
        if (!entry.isDirectory) continue;
        const domainPath = `/domains/${entry.name}`;
        let webRoot = domainPath;
        try {
          const sub = await client.listDir(domainPath);
          if (sub.entries.some(e => e.isDirectory && e.name === 'public_html')) {
            webRoot = `${domainPath}/public_html`;
          } else if (sub.entries.some(e => e.isDirectory && e.name === 'httpdocs')) {
            webRoot = `${domainPath}/httpdocs`;
          }
        } catch {}
        addTarget(entry.name, webRoot, 'domain', `https://${entry.name}`);
      }
    } catch {}

    try {
      const pubListing = await client.listDir('/public_html');
      addTarget('/public_html (Chính)', '/public_html', 'public_html', '');
      for (const entry of pubListing.entries) {
        if (!entry.isDirectory) continue;
        const isDomainLike = /\.[a-z]{2,}$/i.test(entry.name);
        addTarget(
          `public_html/${entry.name}`,
          `/public_html/${entry.name}`,
          isDomainLike ? 'domain' : 'subfolder',
          isDomainLike ? `https://${entry.name}` : ''
        );
      }
    } catch {}

    try {
      const rootListing = await client.listDir('/');
      for (const entry of rootListing.entries) {
        if (!entry.isDirectory) continue;
        if (entry.name === 'public_html' || entry.name === 'domains') continue;
        if (['httpdocs', 'htdocs', 'www'].includes(entry.name.toLowerCase())) {
          addTarget(`/${entry.name}`, `/${entry.name}`, 'public_html', '');
        } else if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(entry.name)) {
          addTarget(entry.name, `/${entry.name}`, 'domain', `https://${entry.name}`);
        }
      }
    } catch {}

    return targets;
  } finally {
    await client.close();
  }
}

async function createRemoteFolder(ftpConfig, parentDir, folderName) {
  const validName = validateRemoteEntryName(folderName);
  const target = path.posix.join(normalizeRemotePosix(parentDir, '/'), validName);
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    await client.ensureDir(target);
    return { ok: true, path: target };
  } finally {
    await client.close();
  }
}

async function createRemoteFile(ftpConfig, parentDir, fileName, content = '') {
  const validName = validateRemoteEntryName(fileName);
  const target = path.posix.join(normalizeRemotePosix(parentDir, '/'), validName);
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    await client.uploadBuffer(Buffer.from(String(content ?? ''), 'utf8'), target);
    return { ok: true, path: target };
  } finally {
    await client.close();
  }
}

async function deleteRemoteEntry(ftpConfig, remotePath, isDirectory = false) {
  const target = normalizeRemotePosix(remotePath, '/');
  if (target === '/') throw new Error('Không thể xóa thư mục gốc /.');
  const client = new FtpClient(ftpConfig);
  try {
    await client.connect();
    if (isDirectory) {
      await client.deleteDir(target);
    } else {
      await client.deleteFile(target);
    }
    return { ok: true, path: target };
  } finally {
    await client.close();
  }
}

function sanitizeSqlLine(line) {
  let out = String(line || '').replace(/^\uFEFF/, '');
  if (/^\/\*!999999\\-.*?\*\/;?\s*$/.test(out)) return null;
  if (/^\s*CREATE\s+DATABASE\b[^;]*;\s*$/i.test(out)) return null;
  if (/^\s*USE\s+`?[^`;\s]+`?\s*;\s*$/i.test(out)) return null;
  out = out.replace(/\s*\/\*!\d+\s+DEFINER\s*=\s*`[^`]+`@`[^`]+`\s*\*\//gi, '');
  out = out.replace(/\bDEFINER\s*=\s*`[^`]+`@`[^`]+`\s*/gi, '');
  out = out.replace(/utf8mb4_0900_ai_ci/gi, 'utf8mb4_unicode_ci');
  return out;
}

function sanitizeSqlForRemoteImport(rawSql) {
  let sql = String(rawSql || '').replace(/^\uFEFF/, '');
  sql = sql.replace(/^\/\*!999999\\-.*?\*\/;?\s*$/gm, '');
  sql = sql.replace(/^\s*CREATE\s+DATABASE\b[^;]*;\s*$/gim, '');
  sql = sql.replace(/^\s*USE\s+`?[^`;\s]+`?\s*;\s*$/gim, '');
  sql = sql.replace(/\s*\/\*!\d+\s+DEFINER\s*=\s*`[^`]+`@`[^`]+`\s*\*\//gi, '');
  sql = sql.replace(/\bDEFINER\s*=\s*`[^`]+`@`[^`]+`\s*/gi, '');
  sql = sql.replace(/utf8mb4_0900_ai_ci/gi, 'utf8mb4_unicode_ci');
  return `SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n${sql.trim()}\nSET FOREIGN_KEY_CHECKS = 1;\n`;
}

async function sanitizeSqlFileStream(sourcePath, destinationPath) {
  const input = fs.createReadStream(sourcePath, { encoding: 'utf8' });
  const output = fs.createWriteStream(destinationPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const writeLine = text => new Promise((resolve, reject) => {
    output.write(text, err => (err ? reject(err) : resolve()));
  });
  try {
    await writeLine('SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n');
    let wroteContent = false;
    for await (const rawLine of rl) {
      const cleaned = sanitizeSqlLine(rawLine);
      if (cleaned === null) continue;
      if (!wroteContent && !cleaned.trim()) continue;
      wroteContent = true;
      await writeLine(`${cleaned}\n`);
    }
    await writeLine('SET FOREIGN_KEY_CHECKS = 1;\n');
    await new Promise((resolve, reject) => {
      output.once('finish', resolve);
      output.once('error', reject);
      output.end();
    });
  } catch (error) {
    rl.close();
    input.destroy();
    output.destroy();
    throw error;
  }
  return destinationPath;
}

function buildRemoteCheckDbPhp(token) {
  const safeToken = String(token).replace(/'/g, '');
  return [
    '<?php',
    "header('Content-Type: application/json; charset=utf-8');",
    `$expectedToken = '${safeToken}';`,
    "if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Method not allowed']); exit; }",
    "$provided = $_SERVER['HTTP_X_MYSTACK_TOKEN'] ?? ($_POST['token'] ?? '');",
    "if (!is_string($provided) || !hash_equals($expectedToken, $provided)) { http_response_code(403); echo json_encode(['ok' => false, 'error' => 'Forbidden']); exit; }",
    '$db = null;',
    'try {',
    "  $host = trim((string)($_POST['db_host'] ?? 'localhost')) ?: 'localhost';",
    "  $port = (int)($_POST['db_port'] ?? 3306);",
    "  if ($port < 1 || $port > 65535) { $port = 3306; }",
    "  $name = trim((string)($_POST['db_name'] ?? ''));",
    "  $user = trim((string)($_POST['db_user'] ?? ''));",
    "  $pass = (string)($_POST['db_pass'] ?? '');",
    "  if ($name === '' || $user === '') { throw new RuntimeException('Missing remote database credentials.'); }",
    '  mysqli_report(MYSQLI_REPORT_OFF);',
    '  $db = @new mysqli($host, $user, $pass, $name, $port);',
    '  if ($db->connect_errno) {',
    '    if ($db->connect_errno === 1049) { echo json_encode(["ok" => true, "exists" => false, "tableCount" => 0, "tables" => []]); exit; }',
    '    throw new RuntimeException($db->connect_error);',
    '  }',
    '  $tables = [];',
    "  $res = $db->query('SHOW TABLES');",
    '  if ($res) { while ($row = $res->fetch_array()) { $tables[] = (string)$row[0]; } $res->free(); }',
    '  echo json_encode(["ok" => true, "exists" => true, "tableCount" => count($tables), "tables" => array_slice($tables, 0, 15)]);',
    '} catch (Throwable $e) {',
    '  http_response_code(500);',
    '  echo json_encode(["ok" => false, "error" => $e->getMessage()]);',
    '} finally {',
    '  if ($db instanceof mysqli) { @$db->close(); }',
    '  @unlink(__FILE__);',
    '}'
  ].join('\n');
}

async function checkRemoteDatabase({ projectDir = '', ftpConfig = {}, dbConfig = {}, options = {}, clientExe = '' }) {
  const name = String(dbConfig?.name || '').trim();
  const user = String(dbConfig?.user || '').trim();
  const host = String(dbConfig?.host || 'localhost').trim() || 'localhost';
  const port = Number(dbConfig?.port) || 3306;
  const pass = String(dbConfig?.pass ?? '');
  if (!name || !user) {
    throw new Error('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo.');
  }
  const method = resolveImportMethod(options.importMode || 'auto', ftpConfig.demoUrl || '', host);

  if (method === 'direct_mysql') {
    if (!clientExe) throw new Error('Không tìm thấy mysql/mariadb client để kiểm tra trực tiếp.');
    try {
      const raw = await runClientSql(clientExe, { host, port, user, pass }, name, 'SHOW TABLES;');
      const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      const tables = lines.filter((line, idx) => !(idx === 0 && /^Tables_in_/i.test(line)));
      return { exists: true, tableCount: tables.length, tables: tables.slice(0, 15), method };
    } catch (error) {
      if (/Unknown database/i.test(error.message)) {
        return { exists: false, tableCount: 0, tables: [], method };
      }
      throw error;
    }
  }

  const cleanUrl = String(ftpConfig.demoUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return { exists: true, tableCount: 0, tables: [], method, skippedCheck: true };
  }

  const remoteBase = normalizeRemotePosix(ftpConfig.remotePath, '/public_html');
  const hasPublicDir = Boolean(projectDir && fs.existsSync(path.join(projectDir, 'public', 'index.php')));
  const candidates = [remoteBase];
  if (hasPublicDir) candidates.push(path.posix.join(remoteBase, 'public'));

  const id = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  const phpName = `_mystack_chkdb_${id}.php`;
  const client = new FtpClient(ftpConfig);
  const uploadedTemps = [];

  try {
    await client.connect();
    await client.ensureDir(remoteBase);
    for (let i = 0; i < candidates.length; i += 1) {
      const dir = candidates[i];
      const remotePhp = path.posix.join(dir, phpName);
      await client.uploadBuffer(Buffer.from(buildRemoteCheckDbPhp(token), 'utf8'), remotePhp);
      uploadedTemps.push(remotePhp);

      const res = await fetch(`${cleanUrl}/${phpName}`, {
        method: 'POST',
        headers: {
          'X-MyStack-Token': token,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          token,
          db_host: host,
          db_port: String(port),
          db_name: name,
          db_user: user,
          db_pass: pass
        })
      });
      if (res.status === 404 && i < candidates.length - 1) {
        try { await client.deleteFile(remotePhp); } catch {}
        continue;
      }
      const rawText = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(rawText); } catch {}
      if (!res.ok || !parsed || !parsed.ok) {
        throw new Error(parsed?.error || `Kiểm tra DB trên host thất bại (HTTP ${res.status})`);
      }
      return {
        exists: Boolean(parsed.exists),
        tableCount: Number(parsed.tableCount) || 0,
        tables: Array.isArray(parsed.tables) ? parsed.tables : [],
        method
      };
    }
    return { exists: true, tableCount: 0, tables: [], method, skippedCheck: true };
  } finally {
    for (const tempFile of uploadedTemps) {
      try { await client.deleteFile(tempFile); } catch {}
    }
    await client.close();
  }
}

function buildRemoteImporterPhp(token, sqlFilename, cleanTables = false) {
  const safeToken = String(token).replace(/'/g, '');
  const safeSql = String(sqlFilename).replace(/'/g, '');
  const cleanFlag = cleanTables ? 'true' : 'false';
  return [
    '<?php',
    '@set_time_limit(0);',
    "@ini_set('memory_limit', '512M');",
    "header('Content-Type: application/json; charset=utf-8');",
    `$expectedToken = '${safeToken}';`,
    `$sqlFilename = '${safeSql}';`,
    `$cleanTables = ${cleanFlag};`,
    '$sqlFile = __DIR__ . DIRECTORY_SEPARATOR . $sqlFilename;',
    "if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {",
    '  http_response_code(405);',
    '  echo json_encode(["ok" => false, "error" => "Method not allowed"]);',
    '  exit;',
    '}',
    "$providedToken = $_SERVER['HTTP_X_MYSTACK_TOKEN'] ?? ($_POST['token'] ?? '');",
    'if (!is_string($providedToken) || !hash_equals($expectedToken, $providedToken)) {',
    '  http_response_code(403);',
    '  echo json_encode(["ok" => false, "error" => "Forbidden"]);',
    '  exit;',
    '}',
    '$executed = 0;',
    '$dropped = 0;',
    '$db = null;',
    'try {',
    "  $host = trim((string)($_POST['db_host'] ?? 'localhost')) ?: 'localhost';",
    "  $port = (int)($_POST['db_port'] ?? 3306);",
    "  if ($port < 1 || $port > 65535) { $port = 3306; }",
    "  $name = trim((string)($_POST['db_name'] ?? ''));",
    "  $user = trim((string)($_POST['db_user'] ?? ''));",
    "  $pass = (string)($_POST['db_pass'] ?? '');",
    "  if ($name === '' || $user === '') {",
    "    throw new RuntimeException('Missing remote database credentials.');",
    '  }',
    '  if (!is_file($sqlFile)) {',
    "    throw new RuntimeException('SQL file not found on host.');",
    '  }',
    '  mysqli_report(MYSQLI_REPORT_OFF);',
    '  $db = @new mysqli($host, $user, $pass, $name, $port);',
    '  if ($db->connect_errno) {',
    '    throw new RuntimeException($db->connect_error);',
    '  }',
    "  $db->set_charset('utf8mb4');",
    "  $db->query('SET FOREIGN_KEY_CHECKS = 0');",
    '  if ($cleanTables) {',
    "    $tblRes = $db->query('SHOW TABLES');",
    '    if ($tblRes) {',
    '      while ($row = $tblRes->fetch_array()) {',
    "        $tbl = str_replace('`', '``', (string)$row[0]);",
    '        if ($db->query("DROP TABLE IF EXISTS `{$tbl}`")) {',
    '          $dropped++;',
    '        }',
    '      }',
    '      $tblRes->free();',
    '    }',
    '  }',
    "  $fh = fopen($sqlFile, 'rb');",
    '  if (!$fh) {',
    "    throw new RuntimeException('Unable to open SQL file.');",
    '  }',
    "  $stmt = '';",
    '  $inSingle = false;',
    '  $inDouble = false;',
    '  $inBacktick = false;',
    '  $inBlockComment = false;',
    '  while (($line = fgets($fh)) !== false) {',
    '    $len = strlen($line);',
    '    $i = 0;',
    '    while ($i < $len) {',
    '      $ch = $line[$i];',
    '      $next = $i + 1 < $len ? $line[$i + 1] : "";',
    '      if ($inBlockComment) {',
    "        if ($ch === '*' && $next === '/') {",
    '          $inBlockComment = false;',
    '          $i += 2;',
    '          continue;',
    '        }',
    '        $i++;',
    '        continue;',
    '      }',
    '      if (!$inSingle && !$inDouble && !$inBacktick) {',
    "        if ($ch === '#' || ($ch === '-' && $next === '-' && ($i + 2 >= $len || $line[$i + 2] === ' ' || $line[$i + 2] === \"\\t\" || $line[$i + 2] === \"\\r\" || $line[$i + 2] === \"\\n\"))) {",
    '          break;',
    '        }',
    "        if ($ch === '/' && $next === '*') {",
    "          if ($i + 2 < $len && $line[$i + 2] === '!') {",
    '            $stmt .= $ch;',
    '            $i++;',
    '            continue;',
    '          }',
    '          $inBlockComment = true;',
    '          $i += 2;',
    '          continue;',
    '        }',
    '      }',
    "      if ($ch === '\\\\' && ($inSingle || $inDouble)) {",
    '        $stmt .= $ch . $next;',
    '        $i += 2;',
    '        continue;',
    '      }',
    "      if ($ch === \"'\" && !$inDouble && !$inBacktick) { $inSingle = !$inSingle; }",
    "      elseif ($ch === '\"' && !$inSingle && !$inBacktick) { $inDouble = !$inDouble; }",
    "      elseif ($ch === '`' && !$inSingle && !$inDouble) { $inBacktick = !$inBacktick; }",
    "      if ($ch === ';' && !$inSingle && !$inDouble && !$inBacktick) {",
    '        $trimmed = trim($stmt);',
    "        $stmt = '';",
    "        if ($trimmed !== '') {",
    '          if (!$db->query($trimmed)) {',
    '            fclose($fh);',
    '            throw new RuntimeException($db->error ?: "SQL query failed");',
    '          }',
    '          $executed++;',
    '        }',
    '        $i++;',
    '        continue;',
    '      }',
    '      $stmt .= $ch;',
    '      $i++;',
    '    }',
    '    if ($stmt !== "") { $stmt .= "\\n"; }',
    '  }',
    '  fclose($fh);',
    '  $tail = trim($stmt);',
    "  if ($tail !== '') {",
    '    if (!$db->query($tail)) {',
    '      throw new RuntimeException($db->error ?: "SQL query failed");',
    '    }',
    '    $executed++;',
    '  }',
    "  $db->query('SET FOREIGN_KEY_CHECKS = 1');",
    '  echo json_encode(["ok" => true, "statements" => $executed, "droppedTables" => $dropped]);',
    '} catch (Throwable $e) {',
    '  http_response_code(500);',
    '  echo json_encode(["ok" => false, "error" => $e->getMessage(), "statements" => $executed, "droppedTables" => $dropped]);',
    '} finally {',
    '  if ($db instanceof mysqli) { @$db->close(); }',
    '  if (is_file($sqlFile)) { @unlink($sqlFile); }',
    '  @unlink(__FILE__);',
    '}'
  ].join('\n');
}

function resolveImportMethod(importMode, demoUrl, dbHost) {
  if (importMode === 'direct_mysql') return 'direct_mysql';
  if (importMode === 'php_bridge') return 'php_bridge';
  if (typeof demoUrl === 'string' && demoUrl.trim()) return 'php_bridge';
  const host = String(dbHost || '').trim().toLowerCase();
  if (host && host !== 'localhost' && host !== '127.0.0.1') return 'direct_mysql';
  return 'php_bridge';
}

function runClientSql(clientExe, conn, database, sqlInput, sqlFilePath = '') {
  return new Promise((resolve, reject) => {
    const args = [
      '--no-defaults',
      '--protocol=TCP',
      '--default-character-set=utf8mb4',
      `--host=${conn.host}`,
      `--port=${conn.port}`,
      `--user=${conn.user}`,
      database
    ];
    const env = { ...process.env };
    if (conn.pass) env.MYSQL_PWD = conn.pass;
    else delete env.MYSQL_PWD;

    const child = spawn(clientExe, args, {
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = error => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('error', fail);
    child.once('exit', code => {
      if (code === 0) {
        settled = true;
        resolve(stdout);
      } else {
        fail(new Error(stderr.trim() || `Database client exited with code ${code}`));
      }
    });
    if (sqlFilePath) {
      fs.createReadStream(sqlFilePath).once('error', fail).pipe(child.stdin).once('error', fail);
    } else {
      child.stdin.end(sqlInput, 'utf8');
    }
  });
}

async function importSqlDirectMySql({ clientExe, dbConfig, sanitizedSql = '', sanitizedSqlFile = '', cleanTables = false }) {
  if (!clientExe) throw new Error('Không tìm thấy mysql/mariadb client để kết nối trực tiếp.');
  const host = String(dbConfig?.host || '').trim();
  const name = String(dbConfig?.name || '').trim();
  const user = String(dbConfig?.user || '').trim();
  const port = Number(dbConfig?.port) || 3306;
  const pass = String(dbConfig?.pass ?? '');
  if (!host || !name || !user) {
    throw new Error('Thiếu thông tin DB Host / DB Name / DB User để nhập trực tiếp.');
  }
  if (/[\r\n\0]/.test(host) || /[\r\n\0]/.test(user)) {
    throw new Error('Thông tin kết nối database host demo không hợp lệ.');
  }

  let droppedTables = 0;
  if (cleanTables) {
    const tablesRaw = await runClientSql(clientExe, { host, port, user, pass }, name, 'SET SESSION group_concat_max_len = 1048576; SHOW TABLES;');
    const tables = tablesRaw.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
    if (tables.length) {
      const drops = tables.map(t => `DROP TABLE IF EXISTS \`${t.replace(/`/g, '``')}\`;`).join('\n');
      await runClientSql(clientExe, { host, port, user, pass }, name, `SET FOREIGN_KEY_CHECKS = 0;\n${drops}\nSET FOREIGN_KEY_CHECKS = 1;\n`);
      droppedTables = tables.length;
    }
  }

  await runClientSql(clientExe, { host, port, user, pass }, name, sanitizedSql, sanitizedSqlFile);
  return { method: 'direct_mysql', statements: 0, droppedTables };
}

async function importRemoteDatabase({
  client,
  remoteBase,
  hasPublicDir = false,
  demoUrl = '',
  dbConfig = {},
  sanitizedSql = '',
  sanitizedSqlFile = '',
  importMode = 'auto',
  cleanTables = false,
  clientExe = '',
  onProgress
}) {
  const name = String(dbConfig?.name || '').trim();
  const user = String(dbConfig?.user || '').trim();
  if (!name || !user) {
    throw new Error('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo để tự động nhập SQL.');
  }

  const method = resolveImportMethod(importMode, demoUrl, dbConfig?.host);
  if (method === 'direct_mysql') {
    onProgress?.({ stage: 'import_db', message: `Đang nhập SQL trực tiếp tới ${dbConfig.host}:${dbConfig.port || 3306}…`, percent: 95 });
    return importSqlDirectMySql({ clientExe, dbConfig, sanitizedSql, sanitizedSqlFile, cleanTables });
  }

  const cleanUrl = String(demoUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Để nhập SQL tự động qua PHP Bridge, vui lòng nhập URL Demo hợp lệ (http:// hoặc https://).');
  }

  const id = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  const sqlName = `_mystack_sql_${id}.sql`;
  const phpName = `_mystack_imp_${id}.php`;
  const candidates = [remoteBase];
  if (hasPublicDir) candidates.push(path.posix.join(remoteBase, 'public'));

  const uploadedTemps = [];
  try {
    for (let i = 0; i < candidates.length; i += 1) {
      const dir = candidates[i];
      const remoteSql = path.posix.join(dir, sqlName);
      const remotePhp = path.posix.join(dir, phpName);

      onProgress?.({ stage: 'import_db', message: `Đang tải bridge & file SQL lên ${dir}…`, percent: 92 });
      if (sanitizedSqlFile) {
        await client.uploadFile(sanitizedSqlFile, remoteSql);
      } else {
        await client.uploadBuffer(Buffer.from(sanitizedSql, 'utf8'), remoteSql);
      }
      uploadedTemps.push(remoteSql);
      await client.uploadBuffer(Buffer.from(buildRemoteImporterPhp(token, sqlName, cleanTables), 'utf8'), remotePhp);
      uploadedTemps.push(remotePhp);

      const endpoint = `${cleanUrl}/${phpName}`;
      onProgress?.({ stage: 'import_db', message: `Đang thực thi nhập SQL trên ${cleanUrl}…`, percent: 96 });
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'X-MyStack-Token': token,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          token,
          db_host: dbConfig.host || 'localhost',
          db_port: String(dbConfig.port || 3306),
          db_name: name,
          db_user: user,
          db_pass: dbConfig.pass || ''
        })
      });

      if (res.status === 404 && i < candidates.length - 1) {
        try { await client.deleteFile(remoteSql); } catch {}
        try { await client.deleteFile(remotePhp); } catch {}
        continue;
      }

      const rawText = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(rawText); } catch {}
      if (!res.ok || !parsed || !parsed.ok) {
        const reason = parsed?.error || `HTTP ${res.status}: ${rawText.slice(0, 200)}`;
        throw new Error(`Nhập SQL trên host thất bại: ${reason}`);
      }

      return {
        method: 'php_bridge',
        statements: Number(parsed.statements) || 0,
        droppedTables: Number(parsed.droppedTables) || 0
      };
    }
    throw new Error('Không thể gọi bridge nhập SQL trên URL Demo.');
  } finally {
    for (const tempFile of uploadedTemps) {
      try { await client.deleteFile(tempFile); } catch {}
    }
  }
}

async function exportAndSanitizeSql(databaseApi, localDbName, destFile) {
  const rawFile = await databaseApi.backup(localDbName, destFile);
  const tempSanitized = `${rawFile}.sanitized`;
  try {
    await sanitizeSqlFileStream(rawFile, tempSanitized);
    fs.renameSync(tempSanitized, rawFile);
  } finally {
    fs.rmSync(tempSanitized, { force: true });
  }
  return rawFile;
}

function checkAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Đã hủy tiến trình deploy.');
    err.name = 'AbortError';
    throw err;
  }
}

async function withRetry(fn, retries = 2, signal = null) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    checkAborted(signal);
    try {
      return await fn(attempt);
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      lastError = error;
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

function buildRemoteClearCachePhp(token) {
  const safeToken = String(token).replace(/'/g, '');
  return [
    '<?php',
    "header('Content-Type: application/json; charset=utf-8');",
    `$expectedToken = '${safeToken}';`,
    "if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Method not allowed']); exit; }",
    "$provided = $_SERVER['HTTP_X_MYSTACK_TOKEN'] ?? ($_POST['token'] ?? '');",
    "if (!is_string($provided) || !hash_equals($expectedToken, $provided)) { http_response_code(403); echo json_encode(['ok' => false, 'error' => 'Forbidden']); exit; }",
    '$removed = 0;',
    '$rmTree = function ($dir) use (&$rmTree, &$removed) {',
    '  if (!is_dir($dir)) return;',
    '  foreach (@scandir($dir) ?: [] as $item) {',
    "    if ($item === '.' || $item === '..' || $item === '.htaccess' || $item === '.gitkeep' || $item === 'index.html') continue;",
    '    $p = $dir . DIRECTORY_SEPARATOR . $item;',
    '    if (is_dir($p)) { $rmTree($p); @rmdir($p); $removed++; } else { @unlink($p); $removed++; }',
    '  }',
    '};',
    "foreach (['thumbs', 'caches', 'cache'] as $d) { $rmTree(__DIR__ . DIRECTORY_SEPARATOR . $d); }",
    'echo json_encode(["ok" => true, "removed" => $removed]);',
    '@unlink(__FILE__);'
  ].join('\n');
}

async function clearRemoteCacheViaBridge({ client, remoteBase, demoUrl, signal }) {
  const cleanUrl = String(demoUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) return { skipped: true };
  const id = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  const phpName = `_mystack_clrcache_${id}.php`;
  const remotePhp = path.posix.join(remoteBase, phpName);
  try {
    await client.uploadBuffer(Buffer.from(buildRemoteClearCachePhp(token), 'utf8'), remotePhp);
    const res = await fetch(`${cleanUrl}/${phpName}`, {
      method: 'POST',
      headers: { 'X-MyStack-Token': token, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      signal
    });
    const parsed = await res.json().catch(() => null);
    return { skipped: false, removed: Number(parsed?.removed) || 0 };
  } catch {
    return { skipped: true };
  } finally {
    try { await client.deleteFile(remotePhp); } catch {}
  }
}

function buildRemoteUnzipPhp(token, zipFilename) {
  const safeToken = String(token).replace(/'/g, '');
  const safeZip = String(zipFilename).replace(/'/g, '');
  return [
    '<?php',
    '@set_time_limit(0);',
    "@ini_set('memory_limit', '512M');",
    "header('Content-Type: application/json; charset=utf-8');",
    `$expectedToken = '${safeToken}';`,
    `$zipFile = __DIR__ . DIRECTORY_SEPARATOR . '${safeZip}';`,
    "if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { http_response_code(405); echo json_encode(['ok' => false, 'error' => 'Method not allowed']); exit; }",
    "$provided = $_SERVER['HTTP_X_MYSTACK_TOKEN'] ?? ($_POST['token'] ?? '');",
    "if (!is_string($provided) || !hash_equals($expectedToken, $provided)) { http_response_code(403); echo json_encode(['ok' => false, 'error' => 'Forbidden']); exit; }",
    "if (!class_exists('ZipArchive')) { http_response_code(500); echo json_encode(['ok' => false, 'error' => 'PHP ZipArchive extension is not available on host.']); exit; }",
    '$zip = new ZipArchive();',
    'try {',
    '  if (!is_file($zipFile)) { throw new RuntimeException("ZIP file not found on host."); }',
    '  if ($zip->open($zipFile) !== true) { throw new RuntimeException("Unable to open ZIP archive."); }',
    '  $count = $zip->numFiles;',
    '  if (!$zip->extractTo(__DIR__)) { throw new RuntimeException("Failed to extract ZIP archive."); }',
    '  $zip->close();',
    '  echo json_encode(["ok" => true, "extractedFiles" => $count]);',
    '} catch (Throwable $e) {',
    '  http_response_code(500);',
    '  echo json_encode(["ok" => false, "error" => $e->getMessage()]);',
    '} finally {',
    '  if (is_file($zipFile)) { @unlink($zipFile); }',
    '  @unlink(__FILE__);',
    '}'
  ].join('\n');
}

function createZipFromFiles(projectDir, files, zipPath, transformedEnvContent = null) {
  return new Promise((resolve, reject) => {
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-zip-'));
    try {
      for (const file of files) {
        const dest = path.join(stageDir, file.relativePosix);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (transformedEnvContent !== null && file.relativePosix === '.env') {
          fs.writeFileSync(dest, transformedEnvContent, 'utf8');
        } else {
          fs.copyFileSync(file.localPath, dest);
        }
      }
      const tarExe = process.platform === 'win32' ? 'tar.exe' : 'tar';
      execFile(tarExe, ['-a', '-c', '-f', zipPath, '-C', stageDir, '.'], { windowsHide: true }, (err, _stdout, stderr) => {
        fs.rmSync(stageDir, { recursive: true, force: true });
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
        } else {
          resolve(zipPath);
        }
      });
    } catch (error) {
      fs.rmSync(stageDir, { recursive: true, force: true });
      reject(error);
    }
  });
}

async function deployViaZipBridge({ client, projectDir, files, remoteBase, ftpConfig, dbConfig, options, signal, onProgress, onUploadCommitted }) {
  const cleanUrl = String(ftpConfig.demoUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Chế độ nén ZIP cần nhập URL Demo hợp lệ (http:// hoặc https://) để giải nén trên host.');
  }

  checkAborted(signal);
  onProgress?.({ stage: 'zip', message: `Đang nén ${files.length} tệp thành gói ZIP…`, percent: 20 });

  const id = crypto.randomBytes(8).toString('hex');
  const token = crypto.randomBytes(24).toString('hex');
  const zipName = `_mystack_pkg_${id}.zip`;
  const phpName = `_mystack_unzip_${id}.php`;
  const localZip = path.join(os.tmpdir(), zipName);

  let transformedEnv = null;
  if (options.autoConfigEnv && files.some(f => f.relativePosix === '.env')) {
    const envPath = path.join(projectDir, '.env');
    if (fs.existsSync(envPath)) {
      transformedEnv = transformEnvContent(fs.readFileSync(envPath, 'utf8'), {
        appUrl: ftpConfig.demoUrl || '',
        dbHost: dbConfig?.host || 'localhost',
        dbName: dbConfig?.name || '',
        dbUser: dbConfig?.user || '',
        dbPass: dbConfig?.pass ?? ''
      });
    }
  }

  const uploadedTemps = [];
  try {
    await createZipFromFiles(projectDir, files, localZip, transformedEnv);
    checkAborted(signal);

    const remoteZip = path.posix.join(remoteBase, zipName);
    const remotePhp = path.posix.join(remoteBase, phpName);
    onProgress?.({ stage: 'upload', message: 'Đang tải gói ZIP lên host…', percent: 55 });
    await withRetry(() => client.uploadFile(localZip, remoteZip), 2, signal);
    uploadedTemps.push(remoteZip);

    await withRetry(() => client.uploadBuffer(Buffer.from(buildRemoteUnzipPhp(token, zipName), 'utf8'), remotePhp), 2, signal);
    uploadedTemps.push(remotePhp);

    checkAborted(signal);
    onProgress?.({ stage: 'unzip', message: `Đang giải nén trên ${cleanUrl}…`, percent: 80 });
    const res = await fetch(`${cleanUrl}/${phpName}`, {
      method: 'POST',
      headers: {
        'X-MyStack-Token': token,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({ token }),
      signal
    });
    const rawText = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(rawText); } catch {}
    if (!res.ok || !parsed || !parsed.ok) {
      throw new Error(parsed?.error || `Giải nén ZIP thất bại (HTTP ${res.status}): ${rawText.slice(0, 200)}`);
    }
    if (typeof onUploadCommitted === 'function') {
      await onUploadCommitted(files, transformedEnv);
    }
    return { extractedFiles: Number(parsed.extractedFiles) || files.length };
  } finally {
    fs.rmSync(localZip, { force: true });
    for (const tempFile of uploadedTemps) {
      try { await client.deleteFile(tempFile); } catch {}
    }
  }
}

async function inspectRemoteFiles(client, remoteBase, files = []) {
  const dirCache = new Map();
  const uniqueDirs = new Set();
  for (const file of files) {
    const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const remoteFile = path.posix.join(remoteBase, rel);
    uniqueDirs.add(path.posix.dirname(remoteFile));
  }
  for (const dir of uniqueDirs) {
    try {
      const listing = await client.listDir(dir);
      const map = new Map();
      for (const entry of (listing?.entries || [])) {
        if (!entry.isDirectory) map.set(entry.name, entry);
      }
      dirCache.set(dir, map);
    } catch {
      dirCache.set(dir, new Map());
    }
  }
  const newFiles = [];
  const overwriteFiles = [];
  for (const file of files) {
    const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const remoteFile = path.posix.join(remoteBase, rel);
    const parent = path.posix.dirname(remoteFile);
    const base = path.posix.basename(remoteFile);
    const existing = dirCache.get(parent)?.get(base);
    if (existing) {
      overwriteFiles.push({
        relPath: rel,
        localPath: file.localPath || '',
        localSize: Number(file.size || 0),
        remoteSize: Number(existing.size || 0),
        remoteModified: String(existing.modified || '')
      });
    } else {
      newFiles.push({
        relPath: rel,
        localPath: file.localPath || '',
        localSize: Number(file.size || 0)
      });
    }
  }
  return { newFiles, overwriteFiles };
}

async function inspectRemoteChanges({
  projectDir,
  ftpConfig = {},
  dbConfig = {},
  options = {},
  profileId = '',
  manifestsDir = '',
  baselinesDir = '',
  clientFactory = null
}) {
  const opts = normalizeDeployOptions(options);
  const { files: allFiles } = collectUploadFiles(projectDir, {
    includeVendor: opts.includeVendor,
    skipThumbsCache: opts.skipThumbsCache,
    excludePatterns: opts.excludePatterns
  });
  const modeFiltered = filterByQuickMode(allFiles, opts.quickMode || 'full');
  const mFile = manifestsDir ? manifestFilePath(manifestsDir, profileId || ftpConfig.id || ftpConfig.host, projectDir) : '';
  const manifest = mFile ? loadManifest(mFile) : {};
  const { toUpload } = filterFilesForDeploy(modeFiltered, manifest, projectDir, opts);
  const manifestDiff = compareLocalRemote({ files: modeFiltered, manifest });
  const remoteBase = normalizeRemotePosix(ftpConfig.remotePath, '/public_html');
  const client = createRemoteClient(ftpConfig, clientFactory);
  try {
    await client.connect();
    await client.ensureDir(remoteBase);
    let newFiles = [];
    let overwriteFiles = [];
    let conflictReport = null;
    if (baselinesDir) {
      const inspected = await inspectDeployConflicts({
        client,
        projectDir,
        ftpConfig,
        dbConfig: normalizeDbConfig(dbConfig),
        options: opts,
        files: toUpload,
        baselinesDir,
        transformEnvContent
      });
      conflictReport = {
        previewId: inspected.previewId,
        target: inspected.target,
        hasBaseline: inspected.hasBaseline,
        summary: inspected.summary,
        items: inspected.items,
        previewSnapshot: inspected.previewSnapshot
      };
      for (const item of inspected.items) {
        if (item.remoteExists) {
          overwriteFiles.push({
            relPath: item.relPath,
            localSize: item.localSize,
            remoteSize: item.remoteSize,
            remoteModified: item.remoteModified,
            conflictStatus: item.status
          });
        } else {
          newFiles.push({
            relPath: item.relPath,
            localSize: item.localSize,
            conflictStatus: item.status
          });
        }
      }
    } else {
      const listed = await inspectRemoteFiles(client, remoteBase, toUpload);
      newFiles = listed.newFiles.map(({ relPath, localSize }) => ({ relPath, localSize }));
      overwriteFiles = listed.overwriteFiles.map(({ relPath, localSize, remoteSize, remoteModified }) => ({ relPath, localSize, remoteSize, remoteModified }));
    }
    return {
      source: 'remote_live',
      host: String(ftpConfig.host || ''),
      protocol: String(ftpConfig.protocol || 'ftp').toLowerCase(),
      port: resolveTargetPort(ftpConfig),
      environment: String(ftpConfig.environment || 'demo'),
      remoteBase,
      totalToUpload: toUpload.length,
      totalBytes: toUpload.reduce((sum, f) => sum + Number(f.size || 0), 0),
      newFiles,
      overwriteFiles,
      manifestDiff,
      conflictReport
    };
  } finally {
    await client.close().catch(() => {});
  }
}

async function inspectDeployConflictsLive({
  projectDir,
  ftpConfig = {},
  dbConfig = {},
  options = {},
  profileId = '',
  manifestsDir = '',
  baselinesDir = '',
  clientFactory = null
}) {
  const opts = normalizeDeployOptions(options);
  const { files: allFiles } = collectUploadFiles(projectDir, {
    includeVendor: opts.includeVendor,
    skipThumbsCache: opts.skipThumbsCache,
    excludePatterns: opts.excludePatterns
  });
  const modeFiltered = filterByQuickMode(allFiles, opts.quickMode || 'full');
  const mFile = manifestsDir ? manifestFilePath(manifestsDir, profileId || ftpConfig.id || ftpConfig.host, projectDir) : '';
  const manifest = mFile ? loadManifest(mFile) : {};
  const { toUpload } = filterFilesForDeploy(modeFiltered, manifest, projectDir, opts);
  const remoteBase = normalizeRemotePosix(ftpConfig.remotePath, '/public_html');
  const client = createRemoteClient(ftpConfig, clientFactory);
  try {
    await client.connect();
    await client.ensureDir(remoteBase);
    const inspected = await inspectDeployConflicts({
      client,
      projectDir,
      ftpConfig,
      dbConfig: normalizeDbConfig(dbConfig),
      options: opts,
      files: toUpload,
      baselinesDir,
      transformEnvContent
    });
    return {
      previewId: inspected.previewId,
      target: inspected.target,
      protocol: String(ftpConfig.protocol || 'ftp').toLowerCase(),
      hasBaseline: inspected.hasBaseline,
      totalFiles: toUpload.length,
      totalBytes: toUpload.reduce((sum, f) => sum + Number(f.size || 0), 0),
      summary: inspected.summary,
      items: inspected.items,
      previewSnapshot: inspected.previewSnapshot
    };
  } finally {
    await client.close().catch(() => {});
  }
}

function getConflictFileDiff(previewId, relPath) {
  return getPreviewFileDiff(previewId, relPath);
}

async function backupRemoteFilesBeforeOverwrite({
  client,
  deployId,
  project,
  projectDir,
  profileId = '',
  ftpConfig = {},
  remoteBase,
  transferMode = 'files',
  dbTouched = false,
  toUpload = [],
  backupsDir,
  prefetchedRemoteBuffers = null,
  signal = null,
  onProgress = null
}) {
  let newFiles = [];
  let overwriteFiles = [];
  if (prefetchedRemoteBuffers instanceof Map) {
    for (const file of toUpload) {
      const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel) continue;
      const pref = prefetchedRemoteBuffers.get(rel);
      if (pref && Buffer.isBuffer(pref.buffer)) {
        overwriteFiles.push({
          relPath: rel,
          localPath: file.localPath || '',
          localSize: Number(file.size || 0),
          remoteSize: pref.size,
          remoteModified: pref.remoteModified || ''
        });
      } else {
        newFiles.push({
          relPath: rel,
          localPath: file.localPath || '',
          localSize: Number(file.size || 0)
        });
      }
    }
  } else {
    const inspected = await inspectRemoteFiles(client, remoteBase, toUpload);
    newFiles = inspected.newFiles;
    overwriteFiles = inspected.overwriteFiles;
  }
  const deployBackupDir = path.join(backupsDir, deployId);
  const filesDir = path.join(deployBackupDir, 'files');
  const metaPath = path.join(deployBackupDir, 'backup-meta.json');
  fs.mkdirSync(filesDir, { recursive: true });

  const backedUp = [];
  try {
    for (let i = 0; i < overwriteFiles.length; i += 1) {
      checkAborted(signal);
      const item = overwriteFiles[i];
      const pref = prefetchedRemoteBuffers instanceof Map ? prefetchedRemoteBuffers.get(item.relPath) : null;
      let buf;
      let remoteModified = item.remoteModified || '';
      if (pref && Buffer.isBuffer(pref.buffer)) {
        buf = pref.buffer;
        remoteModified = pref.remoteModified || remoteModified;
        onProgress?.({
          stage: 'backup_remote',
          message: `Đang sao lưu bản gốc đã tải (${i + 1}/${overwriteFiles.length}): ${item.relPath}`,
          percent: 12 + Math.round(((i + 1) / Math.max(1, overwriteFiles.length)) * 8)
        });
      } else {
        const remoteFile = path.posix.join(remoteBase, item.relPath);
        onProgress?.({
          stage: 'backup_remote',
          message: `Đang sao lưu bản gốc trên host (${i + 1}/${overwriteFiles.length}): ${item.relPath}`,
          percent: 12 + Math.round(((i + 1) / Math.max(1, overwriteFiles.length)) * 8)
        });
        buf = await client.downloadBuffer(remoteFile);
        if (!Buffer.isBuffer(buf)) {
          throw new Error(`Dữ liệu tải về không hợp lệ cho tệp ${item.relPath}.`);
        }
        if (item.remoteSize > 0 && buf.length !== item.remoteSize) {
          throw new Error(`Kích thước bản sao lưu không khớp (${buf.length}/${item.remoteSize} byte) cho tệp ${item.relPath}.`);
        }
      }
      const backupFile = path.join('files', item.relPath);
      const fullBackupPath = path.join(deployBackupDir, backupFile);
      fs.mkdirSync(path.dirname(fullBackupPath), { recursive: true });
      fs.writeFileSync(fullBackupPath, buf);
      const stat = fs.statSync(fullBackupPath);
      if (stat.size !== buf.length) {
        throw new Error(`Ghi tệp sao lưu chưa đầy đủ cho ${item.relPath}.`);
      }
      backedUp.push({
        relPath: item.relPath,
        backupFile: backupFile.replace(/\\/g, '/'),
        size: buf.length,
        sha256: pref?.sha256 || sha256Buffer(buf),
        remoteModified
      });
    }
  } catch (err) {
    fs.rmSync(deployBackupDir, { recursive: true, force: true });
    throw new Error(`Dừng trước khi ghi đè vì không tạo đủ bản sao lưu gốc trên host: ${err.message}`);
  }

  const newEntries = newFiles.map(item => {
    let localSha256 = '';
    if (item.localPath && fs.existsSync(item.localPath)) {
      try { localSha256 = sha256Buffer(fs.readFileSync(item.localPath)); } catch {}
    }
    return {
      relPath: item.relPath,
      localSize: item.localSize,
      localSha256
    };
  });

  const meta = {
    version: 1,
    deployId,
    createdAt: new Date().toISOString(),
    project: String(project || path.basename(projectDir || '')),
    projectDir: String(projectDir || ''),
    profileId: String(profileId || ''),
    protocol: String(ftpConfig.protocol || 'ftp').toLowerCase(),
    host: String(ftpConfig.host || '').trim(),
    port: Number(ftpConfig.port) || (String(ftpConfig.protocol || '').toLowerCase() === 'sftp' ? 22 : 21),
    environment: String(ftpConfig.environment || 'demo'),
    remoteBase,
    transferMode,
    dbTouched: Boolean(dbTouched),
    overwrittenFiles: backedUp,
    newFiles: newEntries,
    uploadedFiles: [],
    deployedHashes: {}
  };
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  return { deployBackupDir, metaPath, meta };
}

function persistBackupMeta(metaPath, meta) {
  if (!metaPath || !meta) return;
  try {
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    const tmp = `${metaPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, metaPath);
  } catch {}
}

async function deployProject({
  projectDir,
  ftpConfig,
  dbConfig,
  options = {},
  databaseApi,
  backupsDir,
  deployBackupsDir = '',
  baselinesDir = '',
  conflictDecisions = null,
  deployId = '',
  manifestsDir = '',
  profileId = '',
  clientExe = '',
  clientFactory = null,
  verifyUrlAfterDeploy = false,
  signal = null,
  onProgress
}) {
  const startedAt = Date.now();
  const resolvedDeployId = deployId || `dep_${startedAt}_${crypto.randomBytes(2).toString('hex')}`;
  const opts = normalizeDeployOptions(options);
  const normDb = normalizeDbConfig(dbConfig);
  const remoteBase = normalizeRemotePosix(ftpConfig.remotePath, '/public_html');
  const conflictGuardActive = Boolean(baselinesDir) && opts.conflictProtection !== false;
  const baselineTarget = {
    projectDir,
    host: ftpConfig.host || '',
    port: resolveTargetPort(ftpConfig),
    remoteBase,
    environment: ftpConfig.environment || 'demo'
  };
  let exportedSqlFile = '';
  let remoteSqlPath = '';
  let dbImportResult = null;
  let cacheClearResult = null;
  let urlCheck = null;
  let backupInfo = null;
  let prefetchedRemoteBuffers = null;
  const steps = [];
  const uploadedList = [];
  const failedFiles = [];
  const deployedHashes = {};
  const uploadedMetaMap = {};
  const conflictSummary = {
    enabled: conflictGuardActive,
    skippedUnchanged: [],
    skippedByUser: [],
    skippedConflicts: [],
    blockedFiles: [],
    recheckBlockedFiles: []
  };
  const recordStep = (id, status, detail = '') => {
    steps.push({ id, status, detail: String(detail || ''), at: new Date().toISOString() });
  };

  const client = createRemoteClient(ftpConfig, clientFactory);
  const extraClients = [];
  let uploadedFiles = 0;
  let uploadedBytes = 0;

  try {
    checkAborted(signal);
    if (opts.exportDb && opts.localDbName) {
      onProgress?.({ stage: 'export_db', message: `Đang export database ${opts.localDbName}…`, percent: 5 });
      const sqlName = backupFilename(opts.localDbName);
      const destFile = path.join(backupsDir, sqlName);
      exportedSqlFile = await exportAndSanitizeSql(databaseApi, opts.localDbName, destFile);
      recordStep('export_db', 'ok', path.basename(exportedSqlFile));
    }

    checkAborted(signal);
    onProgress?.({ stage: 'scan', message: 'Đang quét danh sách tệp dự án…', percent: 10 });
    const { files: scannedFiles, totalBytes } = collectUploadFiles(projectDir, {
      includeVendor: opts.includeVendor,
      skipThumbsCache: opts.skipThumbsCache,
      excludePatterns: opts.excludePatterns
    });
    const modeFiles = filterByQuickMode(scannedFiles, opts.quickMode || 'full');

    const mFile = manifestsDir ? manifestFilePath(manifestsDir, profileId || ftpConfig.id || ftpConfig.host, projectDir) : '';
    const prevManifest = mFile ? loadManifest(mFile) : {};
    const filteredResult = filterFilesForDeploy(modeFiles, prevManifest, projectDir, opts);
    let toUpload = filteredResult.toUpload;
    const skippedCount = filteredResult.skippedCount;
    recordStep('scan', 'ok', `${toUpload.length} tệp cần kiểm tra (bỏ qua ${skippedCount})`);

    checkAborted(signal);
    onProgress?.({ stage: 'connect', message: `Đang kết nối ${String(ftpConfig.protocol || 'ftp').toUpperCase()} ${ftpConfig.host}…`, percent: 12 });
    await client.connect();
    await client.ensureDir(remoteBase);
    recordStep('connect', 'ok', `${ftpConfig.host}:${remoteBase}`);

    if (conflictGuardActive && toUpload.length > 0) {
      const skipSet = new Set((conflictDecisions?.skipFiles || []).map(p => String(p).replace(/\\/g, '/').replace(/^\/+/, '')));
      const overwriteSet = new Set((conflictDecisions?.overwriteFiles || []).map(p => String(p).replace(/\\/g, '/').replace(/^\/+/, '')));
      const previewSnapshot = conflictDecisions?.previewSnapshot && typeof conflictDecisions.previewSnapshot === 'object'
        ? conflictDecisions.previewSnapshot
        : null;

      const candidateFiles = [];
      for (const f of toUpload) {
        if (skipSet.has(f.relativePosix)) {
          conflictSummary.skippedByUser.push({ relPath: f.relativePosix, reason: 'Người dùng chọn bỏ qua.' });
        } else {
          candidateFiles.push(f);
        }
      }

      if (candidateFiles.length > 0) {
        onProgress?.({ stage: 'conflict_check', message: `Đang đối chiếu xung đột cho ${candidateFiles.length} tệp…`, percent: 14 });
        const baseline = loadBaseline(baselinesDir, baselineTarget);
        const fetched = await fetchRemoteStatesForFiles(client, remoteBase, candidateFiles, { signal });
        prefetchedRemoteBuffers = fetched.prefetchedRemoteBuffers;

        const approved = [];
        for (const f of candidateFiles) {
          const rel = f.relativePosix;
          const outgoing = computeOutgoingPayload(f, {
            projectDir,
            ftpConfig,
            dbConfig: normDb,
            options: opts,
            transformEnvContent
          });
          const remote = fetched.states.get(rel) || {
            remoteKnown: false,
            remoteExists: false,
            sha256: '',
            error: 'Không xác định được trạng thái trên host.'
          };
          const baselineEntry = baseline.files[rel] || null;
          const verdict = classifyThreeWay({
            localOk: outgoing.ok,
            localError: outgoing.error,
            outgoingSha256: outgoing.ok ? outgoing.sha256 : '',
            remoteKnown: remote.remoteKnown,
            remoteExists: remote.remoteExists,
            remoteSha256: remote.sha256,
            remoteError: remote.error,
            baselineEntry
          });

          if (verdict.status === 'unreadable' || verdict.status === 'unknown') {
            conflictSummary.blockedFiles.push({ relPath: rel, status: verdict.status, reason: verdict.reason });
            continue;
          }

          if (previewSnapshot && Object.hasOwn(previewSnapshot, rel)) {
            const snap = previewSnapshot[rel];
            const remoteChanged = Boolean(remote.remoteExists) !== Boolean(snap.remoteExists)
              || String(remote.sha256 || '') !== String(snap.remoteSha256 || '');
            const localChanged = String(outgoing.sha256 || '') !== String(snap.outgoingSha256 || '');
            if (remoteChanged || localChanged) {
              const reason = remoteChanged && localChanged
                ? 'Cả bản local và host đều đã thay đổi sau lúc xem trước.'
                : remoteChanged
                  ? 'File trên host đã thay đổi sau lúc xem trước.'
                  : 'File local đã thay đổi sau lúc xem trước.';
              conflictSummary.recheckBlockedFiles.push({ relPath: rel, status: 'changed_after_preview', reason });
              continue;
            }
          }

          if (verdict.status === 'same_as_remote') {
            conflictSummary.skippedUnchanged.push({ relPath: rel, reason: verdict.reason });
            continue;
          }

          if (verdict.requiresDecision && !overwriteSet.has(rel)) {
            conflictSummary.skippedConflicts.push({ relPath: rel, status: verdict.status, reason: verdict.reason });
            continue;
          }

          approved.push(f);
        }
        toUpload = approved;
      }

      const holdCount = conflictSummary.skippedConflicts.length + conflictSummary.blockedFiles.length + conflictSummary.recheckBlockedFiles.length;
      recordStep(
        'conflict_check',
        holdCount > 0 ? 'warn' : 'ok',
        `Gửi ${toUpload.length}, giống host ${conflictSummary.skippedUnchanged.length}, bỏ qua ${conflictSummary.skippedByUser.length}, xung đột/chặn ${holdCount}`
      );
    }

    const shouldUploadSqlOnly = Boolean(exportedSqlFile && !opts.autoImportDb && opts.uploadSql !== false);
    const totalFiles = toUpload.length + (shouldUploadSqlOnly ? 1 : 0);

    if (deployBackupsDir && opts.backupBeforeOverwrite && toUpload.length > 0) {
      backupInfo = await backupRemoteFilesBeforeOverwrite({
        client,
        deployId: resolvedDeployId,
        project: path.basename(projectDir),
        projectDir,
        profileId: profileId || ftpConfig.id || '',
        ftpConfig,
        remoteBase,
        transferMode: opts.zipDeploy ? 'zip' : 'files',
        dbTouched: Boolean(opts.exportDb && opts.autoImportDb),
        toUpload,
        backupsDir: deployBackupsDir,
        prefetchedRemoteBuffers,
        signal,
        onProgress
      });
      recordStep(
        'backup_remote',
        'ok',
        `Đã sao lưu ${backupInfo.meta.overwrittenFiles.length} file ghi đè, đánh dấu ${backupInfo.meta.newFiles.length} file mới`
      );
    } else if (deployBackupsDir && !opts.backupBeforeOverwrite && toUpload.length > 0) {
      recordStep('backup_remote', 'skipped', 'Đã bỏ qua theo tùy chọn người dùng');
    }

    if (opts.zipDeploy && toUpload.length > 0) {
      await deployViaZipBridge({
        client,
        projectDir,
        files: toUpload,
        remoteBase,
        ftpConfig,
        dbConfig: normDb,
        options: opts,
        signal,
        onProgress,
        onUploadCommitted: async (zippedFiles, transformedEnv) => {
          const now = new Date().toISOString();
          for (const f of zippedFiles) {
            uploadedList.push(f.relativePosix);
            if (transformedEnv !== null && f.relativePosix === '.env') {
              const buf = Buffer.from(transformedEnv, 'utf8');
              const hash = sha256Buffer(buf);
              deployedHashes[f.relativePosix] = hash;
              uploadedMetaMap[f.relativePosix] = { sha256: hash, size: buf.length, deployedAt: now, deployId: resolvedDeployId, transformed: true };
            } else if (fs.existsSync(f.localPath)) {
              const buf = fs.readFileSync(f.localPath);
              const hash = sha256Buffer(buf);
              deployedHashes[f.relativePosix] = hash;
              uploadedMetaMap[f.relativePosix] = { sha256: hash, size: buf.length, deployedAt: now, deployId: resolvedDeployId, transformed: false };
            }
          }
          if (backupInfo) {
            backupInfo.meta.uploadedFiles = [...uploadedList];
            backupInfo.meta.deployedHashes = { ...deployedHashes };
            persistBackupMeta(backupInfo.metaPath, backupInfo.meta);
          }
        }
      });
      uploadedFiles = toUpload.length;
      uploadedBytes = toUpload.reduce((sum, f) => sum + f.size, 0);
      recordStep('upload', 'ok', `Đã giải nén ZIP (${uploadedFiles} tệp)`);
    } else if (toUpload.length > 0) {
      const canParallel = typeof clientFactory !== 'function' && String(ftpConfig.protocol || 'ftp').toLowerCase() !== 'sftp';
      const concurrency = canParallel ? Math.max(1, Math.min(3, Number(opts.concurrency) || 1)) : 1;
      const workers = [client];
      for (let w = 1; w < concurrency; w += 1) {
        try {
          const extra = createRemoteClient(ftpConfig, clientFactory);
          await extra.connect();
          await extra.ensureDir(remoteBase);
          workers.push(extra);
          extraClients.push(extra);
        } catch {
          break;
        }
      }

      let cursor = 0;
      const uploadOne = async (workerClient, file) => {
        checkAborted(signal);
        const remoteFile = path.posix.join(remoteBase, file.relativePosix);
        let payloadHash = '';
        let payloadSize = Number(file.size || 0);
        let payloadTransformed = false;
        try {
          await withRetry(async attempt => {
            if (attempt > 0) {
              await workerClient.close();
              await workerClient.connect();
              await workerClient.ensureDir(remoteBase);
            }
            if (opts.autoConfigEnv && file.relativePosix === '.env') {
              const rawEnv = fs.readFileSync(file.localPath, 'utf8');
              const transformed = transformEnvContent(rawEnv, {
                appUrl: ftpConfig.demoUrl || '',
                dbHost: normDb.host,
                dbName: normDb.name,
                dbUser: normDb.user,
                dbPass: normDb.pass
              });
              const buf = Buffer.from(transformed, 'utf8');
              payloadHash = sha256Buffer(buf);
              payloadSize = buf.length;
              payloadTransformed = true;
              await workerClient.uploadBuffer(buf, remoteFile);
            } else {
              const buf = fs.readFileSync(file.localPath);
              payloadHash = sha256Buffer(buf);
              payloadSize = buf.length;
              payloadTransformed = false;
              await workerClient.uploadFile(file.localPath, remoteFile);
            }
          }, 2, signal);
        } catch (err) {
          failedFiles.push({ relPath: file.relativePosix, error: err.message });
          throw err;
        }

        uploadedList.push(file.relativePosix);
        deployedHashes[file.relativePosix] = payloadHash;
        uploadedMetaMap[file.relativePosix] = {
          sha256: payloadHash,
          size: payloadSize,
          deployedAt: new Date().toISOString(),
          deployId: resolvedDeployId,
          transformed: payloadTransformed
        };
        if (backupInfo) {
          backupInfo.meta.uploadedFiles = [...uploadedList];
          backupInfo.meta.deployedHashes = { ...deployedHashes };
          persistBackupMeta(backupInfo.metaPath, backupInfo.meta);
        }
        uploadedFiles += 1;
        uploadedBytes += file.size;
        const pct = totalFiles ? Math.min(90, 20 + Math.round((uploadedFiles / totalFiles) * 70)) : 90;
        onProgress?.({
          stage: 'upload',
          message: `Đang đẩy (${uploadedFiles}/${totalFiles}): ${file.relativePosix}`,
          uploadedFiles,
          totalFiles,
          currentFile: file.relativePosix,
          percent: pct
        });
      };

      await Promise.all(workers.map(async workerClient => {
        while (cursor < toUpload.length) {
          checkAborted(signal);
          const idx = cursor;
          cursor += 1;
          await uploadOne(workerClient, toUpload[idx]);
        }
      }));
      recordStep('upload', 'ok', `Đã tải lên ${uploadedFiles}/${totalFiles} tệp`);
    }

    if (conflictGuardActive && Object.keys(uploadedMetaMap).length > 0) {
      updateBaselineEntries(baselinesDir, baselineTarget, uploadedMetaMap);
      recordStep('baseline', 'ok', `Đã lưu mốc nội dung cho ${Object.keys(uploadedMetaMap).length} tệp`);
    }

    if (mFile) {
      if (conflictGuardActive) {
        const uploadedSet = new Set(uploadedList);
        const nextManifest = { ...prevManifest };
        for (const f of scannedFiles) {
          if (uploadedSet.has(f.relativePosix)) {
            nextManifest[f.relativePosix] = { size: f.size, mtimeMs: f.mtimeMs };
          }
        }
        saveManifest(mFile, nextManifest);
      } else {
        const nextManifest = {};
        for (const f of scannedFiles) {
          nextManifest[f.relativePosix] = { size: f.size, mtimeMs: f.mtimeMs };
        }
        saveManifest(mFile, nextManifest);
      }
      recordStep('manifest', 'ok', 'Đã cập nhật manifest');
    }

    checkAborted(signal);
    if (exportedSqlFile && opts.autoImportDb) {
      const hasPublicDir = fs.existsSync(path.join(projectDir, 'public', 'index.php'));
      dbImportResult = await importRemoteDatabase({
        client,
        remoteBase,
        hasPublicDir,
        demoUrl: ftpConfig.demoUrl || '',
        dbConfig: normDb,
        sanitizedSqlFile: exportedSqlFile,
        importMode: opts.importMode || 'auto',
        cleanTables: Boolean(opts.cleanTables),
        clientExe,
        onProgress
      });
      recordStep('import_db', 'ok', `${dbImportResult.method} (${dbImportResult.statements || 0} lệnh)`);
    } else if (shouldUploadSqlOnly) {
      const sqlBase = path.basename(exportedSqlFile);
      remoteSqlPath = path.posix.join(remoteBase, sqlBase);
      onProgress?.({
        stage: 'upload_sql',
        message: `Đang đẩy file SQL: ${sqlBase}`,
        uploadedFiles,
        totalFiles,
        percent: 96
      });
      await withRetry(() => client.uploadFile(exportedSqlFile, remoteSqlPath), 2, signal);
      uploadedFiles += 1;
      recordStep('upload_sql', 'ok', sqlBase);
    }

    if (opts.clearRemoteCache && ftpConfig.demoUrl) {
      onProgress?.({ stage: 'clear_cache', message: 'Đang xóa cache & thumbs trên Host…', percent: 97 });
      cacheClearResult = await clearRemoteCacheViaBridge({ client, remoteBase, demoUrl: ftpConfig.demoUrl, signal });
      recordStep('clear_cache', cacheClearResult?.skipped ? 'warn' : 'ok', cacheClearResult?.skipped ? 'Bỏ qua' : `Đã xóa ${cacheClearResult.removed} mục`);
    }

    if (verifyUrlAfterDeploy && ftpConfig.demoUrl) {
      onProgress?.({ stage: 'verify_url', message: `Đang kiểm tra URL ${ftpConfig.demoUrl}…`, percent: 99 });
      urlCheck = await verifyDeployedUrl(ftpConfig.demoUrl);
      recordStep('verify_url', urlCheck.ok ? 'ok' : 'error', urlCheck.ok ? `HTTP ${urlCheck.status} (${urlCheck.latencyMs}ms)` : (urlCheck.error || (urlCheck.hasFatal ? 'Phát hiện PHP Fatal Error' : `HTTP ${urlCheck.status}`)));
    }

    const doneMsg = urlCheck && !urlCheck.ok
      ? 'Đã tải tệp nhưng kiểm tra URL sau deploy thất bại. Hãy xem xét phương án khôi phục file.'
      : 'Hoàn tất đẩy dự án & dữ liệu lên Host Demo!';
    onProgress?.({ stage: 'done', message: doneMsg, percent: 100 });
    return {
      deployId: resolvedDeployId,
      uploadedFiles,
      uploadedCount: uploadedFiles,
      uploadedList,
      failedFiles,
      totalFiles,
      scannedFiles: scannedFiles.length,
      skippedFiles: skippedCount,
      totalBytes,
      uploadedBytes,
      exportedSqlFile,
      remoteSqlPath,
      dbImportResult,
      cacheClearResult,
      urlCheck,
      rollbackRecommended: Boolean(urlCheck && !urlCheck.ok),
      steps,
      conflictSummary,
      backupDir: backupInfo?.deployBackupDir || '',
      backupReady: Boolean(backupInfo?.metaPath && fs.existsSync(backupInfo.metaPath)),
      overwrittenCount: backupInfo?.meta?.overwrittenFiles?.length || 0,
      newCount: backupInfo?.meta?.newFiles?.length || 0,
      host: ftpConfig.host || '',
      remoteBase,
      environment: ftpConfig.environment || 'demo',
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  } catch (err) {
    recordStep('error', 'error', err.message);
    if (conflictGuardActive && Object.keys(uploadedMetaMap).length > 0) {
      try { updateBaselineEntries(baselinesDir, baselineTarget, uploadedMetaMap); } catch {}
    }
    if (backupInfo) {
      backupInfo.meta.uploadedFiles = [...uploadedList];
      backupInfo.meta.deployedHashes = { ...deployedHashes };
      persistBackupMeta(backupInfo.metaPath, backupInfo.meta);
    }
    err.deployReport = {
      deployId: resolvedDeployId,
      project: path.basename(projectDir || ''),
      projectDir,
      host: ftpConfig.host || '',
      remoteBase,
      environment: ftpConfig.environment || 'demo',
      steps,
      uploadedFiles: [...uploadedList],
      uploadedCount: uploadedList.length,
      failedFiles: [...failedFiles],
      backupReady: Boolean(backupInfo?.metaPath && fs.existsSync(backupInfo.metaPath)),
      backupDir: backupInfo?.deployBackupDir || '',
      overwrittenCount: backupInfo?.meta?.overwrittenFiles?.length || 0,
      newCount: backupInfo?.meta?.newFiles?.length || 0,
      durationMs: Date.now() - startedAt
    };
    throw err;
  } finally {
    await Promise.all([client, ...extraClients].map(c => c.close().catch(() => {})));
  }
}

async function syncDatabaseToHost({ projectDir = '', ftpConfig = {}, dbConfig = {}, options = {}, databaseApi, backupsDir, clientExe = '', signal = null, onProgress }) {
  const startedAt = Date.now();
  checkAborted(signal);
  if (!options.localDbName) {
    throw new Error('Vui lòng chọn Database Local cần xuất.');
  }
  if (!dbConfig?.name || !dbConfig?.user) {
    throw new Error('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo.');
  }

  onProgress?.({ stage: 'export_db', message: `Đang xuất & chuẩn hóa database local ${options.localDbName}…`, percent: 25 });
  const sqlName = backupFilename(options.localDbName);
  const destFile = path.join(backupsDir, sqlName);
  const exportedSqlFile = await exportAndSanitizeSql(databaseApi, options.localDbName, destFile);
  checkAborted(signal);

  const method = resolveImportMethod(options.importMode || 'auto', ftpConfig.demoUrl || '', dbConfig.host);
  if (method === 'direct_mysql') {
    const dbImportResult = await importRemoteDatabase({
      client: null,
      remoteBase: '/',
      demoUrl: ftpConfig.demoUrl || '',
      dbConfig,
      sanitizedSqlFile: exportedSqlFile,
      importMode: 'direct_mysql',
      cleanTables: Boolean(options.cleanTables),
      clientExe,
      onProgress
    });
    onProgress?.({ stage: 'done', message: 'Hoàn tất xuất & nhập dữ liệu lên Host Demo!', percent: 100 });
    return {
      exportedSqlFile,
      dbImportResult,
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  }

  const remoteBase = path.posix.normalize('/' + String(ftpConfig.remotePath || '/public_html').replace(/\\/g, '/')).replace(/\/+$/, '') || '/';
  const hasPublicDir = Boolean(projectDir && fs.existsSync(path.join(projectDir, 'public', 'index.php')));
  const client = new FtpClient(ftpConfig);
  try {
    checkAborted(signal);
    onProgress?.({ stage: 'connect', message: `Đang kết nối FTP ${ftpConfig.host}…`, percent: 55 });
    await client.connect();
    await client.ensureDir(remoteBase);
    checkAborted(signal);
    const dbImportResult = await importRemoteDatabase({
      client,
      remoteBase,
      hasPublicDir,
      demoUrl: ftpConfig.demoUrl || '',
      dbConfig,
      sanitizedSqlFile: exportedSqlFile,
      importMode: options.importMode || 'auto',
      cleanTables: Boolean(options.cleanTables),
      clientExe,
      onProgress
    });
    onProgress?.({ stage: 'done', message: 'Hoàn tất xuất & nhập dữ liệu lên Host Demo!', percent: 100 });
    return {
      exportedSqlFile,
      dbImportResult,
      demoUrl: ftpConfig.demoUrl || '',
      durationMs: Date.now() - startedAt
    };
  } finally {
    await client.close();
  }
}

function filterByQuickMode(files = [], mode = 'full') {
  const list = Array.isArray(files) ? files : [];
  if (mode === 'database') return [];
  if (mode === 'assets') {
    return list.filter(item => {
      const rel = String(item.relativePosix || item.relPath || item).replaceAll('\\', '/').toLowerCase();
      if (rel.startsWith('upload/') || rel.startsWith('public/upload/')) return false;
      return /\.(css|js|scss|blade\.php|html|htm|svg|woff2?)$/.test(rel)
        || rel.startsWith('assets/')
        || rel.startsWith('public/assets/')
        || rel.startsWith('resources/views/')
        || rel.startsWith('src/views/');
    });
  }
  if (mode === 'upload') {
    return list.filter(item => {
      const rel = String(item.relativePosix || item.relPath || item).replaceAll('\\', '/').toLowerCase();
      return rel.startsWith('upload/') || rel.startsWith('public/upload/');
    });
  }
  return list;
}

function runPreDeployChecks({ projectDir = '', ftpConfig = {}, dbConfig = {}, options = {}, files = [] } = {}) {
  const checks = [];
  const hasFtp = Boolean(String(ftpConfig.host || '').trim() && String(ftpConfig.user || '').trim());
  checks.push({
    id: 'ftp-config',
    level: hasFtp ? 'ok' : 'error',
    title: 'Thông tin kết nối host',
    detail: hasFtp ? `${String(ftpConfig.protocol || 'ftp').toUpperCase()} ${ftpConfig.host}:${ftpConfig.port || 21}` : 'Chưa nhập Host hoặc User FTP.'
  });
  const remotePath = String(ftpConfig.remotePath || '').trim();
  checks.push({
    id: 'remote-dir',
    level: remotePath.startsWith('/') ? 'ok' : 'warn',
    title: 'Thư mục đích trên host',
    detail: remotePath || 'Chưa thiết lập thư mục đích.'
  });
  const envFile = projectDir ? path.join(projectDir, '.env') : '';
  const hasEnv = Boolean(envFile && fs.existsSync(envFile));
  let envVars = {};
  if (hasEnv) {
    try { envVars = parseEnvValues(fs.readFileSync(envFile, 'utf8')); } catch {}
  }
  checks.push({
    id: 'env-file',
    level: hasEnv ? 'ok' : 'warn',
    title: 'Tệp cấu hình .env',
    detail: hasEnv ? 'Đã tìm thấy .env.' : 'Không có .env trong dự án.'
  });
  if (hasEnv) {
    const isDev = /dev|local|debug/i.test(envVars.ENVIRONMENT || envVars.APP_ENV || '');
    const isLocalUrl = /localhost|127\.0\.0\.1|\.test\b/i.test(envVars.APP_URL || '');
    checks.push({
      id: 'env-prod',
      level: options.autoEnv ? 'ok' : (isDev || isLocalUrl ? 'warn' : 'ok'),
      title: 'Cấu hình môi trường production',
      detail: options.autoEnv
        ? 'Sẽ tự động cập nhật APP_URL và thông số DB khi deploy.'
        : (isDev || isLocalUrl ? 'APP_URL/ENVIRONMENT đang là cấu hình local.' : 'APP_URL sẵn sàng.')
    });
  }
  const sensitive = [];
  let totalBytes = 0;
  for (const item of (files || [])) {
    const rel = String(item.relPath || item).replaceAll('\\', '/');
    totalBytes += Number(item.size || 0);
    if (/(^|\/)(\.git|id_rsa|.*\.pem|.*\.key|.*\.sql\.bak|phpinfo\.php)$/i.test(rel)) {
      sensitive.push(rel);
    }
  }
  checks.push({
    id: 'sensitive-files',
    level: sensitive.length ? 'warn' : 'ok',
    title: 'Kiểm tra tệp nhạy cảm / .git',
    detail: sensitive.length ? `Phát hiện ${sensitive.length} tệp cần lưu ý: ${sensitive.slice(0, 5).join(', ')}` : 'Không có tệp nhạy cảm trong danh sách upload.'
  });
  checks.push({
    id: 'upload-size',
    level: totalBytes > 250 * 1024 * 1024 ? 'warn' : 'ok',
    title: 'Tổng dung lượng upload',
    detail: `${(files || []).length} tệp · ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`
  });
  return {
    ok: !checks.some(c => c.level === 'error'),
    warnings: checks.filter(c => c.level === 'warn').length,
    errors: checks.filter(c => c.level === 'error').length,
    totalBytes,
    fileCount: (files || []).length,
    checks
  };
}

function compareLocalRemote({ files = [], manifest = null } = {}) {
  const raw = manifest && typeof manifest === 'object' ? manifest : {};
  const prev = raw.files && typeof raw.files === 'object' ? raw.files : raw;
  const hasManifest = Object.keys(prev).length > 0;
  const added = [];
  const overwrite = [];
  const unchanged = [];
  for (const item of files) {
    const rel = String(item.relativePosix || item.relPath || '').replaceAll('\\', '/');
    if (!rel) continue;
    const old = prev[rel];
    if (!old) {
      added.push({ relPath: rel, size: Number(item.size || 0), reason: 'new' });
    } else if (old.size !== item.size || old.mtimeMs !== item.mtimeMs) {
      overwrite.push({ relPath: rel, size: Number(item.size || 0), reason: 'modified' });
    } else {
      unchanged.push({ relPath: rel, size: Number(item.size || 0), reason: 'unchanged' });
    }
  }
  return {
    source: 'manifest',
    hasManifest,
    added,
    overwrite,
    unchanged,
    summary: { added: added.length, overwrite: overwrite.length, unchanged: unchanged.length }
  };
}

function loadDeployHistory(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendDeployHistory(file, record = {}) {
  if (!file) return null;
  const list = loadDeployHistory(file);
  const item = {
    id: record.id || `dep_${Date.now()}`,
    at: new Date().toISOString(),
    project: String(record.project || ''),
    projectDir: String(record.projectDir || ''),
    profileId: String(record.profileId || ''),
    profileName: String(record.profileName || ''),
    host: String(record.host || ''),
    remoteBase: String(record.remoteBase || ''),
    environment: String(record.environment || 'demo'),
    mode: String(record.mode || 'full'),
    uploadedFiles: Number(record.uploadedFiles || 0),
    changedFiles: Array.isArray(record.changedFiles) ? record.changedFiles.slice(0, 100) : [],
    failedFiles: Array.isArray(record.failedFiles) ? record.failedFiles : [],
    dbSynced: Boolean(record.dbSynced),
    backupReady: Boolean(record.backupReady),
    backupDir: String(record.backupDir || ''),
    overwrittenCount: Number(record.overwrittenCount || 0),
    newCount: Number(record.newCount || 0),
    steps: Array.isArray(record.steps) ? record.steps.slice(0, 30) : [],
    urlCheck: record.urlCheck || null,
    demoUrl: String(record.demoUrl || ''),
    durationMs: Number(record.durationMs || 0),
    status: record.status === 'error' ? 'error' : (record.status === 'partial' ? 'partial' : 'ok'),
    detail: String(record.detail || '').slice(0, 400)
  };
  list.unshift(item);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list.slice(0, 100), null, 2)}\n`, 'utf8');
  return item;
}

function saveDeploySession(sessionsDir, session = {}) {
  if (!sessionsDir || !session.id) return null;
  fs.mkdirSync(sessionsDir, { recursive: true });
  const file = path.join(sessionsDir, `${session.id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
  return session;
}

function loadDeploySession(sessionsDir, id) {
  if (!sessionsDir || !id) return null;
  const file = path.join(sessionsDir, `${id}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function listDeploySessions(sessionsDir) {
  if (!sessionsDir || !fs.existsSync(sessionsDir)) return [];
  return fs.readdirSync(sessionsDir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(sessionsDir, f), 'utf8')); } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

async function verifyDeployedUrl(url) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) throw new Error('URL kiểm tra không hợp lệ.');
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(target, { method: 'GET', redirect: 'follow', signal: controller.signal });
    const body = await res.text();
    const hasFatal = /Fatal error:|Parse error:|Uncaught (?:Error|Exception)/i.test(body.slice(0, 4000));
    return {
      url: target,
      status: res.status,
      ok: res.ok && !hasFatal,
      hasFatal,
      latencyMs: Date.now() - started,
      finalUrl: res.url
    };
  } catch (err) {
    return { url: target, status: 0, ok: false, hasFatal: false, latencyMs: Date.now() - started, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

const DB_ROLLBACK_NOTICE = 'Khôi phục chỉ áp dụng cho tệp tin trên host, KHÔNG hoàn tác cơ sở dữ liệu (DB).';

async function previewRollback({ deployId, ftpConfig = {}, backupsDir, clientFactory = null }) {
  const cleanId = String(deployId || '').trim();
  const dir = path.join(backupsDir, cleanId);
  const metaPath = path.join(dir, 'backup-meta.json');
  const blockers = [];
  const warnings = [];
  const driftedFiles = [];
  const filesToRestore = [];
  const newFilesToDelete = [];

  if (!cleanId || !fs.existsSync(metaPath)) {
    return {
      ok: false,
      deployId: cleanId,
      host: String(ftpConfig.host || ''),
      remoteBase: normalizeRemotePosix(ftpConfig.remotePath, '/public_html'),
      environment: String(ftpConfig.environment || 'demo'),
      blockers: ['Không tìm thấy bản sao lưu metadata (backup-meta.json) cho phiên deploy này.'],
      warnings,
      driftedFiles,
      filesToRestore,
      newFilesToDelete,
      dbRollbackSupported: false,
      dbNotice: DB_ROLLBACK_NOTICE
    };
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (err) {
    return {
      ok: false,
      deployId: cleanId,
      host: String(ftpConfig.host || ''),
      remoteBase: normalizeRemotePosix(ftpConfig.remotePath, '/public_html'),
      environment: String(ftpConfig.environment || 'demo'),
      blockers: [`Tệp backup-meta.json bị hỏng: ${err.message}`],
      warnings,
      driftedFiles,
      filesToRestore,
      newFilesToDelete,
      dbRollbackSupported: false,
      dbNotice: DB_ROLLBACK_NOTICE
    };
  }

  const metaHost = String(meta.host || '').trim();
  const targetHost = String(ftpConfig.host || '').trim();
  const metaBase = normalizeRemotePosix(meta.remoteBase, '/public_html');
  const targetBase = normalizeRemotePosix(ftpConfig.remotePath || metaBase, '/public_html');

  if (!metaHost || !targetHost || metaHost.toLowerCase() !== targetHost.toLowerCase()) {
    blockers.push(`Sai host đích: phiên sao lưu thuộc "${metaHost || '(trống)'}" nhưng đang kết nối tới "${targetHost || '(trống)'}".`);
  }
  if (metaBase !== targetBase) {
    blockers.push(`Sai thư mục đích: phiên sao lưu thuộc "${metaBase}" nhưng đang chọn "${targetBase}".`);
  }

  const uploadedSet = new Set(Array.isArray(meta.uploadedFiles) ? meta.uploadedFiles.map(p => String(p).replace(/\\/g, '/')) : []);
  const hasUploadedList = uploadedSet.size > 0;
  const overwrittenList = Array.isArray(meta.overwrittenFiles) ? meta.overwrittenFiles : [];
  const newList = Array.isArray(meta.newFiles) ? meta.newFiles : [];
  const deployedHashes = meta.deployedHashes && typeof meta.deployedHashes === 'object' ? meta.deployedHashes : {};

  for (const entry of overwrittenList) {
    const rel = String(entry?.relPath || '').replace(/\\/g, '/');
    if (!rel) continue;
    if (hasUploadedList && !uploadedSet.has(rel)) continue;
    const localRel = entry.backupFile || path.join('files', rel);
    const localBackup = path.join(dir, localRel);
    if (!fs.existsSync(localBackup)) {
      blockers.push(`Thiếu tệp sao lưu cục bộ cho "${rel}".`);
      continue;
    }
    const actualHash = sha256Buffer(fs.readFileSync(localBackup));
    if (!entry.sha256 || actualHash !== entry.sha256) {
      blockers.push(`Sai checksum SHA-256 ở bản sao lưu của "${rel}".`);
      continue;
    }
    filesToRestore.push({ relPath: rel, backupFile: localRel.replace(/\\/g, '/'), size: Number(entry.size || 0), sha256: entry.sha256 });
  }

  for (const entry of newList) {
    const rel = typeof entry === 'string' ? entry.replace(/\\/g, '/') : String(entry?.relPath || '').replace(/\\/g, '/');
    if (!rel) continue;
    if (hasUploadedList && !uploadedSet.has(rel)) continue;
    newFilesToDelete.push({ relPath: rel, localSize: Number(entry?.localSize || 0) });
  }

  if (meta.dbTouched) {
    warnings.push('Phiên deploy này có đồng bộ DB. Rollback sẽ KHÔNG hoàn tác dữ liệu DB.');
  }

  if (filesToRestore.length === 0 && newFilesToDelete.length === 0 && blockers.length === 0) {
    blockers.push('Không có tệp hợp lệ nào để khôi phục hoặc xóa trong phiên deploy này.');
  }

  if (blockers.length === 0 && targetHost) {
    const client = createRemoteClient({ ...ftpConfig, protocol: ftpConfig.protocol || meta.protocol || 'ftp', port: ftpConfig.port || meta.port }, clientFactory);
    try {
      await client.connect();
      for (const item of filesToRestore) {
        const expected = deployedHashes[item.relPath];
        if (!expected) continue;
        try {
          const buf = await client.downloadBuffer(path.posix.join(metaBase, item.relPath));
          const currentHash = sha256Buffer(buf);
          if (currentHash !== expected) {
            driftedFiles.push({ relPath: item.relPath, reason: 'Tệp trên host đã thay đổi sau lần deploy này.' });
          }
        } catch {
          driftedFiles.push({ relPath: item.relPath, reason: 'Không đọc được tệp hiện tại trên host để đối chiếu.' });
        }
      }
      for (const item of newFilesToDelete) {
        const expected = deployedHashes[item.relPath];
        if (!expected) continue;
        try {
          const buf = await client.downloadBuffer(path.posix.join(metaBase, item.relPath));
          const currentHash = sha256Buffer(buf);
          if (currentHash !== expected) {
            driftedFiles.push({ relPath: item.relPath, reason: 'Tệp mới trên host đã bị chỉnh sửa sau deploy.' });
          }
        } catch {}
      }
    } catch (connErr) {
      warnings.push(`Chưa thể đối chiếu thay đổi sau deploy trên host: ${connErr.message}`);
    } finally {
      await client.close().catch(() => {});
    }
  }

  if (driftedFiles.length > 0) {
    warnings.push(`Phát hiện ${driftedFiles.length} tệp trên host đã thay đổi sau deploy.`);
  }

  return {
    ok: blockers.length === 0,
    deployId: cleanId,
    host: metaHost || targetHost,
    remoteBase: metaBase,
    environment: String(meta.environment || ftpConfig.environment || 'demo'),
    blockers,
    warnings,
    driftedFiles,
    filesToRestore,
    newFilesToDelete,
    dbRollbackSupported: false,
    dbNotice: DB_ROLLBACK_NOTICE
  };
}

async function rollbackDeploy({
  deployId,
  ftpConfig,
  backupsDir,
  baselinesDir = '',
  deleteNewFiles = false,
  confirmDeleteNewFiles = false,
  allowDrifted = false,
  clientFactory = null,
  onProgress
}) {
  const preview = await previewRollback({ deployId, ftpConfig, backupsDir, clientFactory });
  if (!preview.ok) {
    throw new Error(`Không thể khôi phục: ${preview.blockers.join(' | ')}`);
  }
  if (preview.driftedFiles.length > 0 && !allowDrifted) {
    throw new Error(`Có ${preview.driftedFiles.length} tệp trên host đã thay đổi sau deploy. Vui lòng xác nhận ghi đè để tiếp tục.`);
  }
  if (deleteNewFiles && preview.newFilesToDelete.length > 0 && !confirmDeleteNewFiles) {
    throw new Error('Cần xác nhận riêng trước khi xóa các tệp mới được tạo trong phiên deploy.');
  }

  const dir = path.join(backupsDir, preview.deployId);
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'backup-meta.json'), 'utf8')); } catch {}
  const totalSteps = preview.filesToRestore.length + (deleteNewFiles && confirmDeleteNewFiles ? preview.newFilesToDelete.length : 0);
  const client = createRemoteClient(ftpConfig, clientFactory);
  const restoredFiles = [];
  const restoredEntries = [];
  const deletedNewFiles = [];

  try {
    await client.connect();
    let done = 0;
    for (const item of preview.filesToRestore) {
      const localBackup = path.join(dir, item.backupFile);
      const remoteFile = path.posix.join(preview.remoteBase, item.relPath);
      await client.ensureDir(path.posix.dirname(remoteFile));
      await client.uploadFile(localBackup, remoteFile);
      restoredFiles.push(item.relPath);
      restoredEntries.push({ relPath: item.relPath, sha256: item.sha256, size: item.size });
      done += 1;
      onProgress?.({
        stage: 'rollback',
        done,
        total: totalSteps,
        percent: Math.round((done / Math.max(1, totalSteps)) * 100),
        message: `Đã khôi phục: ${item.relPath}`,
        file: item.relPath
      });
    }

    if (deleteNewFiles && confirmDeleteNewFiles) {
      for (const item of preview.newFilesToDelete) {
        const remoteFile = path.posix.join(preview.remoteBase, item.relPath);
        try {
          await client.deleteFile(remoteFile);
          deletedNewFiles.push(item.relPath);
        } catch (delErr) {
          if (!delErr?.notFound && !/550\b/.test(String(delErr?.message || ''))) {
            throw delErr;
          }
        }
        done += 1;
        onProgress?.({
          stage: 'rollback_delete',
          done,
          total: totalSteps,
          percent: Math.round((done / Math.max(1, totalSteps)) * 100),
          message: `Đã xóa tệp mới: ${item.relPath}`,
          file: item.relPath
        });
      }
    }

    let baselineSynced = false;
    if (baselinesDir && meta?.projectDir) {
      syncBaselineAfterRollback(
        baselinesDir,
        {
          projectDir: meta.projectDir,
          host: meta.host || ftpConfig.host || '',
          port: Number(meta.port) || resolveTargetPort(ftpConfig),
          remoteBase: preview.remoteBase,
          environment: meta.environment || ftpConfig.environment || 'demo'
        },
        { restoredEntries, deletedPaths: deletedNewFiles, deployId: preview.deployId }
      );
      baselineSynced = true;
    }

    return {
      ok: true,
      deployId: preview.deployId,
      restoredCount: restoredFiles.length,
      restoredFiles,
      deletedNewCount: deletedNewFiles.length,
      deletedNewFiles,
      skippedNewCount: deleteNewFiles && confirmDeleteNewFiles ? 0 : preview.newFilesToDelete.length,
      driftedWarnings: preview.driftedFiles,
      baselineSynced,
      dbRollbackSupported: false,
      dbNotice: DB_ROLLBACK_NOTICE
    };
  } finally {
    await client.close().catch(() => {});
  }
}

function dirSizeBytes(targetDir) {
  let total = 0;
  if (!fs.existsSync(targetDir)) return 0;
  for (const name of fs.readdirSync(targetDir)) {
    const full = path.join(targetDir, name);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (stat.isDirectory()) total += dirSizeBytes(full);
    else if (stat.isFile()) total += stat.size;
  }
  return total;
}

function clearDeployBackups(backupsDir, historyFile = '') {
  if (!backupsDir || !fs.existsSync(backupsDir)) {
    return { removedCount: 0, freedBytes: 0 };
  }
  let removedCount = 0;
  let freedBytes = 0;
  for (const entry of fs.readdirSync(backupsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(backupsDir, entry.name);
    freedBytes += dirSizeBytes(full);
    fs.rmSync(full, { recursive: true, force: true });
    removedCount += 1;
  }
  if (historyFile && fs.existsSync(historyFile)) {
    try {
      const list = loadDeployHistory(historyFile);
      const updated = list.map(item => (item.backupReady ? { ...item, backupReady: false, backupDir: '' } : item));
      fs.writeFileSync(historyFile, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    } catch {}
  }
  return { removedCount, freedBytes };
}

module.exports = {
  createRemoteClient,
  loadProfiles,
  upsertProfile,
  removeProfile,
  parseEnvValues,
  readProjectDeployMeta,
  transformEnvContent,
  parseExcludePatterns,
  parseGitStatusPorcelain,
  collectGitChangedFiles,
  collectUploadFiles,
  manifestFilePath,
  loadManifest,
  saveManifest,
  filterIncrementalFiles,
  filterByQuickMode,
  runPreDeployChecks,
  compareLocalRemote,
  inspectRemoteFiles,
  inspectRemoteChanges,
  inspectDeployConflictsLive,
  getConflictFileDiff,
  backupRemoteFilesBeforeOverwrite,
  clearDeployBackups,
  loadDeployHistory,
  appendDeployHistory,
  saveDeploySession,
  loadDeploySession,
  listDeploySessions,
  verifyDeployedUrl,
  previewRollback,
  rollbackDeploy,
  previewDeploy,
  testFtpConnection,
  listRemoteDirectory,
  scanRemoteDomains,
  createRemoteFolder,
  createRemoteFile,
  deleteRemoteEntry,
  sanitizeSqlForRemoteImport,
  sanitizeSqlFileStream,
  buildRemoteImporterPhp,
  buildRemoteCheckDbPhp,
  buildRemoteClearCachePhp,
  buildRemoteUnzipPhp,
  checkRemoteDatabase,
  resolveImportMethod,
  deployProject,
  syncDatabaseToHost
};
