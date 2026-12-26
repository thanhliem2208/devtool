const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getDirectorySizeSafe } = require('./telemetry');
const { parseEnvMap, readProjectEnv, writeProjectEnv } = require('./projects');
const { renderEnv } = require('./scaffold');
const { escapeSqlString } = require('./database');

const DB_CHECK_CODES = [
  'slug-act',
  'slug-ns',
  'slug-dup',
  'seo-act',
  'seo-empty',
  'photo-com',
  'image-missing',
  'image-bare',
  'image-svg',
  'type-sync'
];

const ALLOWED_FIX_COLUMNS = {
  table_slug: ['act', 'model', 'controller'],
  table_seo: ['act'],
  table_photo: ['com']
};

const MAX_REPORTS_INDEX = 300;
const SCAN_ID_RE = /^scan_[a-zA-Z0-9_-]+$/;

function redactNasaniText(text) {
  let out = String(text ?? '');
  out = out.replace(/((?:ftp|ftps|sftp|http|https|mysql|mariadb):\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3');
  out = out.replace(/\b(PASS\s+)([^\r\n]+)/gi, '$1[REDACTED]');
  out = out.replace(/((?:DB_PASSWORD|DB_PASS|DB_USERNAME|DB_USER|API_KEY|SECRET|TOKEN|PASS|PASSWORD|FTP_PASS|FTP_PASSWORD|REMOTE_DB_PASS|MYSQL_PWD|VIP_KEY)\s*[:=]\s*)(["']?)([^\s"'\n\r,;]+)\2/gi, '$1$2[REDACTED]$2');
  out = out.replace(/("(?:password|pass|remoteDbPass|dbPass|dbPassword|dbUser|dbUsername|ftpPass|ftpPassword|apiKey|token|secret|vipKey)"\s*:\s*")([^"]*)(")/gi, '$1[REDACTED]$3');
  out = out.replace(/(Authorization\s*:\s*Bearer\s+)[^\s\n\r]+/gi, '$1[REDACTED]');
  out = out.replace(/(--password(?:=|\s+))(?:"[^"]*"|'[^']*'|[^\s]+)/gi, '$1[REDACTED]');
  out = out.replace(/(-p)([^\s-][^\s]*)/g, (m, flag, val) => {
    if (val.startsWith('ort') || val.startsWith('rotocol')) return m;
    return `${flag}[REDACTED]`;
  });
  out = out.replace(/(Access denied for user\s+)'([^']+)'@'([^']+)'/gi, "$1'[REDACTED]'@'$3'");
  out = out.replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  out = out.replace(/sk-[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  return out;
}

function sanitizeValue(value, key = '') {
  const lower = String(key || '').toLowerCase();
  if (lower === 'env' || lower === 'password' || lower === 'db_password' || lower === 'secret' || lower === 'token' || lower === 'apikey' || lower === 'vipkey') {
    return undefined;
  }
  if (typeof value === 'string') return redactNasaniText(value);
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item));
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      const sanitized = sanitizeValue(v, k);
      if (sanitized !== undefined) clean[k] = sanitized;
    }
    return clean;
  }
  return value;
}

function sanitizeReport(report) {
  if (!report || typeof report !== 'object') return null;
  return sanitizeValue(report);
}

function decodeDbCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str === '\\N') return '';
  return str.replace(/\\\\/g, '\\');
}

function computeFixedNamespace(rawVal) {
  const val = decodeDbCell(rawVal).trim();
  if (!val || val.startsWith('\\NASANICORE\\')) return val;
  if (val.startsWith('NASANICORE\\')) return `\\${val}`;
  const m = val.match(/^NASANICORE(Models|Controllers)(.+)$/);
  if (m) {
    const kind = m[1];
    const rest = m[2];
    if (kind === 'Models') {
      return `\\NASANICORE\\Models\\${rest}`;
    }
    if (/^Web[A-Z]/.test(rest)) {
      return `\\NASANICORE\\Controllers\\Web\\${rest.slice(3)}`;
    }
    if (/^Admin[A-Z]/.test(rest)) {
      return `\\NASANICORE\\Controllers\\Admin\\${rest.slice(5)}`;
    }
    return `\\NASANICORE\\Controllers\\${rest}`;
  }
  if (val.startsWith('NASANICORE')) return `\\${val}`;
  return val;
}

function inspectProject(directory) {
  if (!directory || !fs.existsSync(directory)) {
    throw new Error('Không tìm thấy thư mục dự án.');
  }
  const envData = readProjectEnv(directory);
  const env = envData.parsed;
  const appConfigPath = path.join(directory, 'config', 'app.php');
  let activeLangs = [];
  let hasNasaniCore = false;
  let coreMarker = '';
  if (fs.existsSync(appConfigPath)) {
    try {
      const txt = fs.readFileSync(appConfigPath, 'utf8');
      hasNasaniCore = /NASANICORE|nasani/i.test(txt);
      const langsMatch = txt.match(/'langs'\s*=>\s*\[([\s\S]*?)\]/);
      if (langsMatch) {
        const cleanBody = langsMatch[1].replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of cleanBody.matchAll(/'([a-z]{2,5})'\s*=>/g)) {
          activeLangs.push(m[1]);
        }
      }
      const verMatch = txt.match(/'version'\s*=>\s*['"]([^'"]+)['"]/);
      if (verMatch) coreMarker = verMatch[1];
    } catch {}
  }
  const configDir = path.join(directory, 'config');
  const typeConfigs = fs.existsSync(configDir)
    ? fs.readdirSync(configDir).filter(f => /^type-.*\.php$/i.test(f)).sort()
    : [];
  const thumbsDir = path.join(directory, 'thumbs');
  const cachesDir = path.join(directory, 'caches');
  const uploadDir = path.join(directory, 'upload');
  const hasUpload = fs.existsSync(uploadDir);
  const hasThumbs = fs.existsSync(thumbsDir);
  const thumbSubfolders = hasThumbs
    ? fs.readdirSync(thumbsDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
    : [];
  return {
    directory,
    isNasani: hasNasaniCore || typeConfigs.length > 0,
    coreVersion: coreMarker || (hasNasaniCore ? 'NASANICORE' : ''),
    activeLangs,
    typeConfigs,
    hasEnv: envData.exists,
    env,
    hasUpload,
    hasThumbs,
    thumbSubfolders,
    sizes: {
      thumbsBytes: hasThumbs ? getDirectorySizeSafe(thumbsDir, 10000) : 0,
      cachesBytes: fs.existsSync(cachesDir) ? getDirectorySizeSafe(cachesDir, 10000) : 0,
      uploadBytes: hasUpload ? getDirectorySizeSafe(uploadDir, 15000) : 0
    }
  };
}

function checkNasaniCompatibility(site) {
  const input = typeof site === 'string' ? { directory: site, name: path.basename(site) } : (site || {});
  const name = String(input.name || (input.directory ? path.basename(input.directory) : '')).trim();
  const directory = String(input.directory || '').trim();
  const type = String(input.type || '').trim();
  if (!directory || !fs.existsSync(directory)) {
    return {
      name,
      directory,
      database: '',
      type,
      compatible: false,
      reason: 'Không tìm thấy thư mục dự án.'
    };
  }
  let info;
  try {
    info = inspectProject(directory);
  } catch (err) {
    return {
      name,
      directory,
      database: String(input.dbName || '').trim(),
      type,
      compatible: false,
      reason: redactNasaniText(err?.message || 'Không đọc được cấu trúc thư mục dự án.')
    };
  }
  if (!info.isNasani) {
    return {
      name,
      directory,
      database: String(input.dbName || info.env?.DB_DATABASE || '').trim(),
      type: type || 'other',
      compatible: false,
      reason: 'Không phải dự án NASANICORE (thiếu config/type-*.php và cấu hình NASANICORE).'
    };
  }
  return {
    name,
    directory,
    database: String(input.dbName || info.env?.DB_DATABASE || '').trim(),
    type: type || 'nasani',
    compatible: true,
    reason: ''
  };
}

function clearThumbs(directory, subfolder = '') {
  if (!directory || !fs.existsSync(directory)) throw new Error('Không tìm thấy thư mục dự án.');
  const base = path.join(directory, 'thumbs');
  if (!fs.existsSync(base)) return { removedFiles: 0, target: 'thumbs' };
  const cleanSub = String(subfolder || '').trim();
  let target = base;
  if (cleanSub) {
    target = path.resolve(base, cleanSub);
    const rel = path.relative(base, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Thư mục con thumbs không hợp lệ.');
    }
  }
  if (!fs.existsSync(target)) return { removedFiles: 0, target: cleanSub || 'thumbs' };
  let removedFiles = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.name === '.htaccess' || entry.name === '.gitkeep' || entry.name === 'index.html') continue;
    fs.rmSync(path.join(target, entry.name), { recursive: true, force: true });
    removedFiles += 1;
  }
  return { removedFiles, target: cleanSub || 'thumbs' };
}

function switchDomain(directory, { mode = 'vhost', url = '', sitePath = '/' } = {}) {
  const envData = readProjectEnv(directory);
  let targetUrl = String(url || '').trim();
  let targetPath = String(sitePath || '/').trim() || '/';
  if (!targetPath.startsWith('/')) targetPath = `/${targetPath}`;
  if (!targetPath.endsWith('/')) targetPath = `${targetPath}/`;
  if (mode === 'localhost' && !targetUrl) {
    targetUrl = 'http://localhost${SITE_PATH}';
  }
  if (!targetUrl) throw new Error('Vui lòng nhập URL đích.');
  const cleanAppUrl = targetUrl.includes('${SITE_PATH}') ? targetUrl : `${targetUrl.replace(/\/+$/, '')}\${SITE_PATH}`;
  const updated = renderEnv(envData.content, {
    sitePath: targetPath,
    appUrl: cleanAppUrl
  });
  return writeProjectEnv(directory, updated);
}

function listTypeConfigs(directory) {
  const configDir = path.join(directory, 'config');
  if (!fs.existsSync(configDir)) return [];
  return fs.readdirSync(configDir, { withFileTypes: true })
    .filter(e => e.isFile() && /^type-.*\.php$/i.test(e.name))
    .map(e => {
      const full = path.join(configDir, e.name);
      const stat = fs.statSync(full);
      return { name: e.name, path: full, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function resolveTypeConfigPath(directory, name) {
  const clean = String(name || '').trim();
  if (!/^type-[a-z0-9_-]+\.php$/i.test(clean)) throw new Error('Tên file cấu hình type-*.php không hợp lệ.');
  return path.join(directory, 'config', clean);
}

function readTypeConfig(directory, name) {
  const full = resolveTypeConfigPath(directory, name);
  if (!fs.existsSync(full)) throw new Error(`Không tìm thấy file ${name}.`);
  return { name, path: full, content: fs.readFileSync(full, 'utf8'), hasBackup: fs.existsSync(`${full}.bak`) };
}

function writeTypeConfig(directory, name, content) {
  const full = resolveTypeConfigPath(directory, name);
  if (typeof content !== 'string') throw new Error('Nội dung không hợp lệ.');
  if (fs.existsSync(full)) fs.copyFileSync(full, `${full}.bak`);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return { name, path: full, savedAt: new Date().toISOString() };
}

function parseTypeKeysFromPhp(phpContent) {
  const keys = [];
  const cleaned = String(phpContent || '').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/^\s*'([a-z0-9_-]+)'\s*=>\s*\[/gm)) {
    if (!keys.includes(m[1])) keys.push(m[1]);
  }
  return keys;
}

function parseTypePhotoKinds(directory) {
  const map = {};
  const candidates = [
    path.join(directory, 'config', 'type-photo.php'),
    path.join(directory, 'config', 'type-photos.php')
  ];
  const file = candidates.find(f => fs.existsSync(f));
  if (!file) return map;
  const raw = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const blockRe = /'([a-z0-9_-]+)'\s*=>\s*\[([\s\S]*?)\n\s*\],?/g;
  for (const m of raw.matchAll(blockRe)) {
    const typeName = m[1];
    const body = m[2];
    const kindMatch = body.match(/'kind'\s*=>\s*'([a-z]+)'/);
    if (kindMatch) {
      map[typeName] = kindMatch[1];
    } else if (/'images_photo'\s*=>\s*true/.test(body) || /'title_main'\s*=>/.test(body)) {
      map[typeName] = 'static';
    }
  }
  return map;
}

function walkUploadFiles(uploadDir, baseDir = uploadDir, out = []) {
  if (!fs.existsSync(uploadDir)) return out;
  for (const entry of fs.readdirSync(uploadDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'index.html') continue;
    const full = path.join(uploadDir, entry.name);
    let lstat;
    try { lstat = fs.lstatSync(full); } catch { continue; }
    if (lstat.isSymbolicLink()) continue;
    if (lstat.isDirectory()) {
      walkUploadFiles(full, baseDir, out);
    } else if (lstat.isFile()) {
      const rel = path.relative(baseDir, full).replaceAll('\\', '/');
      out.push({ path: rel, sizeBytes: lstat.size });
    }
  }
  return out;
}

async function queryRowsChecked(dbApi, dbName, sql, limit = 50000) {
  try {
    const res = await dbApi.executeQuery(dbName, sql, { allowWrite: false, limit });
    const cols = Array.isArray(res?.columns) ? res.columns : [];
    const rawRows = Array.isArray(res?.rows) ? res.rows : [];
    const reportedCount = typeof res?.rowCount === 'number' ? res.rowCount : rawRows.length;
    const truncated = Boolean(res?.truncated) || reportedCount > rawRows.length || rawRows.length > limit;
    const sliced = rawRows.length > limit ? rawRows.slice(0, limit) : rawRows;
    const rows = sliced.map(row => {
      const obj = {};
      cols.forEach((col, i) => {
        obj[col] = decodeDbCell(Array.isArray(row) ? row[i] : row?.[col]);
      });
      return obj;
    });
    return {
      ok: true,
      rows,
      truncated,
      rowCount: reportedCount,
      error: ''
    };
  } catch (err) {
    return {
      ok: false,
      rows: [],
      truncated: false,
      rowCount: 0,
      error: redactNasaniText(err?.message || String(err))
    };
  }
}

async function validateProject({ directory, dbApi = null, dbName = '', phpHealth = null, projectName = '', queryLimit = 50000 }) {
  const checks = [];
  const findings = [];
  let unusedUploads = [];
  const envData = readProjectEnv(directory);
  const env = envData.parsed || parseEnvMap(envData.content);
  const targetDb = String(dbName || env.DB_DATABASE || '').trim();
  const project = String(projectName || path.basename(directory || '')).trim();
  const lockMessage = 'Đã khóa dọn ảnh thừa vì dữ liệu DB chưa được kiểm tra đầy đủ.';

  const dbCoverage = {
    status: 'complete',
    complete: true,
    reasons: [],
    uncheckedCodes: [],
    failedQueries: [],
    truncatedQueries: [],
    cleanupUploadsLocked: false,
    cleanupUploadsLockReason: ''
  };

  const addUnique = (arr, val) => {
    if (val && !arr.includes(val)) arr.push(val);
  };

  const markDbIncomplete = (code, reason, kind = 'failed', table = '') => {
    dbCoverage.complete = false;
    if (dbCoverage.status !== 'unavailable') dbCoverage.status = 'partial';
    addUnique(dbCoverage.uncheckedCodes, code);
    addUnique(dbCoverage.reasons, redactNasaniText(reason));
    if (kind === 'truncated') {
      dbCoverage.truncatedQueries.push({ code, table, reason: redactNasaniText(reason) });
    } else if (kind === 'failed') {
      dbCoverage.failedQueries.push({ code, table, reason: redactNasaniText(reason) });
    }
    dbCoverage.cleanupUploadsLocked = true;
    dbCoverage.cleanupUploadsLockReason = lockMessage;
  };

  const markDbUnavailable = reason => {
    dbCoverage.status = 'unavailable';
    dbCoverage.complete = false;
    for (const code of DB_CHECK_CODES) addUnique(dbCoverage.uncheckedCodes, code);
    addUnique(dbCoverage.reasons, redactNasaniText(reason));
    dbCoverage.cleanupUploadsLocked = true;
    dbCoverage.cleanupUploadsLockReason = lockMessage;
  };

  const pushFinding = entry => {
    findings.push({
      key: entry.key,
      code: entry.code,
      category: entry.category,
      severity: entry.severity,
      title: entry.title,
      message: redactNasaniText(entry.message),
      database: entry.database || '',
      table: entry.table || '',
      recordId: entry.recordId !== undefined && entry.recordId !== null && entry.recordId !== '' ? String(entry.recordId) : '',
      path: entry.path || '',
      fixable: Boolean(entry.fixable),
      fixId: entry.fixId || '',
      fixSpec: entry.fixSpec || null
    });
  };

  const requiredEnvKeys = ['APP_URL', 'SITE_PATH', 'DB_DATABASE', 'DB_HOST'];
  const missingEnvKeys = requiredEnvKeys.filter(k => !String(env[k] || '').trim());
  checks.push({
    id: 'env',
    category: 'Môi trường',
    severity: !envData.exists ? 'error' : (missingEnvKeys.length ? 'warn' : 'ok'),
    title: 'Kiểm tra tệp .env',
    detail: !envData.exists
      ? 'Chưa có tệp .env trong dự án.'
      : (missingEnvKeys.length ? `Thiếu khóa: ${missingEnvKeys.join(', ')}` : 'Đủ các biến môi trường bắt buộc.'),
    fixable: false,
    items: missingEnvKeys
  });
  if (!envData.exists) {
    pushFinding({
      key: 'env|path:.env',
      code: 'env',
      category: 'Môi trường',
      severity: 'error',
      title: 'Kiểm tra tệp .env',
      message: 'Chưa có tệp .env trong dự án.',
      path: '.env'
    });
  } else {
    for (const k of missingEnvKeys) {
      pushFinding({
        key: `env|key:${k}`,
        code: 'env',
        category: 'Môi trường',
        severity: 'warn',
        title: 'Thiếu biến môi trường .env',
        message: `Thiếu khóa ${k} trong tệp .env.`,
        path: '.env'
      });
    }
  }

  const uploadDir = path.join(directory, 'upload');
  const hasUpload = fs.existsSync(uploadDir);
  checks.push({
    id: 'upload-dir',
    category: 'Cấu trúc',
    severity: hasUpload ? 'ok' : 'warn',
    title: 'Thư mục upload/',
    detail: hasUpload ? 'Thư mục upload/ sẵn sàng.' : 'Chưa tìm thấy thư mục upload/.',
    fixable: false,
    items: []
  });
  if (!hasUpload) {
    pushFinding({
      key: 'upload-dir|path:upload',
      code: 'upload-dir',
      category: 'Cấu trúc',
      severity: 'warn',
      title: 'Thư mục upload/',
      message: 'Chưa tìm thấy thư mục upload/.',
      path: 'upload'
    });
  }

  if (phpHealth) {
    checks.push({
      id: 'php-health',
      category: 'PHP',
      severity: phpHealth.ok ? 'ok' : 'error',
      title: 'Kiểm tra PHP runtime',
      detail: phpHealth.detail || (phpHealth.ok ? 'PHP hợp lệ.' : 'PHP có cảnh báo.'),
      fixable: false,
      items: []
    });
    if (!phpHealth.ok) {
      pushFinding({
        key: 'php-health|runtime',
        code: 'php-health',
        category: 'PHP',
        severity: 'error',
        title: 'Kiểm tra PHP runtime',
        message: phpHealth.detail || 'PHP có cảnh báo.'
      });
    }
  }

  let dbConnected = false;
  let tables = [];
  if (!dbApi || !targetDb) {
    const reason = !targetDb ? 'Chưa xác định DB_DATABASE.' : 'Máy chủ DB chưa chạy để quét chi tiết.';
    markDbUnavailable(reason);
    checks.push({
      id: 'db-conn',
      category: 'Database',
      severity: 'warn',
      title: 'Kết nối Database',
      detail: reason,
      fixable: false,
      items: []
    });
    pushFinding({
      key: `db-conn|${targetDb || 'none'}`,
      code: 'db-conn',
      category: 'Database',
      severity: 'warn',
      title: 'Kết nối Database',
      message: reason,
      database: targetDb
    });
  } else {
    try {
      tables = await dbApi.tables(targetDb);
      dbConnected = true;
      checks.push({
        id: 'db-conn',
        category: 'Database',
        severity: 'ok',
        title: 'Kết nối Database',
        detail: `Kết nối thành công ${targetDb} (${tables.length} bảng).`,
        fixable: false,
        items: []
      });
    } catch (err) {
      const reason = `Không truy cập được ${targetDb}: ${redactNasaniText(err?.message || String(err))}`;
      markDbUnavailable(reason);
      checks.push({
        id: 'db-conn',
        category: 'Database',
        severity: 'error',
        title: 'Kết nối Database',
        detail: reason,
        fixable: false,
        items: []
      });
      pushFinding({
        key: `db-conn|${targetDb}`,
        code: 'db-conn',
        category: 'Database',
        severity: 'error',
        title: 'Kết nối Database',
        message: reason,
        database: targetDb
      });
    }
  }

  if (dbConnected) {
    const tableSet = new Set(tables.map(t => String(t || '').toLowerCase()));
    const referencedPhotos = new Set();

    if (tableSet.has('table_slug')) {
      const badActQ = await queryRowsChecked(
        dbApi,
        targetDb,
        "SELECT id, COALESCE(namevi, '') AS namevi, COALESCE(slugvi, '') AS slugvi, COALESCE(act, '') AS act FROM table_slug WHERE act <> 'save'",
        queryLimit
      );
      if (!badActQ.ok) {
        markDbIncomplete('slug-act', `Truy vấn table_slug.act lỗi: ${badActQ.error}`, 'failed', 'table_slug');
        checks.push({
          id: 'slug-act',
          category: 'NASANICORE',
          severity: 'warn',
          title: "table_slug.act = 'save'",
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${badActQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (badActQ.truncated) {
          markDbIncomplete('slug-act', `Truy vấn table_slug.act trả về thiếu dòng (${badActQ.rows.length}/${badActQ.rowCount}).`, 'truncated', 'table_slug');
        }
        const badAct = badActQ.rows;
        checks.push({
          id: 'slug-act',
          category: 'NASANICORE',
          severity: badAct.length ? 'error' : (badActQ.truncated ? 'warn' : 'ok'),
          title: "table_slug.act = 'save'",
          detail: badAct.length
            ? `Phát hiện ${badAct.length} dòng có act khác 'save'${badActQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (badActQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : "Tất cả dòng table_slug đều có act = 'save'."),
          fixable: badAct.length > 0,
          fixId: 'fix_slug_act',
          items: badAct.map(r => `#${r.id} ${r.slugvi || r.namevi} (act='${r.act}')`)
        });
        for (const r of badAct) {
          const validId = /^\d+$/.test(String(r.id));
          pushFinding({
            key: `slug-act|table_slug:${r.id}`,
            code: 'slug-act',
            category: 'NASANICORE',
            severity: 'error',
            title: "table_slug.act = 'save'",
            message: `#${r.id} ${r.slugvi || r.namevi} (act='${r.act}')`,
            database: targetDb,
            table: 'table_slug',
            recordId: r.id,
            fixable: validId,
            fixId: validId ? 'fix_slug_act' : '',
            fixSpec: validId ? {
              database: targetDb,
              table: 'table_slug',
              recordId: Number(r.id),
              changes: [{ column: 'act', before: r.act, after: 'save' }]
            } : null
          });
        }
      }

      const badNsQ = await queryRowsChecked(
        dbApi,
        targetDb,
        "SELECT id, COALESCE(model, '') AS model, COALESCE(controller, '') AS controller FROM table_slug WHERE (model LIKE 'NASANICORE%' AND model NOT LIKE '\\\\NASANICORE\\\\%') OR (controller LIKE 'NASANICORE%' AND controller NOT LIKE '\\\\NASANICORE\\\\%')",
        queryLimit
      );
      if (!badNsQ.ok) {
        markDbIncomplete('slug-ns', `Truy vấn table_slug namespace lỗi: ${badNsQ.error}`, 'failed', 'table_slug');
        checks.push({
          id: 'slug-ns',
          category: 'NASANICORE',
          severity: 'warn',
          title: 'Dấu \\ trong namespace model/controller',
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${badNsQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (badNsQ.truncated) {
          markDbIncomplete('slug-ns', `Truy vấn table_slug namespace trả về thiếu dòng (${badNsQ.rows.length}/${badNsQ.rowCount}).`, 'truncated', 'table_slug');
        }
        const badNs = badNsQ.rows;
        checks.push({
          id: 'slug-ns',
          category: 'NASANICORE',
          severity: badNs.length ? 'error' : (badNsQ.truncated ? 'warn' : 'ok'),
          title: 'Dấu \\ trong namespace model/controller',
          detail: badNs.length
            ? `Phát hiện ${badNs.length} dòng bị mất dấu gạch chéo ngược \\ trong namespace${badNsQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (badNsQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : 'Namespace model/controller chuẩn xác.'),
          fixable: badNs.length > 0,
          fixId: 'fix_slug_ns',
          items: badNs.map(r => `#${r.id}: ${r.model} | ${r.controller}`)
        });
        for (const r of badNs) {
          const changes = [];
          const fixedModel = computeFixedNamespace(r.model);
          const fixedCtrl = computeFixedNamespace(r.controller);
          if (r.model && fixedModel !== r.model) changes.push({ column: 'model', before: r.model, after: fixedModel });
          if (r.controller && fixedCtrl !== r.controller) changes.push({ column: 'controller', before: r.controller, after: fixedCtrl });
          const validId = /^\d+$/.test(String(r.id)) && changes.length > 0;
          pushFinding({
            key: `slug-ns|table_slug:${r.id}`,
            code: 'slug-ns',
            category: 'NASANICORE',
            severity: 'error',
            title: 'Dấu \\ trong namespace model/controller',
            message: `#${r.id}: ${r.model} | ${r.controller}`,
            database: targetDb,
            table: 'table_slug',
            recordId: r.id,
            fixable: validId,
            fixId: validId ? 'fix_slug_ns' : '',
            fixSpec: validId ? {
              database: targetDb,
              table: 'table_slug',
              recordId: Number(r.id),
              changes
            } : null
          });
        }
      }

      const dupSlugsQ = await queryRowsChecked(
        dbApi,
        targetDb,
        "SELECT slugvi, COUNT(*) AS cnt FROM table_slug WHERE slugvi <> '' GROUP BY slugvi HAVING COUNT(*) > 1",
        queryLimit
      );
      if (!dupSlugsQ.ok) {
        markDbIncomplete('slug-dup', `Truy vấn slug trùng lặp lỗi: ${dupSlugsQ.error}`, 'failed', 'table_slug');
        checks.push({
          id: 'slug-dup',
          category: 'SEO / Slug',
          severity: 'warn',
          title: 'Slug trùng lặp',
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${dupSlugsQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (dupSlugsQ.truncated) {
          markDbIncomplete('slug-dup', `Truy vấn slug trùng lặp trả về thiếu dòng (${dupSlugsQ.rows.length}/${dupSlugsQ.rowCount}).`, 'truncated', 'table_slug');
        }
        const dupSlugs = dupSlugsQ.rows;
        checks.push({
          id: 'slug-dup',
          category: 'SEO / Slug',
          severity: dupSlugs.length ? 'warn' : (dupSlugsQ.truncated ? 'warn' : 'ok'),
          title: 'Slug trùng lặp',
          detail: dupSlugs.length
            ? `Có ${dupSlugs.length} slug bị trùng trong table_slug${dupSlugsQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (dupSlugsQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : 'Không có slug trùng lặp.'),
          fixable: false,
          items: dupSlugs.map(r => `${r.slugvi} (${r.cnt} lần)`)
        });
        for (const r of dupSlugs) {
          pushFinding({
            key: `slug-dup|slug:${r.slugvi}`,
            code: 'slug-dup',
            category: 'SEO / Slug',
            severity: 'warn',
            title: 'Slug trùng lặp',
            message: `${r.slugvi} (${r.cnt} lần)`,
            database: targetDb,
            table: 'table_slug'
          });
        }
      }
    }

    if (tableSet.has('table_seo')) {
      const badSeoActQ = await queryRowsChecked(
        dbApi,
        targetDb,
        "SELECT id, COALESCE(com, '') AS com, COALESCE(type, '') AS type, COALESCE(act, '') AS act FROM table_seo WHERE act <> 'save'",
        queryLimit
      );
      if (!badSeoActQ.ok) {
        markDbIncomplete('seo-act', `Truy vấn table_seo.act lỗi: ${badSeoActQ.error}`, 'failed', 'table_seo');
        checks.push({
          id: 'seo-act',
          category: 'NASANICORE',
          severity: 'warn',
          title: "table_seo.act = 'save'",
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${badSeoActQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (badSeoActQ.truncated) {
          markDbIncomplete('seo-act', `Truy vấn table_seo.act trả về thiếu dòng (${badSeoActQ.rows.length}/${badSeoActQ.rowCount}).`, 'truncated', 'table_seo');
        }
        const badSeoAct = badSeoActQ.rows;
        checks.push({
          id: 'seo-act',
          category: 'NASANICORE',
          severity: badSeoAct.length ? 'error' : (badSeoActQ.truncated ? 'warn' : 'ok'),
          title: "table_seo.act = 'save'",
          detail: badSeoAct.length
            ? `Phát hiện ${badSeoAct.length} dòng table_seo có act khác 'save'${badSeoActQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (badSeoActQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : "Tất cả dòng table_seo đều có act = 'save'."),
          fixable: badSeoAct.length > 0,
          fixId: 'fix_seo_act',
          items: badSeoAct.map(r => `#${r.id} ${r.com}/${r.type} (act='${r.act}')`)
        });
        for (const r of badSeoAct) {
          const validId = /^\d+$/.test(String(r.id));
          pushFinding({
            key: `seo-act|table_seo:${r.id}`,
            code: 'seo-act',
            category: 'NASANICORE',
            severity: 'error',
            title: "table_seo.act = 'save'",
            message: `#${r.id} ${r.com}/${r.type} (act='${r.act}')`,
            database: targetDb,
            table: 'table_seo',
            recordId: r.id,
            fixable: validId,
            fixId: validId ? 'fix_seo_act' : '',
            fixSpec: validId ? {
              database: targetDb,
              table: 'table_seo',
              recordId: Number(r.id),
              changes: [{ column: 'act', before: r.act, after: 'save' }]
            } : null
          });
        }
      }

      const emptySeoQ = await queryRowsChecked(
        dbApi,
        targetDb,
        "SELECT id, COALESCE(com, '') AS com, COALESCE(type, '') AS type FROM table_seo WHERE COALESCE(TRIM(titlevi), '') = ''",
        queryLimit
      );
      if (!emptySeoQ.ok) {
        markDbIncomplete('seo-empty', `Truy vấn table_seo thiếu titlevi lỗi: ${emptySeoQ.error}`, 'failed', 'table_seo');
        checks.push({
          id: 'seo-empty',
          category: 'SEO / Slug',
          severity: 'warn',
          title: 'Dữ liệu SEO thiếu titlevi',
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${emptySeoQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (emptySeoQ.truncated) {
          markDbIncomplete('seo-empty', `Truy vấn table_seo thiếu titlevi trả về thiếu dòng (${emptySeoQ.rows.length}/${emptySeoQ.rowCount}).`, 'truncated', 'table_seo');
        }
        const emptySeo = emptySeoQ.rows;
        checks.push({
          id: 'seo-empty',
          category: 'SEO / Slug',
          severity: emptySeo.length ? 'warn' : (emptySeoQ.truncated ? 'warn' : 'ok'),
          title: 'Dữ liệu SEO thiếu titlevi',
          detail: emptySeo.length
            ? `${emptySeo.length} bản ghi table_seo chưa có titlevi${emptySeoQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (emptySeoQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : 'Đủ tiêu đề SEO cơ bản.'),
          fixable: false,
          items: emptySeo.map(r => `#${r.id} ${r.com}/${r.type}`)
        });
        for (const r of emptySeo) {
          pushFinding({
            key: `seo-empty|table_seo:${r.id}`,
            code: 'seo-empty',
            category: 'SEO / Slug',
            severity: 'warn',
            title: 'Dữ liệu SEO thiếu titlevi',
            message: `#${r.id} ${r.com}/${r.type}`,
            database: targetDb,
            table: 'table_seo',
            recordId: r.id
          });
        }
      }
    }

    const photoKinds = parseTypePhotoKinds(directory);
    if (tableSet.has('table_photo') && Object.keys(photoKinds).length) {
      const photoComQ = await queryRowsChecked(dbApi, targetDb, 'SELECT id, type, com FROM table_photo', queryLimit);
      if (!photoComQ.ok) {
        markDbIncomplete('photo-com', `Truy vấn table_photo.com lỗi: ${photoComQ.error}`, 'failed', 'table_photo');
        checks.push({
          id: 'photo-com',
          category: 'NASANICORE',
          severity: 'warn',
          title: 'Khớp photo-album / photo-static theo kind',
          detail: `Chưa kiểm tra được do lỗi truy vấn: ${photoComQ.error}`,
          fixable: false,
          items: []
        });
      } else {
        if (photoComQ.truncated) {
          markDbIncomplete('photo-com', `Truy vấn table_photo.com trả về thiếu dòng (${photoComQ.rows.length}/${photoComQ.rowCount}).`, 'truncated', 'table_photo');
        }
        const mismatches = [];
        for (const r of photoComQ.rows) {
          const kind = photoKinds[r.type];
          if (!kind) continue;
          const expectedCom = kind === 'album' ? 'photo-album' : 'photo-static';
          if (r.com !== expectedCom) {
            mismatches.push({ id: r.id, type: r.type, com: r.com, expectedCom });
          }
        }
        checks.push({
          id: 'photo-com',
          category: 'NASANICORE',
          severity: mismatches.length ? 'error' : (photoComQ.truncated ? 'warn' : 'ok'),
          title: 'Khớp photo-album / photo-static theo kind',
          detail: mismatches.length
            ? `Phát hiện ${mismatches.length} dòng table_photo sai cột com${photoComQ.truncated ? ' (kết quả bị cắt bớt)' : ''}.`
            : (photoComQ.truncated ? 'Kết quả bị cắt bớt nên chưa thể kết luận đầy đủ.' : 'Cột com trong table_photo khớp cấu hình.'),
          fixable: mismatches.length > 0,
          fixId: 'fix_photo_com',
          items: mismatches.map(m => `#${m.id} (${m.type}): '${m.com}' → '${m.expectedCom}'`),
          meta: mismatches
        });
        for (const m of mismatches) {
          const validId = /^\d+$/.test(String(m.id));
          pushFinding({
            key: `photo-com|table_photo:${m.id}`,
            code: 'photo-com',
            category: 'NASANICORE',
            severity: 'error',
            title: 'Khớp photo-album / photo-static theo kind',
            message: `#${m.id} (${m.type}): '${m.com}' → '${m.expectedCom}'`,
            database: targetDb,
            table: 'table_photo',
            recordId: m.id,
            fixable: validId,
            fixId: validId ? 'fix_photo_com' : '',
            fixSpec: validId ? {
              database: targetDb,
              table: 'table_photo',
              recordId: Number(m.id),
              changes: [{ column: 'com', before: m.com, after: m.expectedCom }]
            } : null
          });
        }
      }
    }

    const imageIssues = [];
    const svgIssues = [];
    const bareIssues = [];
    let photoScanIncomplete = false;
    const photoTables = ['table_photo', 'table_product', 'table_news', 'table_static'].filter(t => tableSet.has(t));
    for (const tbl of photoTables) {
      const q = await queryRowsChecked(dbApi, targetDb, `SELECT id, photo FROM ${tbl} WHERE COALESCE(photo, '') <> ''`, queryLimit);
      if (!q.ok) {
        photoScanIncomplete = true;
        markDbIncomplete('image-missing', `Truy vấn ảnh ${tbl} lỗi: ${q.error}`, 'failed', tbl);
        markDbIncomplete('image-bare', `Truy vấn ảnh ${tbl} lỗi: ${q.error}`, 'failed', tbl);
        markDbIncomplete('image-svg', `Truy vấn ảnh ${tbl} lỗi: ${q.error}`, 'failed', tbl);
        continue;
      }
      if (q.truncated) {
        photoScanIncomplete = true;
        markDbIncomplete('image-missing', `Truy vấn ảnh ${tbl} trả về thiếu dòng (${q.rows.length}/${q.rowCount}).`, 'truncated', tbl);
        markDbIncomplete('image-bare', `Truy vấn ảnh ${tbl} trả về thiếu dòng (${q.rows.length}/${q.rowCount}).`, 'truncated', tbl);
        markDbIncomplete('image-svg', `Truy vấn ảnh ${tbl} trả về thiếu dòng (${q.rows.length}/${q.rowCount}).`, 'truncated', tbl);
      }
      for (const r of q.rows) {
        const val = String(r.photo || '').trim().replace(/^\/+/, '');
        if (!val) continue;
        const normalized = val.replaceAll('\\', '/');
        referencedPhotos.add(normalized);
        if (!val.includes('/') && !val.includes('\\')) {
          bareIssues.push(`${tbl}#${r.id}: ${val}`);
          pushFinding({
            key: `image-bare|${tbl}:${r.id}|${normalized}`,
            code: 'image-bare',
            category: 'Hình ảnh',
            severity: 'warn',
            title: 'Đường dẫn ảnh có thư mục (không tên trần)',
            message: `${tbl}#${r.id}: ${val}`,
            database: targetDb,
            table: tbl,
            recordId: r.id,
            path: normalized
          });
        }
        if (/\.svg$/i.test(val)) {
          svgIssues.push(`${tbl}#${r.id}: ${val}`);
          pushFinding({
            key: `image-svg|${tbl}:${r.id}|${normalized}`,
            code: 'image-svg',
            category: 'Hình ảnh',
            severity: 'warn',
            title: 'File .svg trong cột photo DB',
            message: `${tbl}#${r.id}: ${val}`,
            database: targetDb,
            table: tbl,
            recordId: r.id,
            path: normalized
          });
        }
        if (hasUpload && !fs.existsSync(path.join(uploadDir, val))) {
          imageIssues.push(`${tbl}#${r.id}: upload/${val}`);
          pushFinding({
            key: `image-missing|${tbl}:${r.id}|${normalized}`,
            code: 'image-missing',
            category: 'Hình ảnh',
            severity: 'error',
            title: 'Ảnh DB tồn tại trên upload/',
            message: `${tbl}#${r.id}: upload/${val}`,
            database: targetDb,
            table: tbl,
            recordId: r.id,
            path: `upload/${normalized}`
          });
        }
      }
    }
    checks.push({
      id: 'image-missing',
      category: 'Hình ảnh',
      severity: imageIssues.length ? 'error' : (photoScanIncomplete ? 'warn' : 'ok'),
      title: 'Ảnh DB tồn tại trên upload/',
      detail: imageIssues.length
        ? `Thiếu ${imageIssues.length} file ảnh được tham chiếu trong DB${photoScanIncomplete ? ' (chưa kiểm tra hết DB)' : ''}.`
        : (photoScanIncomplete ? 'Chưa kiểm tra hết các bảng ảnh trong DB nên chưa thể kết luận đầy đủ.' : 'Mọi ảnh DB đều tồn tại trong upload/.'),
      fixable: false,
      items: imageIssues.slice(0, 100)
    });
    checks.push({
      id: 'image-bare',
      category: 'Hình ảnh',
      severity: bareIssues.length ? 'warn' : (photoScanIncomplete ? 'warn' : 'ok'),
      title: 'Đường dẫn ảnh có thư mục (không tên trần)',
      detail: bareIssues.length
        ? `${bareIssues.length} ảnh chỉ lưu tên file trần (sẽ lỗi thumbs)${photoScanIncomplete ? ' (chưa kiểm tra hết DB)' : ''}.`
        : (photoScanIncomplete ? 'Chưa kiểm tra hết các bảng ảnh trong DB.' : 'Đường dẫn cột photo đúng chuẩn.'),
      fixable: false,
      items: bareIssues.slice(0, 100)
    });
    if (svgIssues.length) {
      checks.push({
        id: 'image-svg',
        category: 'Hình ảnh',
        severity: 'warn',
        title: 'File .svg trong cột photo DB',
        detail: `${svgIssues.length} bản ghi dùng .svg (nên dùng PNG/JPG để tạo thumbnail).`,
        fixable: false,
        items: svgIssues.slice(0, 50)
      });
    }

    const typeMismatchItems = [];
    let typeSyncIncomplete = false;
    const cfgPairs = [
      { tbl: 'table_product', file: 'type-products.php', alt: 'type-product.php' },
      { tbl: 'table_news', file: 'type-news.php', alt: '' },
      { tbl: 'table_static', file: 'type-static.php', alt: '' }
    ];
    for (const pair of cfgPairs) {
      if (!tableSet.has(pair.tbl)) continue;
      const cfgPath = [pair.file, pair.alt].filter(Boolean).map(f => path.join(directory, 'config', f)).find(f => fs.existsSync(f));
      if (!cfgPath) continue;
      const cfgKeys = new Set(parseTypeKeysFromPhp(fs.readFileSync(cfgPath, 'utf8')));
      if (!cfgKeys.size) continue;
      const q = await queryRowsChecked(dbApi, targetDb, `SELECT DISTINCT type FROM ${pair.tbl} WHERE COALESCE(type, '') <> ''`, queryLimit);
      if (!q.ok) {
        typeSyncIncomplete = true;
        markDbIncomplete('type-sync', `Truy vấn type ${pair.tbl} lỗi: ${q.error}`, 'failed', pair.tbl);
        continue;
      }
      if (q.truncated) {
        typeSyncIncomplete = true;
        markDbIncomplete('type-sync', `Truy vấn type ${pair.tbl} trả về thiếu dòng (${q.rows.length}/${q.rowCount}).`, 'truncated', pair.tbl);
      }
      for (const r of q.rows) {
        if (!cfgKeys.has(r.type)) {
          const msg = `${pair.tbl}: '${r.type}' chưa có trong ${path.basename(cfgPath)}`;
          typeMismatchItems.push(msg);
          pushFinding({
            key: `type-sync|${pair.tbl}:${r.type}`,
            code: 'type-sync',
            category: 'Cấu hình',
            severity: 'warn',
            title: 'Đồng bộ type với config/type-*.php',
            message: msg,
            database: targetDb,
            table: pair.tbl,
            path: `config/${path.basename(cfgPath)}`
          });
        }
      }
    }
    if (typeMismatchItems.length || typeSyncIncomplete || cfgPairs.some(p => tableSet.has(p.tbl))) {
      checks.push({
        id: 'type-sync',
        category: 'Cấu hình',
        severity: (typeMismatchItems.length || typeSyncIncomplete) ? 'warn' : 'ok',
        title: 'Đồng bộ type với config/type-*.php',
        detail: typeMismatchItems.length
          ? `${typeMismatchItems.length} type trong DB chưa khai báo trong config${typeSyncIncomplete ? ' (chưa kiểm tra hết DB)' : ''}.`
          : (typeSyncIncomplete ? 'Chưa kiểm tra hết dữ liệu type trong DB.' : 'Dữ liệu type đồng bộ với config.'),
        fixable: false,
        items: typeMismatchItems
      });
    }

    if (hasUpload && dbCoverage.complete && !dbCoverage.cleanupUploadsLocked) {
      const diskFiles = walkUploadFiles(uploadDir);
      unusedUploads = diskFiles.filter(f => !referencedPhotos.has(f.path));
    }
  }

  if (!dbCoverage.complete) {
    checks.push({
      id: 'db-coverage',
      category: 'Database',
      severity: 'warn',
      title: 'Độ đầy đủ kiểm tra Database',
      detail: `${dbCoverage.reasons.join(' | ')} ${dbCoverage.cleanupUploadsLockReason}`.trim(),
      fixable: false,
      items: dbCoverage.reasons.slice(0, 20)
    });
  }

  const errorCount = checks.filter(c => c.severity === 'error').length;
  const warnCount = checks.filter(c => c.severity === 'warn').length;
  const okCount = checks.filter(c => c.severity === 'ok').length;
  const score = checks.length ? Math.max(0, Math.round(((okCount + warnCount * 0.5) / checks.length) * 100)) : 100;
  const scanId = `scan_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  return sanitizeReport({
    scanId,
    project,
    checkedAt: new Date().toISOString(),
    directory,
    database: targetDb,
    score,
    summary: { total: checks.length, ok: okCount, warn: warnCount, error: errorCount },
    dbCoverage,
    checks,
    findings,
    unusedUploads
  });
}

function summarizeReportCategories(report) {
  const categories = {};
  for (const c of (report?.checks || [])) {
    const cat = String(c.category || 'Khác');
    if (!categories[cat]) categories[cat] = { error: 0, warn: 0, ok: 0 };
    if (c.severity === 'error') categories[cat].error += 1;
    else if (c.severity === 'warn') categories[cat].warn += 1;
    else categories[cat].ok += 1;
  }
  return categories;
}

async function runBatchScan({ targets = [], validateOne, onProgress, shouldStop } = {}) {
  const items = [];
  const total = targets.length;
  const batchId = `batch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const startedAt = new Date().toISOString();

  for (const raw of targets) {
    const compat = raw.compatible !== undefined ? raw : checkNasaniCompatibility(raw);
    items.push({
      name: compat.name,
      directory: compat.directory,
      database: compat.database || '',
      type: compat.type || '',
      compatible: Boolean(compat.compatible),
      status: compat.compatible ? 'queued' : 'skipped',
      reason: compat.compatible ? '' : (compat.reason || 'Dự án không tương thích NASANICORE.'),
      scanId: '',
      score: null,
      errorCount: 0,
      warnCount: 0,
      okCount: 0,
      fixableCount: 0,
      dbStatus: compat.compatible ? 'pending' : 'skipped',
      cleanupUploadsLocked: false,
      categories: {},
      checkedAt: ''
    });
  }

  const batch = {
    batchId,
    status: 'running',
    startedAt,
    finishedAt: '',
    total,
    compatibleTotal: items.filter(i => i.compatible).length,
    skippedCount: items.filter(i => i.status === 'skipped').length,
    completedCount: 0,
    stoppedCount: 0,
    failedCount: 0,
    currentProject: '',
    stopRequested: false,
    items
  };

  const emit = message => {
    if (typeof onProgress === 'function') {
      const done = batch.skippedCount + batch.completedCount + batch.stoppedCount + batch.failedCount;
      const percent = total ? Math.round((done / total) * 100) : 100;
      try {
        onProgress({
          ...batch,
          percent,
          message: message || '',
          items: batch.items.map(item => ({ ...item, categories: { ...item.categories } }))
        });
      } catch {}
    }
  };

  emit('Bắt đầu quét hàng loạt…');

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item.compatible) continue;
    if (typeof shouldStop === 'function' && shouldStop()) {
      batch.stopRequested = true;
      for (let j = i; j < items.length; j += 1) {
        if (items[j].compatible && items[j].status === 'queued') {
          items[j].status = 'stopped';
          items[j].reason = 'Đã dừng sau dự án trước theo yêu cầu.';
          items[j].dbStatus = 'stopped';
          batch.stoppedCount += 1;
        }
      }
      batch.currentProject = '';
      batch.status = 'stopped';
      batch.finishedAt = new Date().toISOString();
      emit('Đã dừng quét hàng loạt sau dự án vừa hoàn tất.');
      return batch;
    }

    item.status = 'running';
    batch.currentProject = item.name;
    emit(`Đang quét ${item.name}…`);

    try {
      const report = await validateOne(item);
      if (report) {
        item.status = 'completed';
        item.scanId = report.scanId || '';
        item.score = report.score;
        item.database = report.database || item.database;
        item.errorCount = report.summary?.error || 0;
        item.warnCount = report.summary?.warn || 0;
        item.okCount = report.summary?.ok || 0;
        item.fixableCount = (report.findings || []).filter(f => f.fixable && f.fixSpec).length;
        item.dbStatus = report.dbCoverage?.status || 'complete';
        item.cleanupUploadsLocked = Boolean(report.dbCoverage?.cleanupUploadsLocked);
        item.categories = summarizeReportCategories(report);
        item.checkedAt = report.checkedAt || new Date().toISOString();
        item.reason = report.dbCoverage && !report.dbCoverage.complete
          ? (report.dbCoverage.reasons?.[0] || 'Database chưa kiểm tra đầy đủ.')
          : '';
        batch.completedCount += 1;
      } else {
        item.status = 'failed';
        item.reason = 'Không nhận được báo cáo kiểm tra.';
        item.dbStatus = 'unavailable';
        batch.failedCount += 1;
      }
    } catch (err) {
      item.status = 'failed';
      item.reason = redactNasaniText(err?.message || String(err));
      item.dbStatus = 'unavailable';
      item.cleanupUploadsLocked = true;
      batch.failedCount += 1;
    }
    emit(`Hoàn tất ${item.name}.`);
  }

  batch.currentProject = '';
  batch.status = batch.stopRequested ? 'stopped' : 'completed';
  batch.finishedAt = new Date().toISOString();
  emit(batch.status === 'stopped' ? 'Đã dừng quét hàng loạt.' : 'Hoàn tất quét hàng loạt.');
  return batch;
}

function readReportsIndex(reportsDir) {
  if (!reportsDir) return [];
  const idxPath = path.join(reportsDir, 'index.json');
  if (!fs.existsSync(idxPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

function saveValidationReport(reportsDir, report) {
  if (!reportsDir || !report) return null;
  const clean = sanitizeReport(report);
  const scanId = SCAN_ID_RE.test(String(clean.scanId || ''))
    ? clean.scanId
    : `scan_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  clean.scanId = scanId;
  fs.mkdirSync(reportsDir, { recursive: true });
  writeJsonAtomic(path.join(reportsDir, `${scanId}.json`), clean);

  const index = readReportsIndex(reportsDir).filter(e => e && e.scanId !== scanId);
  const entry = {
    scanId,
    project: clean.project || path.basename(clean.directory || ''),
    directory: clean.directory || '',
    database: clean.database || '',
    checkedAt: clean.checkedAt || new Date().toISOString(),
    score: clean.score ?? 0,
    summary: clean.summary || { total: 0, ok: 0, warn: 0, error: 0 },
    findingCount: Array.isArray(clean.findings) ? clean.findings.length : 0,
    fixableCount: (clean.findings || []).filter(f => f.fixable && f.fixSpec).length,
    dbStatus: clean.dbCoverage?.status || 'complete',
    cleanupUploadsLocked: Boolean(clean.dbCoverage?.cleanupUploadsLocked)
  };
  index.unshift(entry);
  if (index.length > MAX_REPORTS_INDEX) {
    const dropped = index.splice(MAX_REPORTS_INDEX);
    for (const d of dropped) {
      if (d?.scanId && SCAN_ID_RE.test(d.scanId)) {
        fs.rmSync(path.join(reportsDir, `${d.scanId}.json`), { force: true });
      }
    }
  }
  writeJsonAtomic(path.join(reportsDir, 'index.json'), index);
  return entry;
}

function listValidationReports(reportsDir, filter = {}) {
  const index = readReportsIndex(reportsDir);
  const projectFilter = String(filter?.project || '').trim().toLowerCase();
  const limit = Math.max(1, Number(filter?.limit || 100));
  const filtered = projectFilter
    ? index.filter(e => String(e.project || '').toLowerCase() === projectFilter)
    : index;
  return filtered.slice(0, limit);
}

function loadValidationReport(reportsDir, scanId) {
  if (!reportsDir || !SCAN_ID_RE.test(String(scanId || ''))) {
    throw new Error('Mã báo cáo không hợp lệ.');
  }
  const full = path.join(reportsDir, `${scanId}.json`);
  if (!fs.existsSync(full)) {
    throw new Error(`Không tìm thấy báo cáo ${scanId}.`);
  }
  return sanitizeReport(JSON.parse(fs.readFileSync(full, 'utf8')));
}

function reportFindingsList(report) {
  if (Array.isArray(report?.findings)) return report.findings;
  return [];
}

function compareValidationReports(baseReport, targetReport) {
  const base = sanitizeReport(baseReport) || { findings: [], dbCoverage: {} };
  const target = sanitizeReport(targetReport) || { findings: [], dbCoverage: {} };
  const baseFindings = reportFindingsList(base);
  const targetFindings = reportFindingsList(target);

  const baseMap = new Map(baseFindings.map(f => [f.key, f]));
  const targetMap = new Map(targetFindings.map(f => [f.key, f]));

  const targetDbStatus = target.dbCoverage?.status || 'complete';
  const targetUnchecked = new Set(target.dbCoverage?.uncheckedCodes || []);
  if (targetDbStatus === 'unavailable') {
    for (const c of DB_CHECK_CODES) targetUnchecked.add(c);
  }

  const isCodeVerifiedInTarget = finding => {
    if (targetUnchecked.has(finding.code)) return false;
    if ((finding.database || finding.table) && targetDbStatus === 'unavailable') return false;
    return true;
  };

  const added = [];
  const persisting = [];
  const resolved = [];
  const unchecked = [];

  for (const [key, f] of targetMap.entries()) {
    if (!baseMap.has(key)) {
      added.push(f);
    } else {
      persisting.push(f);
    }
  }

  for (const [key, f] of baseMap.entries()) {
    if (targetMap.has(key)) continue;
    if (isCodeVerifiedInTarget(f)) {
      resolved.push(f);
    } else {
      const reason = targetDbStatus === 'unavailable'
        ? (target.dbCoverage?.reasons?.[0] || 'Database không khả dụng trong lần quét mới nên chưa thể xác nhận lỗi đã hết.')
        : (target.dbCoverage?.reasons?.find(r => r.includes(f.code) || r.includes(f.table)) || target.dbCoverage?.reasons?.[0] || 'Dữ liệu kiểm tra DB chưa đầy đủ nên chưa thể kết luận lỗi đã hết.');
      unchecked.push({ ...f, uncheckedReason: redactNasaniText(reason) });
    }
  }

  return sanitizeReport({
    comparedAt: new Date().toISOString(),
    project: target.project || base.project || '',
    base: {
      scanId: base.scanId || '',
      checkedAt: base.checkedAt || '',
      database: base.database || '',
      score: base.score ?? 0,
      dbStatus: base.dbCoverage?.status || 'complete'
    },
    target: {
      scanId: target.scanId || '',
      checkedAt: target.checkedAt || '',
      database: target.database || '',
      score: target.score ?? 0,
      dbStatus: targetDbStatus,
      reasons: target.dbCoverage?.reasons || []
    },
    summary: {
      new: added.length,
      persisting: persisting.length,
      resolved: resolved.length,
      unchecked: unchecked.length
    },
    new: added,
    persisting,
    resolved,
    unchecked
  });
}

function previewNasaniFixes(report) {
  const actions = [];
  for (const check of (report?.checks || [])) {
    if (!check.fixable || !check.fixId) continue;
    if (check.fixId === 'fix_slug_act') {
      actions.push({
        fixId: 'fix_slug_act',
        title: "Cập nhật table_slug.act = 'save'",
        sql: "UPDATE `table_slug` SET `act` = 'save' WHERE `act` <> 'save';"
      });
    }
    if (check.fixId === 'fix_slug_ns') {
      actions.push({
        fixId: 'fix_slug_ns',
        title: 'Khôi phục dấu \\ ở đầu namespace model & controller',
        sql: "UPDATE `table_slug` SET `model` = CONCAT('\\\\', `model`) WHERE `model` LIKE 'NASANICORE%'; UPDATE `table_slug` SET `controller` = CONCAT('\\\\', `controller`) WHERE `controller` LIKE 'NASANICORE%';"
      });
    }
    if (check.fixId === 'fix_seo_act') {
      actions.push({
        fixId: 'fix_seo_act',
        title: "Cập nhật table_seo.act = 'save'",
        sql: "UPDATE `table_seo` SET `act` = 'save' WHERE `act` <> 'save';"
      });
    }
    if (check.fixId === 'fix_photo_com' && Array.isArray(check.meta) && check.meta.length) {
      const statements = check.meta.map(m => `UPDATE \`table_photo\` SET \`com\` = '${escapeSqlString(m.expectedCom)}' WHERE \`id\` = ${Number(m.id)};`);
      actions.push({
        fixId: 'fix_photo_com',
        title: 'Sửa table_photo.com khớp cấu hình kind',
        sql: statements.join('\n')
      });
    }
  }
  return actions;
}

async function applyNasaniFixes({ directory, dbApi, dbName, fixIds = [], backupsDir }) {
  if (!dbApi || !dbName) throw new Error('Cần kết nối database đang chạy để sửa lỗi.');
  const report = await validateProject({ directory, dbApi, dbName });
  const preview = previewNasaniFixes(report);
  const selected = preview.filter(a => fixIds.includes(a.fixId));
  if (!selected.length) return { applied: [], backupFile: '' };

  let backupFile = '';
  if (backupsDir) {
    fs.mkdirSync(backupsDir, { recursive: true });
    backupFile = path.join(backupsDir, `pre-nasani-fix-${dbName}-${Date.now()}.sql`);
    await dbApi.backup(dbName, backupFile);
  }

  const applied = [];
  for (const act of selected) {
    await dbApi.executeQuery(dbName, act.sql, { allowWrite: true });
    applied.push(act.title);
  }
  return { applied, backupFile };
}

function previewRecordFixes(entries) {
  const list = Array.isArray(entries) ? entries : (entries ? [entries] : []);
  const byRecordKey = new Map();
  const cellExpectations = new Map();
  const conflicts = [];
  let deduplicatedCount = 0;

  for (const raw of list) {
    const report = raw?.report ? raw.report : raw;
    if (!report || typeof report !== 'object') continue;
    const project = String(raw?.project || report.project || path.basename(raw?.directory || report.directory || '')).trim();
    const directory = String(raw?.directory || report.directory || '').trim();
    const database = String(raw?.database || report.database || '').trim();

    for (const f of (report.findings || [])) {
      if (!f?.fixable || !f.fixSpec) continue;
      const spec = f.fixSpec;
      const db = String(spec.database || database || '').trim();
      const table = String(spec.table || '').trim();
      const recordId = Number(spec.recordId);
      const allowedCols = ALLOWED_FIX_COLUMNS[table];
      if (!db || !allowedCols || !Number.isInteger(recordId) || recordId <= 0) continue;
      const changes = (spec.changes || []).filter(c => allowedCols.includes(c.column));
      if (!changes.length) continue;

      const recordKey = `${db}::${table}::${recordId}::${f.fixId || f.code}`;
      if (byRecordKey.has(recordKey)) {
        const existing = byRecordKey.get(recordKey);
        if (project && !existing.projects.includes(project)) existing.projects.push(project);
        deduplicatedCount += 1;
        for (const ch of changes) {
          const exCh = existing.changes.find(c => c.column === ch.column);
          if (exCh && exCh.after !== ch.after) {
            existing.conflict = true;
            existing.conflictDetail = `Xung đột giá trị cột ${ch.column} giữa các dự án dùng chung DB ${db}: '${exCh.after}' vs '${ch.after}'.`;
          }
        }
      } else {
        byRecordKey.set(recordKey, {
          recordKey,
          findingKey: f.key,
          code: f.code,
          fixId: f.fixId || f.code,
          title: f.title,
          database: db,
          table,
          recordId,
          directory,
          projects: project ? [project] : [],
          changes: changes.map(c => ({ column: c.column, before: decodeDbCell(c.before), after: decodeDbCell(c.after) })),
          conflict: false,
          conflictDetail: ''
        });
      }

      for (const ch of changes) {
        const cellKey = `${db}::${table}::${recordId}::${ch.column}`;
        const afterVal = decodeDbCell(ch.after);
        if (cellExpectations.has(cellKey)) {
          const prev = cellExpectations.get(cellKey);
          if (prev.after !== afterVal) {
            conflicts.push({
              cellKey,
              database: db,
              table,
              recordId,
              column: ch.column,
              values: [prev.after, afterVal],
              projects: [...new Set([prev.project, project].filter(Boolean))]
            });
            for (const rec of byRecordKey.values()) {
              if (rec.database === db && rec.table === table && rec.recordId === recordId && rec.changes.some(c => c.column === ch.column)) {
                rec.conflict = true;
                rec.conflictDetail = `Xung đột giá trị cột ${ch.column} giữa các dự án dùng chung DB ${db}.`;
              }
            }
          }
        } else {
          cellExpectations.set(cellKey, { after: afterVal, project });
        }
      }
    }
  }

  const records = [...byRecordKey.values()].sort((a, b) => {
    if (a.database !== b.database) return a.database.localeCompare(b.database);
    if (a.table !== b.table) return a.table.localeCompare(b.table);
    return a.recordId - b.recordId;
  });
  const databases = [...new Set(records.map(r => r.database))];

  return {
    records,
    deduplicatedCount,
    conflicts,
    databases
  };
}

async function applyRecordFixes({ dbApi, selectedRecords = [], backupsDir, projectsToRescan = [], reportsDir = '' }) {
  if (!dbApi) throw new Error('Cần kết nối database đang chạy để sửa lỗi.');
  if (!backupsDir) throw new Error('Thiếu thư mục lưu backup bắt buộc trước khi ghi DB.');
  if (!Array.isArray(selectedRecords) || !selectedRecords.length) {
    return { backups: [], applied: [], skipped: [], deduplicatedCount: 0, rescanned: [] };
  }

  const validated = [];
  const seenRecordKeys = new Set();
  const seenCells = new Set();
  let deduplicatedCount = 0;

  for (const raw of selectedRecords) {
    if (!raw || typeof raw !== 'object') continue;
    const db = String(raw.database || '').trim();
    const table = String(raw.table || '').trim();
    const recordId = Number(raw.recordId);
    const allowedCols = ALLOWED_FIX_COLUMNS[table];
    if (!db || !allowedCols || !Number.isInteger(recordId) || recordId <= 0) {
      throw new Error(`Yêu cầu sửa không hợp lệ (${db}.${table}#${raw.recordId}).`);
    }
    if (raw.conflict) {
      throw new Error(`Không thể tự động sửa bản ghi đang có xung đột (${db}.${table}#${recordId}).`);
    }
    const changes = (Array.isArray(raw.changes) ? raw.changes : [])
      .filter(c => allowedCols.includes(c.column))
      .map(c => ({ column: c.column, before: decodeDbCell(c.before), after: decodeDbCell(c.after) }));
    if (!changes.length) continue;

    const recordKey = raw.recordKey || `${db}::${table}::${recordId}::${raw.fixId || raw.code || ''}`;
    if (seenRecordKeys.has(recordKey)) {
      deduplicatedCount += 1;
      continue;
    }
    seenRecordKeys.add(recordKey);

    const uniqueChanges = [];
    for (const ch of changes) {
      const cellKey = `${db}::${table}::${recordId}::${ch.column}`;
      if (seenCells.has(cellKey)) {
        deduplicatedCount += 1;
        continue;
      }
      seenCells.add(cellKey);
      uniqueChanges.push(ch);
    }
    if (!uniqueChanges.length) continue;

    validated.push({
      recordKey,
      code: String(raw.code || ''),
      title: String(raw.title || ''),
      database: db,
      table,
      recordId,
      projects: Array.isArray(raw.projects) ? raw.projects : [],
      changes: uniqueChanges
    });
  }

  if (!validated.length) {
    return { backups: [], applied: [], skipped: [], deduplicatedCount, rescanned: [] };
  }

  const uniqueDbs = [...new Set(validated.map(v => v.database))];
  fs.mkdirSync(backupsDir, { recursive: true });
  const backups = [];
  for (const dbName of uniqueDbs) {
    const safeDb = dbName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetFile = path.join(backupsDir, `pre-nasani-record-fix-${safeDb}-${Date.now()}.sql`);
    let createdFile;
    try {
      createdFile = await dbApi.backup(dbName, targetFile);
    } catch (err) {
      throw new Error(`Sao lưu database ${dbName} thất bại, đã dừng trước khi ghi dữ liệu: ${redactNasaniText(err?.message || String(err))}`);
    }
    const checkPath = createdFile || targetFile;
    if (!checkPath || !fs.existsSync(checkPath) || fs.statSync(checkPath).size <= 0) {
      throw new Error(`File sao lưu database ${dbName} rỗng hoặc không tồn tại, đã dừng trước khi ghi dữ liệu.`);
    }
    backups.push({ database: dbName, file: checkPath, sizeBytes: fs.statSync(checkPath).size });
  }

  const applied = [];
  const skipped = [];

  for (const rec of validated) {
    const selectCols = rec.changes.map(c => `COALESCE(\`${c.column}\`, '') AS \`${c.column}\``).join(', ');
    const checkSql = `SELECT \`id\`, ${selectCols} FROM \`${rec.table}\` WHERE \`id\` = ${rec.recordId} LIMIT 1`;
    const checkQ = await queryRowsChecked(dbApi, rec.database, checkSql, 5);
    if (!checkQ.ok) {
      skipped.push({
        recordKey: rec.recordKey,
        database: rec.database,
        table: rec.table,
        recordId: rec.recordId,
        reason: `Không đọc được bản ghi để kiểm tra thay đổi: ${checkQ.error}`
      });
      continue;
    }
    if (!checkQ.rows.length) {
      skipped.push({
        recordKey: rec.recordKey,
        database: rec.database,
        table: rec.table,
        recordId: rec.recordId,
        reason: 'Bản ghi không còn tồn tại trong DB.'
      });
      continue;
    }

    const currentRow = checkQ.rows[0];
    let drifted = false;
    const expectedBefore = {};
    const actualCurrent = {};
    for (const ch of rec.changes) {
      const liveVal = decodeDbCell(currentRow[ch.column]);
      expectedBefore[ch.column] = ch.before;
      actualCurrent[ch.column] = liveVal;
      if (liveVal !== ch.before) drifted = true;
    }
    if (drifted) {
      skipped.push({
        recordKey: rec.recordKey,
        database: rec.database,
        table: rec.table,
        recordId: rec.recordId,
        reason: 'Dữ liệu đã thay đổi sau khi xem trước.',
        expectedBefore,
        actualCurrent
      });
      continue;
    }

    const setClause = rec.changes
      .map(c => `\`${c.column}\` = '${escapeSqlString(c.after)}'`)
      .join(', ');
    const whereClause = rec.changes
      .map(c => `COALESCE(\`${c.column}\`, '') = '${escapeSqlString(c.before)}'`)
      .join(' AND ');
    const updateSql = `UPDATE \`${rec.table}\` SET ${setClause} WHERE \`id\` = ${rec.recordId} AND ${whereClause} LIMIT 1;`;
    await dbApi.executeQuery(rec.database, updateSql, { allowWrite: true });
    applied.push({
      recordKey: rec.recordKey,
      code: rec.code,
      database: rec.database,
      table: rec.table,
      recordId: rec.recordId,
      projects: rec.projects,
      changes: rec.changes
    });
  }

  const rescanned = [];
  for (const target of (projectsToRescan || [])) {
    if (!target?.directory) continue;
    const newReport = await validateProject({
      directory: target.directory,
      dbApi,
      dbName: target.database || '',
      projectName: target.project || ''
    });
    if (reportsDir) {
      saveValidationReport(reportsDir, newReport);
    }
    const diff = target.previousReport ? compareValidationReports(target.previousReport, newReport) : null;
    rescanned.push({
      project: newReport.project,
      database: newReport.database,
      report: newReport,
      diff
    });
  }

  return {
    backups,
    applied,
    skipped,
    deduplicatedCount,
    rescanned
  };
}

function cleanUnusedUploads(directory, files = [], options = {}) {
  if (options?.dbCoverage?.cleanupUploadsLocked) {
    throw new Error(options.dbCoverage.cleanupUploadsLockReason || 'Đã khóa dọn ảnh thừa vì DB chưa kiểm tra đầy đủ.');
  }
  const uploadDir = path.join(directory, 'upload');
  if (!fs.existsSync(uploadDir)) throw new Error('Không tìm thấy thư mục upload/.');
  const realBase = fs.realpathSync(uploadDir);
  let removed = 0;
  let freedBytes = 0;
  for (const rel of files) {
    const cleanRel = String(rel || '').replace(/^\/+/, '');
    if (!cleanRel) continue;
    const target = path.resolve(realBase, cleanRel);
    const relative = path.relative(realBase, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (!fs.existsSync(target)) continue;
    const stat = fs.statSync(target);
    if (!stat.isFile()) continue;
    fs.rmSync(target, { force: true });
    removed += 1;
    freedBytes += stat.size;
  }
  return { removed, freedBytes };
}

function formatValidationReport(report, format = 'markdown') {
  const clean = sanitizeReport(report) || {};
  if (format === 'json') return JSON.stringify(clean, null, 2);
  const lines = [
    '# Báo cáo kiểm tra NASANICORE',
    `- Mã báo cáo: ${clean.scanId || '—'}`,
    `- Thời gian: ${clean.checkedAt || '—'}`,
    `- Dự án: ${clean.project || clean.directory || '—'}`,
    `- Thư mục: ${clean.directory || '—'}`,
    `- Database: ${clean.database || '(chưa xác định)'}`,
    `- Điểm chất lượng: ${clean.score ?? 0}/100 (${clean.summary?.ok ?? 0} đạt, ${clean.summary?.warn ?? 0} cảnh báo, ${clean.summary?.error ?? 0} lỗi)`,
    ''
  ];
  if (clean.dbCoverage && !clean.dbCoverage.complete) {
    lines.push(`> CẢNH BÁO ĐỘ ĐẦY ĐỦ DB (${clean.dbCoverage.status}): ${(clean.dbCoverage.reasons || []).join(' | ')}`);
    if (clean.dbCoverage.cleanupUploadsLocked) {
      lines.push(`> ${clean.dbCoverage.cleanupUploadsLockReason}`);
    }
    lines.push('');
  }
  for (const c of (clean.checks || [])) {
    const badge = c.severity === 'ok' ? 'OK' : c.severity === 'warn' ? 'WARN' : 'ERROR';
    lines.push(`## [${badge}] ${c.title} (${c.category})`);
    lines.push(c.detail || '');
    if (c.items?.length) {
      lines.push('');
      for (const item of c.items.slice(0, 30)) lines.push(`- ${item}`);
    }
    lines.push('');
  }
  if (clean.unusedUploads?.length) {
    lines.push(`## Ảnh có thể không sử dụng (${clean.unusedUploads.length} file)`);
    for (const u of clean.unusedUploads.slice(0, 30)) lines.push(`- upload/${u.path}`);
  }
  return redactNasaniText(lines.join('\n'));
}

function formatComparisonReport(diff, format = 'markdown') {
  const clean = sanitizeReport(diff) || {};
  if (format === 'json') return JSON.stringify(clean, null, 2);
  const lines = [
    '# Báo cáo so sánh NASANICORE',
    `- Dự án: ${clean.project || '—'}`,
    `- Thời điểm so sánh: ${clean.comparedAt || '—'}`,
    `- Lần cũ: ${clean.base?.scanId || '—'} (${clean.base?.checkedAt || '—'}, DB: ${clean.base?.dbStatus || '—'})`,
    `- Lần mới: ${clean.target?.scanId || '—'} (${clean.target?.checkedAt || '—'}, DB: ${clean.target?.dbStatus || '—'})`,
    `- Tổng hợp: ${clean.summary?.new ?? 0} mới · ${clean.summary?.persisting ?? 0} còn tồn tại · ${clean.summary?.resolved ?? 0} đã hết · ${clean.summary?.unchecked ?? 0} chưa kiểm tra được`,
    ''
  ];
  const sections = [
    { key: 'new', title: 'Lỗi mới phát sinh' },
    { key: 'persisting', title: 'Lỗi còn tồn tại' },
    { key: 'resolved', title: 'Lỗi đã hết' },
    { key: 'unchecked', title: 'Chưa kiểm tra được trong lần mới' }
  ];
  for (const s of sections) {
    const items = clean[s.key] || [];
    lines.push(`## ${s.title} (${items.length})`);
    if (!items.length) {
      lines.push('- Không có mục nào.');
    } else {
      for (const it of items.slice(0, 100)) {
        const ref = it.recordId ? `${it.table || 'db'}#${it.recordId}` : (it.path || it.code);
        const extra = it.uncheckedReason ? ` — ${it.uncheckedReason}` : '';
        lines.push(`- [${String(it.severity || 'warn').toUpperCase()}] ${it.code} (${ref}): ${it.message}${extra}`);
      }
    }
    lines.push('');
  }
  return redactNasaniText(lines.join('\n'));
}

module.exports = {
  DB_CHECK_CODES,
  ALLOWED_FIX_COLUMNS,
  redactNasaniText,
  sanitizeReport,
  checkNasaniCompatibility,
  decodeDbCell,
  computeFixedNamespace,
  queryRowsChecked,
  inspectProject,
  clearThumbs,
  switchDomain,
  listTypeConfigs,
  readTypeConfig,
  writeTypeConfig,
  parseTypePhotoKinds,
  validateProject,
  runBatchScan,
  saveValidationReport,
  listValidationReports,
  loadValidationReport,
  compareValidationReports,
  previewNasaniFixes,
  applyNasaniFixes,
  previewRecordFixes,
  applyRecordFixes,
  cleanUnusedUploads,
  formatValidationReport,
  formatComparisonReport
};
