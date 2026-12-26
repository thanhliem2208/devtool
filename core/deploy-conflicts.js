const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PREVIEW_TTL_MS = 15 * 60 * 1000;
const MAX_TEXT_DIFF_BYTES = 512 * 1024;
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif',
  '.pdf', '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2',
  '.mp3', '.mp4', '.wav', '.ogg', '.webm', '.avi', '.mov',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.exe', '.dll', '.so', '.dylib', '.phar', '.bin', '.sqlite', '.db',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx'
]);

const previewCache = new Map();

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function normalizeRemotePosix(remotePath, fallback = '/public_html') {
  const raw = String(remotePath || fallback).replace(/\\/g, '/').trim();
  const normalized = path.posix.normalize('/' + raw).replace(/\/+$/, '');
  return normalized || '/';
}

function resolveTargetPort(ftpConfig = {}) {
  const raw = Number(ftpConfig.port);
  if (Number.isInteger(raw) && raw > 0 && raw <= 65535) return raw;
  return String(ftpConfig.protocol || '').toLowerCase() === 'sftp' ? 22 : 21;
}

function normalizeTarget({ projectDir = '', ftpConfig = {}, host = '', port = 0, remoteBase = '', environment = '' } = {}) {
  const resolvedHost = String(host || ftpConfig.host || '').trim().toLowerCase();
  const resolvedPort = Number(port) || resolveTargetPort(ftpConfig);
  const resolvedRemoteBase = normalizeRemotePosix(remoteBase || ftpConfig.remotePath, '/public_html');
  const resolvedEnv = String(environment || ftpConfig.environment || 'demo').trim().toLowerCase() || 'demo';
  const resolvedProjectDir = projectDir ? path.resolve(projectDir) : '';
  return {
    projectDir: resolvedProjectDir,
    host: resolvedHost,
    port: resolvedPort,
    remoteBase: resolvedRemoteBase,
    environment: resolvedEnv
  };
}

function buildBaselineKey(targetInput = {}) {
  const t = normalizeTarget(targetInput);
  return [
    t.projectDir.toLowerCase(),
    t.host,
    String(t.port),
    t.remoteBase,
    t.environment
  ].join('::');
}

function baselineFilePath(baselinesDir, targetInput = {}) {
  const key = buildBaselineKey(targetInput);
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24);
  return path.join(baselinesDir, `${hash}.json`);
}

function loadBaseline(baselinesDir, targetInput = {}) {
  const target = normalizeTarget(targetInput);
  const empty = {
    version: 1,
    key: buildBaselineKey(target),
    target,
    updatedAt: '',
    files: {}
  };
  if (!baselinesDir) return empty;
  const file = baselineFilePath(baselinesDir, target);
  if (!fs.existsSync(file)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    return {
      version: 1,
      key: String(parsed.key || empty.key),
      target: parsed.target && typeof parsed.target === 'object' ? { ...target, ...parsed.target } : target,
      updatedAt: String(parsed.updatedAt || ''),
      files: parsed.files && typeof parsed.files === 'object' && !Array.isArray(parsed.files) ? parsed.files : {}
    };
  } catch {
    return empty;
  }
}

