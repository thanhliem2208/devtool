const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const HEAD_HASH_BYTES = 256;
const DEFAULT_TAIL_BYTES = 256 * 1024;

function computeFileHeadHash(filePath, maxBytes = HEAD_HASH_BYTES) {
  if (!filePath || !fs.existsSync(filePath) || maxBytes <= 0) return { hash: '', len: 0 };
  let fd;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return { hash: '', len: 0 };
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fd = fs.openSync(filePath, 'r');
    const read = fs.readSync(fd, buf, 0, len, 0);
    return {
      hash: crypto.createHash('sha256').update(buf.subarray(0, read)).digest('hex'),
      len: read
    };
  } catch {
    return { hash: '', len: 0 };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function readFileRangeUtf8(filePath, start, end) {
  const length = Math.max(0, end - start);
  if (length <= 0) return '';
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function discoverProjectLogFiles(paths, site) {
  const result = [];
  const logsDir = paths?.logs || '';
  if (logsDir) {
    for (const name of ['php-error.log', 'apache-error.log', 'apache.log']) {
      result.push({
        filePath: path.join(logsDir, name),
        label: name,
        isSiteDedicated: false
      });
    }
  }

  const siteDir = site?.directory || '';
  if (siteDir && fs.existsSync(siteDir)) {
    const candidates = [
      { rel: path.join('storage', 'logs', 'laravel.log'), label: 'storage/logs/laravel.log' },
      { rel: path.join('wp-content', 'debug.log'), label: 'wp-content/debug.log' },
      { rel: path.join('logs', 'error.log'), label: 'logs/error.log' },
      { rel: path.join('logs', 'php_error.log'), label: 'logs/php_error.log' },
      { rel: path.join('caches', 'error.log'), label: 'caches/error.log' }
    ];
    for (const c of candidates) {
      const full = path.join(siteDir, c.rel);
      if (fs.existsSync(full)) {
        result.push({ filePath: full, label: c.label, isSiteDedicated: true });
      }
    }
    const laravelDir = path.join(siteDir, 'storage', 'logs');
    if (fs.existsSync(laravelDir)) {
      try {
        const dated = fs.readdirSync(laravelDir)
          .filter(name => /^laravel-\d{4}-\d{2}-\d{2}\.log$/i.test(name))
          .sort()
          .reverse()
          .slice(0, 2);
        for (const name of dated) {
          result.push({
            filePath: path.join(laravelDir, name),
            label: `storage/logs/${name}`,
            isSiteDedicated: true
          });
        }
      } catch {}
    }
  }
  return result;
}

function createLogCursors(logFiles = []) {
  const cursors = {};
  for (const item of logFiles) {
    const filePath = typeof item === 'string' ? item : item.filePath;
    if (!filePath) continue;
    let stat = null;
    try { stat = fs.statSync(filePath); } catch {}
    const headInfo = stat && stat.isFile() ? computeFileHeadHash(filePath) : { hash: '', len: 0 };
    cursors[filePath] = {
      filePath,
      label: typeof item === 'string' ? path.basename(item) : (item.label || path.basename(filePath)),
      isSiteDedicated: Boolean(typeof item === 'object' && item.isSiteDedicated),
      offset: stat && stat.isFile() ? stat.size : 0,
      size: stat && stat.isFile() ? stat.size : 0,
      ino: stat && stat.isFile() ? Number(stat.ino || 0) : 0,
      mtimeMs: stat && stat.isFile() ? Number(stat.mtimeMs || 0) : 0,
      headHash: headInfo.hash,
      headLen: headInfo.len
    };
  }
  return cursors;
}

function readLogDeltas(logFiles = [], cursors = null, { mode = 'recent', maxTailBytes = DEFAULT_TAIL_BYTES } = {}) {
  const nextCursors = {};
  const chunks = [];

  for (const item of logFiles) {
    const filePath = typeof item === 'string' ? item : item.filePath;
    const label = typeof item === 'string' ? path.basename(item) : (item.label || path.basename(filePath));
    const isSiteDedicated = Boolean(typeof item === 'object' && item.isSiteDedicated);
    if (!filePath || !fs.existsSync(filePath)) {
      if (cursors && cursors[filePath]) {
        nextCursors[filePath] = { ...cursors[filePath], offset: 0, size: 0, headHash: '', headLen: 0 };
      }
      continue;
    }

    let stat;
    try {
      stat = fs.statSync(filePath);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }

    const prev = cursors && cursors[filePath] ? cursors[filePath] : null;
    const headInfo = computeFileHeadHash(filePath);
    let start = 0;
    let rotated = false;

    if (mode === 'since' && prev) {
      if (stat.size < prev.offset) {
        start = 0;
        rotated = true;
      } else if (prev.offset > 0 && prev.headHash && prev.headLen > 0) {
        const prevPrefixCheck = computeFileHeadHash(filePath, prev.headLen);
        if (prevPrefixCheck.hash !== prev.headHash) {
          start = 0;
          rotated = true;
        } else if (prev.ino && stat.ino && Number(prev.ino) !== Number(stat.ino)) {
          start = 0;
          rotated = true;
        } else {
          start = prev.offset;
        }
      } else if (prev.ino && stat.ino && Number(prev.ino) !== Number(stat.ino) && prev.offset > 0) {
        start = 0;
        rotated = true;
      } else {
        start = prev.offset;
      }
    } else {
      start = Math.max(0, stat.size - maxTailBytes);
    }

    const content = stat.size > start ? readFileRangeUtf8(filePath, start, stat.size) : '';
    nextCursors[filePath] = {
      filePath,
      label,
      isSiteDedicated,
      offset: stat.size,
      size: stat.size,
      ino: Number(stat.ino || 0),
      mtimeMs: Number(stat.mtimeMs || 0),
      headHash: headInfo.hash,
      headLen: headInfo.len
    };

    if (content || rotated) {
      chunks.push({ filePath, label, isSiteDedicated, content, rotated });
    }
  }

  return { chunks, nextCursors };
}

function normalizePathForCompare(rawPath) {
  let clean = String(rawPath || '').trim().replace(/^["']|["']$/g, '').replace(/\//g, path.sep);
  if (clean.length >= 2 && clean[1] === ':') {
    clean = path.win32.normalize(clean);
  } else {
    clean = path.normalize(clean);
  }
  return clean;
}

function isPathInsideDir(dir, targetPath) {
  if (!dir || !targetPath) return false;
  const normDirRaw = normalizePathForCompare(dir);
  const normTargetRaw = normalizePathForCompare(targetPath);
  const resolvedDir = fs.existsSync(normDirRaw) ? fs.realpathSync(normDirRaw) : path.resolve(normDirRaw);
  const resolvedTarget = fs.existsSync(normTargetRaw) ? fs.realpathSync(normTargetRaw) : path.resolve(normTargetRaw);
  const a = process.platform === 'win32' ? resolvedDir.toLowerCase() : resolvedDir;
  const b = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path.relative(a, b);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

function toPosixRelative(dir, targetPath) {
  const normDirRaw = normalizePathForCompare(dir);
  const normTargetRaw = normalizePathForCompare(targetPath);
  const resolvedDir = fs.existsSync(normDirRaw) ? fs.realpathSync(normDirRaw) : path.resolve(normDirRaw);
  const resolvedTarget = fs.existsSync(normTargetRaw) ? fs.realpathSync(normTargetRaw) : path.resolve(normTargetRaw);
  return path.relative(resolvedDir, resolvedTarget).replace(/\\/g, '/');
}

function isVendorFrame(filePath, projectDir) {
  const rel = isPathInsideDir(projectDir, filePath)
    ? toPosixRelative(projectDir, filePath).toLowerCase()
    : String(filePath || '').replace(/\\/g, '/').toLowerCase();
  return rel.startsWith('vendor/') || rel.includes('/vendor/') || rel.startsWith('node_modules/') || rel.includes('/node_modules/');
}

function isCompiledViewPath(filePath, projectDir) {
  const rel = isPathInsideDir(projectDir, filePath)
    ? toPosixRelative(projectDir, filePath).toLowerCase()
    : String(filePath || '').replace(/\\/g, '/').toLowerCase();
  const isCacheDir = rel.startsWith('storage/framework/views/')
    || rel.startsWith('caches/')
    || rel.startsWith('cache/')
    || rel.includes('/storage/framework/views/')
    || rel.includes('/caches/');
  return isCacheDir && /\.(?:php|bladec)$/i.test(rel);
}

function resolveBladeMapping(compiledFile, compiledLine, projectDir) {
  const isCompiledView = isCompiledViewPath(compiledFile, projectDir);
  if (!isCompiledView) return null;
  const baseResult = {
    isCompiledView: true,
    bladeMapped: false,
    bladeLineMapped: false,
    bladeFile: '',
    bladeLine: null,
    bladeExists: false,
    compiledFile,
    compiledLine: Number(compiledLine) || 1,
    note: `Đây là file view biên dịch (${path.basename(compiledFile)}, dòng ${Number(compiledLine) || 1}). Chưa có dữ liệu ánh xạ sang dòng Blade gốc.`
  };

  if (!compiledFile || !fs.existsSync(compiledFile) || !isPathInsideDir(projectDir, compiledFile)) {
    return baseResult;
  }

  let content = '';
  try {
    content = fs.readFileSync(compiledFile, 'utf8');
  } catch {
    return baseResult;
  }

  const pathMarker = content.match(/\/\*\*PATH\s+(.+?)\s+ENDPATH\*\*\//)
    || content.match(/\/\*\s*@blade\s+(.+?)\s*\*\//i);
  if (!pathMarker) {
    return baseResult;
  }

  const candidateBlade = normalizePathForCompare(pathMarker[1]);
  const insideProject = isPathInsideDir(projectDir, candidateBlade);
  const exists = insideProject && fs.existsSync(candidateBlade);

  const lines = content.split(/\r?\n/);
  const targetIdx = Math.max(0, Math.min(lines.length - 1, (Number(compiledLine) || 1) - 1));
  let mappedLine = null;
  for (let i = targetIdx; i >= Math.max(0, targetIdx - 15); i -= 1) {
    const lm = lines[i].match(/\/\*\s*(?:@?line)\s*[:=]?\s*(\d+)\s*\*\//i)
      || lines[i].match(/\/\/\s*@?line\s*[:=]?\s*(\d+)/i);
    if (lm) {
      mappedLine = Number(lm[1]);
      break;
    }
  }

  if (insideProject && exists && mappedLine && mappedLine > 0) {
    return {
      isCompiledView: true,
      bladeMapped: true,
      bladeLineMapped: true,
      bladeFile: candidateBlade,
      bladeLine: mappedLine,
      bladeExists: true,
      compiledFile,
      compiledLine: Number(compiledLine) || 1,
      note: `Đã ánh xạ từ view biên dịch (${path.basename(compiledFile)}:${Number(compiledLine) || 1}) sang Blade gốc.`
    };
  }

  return {
    isCompiledView: true,
    bladeMapped: insideProject,
    bladeLineMapped: false,
    bladeFile: insideProject ? candidateBlade : '',
    bladeLine: null,
    bladeExists: exists,
    compiledFile,
    compiledLine: Number(compiledLine) || 1,
    note: insideProject
      ? `Chưa đủ dữ liệu ánh xạ số dòng Blade gốc. Đang trỏ tới file biên dịch ${path.basename(compiledFile)} dòng ${Number(compiledLine) || 1}${exists ? ` (Blade nguồn: ${toPosixRelative(projectDir, candidateBlade)})` : ''}.`
      : baseResult.note
  };
}

function mapSeverity(typeText) {
  const t = String(typeText || '').toLowerCase();
  if (/fatal|parse|uncaught|error|critical|alert|emergency/.test(t)) return 'error';
  if (/warn|notice|deprecated|strict/.test(t)) return 'warning';
  return 'error';
}

function extractLocationFromMessage(msg) {
  const text = String(msg || '');
  const onLineMatch = text.match(/\bin\s+(.+?)\s+on line\s+(\d+)\b/i);
  if (onLineMatch) {
    return {
      file: normalizePathForCompare(onLineMatch[1]),
      line: Number(onLineMatch[2]),
      cleanMessage: text.slice(0, onLineMatch.index).trim()
    };
  }
  const colonMatch = text.match(/\bin\s+((?:[A-Za-z]:\\|\/)[^:\r\n]+?):(\d+)(?:\s|$)/i);
  if (colonMatch) {
    return {
      file: normalizePathForCompare(colonMatch[1]),
      line: Number(colonMatch[2]),
      cleanMessage: text.slice(0, colonMatch.index).trim()
    };
  }
  return { file: '', line: null, cleanMessage: text.trim() };
}

function parseStackFrame(line) {
  const trimmed = String(line || '').trim();
  const thrown = trimmed.match(/^thrown in\s+(.+?)\s+on line\s+(\d+)\s*$/i);
  if (thrown) {
    return {
      index: null,
      file: normalizePathForCompare(thrown[1]),
      line: Number(thrown[2]),
      call: 'thrown',
      raw: trimmed
    };
  }
  const frameMatch = trimmed.match(/^#(\d+)\s+(.+?)\((\d+)\):\s*(.*)$/);
  if (frameMatch) {
    return {
      index: Number(frameMatch[1]),
      file: normalizePathForCompare(frameMatch[2]),
      line: Number(frameMatch[3]),
      call: frameMatch[4].trim(),
      raw: trimmed
    };
  }
  const laravelFrame = trimmed.match(/^#(\d+)\s+((?:[A-Za-z]:\\|\/).+?)\((\d+)\)\s*$/);
  if (laravelFrame) {
    return {
      index: Number(laravelFrame[1]),
      file: normalizePathForCompare(laravelFrame[2]),
      line: Number(laravelFrame[3]),
      call: '',
      raw: trimmed
    };
  }
  const altThrown = trimmed.match(/\bat\s+((?:[A-Za-z]:\\|\/).+?):(\d+)\)?$/i);
  if (altThrown) {
    return {
      index: null,
      file: normalizePathForCompare(altThrown[1]),
      line: Number(altThrown[2]),
      call: '',
      raw: trimmed
    };
  }
  return null;
}

function extractRefererHost(rawLine) {
  const m = String(rawLine || '').match(/,\s*referer:\s*https?:\/\/([^/:,\s]+)/i);
  return m ? m[1].toLowerCase() : '';
}

function parseLogEntries(rawContent, { sourceLabel = '', isSiteDedicated = false } = {}) {
  const lines = String(rawContent || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const entries = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    current.rawText = current.rawLines.join('\n');
    entries.push(current);
    current = null;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    let line = rawLine;
    let apacheTime = '';
    let refererHost = extractRefererHost(rawLine);

    const fcgidMatch = rawLine.match(/^\[([^\]]+)\]\s+\[[^\]]+\]\s+(?:\[pid[^\]]*\]\s+)?(?:\[client[^\]]*\]\s+)?mod_fcgid:\s*stderr:\s*(.*)$/i);
    if (fcgidMatch) {
      apacheTime = fcgidMatch[1];
      line = fcgidMatch[2].replace(/,\s*referer:\s*https?:\/\/\S+\s*$/i, '').trim();
    }

    const phpHeader = line.match(/^(?:\[([^\]]+)\]\s+)?PHP\s+(Fatal error|Parse error|Warning|Notice|Deprecated|Recoverable fatal error|Strict Standards|User Error|User Warning|User Notice|Uncaught\s+[\w\\]+)\s*:\s*(.*)$/i);
    if (phpHeader) {
      flush();
      const loc = extractLocationFromMessage(phpHeader[3]);
      current = {
        timestamp: phpHeader[1] || apacheTime || '',
        type: phpHeader[2].trim(),
        severity: mapSeverity(phpHeader[2]),
        message: loc.cleanMessage || phpHeader[3].trim(),
        primaryFile: loc.file,
        primaryLine: loc.line,
        frames: [],
        refererHost,
        sourceLabel,
        isSiteDedicated,
        rawLines: [rawLine]
      };
      continue;
    }

    const laravelHeader = line.match(/^\[(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]\s+[\w.-]+\.(ERROR|CRITICAL|ALERT|EMERGENCY|WARNING|NOTICE)\s*:\s*(.*)$/i);
    if (laravelHeader) {
      flush();
      const loc = extractLocationFromMessage(laravelHeader[3]);
      current = {
        timestamp: laravelHeader[1],
        type: laravelHeader[2].toUpperCase(),
        severity: mapSeverity(laravelHeader[2]),
        message: loc.cleanMessage || laravelHeader[3].trim(),
        primaryFile: loc.file,
        primaryLine: loc.line,
        frames: [],
        refererHost,
        sourceLabel,
        isSiteDedicated,
        rawLines: [rawLine]
      };
      continue;
    }

    const isContinuation = Boolean(current) && (
      /^Stack trace:/i.test(line)
      || /^\[stacktrace\]/i.test(line)
      || /^#\d+\s+/.test(line)
      || /^thrown in\s+/i.test(line)
      || /^\s+/.test(line)
      || /^\s*#\d+/.test(rawLine)
      || /^\s*thrown in/i.test(rawLine)
      || Boolean(fcgidMatch && !/^PHP\s+/i.test(line))
    );

    if (isContinuation && current) {
      current.rawLines.push(rawLine);
      if (!current.refererHost && refererHost) current.refererHost = refererHost;
      const frame = parseStackFrame(line);
      if (frame) current.frames.push(frame);
      if (!current.primaryFile && /^thrown in\s+/i.test(line) && frame) {
        current.primaryFile = frame.file;
        current.primaryLine = frame.line;
      }
      continue;
    }

    if (fcgidMatch && line) {
      flush();
      const loc = extractLocationFromMessage(line);
      current = {
        timestamp: apacheTime,
        type: 'STDERR',
        severity: mapSeverity(line),
        message: loc.cleanMessage || line,
        primaryFile: loc.file,
        primaryLine: loc.line,
        frames: [],
        refererHost,
        sourceLabel,
        isSiteDedicated,
        rawLines: [rawLine]
      };
    }
  }

  flush();
  return entries;
}

function collectEntryPaths(entry) {
  const paths = [];
  if (entry.primaryFile) paths.push(entry.primaryFile);
  for (const f of (entry.frames || [])) {
    if (f.file) paths.push(f.file);
  }
  return [...new Set(paths)];
}

function attributeEntry(entry, site, allSites = []) {
  if (entry.isSiteDedicated) return 'project';
  const entryPaths = collectEntryPaths(entry);
  for (const p of entryPaths) {
    if (isPathInsideDir(site.directory, p)) return 'project';
  }
  for (const other of (allSites || [])) {
    if (!other || other.name === site.name || !other.directory) continue;
    for (const p of entryPaths) {
      if (isPathInsideDir(other.directory, p)) return 'other_project';
    }
  }
  const ref = String(entry.refererHost || '').toLowerCase();
  if (ref) {
    if (site.host && ref === String(site.host).toLowerCase()) return 'project';
    if ((allSites || []).some(o => o && o.name !== site.name && o.host && ref === String(o.host).toLowerCase())) {
      return 'other_project';
    }
  }
  return 'unattributed';
}

function selectTargetFrame(entry, projectDir) {
  const candidates = [];
  if (entry.primaryFile) {
    candidates.push({ file: entry.primaryFile, line: Number(entry.primaryLine) || 1, call: '', origin: 'primary' });
  }
  for (const f of (entry.frames || [])) {
    candidates.push({ file: f.file, line: Number(f.line) || 1, call: f.call || '', origin: 'trace' });
  }

  const annotated = candidates.map(c => {
    const inProject = isPathInsideDir(projectDir, c.file);
    const vendor = isVendorFrame(c.file, projectDir);
    const compiled = isCompiledViewPath(c.file, projectDir);
    const exists = Boolean(c.file && fs.existsSync(c.file));
    return {
      ...c,
      inProject,
      isVendor: vendor,
      isCompiledView: compiled,
      exists,
      deleted: inProject && !exists,
      relativePath: inProject ? toPosixRelative(projectDir, c.file) : c.file
    };
  });

  const appFrame = annotated.find(c => c.inProject && !c.isVendor && !c.isCompiledView);
  if (appFrame) {
    return { target: appFrame, vendorOnly: false, bladeInfo: null, annotatedFrames: annotated };
  }

  const compiledFrame = annotated.find(c => c.inProject && c.isCompiledView);
  if (compiledFrame) {
    const bladeInfo = resolveBladeMapping(compiledFrame.file, compiledFrame.line, projectDir);
    if (bladeInfo?.bladeLineMapped && bladeInfo.bladeFile && bladeInfo.bladeExists) {
      return {
        target: {
          file: bladeInfo.bladeFile,
          line: bladeInfo.bladeLine,
          call: compiledFrame.call,
          origin: 'blade_mapped',
          inProject: true,
          isVendor: false,
          isCompiledView: false,
          exists: true,
          deleted: false,
          relativePath: toPosixRelative(projectDir, bladeInfo.bladeFile)
        },
        vendorOnly: false,
        bladeInfo,
        annotatedFrames: annotated
      };
    }
    return { target: compiledFrame, vendorOnly: false, bladeInfo, annotatedFrames: annotated };
  }

  const vendorFrame = annotated.find(c => c.inProject && c.isVendor);
  if (vendorFrame) {
    return { target: vendorFrame, vendorOnly: true, bladeInfo: null, annotatedFrames: annotated };
  }

  const fallback = annotated[0] || null;
  const vendorOnly = Boolean(annotated.length > 0 && annotated.every(c => c.isVendor));
  return { target: fallback, vendorOnly, bladeInfo: null, annotatedFrames: annotated };
}

function buildGroupKey(entry, target) {
  const fileKey = String(target?.file || entry.primaryFile || '').toLowerCase();
  const lineKey = String(target?.line || entry.primaryLine || 0);
  const msgKey = String(entry.message || '').replace(/\s+/g, ' ').trim();
  return [String(entry.type || '').toLowerCase(), msgKey, fileKey, lineKey].join('||');
}

function pushToGroupMap(map, entry, site) {
  const selection = selectTargetFrame(entry, site.directory);
  const key = buildGroupKey(entry, selection.target);
  const existing = map.get(key);
  if (existing) {
    existing.count += 1;
    if (entry.timestamp && (!existing.lastSeen || entry.timestamp >= existing.lastSeen)) {
      existing.lastSeen = entry.timestamp;
      existing.rawSample = entry.rawText;
      existing.frames = selection.annotatedFrames;
    }
    if (entry.timestamp && (!existing.firstSeen || entry.timestamp < existing.firstSeen)) {
      existing.firstSeen = entry.timestamp;
    }
    return;
  }
  map.set(key, {
    key,
    type: entry.type,
    severity: entry.severity,
    message: entry.message,
    count: 1,
    firstSeen: entry.timestamp || '',
    lastSeen: entry.timestamp || '',
    sourceLabel: entry.sourceLabel || '',
    target: selection.target,
    vendorOnly: selection.vendorOnly,
    bladeInfo: selection.bladeInfo,
    frames: selection.annotatedFrames,
    rawSample: entry.rawText
  });
}

function sortGroups(map) {
  return [...map.values()].sort((a, b) => {
    const cmp = String(b.lastSeen || '').localeCompare(String(a.lastSeen || ''));
    if (cmp !== 0) return cmp;
    return b.count - a.count;
  });
}

function analyzeProjectLogs({ paths, site, allSites = [], cursors = null, mode = 'recent' }) {
  const logFiles = discoverProjectLogFiles(paths, site);
  const { chunks, nextCursors } = readLogDeltas(logFiles, cursors, { mode });
  const projectMap = new Map();
  const unattributedMap = new Map();
  let rotatedFiles = [];
  let ignoredOtherSites = 0;

  for (const chunk of chunks) {
    if (chunk.rotated) rotatedFiles.push(chunk.label);
    const entries = parseLogEntries(chunk.content, {
      sourceLabel: chunk.label,
      isSiteDedicated: chunk.isSiteDedicated
    });
    for (const entry of entries) {
      const owner = attributeEntry(entry, site, allSites);
      if (owner === 'project') {
        pushToGroupMap(projectMap, entry, site);
      } else if (owner === 'unattributed') {
        pushToGroupMap(unattributedMap, entry, site);
      } else {
        ignoredOtherSites += 1;
      }
    }
  }

  return {
    mode,
    siteName: site.name,
    projectGroups: sortGroups(projectMap),
    unattributedGroups: sortGroups(unattributedMap),
    ignoredOtherSites,
    rotatedFiles,
    logFiles: logFiles.map(f => ({ label: f.label, filePath: f.filePath, isSiteDedicated: f.isSiteDedicated, exists: fs.existsSync(f.filePath) })),
    nextCursors
  };
}

module.exports = {
  computeFileHeadHash,
  discoverProjectLogFiles,
  createLogCursors,
  readLogDeltas,
  isPathInsideDir,
  isVendorFrame,
  isCompiledViewPath,
  resolveBladeMapping,
  parseLogEntries,
  attributeEntry,
  selectTargetFrame,
  analyzeProjectLogs
};
