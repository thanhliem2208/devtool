const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { normalizeSiteName } = require('./sites');

const runFile = promisify(execFile);

const SKIP_DIR_NAMES = new Set(['caches', 'compiled', 'thumbs']);
const DEFAULT_MIN_FREE_BYTES = 200 * 1024 * 1024;

function readRegistry(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRegistry(file, list) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return list;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function checkFreeDisk(targetDir, minFreeBytes = DEFAULT_MIN_FREE_BYTES) {
  try {
    if (typeof fs.statfsSync !== 'function') return { ok: true, freeBytes: 0 };
    fs.mkdirSync(targetDir, { recursive: true });
    const stat = fs.statfsSync(targetDir);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    return { ok: freeBytes >= minFreeBytes, freeBytes };
  } catch {
    return { ok: true, freeBytes: 0 };
  }
}

function stripDatabaseDirectives(line) {
  const out = String(line || '').replace(/^\uFEFF/, '');
  if (/^\s*CREATE\s+DATABASE\b[^;]*;\s*$/i.test(out)) return null;
  if (/^\s*DROP\s+DATABASE\b[^;]*;\s*$/i.test(out)) return null;
  if (/^\s*USE\s+`?[^`;\s]+`?\s*;\s*$/i.test(out)) return null;
  return out;
}

async function sanitizeSqlForTempRestore(srcSqlPath, destSqlPath) {
  const input = fs.createReadStream(srcSqlPath, { encoding: 'utf8' });
  const output = fs.createWriteStream(destSqlPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const write = text => new Promise((resolve, reject) => {
    output.write(text, err => (err ? reject(err) : resolve()));
  });
  try {
    for await (const line of rl) {
      const cleaned = stripDatabaseDirectives(line);
      if (cleaned === null) continue;
      await write(`${cleaned}\n`);
    }
    await new Promise((resolve, reject) => {
      output.once('finish', resolve);
      output.once('error', reject);
      output.end();
    });
    return destSqlPath;
  } catch (error) {
    rl.close();
    input.destroy();
    output.destroy();
    throw error;
  }
}

function copyTreeRecordJunctions(srcDir, dstDir, junctions = [], relBase = '', skipCache = true) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const srcPath = path.join(srcDir, name);
    const dstPath = path.join(dstDir, name);
    const rel = relBase ? `${relBase}/${name}` : name;
    let lstat;
    try { lstat = fs.lstatSync(srcPath); } catch { continue; }
    if (lstat.isSymbolicLink()) {
      let target = '';
      try { target = fs.realpathSync(srcPath); } catch {
        try { target = fs.readlinkSync(srcPath); } catch {}
      }
      junctions.push({ rel, target });
      continue;
    }
    if (lstat.isDirectory()) {
      if (skipCache && SKIP_DIR_NAMES.has(name.toLowerCase())) continue;
      copyTreeRecordJunctions(srcPath, dstPath, junctions, rel, skipCache);
    } else if (lstat.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

async function createZipFromDir(sourceDir, zipPath) {
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.rmSync(zipPath, { force: true });
  try {
    await runFile('tar.exe', ['-a', '-cf', zipPath, '-C', sourceDir, '.'], { windowsHide: true, timeout: 300000 });
    return;
  } catch {
    if (process.platform !== 'win32') throw new Error('Không tạo được file ZIP backup.');
    const q = v => `'${String(v).replaceAll("'", "''")}'`;
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path ${q(path.join(sourceDir, '*'))} -DestinationPath ${q(zipPath)} -Force`], {
      windowsHide: true,
      timeout: 300000
    });
  }
}

async function extractZipToDir(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  try {
    await runFile('tar.exe', ['-xf', zipPath, '-C', destDir], { windowsHide: true, timeout: 300000 });
  } catch {
    if (process.platform !== 'win32') throw new Error('Không giải nén được file ZIP backup.');
    const q = v => `'${String(v).replaceAll("'", "''")}'`;
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${q(zipPath)} -DestinationPath ${q(destDir)} -Force`], {
      windowsHide: true,
      timeout: 300000
    });
  }
}

async function verifyZipFile(fullPath, expectedSha256 = '') {
  if (!fs.existsSync(fullPath)) {
    return { ok: false, reason: 'Không tìm thấy file ZIP trên ổ đĩa.' };
  }
  const currentHash = sha256File(fullPath);
  if (expectedSha256 && currentHash !== expectedSha256) {
    return { ok: false, reason: 'Checksum SHA-256 không khớp (file có thể đã hỏng).' };
  }
  try {
    const { stdout } = await runFile('tar.exe', ['-tf', fullPath], { windowsHide: true, timeout: 60000 });
    const entries = stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const hasManifest = entries.some(e => /(?:^|[\\/])backup-manifest\.json$/i.test(e));
    if (entries.length === 0) {
      return { ok: false, reason: 'File ZIP rỗng.' };
    }
    if (!hasManifest) {
      return { ok: false, reason: 'File ZIP thiếu backup-manifest.json.' };
    }
    return { ok: true, entries: entries.length, sha256: currentHash };
  } catch (err) {
    return { ok: false, reason: 'Không đọc được cấu trúc ZIP: ' + err.message };
  }
}

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = new Error('Đã hủy tiến trình sao lưu.');
    err.name = 'AbortError';
    throw err;
  }
}

async function createBackup({
  paths,
  site,
  dbApi = null,
  type = 'full',
  note = '',
  retention = 10,
  skipCache = true,
  minFreeBytes = DEFAULT_MIN_FREE_BYTES,
  checkDiskFn = checkFreeDisk,
  verifyFn = verifyZipFile,
  signal = null,
  onProgress
}) {
  if (!site || !site.name) throw new Error('Vui lòng chọn dự án cần backup.');
  const backupType = ['full', 'source', 'database'].includes(type) ? type : 'full';
  const disk = checkDiskFn(paths.backups, minFreeBytes);
  if (!disk.ok) {
    throw new Error(`Ổ đĩa sắp hết dung lượng trống (còn ${(disk.freeBytes / (1024 * 1024)).toFixed(0)} MB). Giữ nguyên các bản backup cũ.`);
  }

  if (backupType === 'database' && !site.dbName) {
    throw new Error('Dự án chưa liên kết database để sao lưu.');
  }
  const needsDb = (backupType === 'database') || (backupType === 'full' && Boolean(site.dbName));
  if (needsDb && !dbApi) {
    throw new Error(`Máy chủ database chưa chạy hoặc mất kết nối (cần xuất DB "${site.dbName}"). Giữ nguyên bản backup tốt gần nhất.`);
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z').replace('T', '-');
  const suffix = crypto.randomBytes(2).toString('hex');
  const id = `bk_${site.name}_${stamp}_${suffix}`;
  const zipName = `${id}.zip`;
  const zipPath = path.join(paths.backups, zipName);
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-bk-'));
  const junctions = [];
  let dbFileName = '';
  let dbExported = '';
  let committed = false;

  try {
    checkAbort(signal);
    onProgress?.({ stage: 'prepare', percent: 10, label: 'Đang chuẩn bị dữ liệu backup…' });
    if (backupType === 'full' || backupType === 'source') {
      if (!fs.existsSync(site.directory)) throw new Error('Không tìm thấy thư mục dự án.');
      onProgress?.({ stage: 'source', percent: 30, label: 'Đang sao chép mã nguồn (bỏ qua Junction dùng chung)…' });
      copyTreeRecordJunctions(site.directory, path.join(stageDir, 'source'), junctions, '', skipCache);
    }
    checkAbort(signal);
    if (needsDb && site.dbName && dbApi) {
      onProgress?.({ stage: 'database', percent: 60, label: `Đang export database ${site.dbName}…` });
      dbFileName = `${site.dbName}.sql`;
      const sqlOut = path.join(stageDir, dbFileName);
      await dbApi.backup(site.dbName, sqlOut);
      if (!fs.existsSync(sqlOut) || fs.statSync(sqlOut).size === 0) {
        throw new Error(`File SQL xuất ra từ "${site.dbName}" bị rỗng.`);
      }
      dbExported = site.dbName;
    }

    checkAbort(signal);
    const manifest = {
      id,
      project: site.name,
      projectDir: site.directory,
      type: backupType,
      dbName: dbExported,
      dbFile: dbFileName,
      junctions,
      note: String(note || '').slice(0, 300),
      createdAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(stageDir, 'backup-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    onProgress?.({ stage: 'compress', percent: 80, label: 'Đang nén ZIP…' });
    await createZipFromDir(stageDir, zipPath);

    onProgress?.({ stage: 'verify', percent: 92, label: 'Đang kiểm tra tính toàn vẹn SHA-256…' });
    const sizeBytes = fs.statSync(zipPath).size;
    const sha256 = sha256File(zipPath);
    const verification = await verifyFn(zipPath, sha256);
    if (!verification?.ok) {
      throw new Error(`Bản backup mới không vượt qua kiểm tra SHA-256: ${verification?.reason || 'File hỏng'}. Giữ nguyên các bản backup cũ.`);
    }

    const entry = {
      id,
      project: site.name,
      type: backupType,
      file: zipName,
      sizeBytes,
      sha256,
      dbName: dbExported,
      dbFile: dbFileName,
      junctions,
      note: manifest.note,
      createdAt: manifest.createdAt,
      verified: true
    };

    const registry = readRegistry(paths.backupRegistry);
    registry.unshift(entry);
    const keepLimit = Math.max(1, Number(retention) || 10);
    const forProject = registry.filter(r => r.project === site.name);
    if (forProject.length > keepLimit) {
      const toRemove = forProject.slice(keepLimit);
      const removeIds = new Set(toRemove.map(r => r.id));
      for (const old of toRemove) {
        fs.rmSync(path.join(paths.backups, old.file), { force: true });
      }
      writeRegistry(paths.backupRegistry, registry.filter(r => !removeIds.has(r.id)));
    } else {
      writeRegistry(paths.backupRegistry, registry);
    }

    committed = true;
    onProgress?.({ stage: 'done', percent: 100, label: 'Đã tạo backup và kiểm tra SHA-256 thành công.' });
    return entry;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
    if (!committed) {
      fs.rmSync(zipPath, { force: true });
    }
  }
}

function listBackups(paths) {
  const registry = readRegistry(paths.backupRegistry);
  return registry.map(item => {
    const fullPath = path.join(paths.backups, item.file || '');
    return {
      ...item,
      exists: fs.existsSync(fullPath),
      fullPath
    };
  });
}

async function verifyBackup(paths, id) {
  const registry = readRegistry(paths.backupRegistry);
  const item = registry.find(r => r.id === id);
  if (!item) throw new Error('Không tìm thấy bản backup.');
  const fullPath = path.join(paths.backups, item.file);
  const res = await verifyZipFile(fullPath, item.sha256 || '');
  return { id, ...res };
}

function deleteBackup(paths, id) {
  const registry = readRegistry(paths.backupRegistry);
  const target = registry.find(r => r.id === id);
  if (target) {
    fs.rmSync(path.join(paths.backups, target.file), { force: true });
  }
  const next = registry.filter(r => r.id !== id);
  writeRegistry(paths.backupRegistry, next);
  return next;
}

function walkFiles(baseDir, relPrefix = '', out = []) {
  if (!fs.existsSync(baseDir)) return out;
  for (const name of fs.readdirSync(baseDir)) {
    const full = path.join(baseDir, name);
    const rel = relPrefix ? `${relPrefix}/${name}` : name;
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (stat.isDirectory()) walkFiles(full, rel, out);
    else if (stat.isFile()) out.push({ rel, full, size: stat.size });
  }
  return out;
}

async function testRestoreBackup({ paths, backupId, dbApi = null, requireDb = false, onProgress }) {
  const startedAt = Date.now();
  const registry = readRegistry(paths.backupRegistry);
  const item = registry.find(r => r.id === backupId);
  if (!item) throw new Error('Không tìm thấy bản backup.');

  onProgress?.({ stage: 'verify', percent: 15, label: 'Đang kiểm tra SHA-256 và cấu trúc ZIP…' });
  const verified = await verifyBackup(paths, backupId);
  if (!verified.ok) {
    return {
      ok: false,
      backupId,
      project: item.project || '',
      sha256Ok: false,
      fileCount: 0,
      sampleFiles: [],
      dbChecked: false,
      tableCount: 0,
      sampleTables: [],
      cleanedUp: true,
      errors: [verified.reason || 'File ZIP backup bị hỏng hoặc sai checksum SHA-256.'],
      warnings: [],
      durationMs: Date.now() - startedAt
    };
  }

  const zipPath = path.join(paths.backups, item.file);
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-dryrun-'));
  let tempDb = '';
  let dbCleanedUp = true;
  const errors = [];
  const warnings = [];
  let fileCount = 0;
  const sampleFiles = [];
  let dbChecked = false;
  let tableCount = 0;
  const sampleTables = [];

  try {
    onProgress?.({ stage: 'extract', percent: 35, label: 'Đang giải nén vào thư mục tạm…' });
    await extractZipToDir(zipPath, stageDir);

    const manifestPath = path.join(stageDir, 'backup-manifest.json');
    const manifest = fs.existsSync(manifestPath)
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : item;

    const srcDir = path.join(stageDir, 'source');
    if (fs.existsSync(srcDir)) {
      const files = walkFiles(srcDir);
      fileCount = files.length;
      for (const f of files.slice(0, 8)) {
        const hash = sha256File(f.full);
        sampleFiles.push({ path: f.rel, size: f.size, sha256Prefix: hash.slice(0, 12) });
      }
      if (fileCount === 0 && (manifest.type === 'source' || manifest.type === 'full')) {
        warnings.push('Thư mục mã nguồn trong bản backup trống.');
      }
    }

    if (manifest.dbFile) {
      const rawSqlPath = path.join(stageDir, manifest.dbFile);
      if (!fs.existsSync(rawSqlPath) || fs.statSync(rawSqlPath).size === 0) {
        errors.push(`Không tìm thấy hoặc file SQL "${manifest.dbFile}" bị rỗng.`);
      } else if (!dbApi) {
        const msg = 'Máy chủ database chưa bật nên chưa thể thử nạp DB tạm.';
        if (requireDb) errors.push(msg);
        else warnings.push(msg);
      } else {
        onProgress?.({ stage: 'db_temp', percent: 65, label: 'Đang thử nạp SQL vào database tạm…' });
        tempDb = `_mystack_test_${crypto.randomBytes(4).toString('hex')}`;
        dbCleanedUp = false;
        try {
          const safeSqlPath = path.join(stageDir, '_sanitized_test.sql');
          await sanitizeSqlForTempRestore(rawSqlPath, safeSqlPath);
          await dbApi.create(tempDb);
          await dbApi.restore(tempDb, safeSqlPath);
          const tables = await dbApi.tables(tempDb);
          tableCount = Array.isArray(tables) ? tables.length : 0;
          dbChecked = true;
          for (const tbl of (tables || []).slice(0, 5)) {
            const safeTbl = String(tbl).replace(/`/g, '``');
            let rowCount = 0;
            let sampleRow = null;
            try {
              if (typeof dbApi.executeQuery === 'function') {
                const cntRes = await dbApi.executeQuery(tempDb, `SELECT COUNT(*) AS cnt FROM \`${safeTbl}\``, { allowWrite: false });
                rowCount = Number(cntRes?.rows?.[0]?.[0] || 0);
                if (rowCount > 0) {
                  const rowRes = await dbApi.executeQuery(tempDb, `SELECT * FROM \`${safeTbl}\` LIMIT 1`, { allowWrite: false });
                  if (rowRes?.columns?.length && rowRes?.rows?.length) {
                    sampleRow = {};
                    rowRes.columns.slice(0, 4).forEach((col, i) => {
                      sampleRow[col] = String(rowRes.rows[0][i] ?? '').slice(0, 60);
                    });
                  }
                }
              }
            } catch {}
            sampleTables.push({ table: tbl, rowCount, sampleRow });
          }
        } catch (dbErr) {
          errors.push(`Lỗi khi thử phục hồi DB tạm: ${dbErr.message}`);
        } finally {
          if (tempDb) {
            try {
              await dbApi.drop(tempDb, tempDb);
              dbCleanedUp = true;
            } catch (dropErr) {
              warnings.push(`Không dọn được DB tạm "${tempDb}": ${dropErr.message}`);
            }
          }
        }
      }
    }

    onProgress?.({ stage: 'cleanup', percent: 95, label: 'Đang dọn dữ liệu tạm…' });
  } catch (err) {
    errors.push(`Lỗi giải nén thử backup: ${err.message}`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }

  const dirCleaned = !fs.existsSync(stageDir);
  const cleanedUp = dirCleaned && dbCleanedUp;
  onProgress?.({ stage: 'done', percent: 100, label: 'Hoàn tất kiểm tra thử phục hồi.' });

  return {
    ok: errors.length === 0,
    backupId,
    project: item.project || '',
    sha256Ok: true,
    fileCount,
    sampleFiles,
    dbChecked,
    tableCount,
    sampleTables,
    cleanedUp,
    errors,
    warnings,
    durationMs: Date.now() - startedAt
  };
}

