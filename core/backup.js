const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { normalizeSiteName } = require('./sites');

const runFile = promisify(execFile);

const SKIP_DIR_NAMES = new Set(['caches', 'compiled', 'thumbs']);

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
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  return list;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function checkFreeDisk(targetDir, minFreeBytes = 200 * 1024 * 1024) {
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

async function createBackup({ paths, site, dbApi = null, type = 'full', note = '', retention = 10, skipCache = true, onProgress }) {
  if (!site || !site.name) throw new Error('Vui lòng chọn dự án cần backup.');
  const backupType = ['full', 'source', 'database'].includes(type) ? type : 'full';
  const disk = checkFreeDisk(paths.backups);
  if (!disk.ok) {
    throw new Error(`Ổ đĩa sắp hết dung lượng trống (còn ${(disk.freeBytes / (1024 * 1024)).toFixed(0)} MB).`);
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z').replace('T', '-');
  const id = `bk_${site.name}_${stamp}`;
  const zipName = `${id}.zip`;
  const zipPath = path.join(paths.backups, zipName);
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-bk-'));
  const junctions = [];
  let dbFileName = '';
  let dbExported = '';

  try {
    onProgress?.({ stage: 'prepare', percent: 10, label: 'Đang chuẩn bị dữ liệu backup…' });
    if (backupType === 'full' || backupType === 'source') {
      if (!fs.existsSync(site.directory)) throw new Error('Không tìm thấy thư mục dự án.');
      onProgress?.({ stage: 'source', percent: 30, label: 'Đang sao chép mã nguồn (bỏ qua Junction dùng chung)…' });
      copyTreeRecordJunctions(site.directory, path.join(stageDir, 'source'), junctions, '', skipCache);
    }
    if ((backupType === 'full' || backupType === 'database') && site.dbName && dbApi) {
      onProgress?.({ stage: 'database', percent: 60, label: `Đang export database ${site.dbName}…` });
      dbFileName = `${site.dbName}.sql`;
      await dbApi.backup(site.dbName, path.join(stageDir, dbFileName));
      dbExported = site.dbName;
    }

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

    const sizeBytes = fs.statSync(zipPath).size;
    const sha256 = sha256File(zipPath);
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

    onProgress?.({ stage: 'done', percent: 100, label: 'Đã tạo backup thành công.' });
    return entry;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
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
  if (!fs.existsSync(fullPath)) return { id, ok: false, reason: 'Không tìm thấy file ZIP trên ổ đĩa.' };
  const currentHash = sha256File(fullPath);
  if (item.sha256 && currentHash !== item.sha256) {
    return { id, ok: false, reason: 'Checksum SHA-256 không khớp (file có thể đã hỏng).' };
  }
  try {
    const { stdout } = await runFile('tar.exe', ['-tf', fullPath], { windowsHide: true, timeout: 60000 });
    const count = stdout.split(/\r?\n/).filter(Boolean).length;
    return { id, ok: count > 0, entries: count, sha256: currentHash };
  } catch (err) {
    return { id, ok: false, reason: 'Không đọc được cấu trúc ZIP: ' + err.message };
  }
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
        await dbApi.restore(dbTarget, sqlPath);
        restoredDb = dbTarget;
      }
    }

    return { backupId, project: destName, destDir, restoredDb };
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

function loadBackupSchedule(file) {
  const def = { enabled: false, intervalHours: 24, retention: 10, lastRunAt: '' };
  if (!file || !fs.existsSync(file)) return def;
  try {
    return { ...def, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    return def;
  }
}

function saveBackupSchedule(file, value = {}) {
  const next = {
    enabled: Boolean(value.enabled),
    intervalHours: Math.max(1, Math.min(720, Number(value.intervalHours) || 24)),
    retention: Math.max(1, Math.min(100, Number(value.retention) || 10)),
    lastRunAt: typeof value.lastRunAt === 'string' ? value.lastRunAt : ''
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

module.exports = {
  checkFreeDisk,
  createBackup,
  listBackups,
  verifyBackup,
  deleteBackup,
  restoreBackup,
  loadBackupSchedule,
  saveBackupSchedule
};