function saveBaseline(baselinesDir, targetInput = {}, doc = {}) {
  if (!baselinesDir) return null;
  const target = normalizeTarget(targetInput);
  const file = baselineFilePath(baselinesDir, target);
  const payload = {
    version: 1,
    key: buildBaselineKey(target),
    target,
    updatedAt: new Date().toISOString(),
    files: doc.files && typeof doc.files === 'object' ? doc.files : {}
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return payload;
}

function updateBaselineEntries(baselinesDir, targetInput = {}, uploadedMap = {}) {
  if (!baselinesDir) return null;
  const keys = Object.keys(uploadedMap || {});
  if (!keys.length) return loadBaseline(baselinesDir, targetInput);
  const doc = loadBaseline(baselinesDir, targetInput);
  const now = new Date().toISOString();
  for (const rawRel of keys) {
    const rel = String(rawRel).replace(/\\/g, '/').replace(/^\/+/, '');
    const entry = uploadedMap[rawRel];
    if (!rel || !entry || !entry.sha256) continue;
    doc.files[rel] = {
      sha256: String(entry.sha256),
      size: Number(entry.size || 0),
      deployedAt: String(entry.deployedAt || now),
      deployId: String(entry.deployId || ''),
      transformed: Boolean(entry.transformed)
    };
  }
  return saveBaseline(baselinesDir, targetInput, doc);
}

function syncBaselineAfterRollback(baselinesDir, targetInput = {}, { restoredEntries = [], deletedPaths = [], deployId = '' } = {}) {
  if (!baselinesDir) return null;
  const doc = loadBaseline(baselinesDir, targetInput);
  const now = new Date().toISOString();
  let changed = false;
  for (const item of (restoredEntries || [])) {
    const rel = String(item?.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || !item?.sha256) continue;
    doc.files[rel] = {
      sha256: String(item.sha256),
      size: Number(item.size || 0),
      deployedAt: now,
      deployId: String(deployId || ''),
      transformed: false,
      rolledBack: true
    };
    changed = true;
  }
  for (const rawRel of (deletedPaths || [])) {
    const rel = String(rawRel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel && Object.hasOwn(doc.files, rel)) {
      delete doc.files[rel];
      changed = true;
    }
  }
  if (!changed) return doc;
  return saveBaseline(baselinesDir, targetInput, doc);
}

function computeOutgoingPayload(file, { projectDir = '', ftpConfig = {}, dbConfig = {}, options = {}, transformEnvContent = null } = {}) {
  const rel = String(file?.relativePosix || file?.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const localPath = file?.localPath || (projectDir && rel ? path.join(projectDir, rel) : '');
  if (!localPath) {
    return { ok: false, relPath: rel, error: 'Không xác định được đường dẫn tệp cục bộ.' };
  }
  try {
    const rawBuf = fs.readFileSync(localPath);
    if (options?.autoConfigEnv && rel === '.env' && typeof transformEnvContent === 'function') {
      const transformed = transformEnvContent(rawBuf.toString('utf8'), {
        appUrl: ftpConfig?.demoUrl || '',
        dbHost: dbConfig?.host || 'localhost',
        dbName: dbConfig?.name || '',
        dbUser: dbConfig?.user || '',
        dbPass: dbConfig?.pass ?? ''
      });
      const buf = Buffer.from(transformed, 'utf8');
      return { ok: true, relPath: rel, buffer: buf, sha256: sha256Buffer(buf), size: buf.length, transformed: true };
    }
    return { ok: true, relPath: rel, buffer: rawBuf, sha256: sha256Buffer(rawBuf), size: rawBuf.length, transformed: false };
  } catch (err) {
    return { ok: false, relPath: rel, error: err.message || 'Không đọc được tệp cục bộ.' };
  }
}

function isEnvFile(relPath) {
  const base = path.posix.basename(String(relPath || '').replace(/\\/g, '/')).toLowerCase();
  if (base === '.env') return true;
  if (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample') return true;
  return false;
}

function isTextFile(relPath, buffer) {
  const ext = path.posix.extname(String(relPath || '').replace(/\\/g, '/')).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return false;
  if (!Buffer.isBuffer(buffer)) return true;
  if (buffer.length > MAX_TEXT_DIFF_BYTES) return false;
  const checkLen = Math.min(buffer.length, 8192);
  for (let i = 0; i < checkLen; i += 1) {
    if (buffer[i] === 0) return false;
  }
  return true;
}

function redactSensitiveText(text) {
  let out = String(text ?? '');
  out = out.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[ĐÃ CHE KHÓA BÍ MẬT]');
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)([^@\s/]+)(@)/gi, '$1[ĐÃ CHE]$3');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[ĐÃ CHE]');
  out = out.replace(/\bAIza[0-9A-Za-z\-_]{12,}\b/g, '[ĐÃ CHE]');
  out = out.replace(/\bsk-[A-Za-z0-9\-_]{12,}\b/g, '[ĐÃ CHE]');
  out = out.replace(/\bghp_[A-Za-z0-9]{12,}\b/g, '[ĐÃ CHE]');
  out = out.replace(
    /((?:['"])?[A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?key|client[_-]?secret|app[_-]?key|encryption[_-]?key|db[_-]?pass)(?:['"])?\s*(?:=>|:|=)\s*)(["'`])([^"'`]*)\2/gi,
    '$1$2[ĐÃ CHE]$2'
  );
  out = out.replace(
    /(define\s*\(\s*(["'])[A-Z0-9_]*(?:PASS(?:WORD|WD)?|SECRET|TOKEN|API_KEY|AUTH_KEY|PRIVATE_KEY)[A-Z0-9_]*\2\s*,\s*)(["'])([^"']*)\3/gi,
    '$1$3[ĐÃ CHE]$3'
  );
  out = out.replace(
    /^(\s*[A-Z0-9_]*(?:PASSWORD|PASSWD|PASS|SECRET|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|APP_KEY)[A-Z0-9_]*\s*=\s*)([^\s#"']+)/gim,
    '$1[ĐÃ CHE]'
  );
  return out;
}

function buildDiffOperations(oldLines, newLines) {
  const n = oldLines.length;
  const m = newLines.length;
  const maxCells = 160000;
  if (n * m > maxCells) {
    let prefix = 0;
    while (prefix < n && prefix < m && oldLines[prefix] === newLines[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < n - prefix && suffix < m - prefix && oldLines[n - 1 - suffix] === newLines[m - 1 - suffix]) suffix += 1;
    const ops = [];
    for (let i = 0; i < prefix; i += 1) ops.push({ type: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
    for (let i = prefix; i < n - suffix; i += 1) ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: oldLines[i] });
    for (let j = prefix; j < m - suffix; j += 1) ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: newLines[j] });
    for (let i = 0; i < suffix; i += 1) {
      ops.push({ type: 'context', oldLine: n - suffix + i + 1, newLine: m - suffix + i + 1, text: oldLines[n - suffix + i] });
    }
    return ops;
  }

  const dp = new Uint16Array((n + 1) * (m + 1));
  const width = m + 1;
  for (let i = n - 1; i >= 0; i -= 1) {
    const rowOff = i * width;
    const nextOff = (i + 1) * width;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (oldLines[i] === newLines[j]) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const a = dp[nextOff + j];
        const b = dp[rowOff + j + 1];
        dp[rowOff + j] = a >= b ? a : b;
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: oldLines[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: newLines[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: 'del', oldLine: i + 1, newLine: null, text: oldLines[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: 'add', oldLine: null, newLine: j + 1, text: newLines[j] });
    j += 1;
  }
  return ops;
}

function computeLineDiff(remoteBuffer, localBuffer, relPath, { maxLines = 400, context = 3 } = {}) {
  if (isEnvFile(relPath)) {
    return {
      allowed: false,
      isEnv: true,
      isBinary: false,
      redacted: true,
      reason: 'Không hiển thị nội dung thô của tệp .env để bảo mật thông tin nhạy cảm.'
    };
  }
  const rBuf = Buffer.isBuffer(remoteBuffer) ? remoteBuffer : Buffer.alloc(0);
  const lBuf = Buffer.isBuffer(localBuffer) ? localBuffer : Buffer.alloc(0);
  if (!isTextFile(relPath, rBuf) || !isTextFile(relPath, lBuf)) {
    return {
      allowed: false,
      isEnv: false,
      isBinary: true,
      redacted: false,
      reason: 'Tệp nhị phân hoặc quá lớn, không hỗ trợ xem khác biệt theo dòng.'
    };
  }

  const oldText = redactSensitiveText(rBuf.toString('utf8')).replace(/\r\n/g, '\n');
  const newText = redactSensitiveText(lBuf.toString('utf8')).replace(/\r\n/g, '\n');
  const oldLines = oldText.length ? oldText.split('\n') : [];
  const newLines = newText.length ? newText.split('\n') : [];
  const allOps = buildDiffOperations(oldLines, newLines);

  let added = 0;
  let removed = 0;
  const changedIndices = [];
  for (let idx = 0; idx < allOps.length; idx += 1) {
    if (allOps[idx].type === 'add') {
      added += 1;
      changedIndices.push(idx);
    } else if (allOps[idx].type === 'del') {
      removed += 1;
      changedIndices.push(idx);
    }
  }

  if (!changedIndices.length) {
    const rawDiffers = !rBuf.equals(lBuf);
    return {
      allowed: true,
      isEnv: false,
      isBinary: false,
      redacted: true,
      onlyRedactedDiff: rawDiffers,
      truncated: false,
      stats: { added: 0, removed: 0 },
      lines: rawDiffers
        ? [{ type: 'hunk', oldLine: null, newLine: null, text: 'Khác biệt chỉ nằm ở các giá trị nhạy cảm đã được [ĐÃ CHE].' }]
        : []
    };
  }

  const keep = new Array(allOps.length).fill(false);
  for (const cIdx of changedIndices) {
    const start = Math.max(0, cIdx - context);
    const end = Math.min(allOps.length - 1, cIdx + context);
    for (let k = start; k <= end; k += 1) keep[k] = true;
  }

  const outLines = [];
  let inGap = false;
  let truncated = false;
  for (let idx = 0; idx < allOps.length; idx += 1) {
    if (!keep[idx]) {
      inGap = true;
      continue;
    }
    if (inGap && outLines.length > 0) {
      outLines.push({ type: 'hunk', oldLine: null, newLine: null, text: '···' });
    }
    inGap = false;
    if (outLines.length >= maxLines) {
      truncated = true;
      break;
    }
    outLines.push(allOps[idx]);
  }

  return {
    allowed: true,
    isEnv: false,
    isBinary: false,
    redacted: true,
    truncated,
    stats: { added, removed },
    lines: outLines
  };
}

function classifyThreeWay({
  localOk = true,
  localError = '',
  outgoingSha256 = '',
  remoteKnown = true,
  remoteExists = false,
  remoteSha256 = '',
  remoteError = '',
  baselineEntry = null
} = {}) {
  if (!localOk) {
    return {
      status: 'unreadable',
      defaultAction: 'blocked',
      requiresDecision: false,
      canOverwrite: false,
      reason: localError || 'Không đọc được tệp cục bộ.'
    };
  }
  if (!remoteKnown) {
    return {
      status: 'unknown',
      defaultAction: 'blocked',
      requiresDecision: false,
      canOverwrite: false,
      reason: remoteError || 'Không xác định được trạng thái tệp trên host.'
    };
  }
  if (remoteExists && outgoingSha256 && outgoingSha256 === remoteSha256) {
    return {
      status: 'same_as_remote',
      defaultAction: 'skip',
      requiresDecision: false,
      canOverwrite: false,
      reason: 'Bản sắp gửi giống hệt trên host.'
    };
  }
  if (remoteExists && baselineEntry?.sha256 && remoteSha256 === baselineEntry.sha256) {
    return {
      status: 'safe_update',
      defaultAction: 'upload',
      requiresDecision: false,
      canOverwrite: true,
      reason: 'Host vẫn giống lần deploy trước, local đã sửa.'
    };
  }
  if (remoteExists && baselineEntry?.sha256 && remoteSha256 !== baselineEntry.sha256) {
    return {
      status: 'remote_modified',
      defaultAction: 'keep_remote',
      requiresDecision: true,
      canOverwrite: true,
      reason: 'File trên host đã bị sửa sau lần deploy gần nhất.'
    };
  }
  if (!remoteExists && baselineEntry?.sha256) {
    return {
      status: 'remote_deleted',
      defaultAction: 'keep_remote',
      requiresDecision: true,
      canOverwrite: true,
      reason: 'File từng tồn tại ở lần deploy trước nhưng đã bị xóa trên host.'
    };
  }
  if (remoteExists && !baselineEntry?.sha256) {
    return {
      status: 'no_baseline',
      defaultAction: 'confirm_required',
      requiresDecision: true,
      canOverwrite: true,
      reason: 'File đã có trên host nhưng chưa có mốc so sánh cho môi trường này.'
    };
  }
  return {
    status: 'new_file',
    defaultAction: 'upload',
    requiresDecision: false,
    canOverwrite: true,
    reason: 'File mới, xác nhận chưa tồn tại trên host và chưa có mốc.'
  };
}

function isNotFoundError(err) {
  if (!err) return false;
  if (err.notFound === true) return true;
  const msg = String(err.message || '');
  return /^550\b/.test(msg) || /No such file|not found|does not exist/i.test(msg);
}

async function fetchRemoteStatesForFiles(client, remoteBase, files = [], { signal = null } = {}) {
  const normBase = normalizeRemotePosix(remoteBase, '/public_html');
  const dirState = new Map();
  const uniqueDirs = new Set();
  for (const file of files) {
    const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    uniqueDirs.add(path.posix.dirname(path.posix.join(normBase, rel)));
  }

  for (const dir of uniqueDirs) {
    if (signal?.aborted) {
      const err = new Error('Đã hủy tiến trình deploy.');
      err.name = 'AbortError';
      throw err;
    }
    try {
      const listing = await client.listDir(dir);
      const map = new Map();
      for (const entry of (listing?.entries || [])) {
        if (!entry.isDirectory) map.set(entry.name, entry);
      }
      dirState.set(dir, { status: 'ok', entries: map, error: '' });
    } catch (err) {
      if (isNotFoundError(err)) {
        dirState.set(dir, { status: 'missing', entries: new Map(), error: '' });
      } else {
        dirState.set(dir, { status: 'error', entries: new Map(), error: err.message || 'Không đọc được thư mục trên host.' });
      }
    }
  }

  const states = new Map();
  const prefetchedRemoteBuffers = new Map();

  for (const file of files) {
    if (signal?.aborted) {
      const err = new Error('Đã hủy tiến trình deploy.');
      err.name = 'AbortError';
      throw err;
    }
    const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const remoteFile = path.posix.join(normBase, rel);
    const parent = path.posix.dirname(remoteFile);
    const base = path.posix.basename(remoteFile);
    const info = dirState.get(parent);

    if (!info || info.status === 'error') {
      states.set(rel, {
        remoteKnown: false,
        remoteExists: false,
        buffer: null,
        sha256: '',
        size: 0,
        remoteModified: '',
        error: info?.error || 'Không đọc được thư mục trên host.'
      });
      continue;
    }

    if (info.status === 'missing') {
      states.set(rel, {
        remoteKnown: true,
        remoteExists: false,
        buffer: null,
        sha256: '',
        size: 0,
        remoteModified: '',
        error: ''
      });
      continue;
    }

    const existing = info.entries.get(base);
    if (!existing) {
      states.set(rel, {
        remoteKnown: true,
        remoteExists: false,
        buffer: null,
        sha256: '',
        size: 0,
        remoteModified: '',
        error: ''
      });
      continue;
    }

    try {
      const buffer = await client.downloadBuffer(remoteFile);
      if (!Buffer.isBuffer(buffer)) {
        states.set(rel, {
          remoteKnown: false,
          remoteExists: true,
          buffer: null,
          sha256: '',
          size: Number(existing.size || 0),
          remoteModified: String(existing.modified || ''),
          error: 'Dữ liệu tải từ host không hợp lệ.'
        });
        continue;
      }
      const sha256 = sha256Buffer(buffer);
      const record = {
        remoteKnown: true,
        remoteExists: true,
        buffer,
        sha256,
        size: buffer.length,
        remoteModified: String(existing.modified || ''),
        error: ''
      };
      states.set(rel, record);
      prefetchedRemoteBuffers.set(rel, {
        buffer,
        sha256,
        size: buffer.length,
        remoteModified: record.remoteModified
      });
    } catch (err) {
      if (isNotFoundError(err)) {
        states.set(rel, {
          remoteKnown: true,
          remoteExists: false,
          buffer: null,
          sha256: '',
          size: 0,
          remoteModified: '',
          error: ''
        });
      } else {
        states.set(rel, {
          remoteKnown: false,
          remoteExists: true,
          buffer: null,
          sha256: '',
          size: Number(existing.size || 0),
          remoteModified: String(existing.modified || ''),
          error: err.message || 'Không tải được tệp hiện tại trên host.'
        });
      }
    }
  }

  return { states, prefetchedRemoteBuffers };
}

function prunePreviewCache() {
  const now = Date.now();
  for (const [id, entry] of previewCache.entries()) {
    if (now - entry.createdAt > PREVIEW_TTL_MS) {
      previewCache.delete(id);
    }
  }
}

async function inspectDeployConflicts({
  client,
  projectDir,
  ftpConfig = {},
  dbConfig = {},
  options = {},
  files = [],
  baselinesDir = '',
  transformEnvContent = null,
  signal = null
}) {
  prunePreviewCache();
  const target = normalizeTarget({ projectDir, ftpConfig });
  const baseline = loadBaseline(baselinesDir, target);
  const hasBaseline = Object.keys(baseline.files || {}).length > 0;
  const { states: remoteStates, prefetchedRemoteBuffers } = await fetchRemoteStatesForFiles(client, target.remoteBase, files, { signal });

  const items = [];
  const previewSnapshot = {};
  const diffStore = new Map();
  const summary = {
    total: 0,
    upload: 0,
    safeUpdate: 0,
    newFile: 0,
    sameAsRemote: 0,
    remoteModified: 0,
    remoteDeleted: 0,
    noBaseline: 0,
    blocked: 0,
    requiresDecision: 0
  };

  for (const file of files) {
    const rel = String(file.relativePosix || file.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel) continue;
    const outgoing = computeOutgoingPayload(file, { projectDir, ftpConfig, dbConfig, options, transformEnvContent });
    const remote = remoteStates.get(rel) || {
      remoteKnown: false,
      remoteExists: false,
      buffer: null,
      sha256: '',
      size: 0,
      remoteModified: '',
      error: 'Không lấy được trạng thái từ host.'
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

    const envFlag = isEnvFile(rel);
    const canDiff = !envFlag && outgoing.ok && remote.remoteKnown && (
      (remote.remoteExists && isTextFile(rel, remote.buffer) && isTextFile(rel, outgoing.buffer))
      || (!remote.remoteExists && isTextFile(rel, outgoing.buffer))
    );

    if (verdict.requiresDecision) {
      diffStore.set(rel, {
        remoteBuffer: remote.buffer,
        localBuffer: outgoing.ok ? outgoing.buffer : null,
        isEnv: envFlag
      });
    }

    summary.total += 1;
    if (verdict.status === 'same_as_remote') summary.sameAsRemote += 1;
    else if (verdict.status === 'safe_update') { summary.safeUpdate += 1; summary.upload += 1; }
    else if (verdict.status === 'new_file') { summary.newFile += 1; summary.upload += 1; }
    else if (verdict.status === 'remote_modified') { summary.remoteModified += 1; summary.requiresDecision += 1; }
    else if (verdict.status === 'remote_deleted') { summary.remoteDeleted += 1; summary.requiresDecision += 1; }
    else if (verdict.status === 'no_baseline') { summary.noBaseline += 1; summary.requiresDecision += 1; }
    else if (verdict.status === 'unreadable' || verdict.status === 'unknown') summary.blocked += 1;

    previewSnapshot[rel] = {
      status: verdict.status,
      outgoingSha256: outgoing.ok ? outgoing.sha256 : '',
      remoteKnown: Boolean(remote.remoteKnown),
      remoteExists: Boolean(remote.remoteExists),
      remoteSha256: remote.sha256 || '',
      baselineSha256: baselineEntry?.sha256 || ''
    };

    items.push({
      relPath: rel,
      status: verdict.status,
      defaultAction: verdict.defaultAction,
      requiresDecision: verdict.requiresDecision,
      canOverwrite: verdict.canOverwrite,
      reason: verdict.reason,
      localSize: outgoing.ok ? outgoing.size : Number(file.size || 0),
      remoteSize: remote.size,
      remoteExists: remote.remoteExists,
      remoteModified: remote.remoteModified,
      baselineExists: Boolean(baselineEntry?.sha256),
      baselineDeployedAt: baselineEntry?.deployedAt || '',
      transformed: Boolean(outgoing.ok && outgoing.transformed),
      isEnv: envFlag,
      canDiff
    });
  }

  const previewId = `prv_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  previewCache.set(previewId, {
    createdAt: Date.now(),
    target,
    diffStore,
    previewSnapshot
  });

  return {
    previewId,
    target,
    hasBaseline,
    summary,
    items,
    previewSnapshot,
    prefetchedRemoteBuffers
  };
}

function getPreviewFileDiff(previewId, relPath) {
  prunePreviewCache();
  const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (isEnvFile(cleanRel)) {
    return {
      allowed: false,
      isEnv: true,
      isBinary: false,
      redacted: true,
      reason: 'Không hiển thị nội dung thô của tệp .env để bảo mật thông tin nhạy cảm.'
    };
  }
  const session = previewCache.get(String(previewId || ''));
  if (!session) {
    throw new Error('Phiên xem trước đã hết hạn. Vui lòng bấm Xem trước lại.');
  }
  const pair = session.diffStore.get(cleanRel);
  if (!pair) {
    throw new Error('Không tìm thấy dữ liệu so sánh cho tệp này.');
  }
  return computeLineDiff(pair.remoteBuffer, pair.localBuffer, cleanRel);
}

module.exports = {
  sha256Buffer,
  normalizeRemotePosix,
  resolveTargetPort,
  normalizeTarget,
  buildBaselineKey,
  baselineFilePath,
  loadBaseline,
  saveBaseline,
  updateBaselineEntries,
  syncBaselineAfterRollback,
  computeOutgoingPayload,
  isEnvFile,
  isTextFile,
  redactSensitiveText,
  computeLineDiff,
  classifyThreeWay,
  isNotFoundError,
  fetchRemoteStatesForFiles,
  inspectDeployConflicts,
  getPreviewFileDiff
};