async function restoreBackup({ paths, settings, services, backupId, targetMode = 'original', targetName = '', dbApi = null, backupBeforeOverwrite = true, sitesMod }) {
  const registry = readRegistry(paths.backupRegistry);
  const item = registry.find(r => r.id === backupId);
  if (!item) throw new Error('Không tìm thấy bản backup.');
  const zipPath = path.join(paths.backups, item.file);
  if (!fs.existsSync(zipPath)) throw new Error('File ZIP backup không còn tồn tại.');

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-restore-'));
  try {
    await extractZipToDir(zipPath, stageDir);
    const manifestPath = path.join(stageDir, 'backup-manifest.json');
    const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : item;
    const isNew = targetMode === 'new';
    const destName = isNew ? normalizeSiteName(targetName || `${item.project}-restore`) : item.project;
    if (!destName) throw new Error('Tên dự án đích không hợp lệ.');

    const allSites = sitesMod.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const existing = allSites.find(s => s.name === destName);
    const destDir = isNew ? path.join(paths.www, destName) : (existing?.directory || manifest.projectDir || path.join(paths.www, destName));

    const srcDir = path.join(stageDir, 'source');
    if (fs.existsSync(srcDir)) {
      if (isNew && fs.existsSync(destDir)) throw new Error('Thư mục dự án mới đã tồn tại.');
      fs.mkdirSync(destDir, { recursive: true });
      fs.cpSync(srcDir, destDir, { recursive: true, force: true });
      for (const j of (manifest.junctions || [])) {
        if (!j?.rel || !j?.target || !fs.existsSync(j.target)) continue;
        const linkPath = path.join(destDir, j.rel);
        if (fs.existsSync(linkPath)) continue;
        if (process.platform === 'win32') {
          await runFile('cmd.exe', ['/c', 'mklink', '/J', linkPath, j.target], { windowsHide: true }).catch(() => {});
        }
      }
      if (isNew) {
        sitesMod.set(paths.sites, paths.www, settings, services, { name: destName, enabled: false });
      }
    }

    let restoredDb = '';
    if (manifest.dbFile && dbApi) {
      const sqlPath = path.join(stageDir, manifest.dbFile);
      if (fs.existsSync(sqlPath)) {
        const dbTarget = isNew ? `${destName.replace(/-/g, '_')}_db` : (manifest.dbName || `${destName}_db`);
        const exists = await dbApi.exists(dbTarget).catch(() => false);
        if (exists && backupBeforeOverwrite && !isNew) {
          const safetyFile = path.join(paths.backups, `pre-restore-${dbTarget}-${Date.now()}.sql`);
          await dbApi.backup(dbTarget, safetyFile).catch(() => {});
        }
        await dbApi.create(dbTarget).catch(() => {});
        if (isNew) {
          const safeSqlPath = path.join(stageDir, '_sanitized_restore.sql');
          await sanitizeSqlForTempRestore(sqlPath, safeSqlPath);
          await dbApi.restore(dbTarget, safeSqlPath);
        } else {
          await dbApi.restore(dbTarget, sqlPath);
        }
        restoredDb = dbTarget;
      }
    }

    return { backupId, project: destName, destDir, restoredDb };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

function computeNextRunAt(item, nowMs = Date.now()) {
  if (!item || !item.enabled || !item.project) return '';
  const intervalHours = Math.max(1, Math.min(720, Number(item.intervalHours) || 24));
  const intervalMs = intervalHours * 3600 * 1000;
  const anchorRaw = item.lastSuccessAt || item.lastRunAt || '';
  const anchorMs = Date.parse(anchorRaw);
  if (Number.isNaN(anchorMs)) {
    return new Date(nowMs).toISOString();
  }
  return new Date(anchorMs + intervalMs).toISOString();
}

function normalizeScheduleItem(raw = {}, nowMs = Date.now()) {
  const project = String(raw.project || '').trim();
  const enabled = Boolean(raw.enabled);
  const type = ['full', 'source', 'database'].includes(raw.type) ? raw.type : 'full';
  const intervalHours = Math.max(1, Math.min(720, Number(raw.intervalHours) || 24));
  const retention = Math.max(1, Math.min(100, Number(raw.retention) || 10));
  const lastRunAt = typeof raw.lastRunAt === 'string' ? raw.lastRunAt : '';
  const lastSuccessAt = typeof raw.lastSuccessAt === 'string' ? raw.lastSuccessAt : '';
  const lastError = typeof raw.lastError === 'string' ? raw.lastError : '';
  const lastBackupId = typeof raw.lastBackupId === 'string' ? raw.lastBackupId : '';
  const item = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `sch_${project || crypto.randomBytes(3).toString('hex')}`,
    project,
    enabled,
    type,
    intervalHours,
    retention,
    lastRunAt,
    lastSuccessAt,
    nextRunAt: '',
    lastError,
    lastBackupId
  };
  item.nextRunAt = typeof raw.nextRunAt === 'string' && raw.nextRunAt && !Number.isNaN(Date.parse(raw.nextRunAt)) && enabled
    ? raw.nextRunAt
    : computeNextRunAt(item, nowMs);
  if (!enabled) item.nextRunAt = '';
  return item;
}

function loadBackupSchedule(file, nowMs = Date.now()) {
  const def = {
    version: 2,
    enabled: false,
    intervalHours: 24,
    retention: 10,
    lastRunAt: '',
    needsProjectSelection: false,
    legacy: null,
    items: []
  };
  if (!file || !fs.existsSync(file)) return def;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return def;

    if (raw.version === 2 || Array.isArray(raw.items)) {
      const items = (Array.isArray(raw.items) ? raw.items : [])
        .filter(item => item && typeof item === 'object' && String(item.project || '').trim())
        .map(item => normalizeScheduleItem(item, nowMs));
      const anyEnabled = items.some(item => item.enabled);
      return {
        version: 2,
        enabled: items.length ? anyEnabled : Boolean(raw.enabled),
        intervalHours: Math.max(1, Math.min(720, Number(raw.intervalHours) || 24)),
        retention: Math.max(1, Math.min(100, Number(raw.retention) || 10)),
        lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : '',
        needsProjectSelection: Boolean(raw.needsProjectSelection && items.length === 0),
        legacy: raw.legacy && typeof raw.legacy === 'object' ? raw.legacy : null,
        items
      };
    }

    const legacy = {
      enabled: Boolean(raw.enabled),
      intervalHours: Math.max(1, Math.min(720, Number(raw.intervalHours) || 24)),
      retention: Math.max(1, Math.min(100, Number(raw.retention) || 10)),
      lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : ''
    };
    return {
      version: 2,
      enabled: legacy.enabled,
      intervalHours: legacy.intervalHours,
      retention: legacy.retention,
      lastRunAt: legacy.lastRunAt,
      needsProjectSelection: Boolean(legacy.enabled),
      legacy,
      items: []
    };
  } catch {
    return def;
  }
}

function saveBackupSchedule(file, value = {}, nowMs = Date.now()) {
  const prev = loadBackupSchedule(file, nowMs);
  let items = prev.items;
  if (Array.isArray(value.items)) {
    const byProject = new Map();
    for (const rawItem of value.items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const normalized = normalizeScheduleItem(rawItem, nowMs);
      if (!normalized.project) continue;
      byProject.set(normalized.project, normalized);
    }
    items = [...byProject.values()];
  } else if (value.project) {
    const normalized = normalizeScheduleItem(value, nowMs);
    const map = new Map(items.map(it => [it.project, it]));
    map.set(normalized.project, normalized);
    items = [...map.values()];
  }

  const next = {
    version: 2,
    enabled: items.length ? items.some(it => it.enabled) : Boolean(value.enabled ?? prev.enabled),
    intervalHours: Math.max(1, Math.min(720, Number(value.intervalHours ?? prev.intervalHours) || 24)),
    retention: Math.max(1, Math.min(100, Number(value.retention ?? prev.retention) || 10)),
    lastRunAt: typeof value.lastRunAt === 'string' ? value.lastRunAt : prev.lastRunAt,
    needsProjectSelection: items.length > 0 ? false : Boolean(value.needsProjectSelection ?? prev.needsProjectSelection),
    legacy: items.length > 0 ? null : prev.legacy,
    items
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return next;
}

module.exports = {
  checkFreeDisk,
  stripDatabaseDirectives,
  sanitizeSqlForTempRestore,
  verifyZipFile,
  computeNextRunAt,
  createBackup,
  listBackups,
  verifyBackup,
  testRestoreBackup,
  deleteBackup,
  restoreBackup,
  loadBackupSchedule,
  saveBackupSchedule
};
