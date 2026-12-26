const fs = require('node:fs');
const path = require('node:path');
const { dialog, shell } = require('electron');
const { isRecord } = require('./electron');
const activityMod = require('./activity');
const telemetryMod = require('./telemetry');
const phpConfigMod = require('./php-config');
const projectsMod = require('./projects');
const backupMod = require('./backup');
const nasaniMod = require('./nasani');
const terminalHub = require('./terminal-hub');
const gitMod = require('./git');
const dbMod = require('./database');
const editorMod = require('./editor');
const phpEnvMod = require('./php-env');
const phpLogsMod = require('./php-logs');
const { prepareTerminal } = require('./terminal');
const { defaults: defaultSettings } = require('./settings');

function registerExtraIpc(ctx) {
  const {
    ipcMain,
    respond,
    exclusive,
    send,
    getWindow,
    paths,
    root,
    settings,
    getServices,
    getRegistry,
    manager,
    sites,
    databaseApi,
    getConfigPathMap,
    getDeploy,
    requireVip,
    saveSettings,
    jobQueue,
    backupScheduler,
    startService,
    applySiteConfig,
    isInstalled,
    getTerminal
  } = ctx;

  const logActivity = entry => {
    try { activityMod.appendActivity(paths.activity, entry); } catch {}
  };

  const findSite = name => {
    const list = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const site = list.find(s => s.name === name);
    if (!site) throw new Error(`Không tìm thấy dự án "${name}".`);
    return site;
  };

  const phpDirFor = phpId => {
    const services = getServices();
    const rt = services.get(phpId || settings.phpRuntime);
    return rt?.installDir ? path.resolve(root, rt.installDir) : path.join(paths.bin, 'php', phpId || settings.phpRuntime);
  };

  ipcMain.handle('telemetry:system', respond(() => telemetryMod.getSystemMetrics(root)));

  ipcMain.handle('telemetry:services', respond(async () => {
    const services = getServices();
    const pids = [];
    const meta = {};
    for (const [id] of services) {
      const rt = manager.getServiceRuntime(id);
      meta[id] = rt;
      if (rt.pid) pids.push(rt.pid);
    }
    const procs = await telemetryMod.getProcessMetrics(pids);
    const out = {};
    for (const [id, rt] of Object.entries(meta)) {
      out[id] = {
        ...rt,
        ramBytes: rt.pid ? (procs[rt.pid]?.ramBytes || 0) : 0,
        cpuSec: rt.pid ? (procs[rt.pid]?.cpuSec || 0) : 0
      };
    }
    return out;
  }));

  ipcMain.handle('telemetry:storage', respond(value => telemetryMod.getStorageStats(paths, Boolean(value?.force))));

  ipcMain.handle('telemetry:ports', respond(async () => {
    const ports = [
      Number(settings.apachePort || 80),
      Number(settings.apacheSslPort || 443),
      Number(settings.mysqlPort || 3306),
      1025,
      8025,
      6379,
      8088
    ];
    return telemetryMod.getPortConflicts(ports);
  }));

  ipcMain.handle('activity:list', respond(value => activityMod.listActivities(paths.activity, value?.limit || 50)));
  ipcMain.handle('activity:clear', respond(() => activityMod.clearActivities(paths.activity)));

  ipcMain.handle('php:extensions:list', respond(value => {
    const phpDir = phpDirFor(value?.phpId || settings.phpRuntime);
    return { phpId: value?.phpId || settings.phpRuntime, extensions: phpConfigMod.listPhpExtensions(phpDir) };
  }));

  ipcMain.handle('php:extensions:set', respond(value => {
    const req = isRecord(value) ? value : {};
    const phpDir = phpDirFor(req.phpId || settings.phpRuntime);
    const extensions = phpConfigMod.setPhpExtension(phpDir, req.name, Boolean(req.enabled));
    logActivity({ category: 'php', action: req.enabled ? 'Bật extension' : 'Tắt extension', target: `${req.phpId || settings.phpRuntime}: ${req.name}`, status: 'ok' });
    return { phpId: req.phpId || settings.phpRuntime, extensions };
  }));

  ipcMain.handle('config:read', respond(value => {
    const key = typeof value === 'string' ? value : value?.key;
    const file = getConfigPathMap()[key];
    if (!file) throw new Error('Khóa tệp cấu hình không hợp lệ.');
    return { key, ...phpConfigMod.readEditableConfig(file) };
  }));

  ipcMain.handle('config:write', respond(value => {
    const req = isRecord(value) ? value : {};
    const file = getConfigPathMap()[req.key];
    if (!file) throw new Error('Khóa tệp cấu hình không hợp lệ.');
    const res = phpConfigMod.writeEditableConfig(file, req.content);
    logActivity({ category: 'config', action: 'Lưu cấu hình', target: req.key, status: 'ok' });
    return res;
  }));

  ipcMain.handle('node:versions', respond(() => {
    const base = path.join(paths.bin, 'nodejs');
    if (!fs.existsSync(base)) return ['node22'];
    const found = fs.readdirSync(base, { withFileTypes: true })
      .filter(e => e.isDirectory() && fs.existsSync(path.join(base, e.name, 'node.exe')))
      .map(e => e.name);
    return found.length ? found : ['node22'];
  }));

  ipcMain.handle('diagnostics:export', respond(async () => {
    const result = await dialog.showSaveDialog(getWindow(), {
      defaultPath: path.join(root, `mystack-diagnostics-${Date.now()}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      settings: { ...settings, vipKey: settings.vipKey ? '[REDACTED]' : '' },
      system: telemetryMod.getSystemMetrics(root),
      storage: telemetryMod.getStorageStats(paths),
      services: getRegistry().services.map(s => ({ id: s.id, name: s.name, state: manager.state(s.id), runtime: manager.getServiceRuntime(s.id) })),
      recentActivity: activityMod.listActivities(paths.activity, 50)
    };
    fs.writeFileSync(result.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return { filePath: result.filePath };
  }));

  ipcMain.handle('settings:resetModule', respond(value => {
    const moduleKey = typeof value === 'string' ? value : value?.module;
    if (moduleKey === 'ui') {
      const next = { ...settings, theme: defaultSettings.theme, compactMode: false, sidebarCollapsed: false, pinnedNav: [] };
      Object.assign(settings, saveSettings(paths.settings, next));
      return settings;
    }
    if (moduleKey === 'ports') {
      if (manager.children.size) throw new Error('Dừng dịch vụ trước khi đặt lại cổng.');
      const next = { ...settings, apachePort: defaultSettings.apachePort, apacheSslPort: defaultSettings.apacheSslPort, mysqlPort: defaultSettings.mysqlPort };
      Object.assign(settings, saveSettings(paths.settings, next));
      return settings;
    }
    if (moduleKey === 'activity') {
      activityMod.clearActivities(paths.activity);
      return true;
    }
    throw new Error('Module không hợp lệ.');
  }));

  ipcMain.handle('project:detail', respond(async value => {
    const name = typeof value === 'string' ? value : value?.name;
    const site = findSite(name);
    const env = projectsMod.readProjectEnv(site.directory);
    const sizeBytes = telemetryMod.getDirectorySizeSafe(site.directory, 15000);
    let gitStatus = { isRepo: false, branch: '', files: [] };
    if (site.hasGit) {
      try { gitStatus = await gitMod.getStatus(site.directory); } catch {}
    }
    let nasaniInfo = null;
    if (site.type === 'nasani') {
      try { nasaniInfo = nasaniMod.inspectProject(site.directory); } catch {}
    }
    const backups = backupMod.listBackups(paths).filter(b => b.project === site.name);
    let tables = [];
    if (site.dbName) {
      try { tables = await databaseApi().tables(site.dbName); } catch {}
    }
    return { site, env, sizeBytes, gitStatus, nasaniInfo, backups, tables };
  }));

  ipcMain.handle('project:env:read', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return projectsMod.readProjectEnv(site.directory);
  }));

  ipcMain.handle('project:env:write', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const res = projectsMod.writeProjectEnv(site.directory, req.content);
    logActivity({ category: 'project', action: 'Cập nhật .env', target: site.name, status: 'ok' });
    return res;
  }));

  ipcMain.handle('project:clone', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const dbApi = req.cloneDb ? databaseApi() : null;
    const res = await projectsMod.cloneProject({
      paths,
      settings,
      services: getServices(),
      sourceName: req.sourceName,
      targetName: req.targetName,
      targetParent: req.targetParent || '',
      cloneDb: Boolean(req.cloneDb),
      speedMode: req.speedMode || 'turbo',
      dbApi
    });
    logActivity({ category: 'project', action: 'Nhân bản dự án', target: `${req.sourceName} → ${res.siteName}`, status: 'ok' });
    return res;
  })));

  ipcMain.handle('project:rename', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const res = projectsMod.renameProject({
      paths,
      settings,
      services: getServices(),
      oldName: req.oldName,
      newName: req.newName,
      renameFolder: Boolean(req.renameFolder)
    });
    logActivity({ category: 'project', action: 'Đổi tên dự án', target: `${req.oldName} → ${res.newName}`, status: 'ok' });
    return res;
  })));

  ipcMain.handle('project:composer', respond(value => {
    const req = isRecord(value) ? value : {};
    const args = Array.isArray(req.args) ? req.args : ['install'];
    return projectsMod.runComposerCommand(paths, settings, getServices(), req.name, args, chunk => {
      send('scaffold-progress', { stage: 'composer', label: chunk.trim().slice(0, 140), percent: 95 });
    });
  }));

  ipcMain.handle('project:markOpened', respond(value => {
    const name = typeof value === 'string' ? value : value?.name;
    return sites.set(paths.sites, paths.www, settings, getServices(), { name, lastOpenedAt: new Date().toISOString() });
  }));

  ipcMain.handle('project:bulkAction', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const names = Array.isArray(req.names) ? req.names : [];
    const action = String(req.action || '');
    const results = [];
    for (const name of names) {
      if (action === 'clearCache') {
        const site = findSite(name);
        results.push({ name, ...sites.clearSiteCache(site.directory) });
      } else if (action === 'enable') {
        sites.set(paths.sites, paths.www, settings, getServices(), { name, enabled: true });
        results.push({ name, ok: true });
      } else if (action === 'disable') {
        sites.set(paths.sites, paths.www, settings, getServices(), { name, enabled: false });
        results.push({ name, ok: true });
      } else if (action === 'archive') {
        sites.set(paths.sites, paths.www, settings, getServices(), { name, archived: true });
        results.push({ name, ok: true });
      } else if (action === 'unarchive') {
        sites.set(paths.sites, paths.www, settings, getServices(), { name, archived: false });
        results.push({ name, ok: true });
      } else if (action === 'setPhp' && req.php) {
        sites.set(paths.sites, paths.www, settings, getServices(), { name, php: req.php });
        results.push({ name, ok: true });
      }
    }
    logActivity({ category: 'project', action: `Hàng loạt: ${action}`, target: `${names.length} dự án`, status: 'ok' });
    return results;
  })));

  ipcMain.handle('presets:list', respond(() => projectsMod.loadPresets(paths.presets)));
  ipcMain.handle('presets:save', respond(value => projectsMod.savePreset(paths.presets, isRecord(value) ? value : {})));
  ipcMain.handle('presets:remove', respond(id => projectsMod.removePreset(paths.presets, id)));

  ipcMain.handle('database:listDetailed', respond(() => databaseApi().listDetailed()));

  ipcMain.handle('database:clone', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const res = await databaseApi().cloneDatabase(req.source, req.target, p => send('database-progress', { operation: 'clone', ...p }));
    dbMod.appendDbHistory(paths.dbHistory, { operation: 'clone', database: `${req.source} → ${req.target}`, bytes: res.bytes, status: 'ok' });
    logActivity({ category: 'database', action: 'Clone database', target: `${req.source} → ${req.target}`, status: 'ok' });
    return res;
  })));

  ipcMain.handle('database:export', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const mode = ['both', 'schema', 'data'].includes(req.mode) ? req.mode : 'both';
    const fileName = dbMod.backupFilename(req.name).replace(/\.sql$/, `-${mode}.sql`);
    const file = path.join(paths.backups, fileName);
    const res = await databaseApi().exportDatabase(req.name, file, { mode }, p => send('database-progress', { operation: 'export', ...p }));
    dbMod.appendDbHistory(paths.dbHistory, { operation: `export:${mode}`, database: req.name, file: path.relative(root, res.file), bytes: res.bytes, status: 'ok' });
    logActivity({ category: 'database', action: `Export DB (${mode})`, target: req.name, status: 'ok' });
    return { ...res, file: path.relative(root, res.file) };
  })));

  ipcMain.handle('database:query', respond(value => {
    const req = isRecord(value) ? value : {};
    return databaseApi().executeQuery(req.name, req.sql, { allowWrite: Boolean(req.allowWrite) });
  }));

  ipcMain.handle('database:compare', respond(value => {
    const req = isRecord(value) ? value : {};
    return databaseApi().compareSchemas(req.dbA, req.dbB);
  }));

  ipcMain.handle('database:replacePreview', respond(value => {
    const req = isRecord(value) ? value : {};
    return databaseApi().previewDomainReplace(req.name, req.oldDomain, req.newDomain);
  }));

  ipcMain.handle('database:replaceExecute', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const api = databaseApi();
    let backupFile = '';
    if (req.backupFirst !== false) {
      backupFile = await api.backup(req.name, path.join(paths.backups, `pre-replace-${dbMod.backupFilename(req.name)}`));
    }
    const res = await api.replaceDomain(req.name, req.oldDomain, req.newDomain);
    dbMod.appendDbHistory(paths.dbHistory, { operation: 'replace_domain', database: req.name, detail: `${req.oldDomain} → ${req.newDomain} (${res.totalRows} dòng)`, status: 'ok' });
    logActivity({ category: 'database', action: 'Thay thế domain DB', target: req.name, status: 'ok' });
    return { ...res, backupFile: backupFile ? path.relative(root, backupFile) : '' };
  })));

  ipcMain.handle('database:restoreFile', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const file = dbMod.validateSqlFile(req.filePath);
    const api = databaseApi();
    let safetyBackup = '';
    if (req.backupFirst) {
      const exists = await api.exists(req.name).catch(() => false);
      if (exists) {
        safetyBackup = await api.backup(req.name, path.join(paths.backups, `pre-restore-${dbMod.backupFilename(req.name)}`));
      }
    }
    await api.restore(req.name, file, p => send('database-progress', { operation: 'restore', ...p }));
    const bytes = fs.statSync(file).size;
    dbMod.appendDbHistory(paths.dbHistory, { operation: 'restore', database: req.name, file: path.basename(file), bytes, status: 'ok' });
    logActivity({ category: 'database', action: 'Phục hồi DB', target: req.name, status: 'ok', detail: path.basename(file) });
    return { name: req.name, file: path.basename(file), safetyBackup: safetyBackup ? path.relative(root, safetyBackup) : '' };
  })));

  ipcMain.handle('database:history', respond(value => dbMod.listDbHistory(paths.dbHistory, value?.limit || 50)));

  ipcMain.handle('backup:list', respond(() => backupMod.listBackups(paths)));

  ipcMain.handle('backup:create', respond(async value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const queued = jobQueue.enqueue({
      type: 'backup',
      project: site.name,
      label: `Sao lưu ${site.name} (${req.type || 'full'})`,
      dedupeKey: `manual-backup:${site.name}`,
      cancellable: true,
      meta: {
        backupType: req.type || 'full',
        note: req.note || '',
        retention: settings.backupRetention || 10
      },
      runner: async ctx => {
        let dbApi = null;
        if (req.type !== 'source' && site.dbName) {
          try { dbApi = databaseApi(); } catch {}
        }
        const entry = await backupMod.createBackup({
          paths,
          site,
          dbApi,
          type: req.type || 'full',
          note: req.note || '',
          retention: req.retention || settings.backupRetention || 10,
          signal: ctx.signal,
          onProgress: p => {
            send('backup-progress', p);
            ctx.setProgress({ percent: p.percent, stage: p.stage, message: p.label });
          }
        });
        logActivity({ category: 'backup', action: `Tạo backup (${entry.type})`, target: site.name, status: 'ok' });
        return entry;
      }
    });
    return queued.promise;
  }));

  ipcMain.handle('backup:verify', respond(value => backupMod.verifyBackup(paths, typeof value === 'string' ? value : value?.id)));

  ipcMain.handle('backup:testRestore', respond(async value => {
    const req = isRecord(value) ? value : { id: typeof value === 'string' ? value : '' };
    const id = String(req.id || '').trim();
    const queued = jobQueue.enqueue({
      type: 'backup_test',
      project: id,
      label: `Thử phục hồi backup ${id}`,
      dedupeKey: `backup-test:${id}`,
      cancellable: false,
      meta: { backupId: id },
      runner: async ctx => {
        let dbApi = null;
        try { dbApi = databaseApi(); } catch {}
        const report = await backupMod.testRestoreBackup({
          paths,
          backupId: id,
          dbApi,
          requireDb: Boolean(req.requireDb),
          onProgress: p => {
            send('backup-progress', p);
            ctx.setProgress({ percent: p.percent, stage: p.stage, message: p.label });
          }
        });
        logActivity({
          category: 'backup',
          action: 'Thử phục hồi backup',
          target: report.project || id,
          status: report.ok ? 'ok' : 'error',
          detail: `${report.fileCount} file, ${report.tableCount} bảng`
        });
        return report;
      }
    });
    return queued.promise;
  }));

  ipcMain.handle('backup:restore', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    let dbApi = null;
    try { dbApi = databaseApi(); } catch {}
    const res = await backupMod.restoreBackup({
      paths,
      settings,
      services: getServices(),
      backupId: req.id,
      targetMode: req.targetMode || 'original',
      targetName: req.targetName || '',
      dbApi,
      backupBeforeOverwrite: req.backupBeforeOverwrite !== false,
      sitesMod: sites
    });
    logActivity({ category: 'backup', action: 'Phục hồi backup', target: res.project, status: 'ok' });
    return res;
  })));

  ipcMain.handle('backup:delete', respond(value => {
    const id = typeof value === 'string' ? value : value?.id;
    const res = backupMod.deleteBackup(paths, id);
    logActivity({ category: 'backup', action: 'Xóa backup', target: id, status: 'info' });
    return res;
  }));

  ipcMain.handle('backup:schedule:get', respond(() => backupMod.loadBackupSchedule(paths.backupSchedule)));
  ipcMain.handle('backup:schedule:set', respond(value => {
    const saved = backupMod.saveBackupSchedule(paths.backupSchedule, isRecord(value) ? value : {});
    send('backup-schedule-update', saved);
    try { backupScheduler?.tick(); } catch {}
    return saved;
  }));
  ipcMain.handle('backup:schedule:runNow', respond(value => {
    const project = typeof value === 'string' ? value : value?.project;
    if (!backupScheduler) throw new Error('Bộ lập lịch backup chưa sẵn sàng.');
    const res = backupScheduler.runNow(project);
    return { project: res.project, jobId: res.jobId, deduplicated: res.deduplicated };
  }));

  ipcMain.handle('nasani:inspect', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return nasaniMod.inspectProject(site.directory);
  }));

  ipcMain.handle('nasani:clearThumbs', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const res = nasaniMod.clearThumbs(site.directory, req.subfolder || '');
    logActivity({ category: 'nasani', action: 'Dọn thumbs', target: `${site.name}/${res.target}`, status: 'ok' });
    return res;
  }));

  ipcMain.handle('nasani:switchDomain', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const res = nasaniMod.switchDomain(site.directory, { mode: req.mode, url: req.url, sitePath: req.sitePath });
    logActivity({ category: 'nasani', action: 'Chuyển domain .env', target: site.name, status: 'ok' });
    return res;
  }));

  ipcMain.handle('nasani:configs:list', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return nasaniMod.listTypeConfigs(site.directory);
  }));

  ipcMain.handle('nasani:configs:read', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return nasaniMod.readTypeConfig(site.directory, req.file);
  }));

  ipcMain.handle('nasani:configs:write', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const res = nasaniMod.writeTypeConfig(site.directory, req.file, req.content);
    logActivity({ category: 'nasani', action: 'Sửa config', target: `${site.name}/${req.file}`, status: 'ok' });
    return res;
  }));

  let activeNasaniBatch = null;

  ipcMain.handle('nasani:validate', respond(async value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    let dbApi = null;
    try { dbApi = databaseApi(); } catch {}
    const report = await nasaniMod.validateProject({
      directory: site.directory,
      dbApi,
      dbName: req.dbName || site.dbName || '',
      projectName: site.name
    });
    nasaniMod.saveValidationReport(paths.nasaniReports, report);
    logActivity({
      category: 'nasani',
      action: 'Kiểm tra dự án',
      target: `${site.name} (${report.score}/100)`,
      status: report.summary.error ? 'warn' : (report.dbCoverage?.complete ? 'ok' : 'warn')
    });
    return report;
  }));

  ipcMain.handle('nasani:batchPrepare', respond(value => {
    const req = isRecord(value) ? value : {};
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const nameFilter = Array.isArray(req.names) && req.names.length
      ? new Set(req.names.map(n => String(n || '').trim()).filter(Boolean))
      : null;
    const selected = nameFilter ? allSites.filter(s => nameFilter.has(s.name)) : allSites;
    return selected.map(s => nasaniMod.checkNasaniCompatibility(s));
  }));

  ipcMain.handle('nasani:batchStart', respond(value => {
    const req = isRecord(value) ? value : {};
    if (activeNasaniBatch && activeNasaniBatch.batch?.status === 'running') {
      throw new Error('Đang có phiên quét hàng loạt NASANI đang chạy.');
    }
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const names = Array.isArray(req.names) ? req.names.map(n => String(n || '').trim()).filter(Boolean) : [];
    const selected = names.length ? allSites.filter(s => names.includes(s.name)) : allSites;
    if (!selected.length) throw new Error('Chọn ít nhất 1 dự án để quét.');

    const targets = selected.map(s => nasaniMod.checkNasaniCompatibility(s));
    const batchState = {
      jobId: '',
      stopRequested: false,
      batch: {
        batchId: '',
        status: 'running',
        startedAt: new Date().toISOString(),
        finishedAt: '',
        total: targets.length,
        compatibleTotal: targets.filter(t => t.compatible).length,
        skippedCount: targets.filter(t => !t.compatible).length,
        completedCount: 0,
        stoppedCount: 0,
        failedCount: 0,
        currentProject: '',
        stopRequested: false,
        items: targets.map(t => ({
          name: t.name,
          directory: t.directory,
          database: t.database || '',
          type: t.type || '',
          compatible: t.compatible,
          status: t.compatible ? 'queued' : 'skipped',
          reason: t.reason || '',
          scanId: '',
          score: null,
          errorCount: 0,
          warnCount: 0,
          okCount: 0,
          fixableCount: 0,
          dbStatus: t.compatible ? 'pending' : 'skipped',
          cleanupUploadsLocked: false,
          categories: {},
          checkedAt: ''
        }))
      }
    };
    activeNasaniBatch = batchState;

    const queued = jobQueue.enqueue({
      type: 'nasani_batch_scan',
      project: `${targets.length} dự án`,
      label: `Quét NASANI hàng loạt (${targets.length} dự án)`,
      dedupeKey: 'nasani-batch-scan',
      cancellable: true,
      meta: { total: targets.length, compatible: targets.filter(t => t.compatible).length },
      runner: async ctx => {
        let dbApi = null;
        try { dbApi = databaseApi(); } catch {}
        const result = await nasaniMod.runBatchScan({
          targets,
          shouldStop: () => batchState.stopRequested || ctx.signal.aborted,
          validateOne: async item => {
            const report = await nasaniMod.validateProject({
              directory: item.directory,
              dbApi,
              dbName: item.database || '',
              projectName: item.name
            });
            nasaniMod.saveValidationReport(paths.nasaniReports, report);
            return report;
          },
          onProgress: snapshot => {
            batchState.batch = snapshot;
            ctx.setProgress({
              percent: snapshot.percent,
              stage: snapshot.status,
              message: snapshot.message
            });
            send('nasani-batch-progress', snapshot);
          }
        });
        batchState.batch = result;
        send('nasani-batch-progress', { ...result, percent: 100 });
        logActivity({
          category: 'nasani',
          action: result.status === 'stopped' ? 'Dừng quét NASANI hàng loạt' : 'Quét NASANI hàng loạt',
          target: `${result.completedCount}/${result.compatibleTotal} dự án`,
          status: result.failedCount ? 'warn' : 'ok',
          detail: `Bỏ qua ${result.skippedCount}, dừng ${result.stoppedCount}`
        });
        return result;
      }
    });

    batchState.jobId = queued.job.id;
    queued.promise.catch(() => {});
    return { jobId: queued.job.id, deduplicated: queued.deduplicated, batch: batchState.batch };
  }));

  ipcMain.handle('nasani:batchStop', respond(() => {
    if (!activeNasaniBatch) return { stopping: false, batch: null };
    activeNasaniBatch.stopRequested = true;
    if (activeNasaniBatch.batch) {
      activeNasaniBatch.batch.stopRequested = true;
      send('nasani-batch-progress', {
        ...activeNasaniBatch.batch,
        stopRequested: true,
        message: 'Đang chờ dự án hiện tại hoàn tất để dừng…'
      });
    }
    if (activeNasaniBatch.jobId) {
      try { jobQueue.cancel(activeNasaniBatch.jobId); } catch {}
    }
    return { stopping: true, batch: activeNasaniBatch.batch };
  }));

  ipcMain.handle('nasani:batchStatus', respond(() => activeNasaniBatch?.batch || null));

  ipcMain.handle('nasani:reports:list', respond(value => {
    const req = isRecord(value) ? value : {};
    return nasaniMod.listValidationReports(paths.nasaniReports, {
      project: req.project || '',
      limit: req.limit || 100
    });
  }));

  ipcMain.handle('nasani:reports:get', respond(value => {
    const scanId = typeof value === 'string' ? value : value?.scanId;
    return nasaniMod.loadValidationReport(paths.nasaniReports, scanId);
  }));

  ipcMain.handle('nasani:reports:compare', respond(value => {
    const req = isRecord(value) ? value : {};
    const baseReport = nasaniMod.loadValidationReport(paths.nasaniReports, req.baseScanId);
    const targetReport = nasaniMod.loadValidationReport(paths.nasaniReports, req.targetScanId);
    return nasaniMod.compareValidationReports(baseReport, targetReport);
  }));

  ipcMain.handle('nasani:fixPreview', respond(async value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const dbApi = databaseApi();
    const report = await nasaniMod.validateProject({
      directory: site.directory,
      dbApi,
      dbName: req.dbName || site.dbName || '',
      projectName: site.name
    });
    nasaniMod.saveValidationReport(paths.nasaniReports, report);
    return { report, fixes: nasaniMod.previewNasaniFixes(report) };
  }));

  ipcMain.handle('nasani:fixPreviewRecords', respond(async value => {
    const req = isRecord(value) ? value : {};
    const entries = [];
    if (Array.isArray(req.scanIds) && req.scanIds.length) {
      for (const scanId of req.scanIds) {
        try {
          const report = nasaniMod.loadValidationReport(paths.nasaniReports, scanId);
          entries.push({
            project: report.project,
            directory: report.directory,
            database: report.database,
            report
          });
        } catch {}
      }
    } else if (Array.isArray(req.names) && req.names.length) {
      const dbApi = databaseApi();
      for (const name of req.names) {
        const site = findSite(name);
        const report = await nasaniMod.validateProject({
          directory: site.directory,
          dbApi,
          dbName: site.dbName || '',
          projectName: site.name
        });
        nasaniMod.saveValidationReport(paths.nasaniReports, report);
        entries.push({
          project: site.name,
          directory: site.directory,
          database: report.database,
          report
        });
      }
    } else if (req.report && isRecord(req.report)) {
      entries.push({
        project: req.report.project || '',
        directory: req.report.directory || '',
        database: req.report.database || '',
        report: req.report
      });
    }
    return nasaniMod.previewRecordFixes(entries);
  }));

  ipcMain.handle('nasani:fixApply', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const res = await nasaniMod.applyNasaniFixes({
      directory: site.directory,
      dbApi: databaseApi(),
      dbName: req.dbName || site.dbName || '',
      fixIds: Array.isArray(req.fixIds) ? req.fixIds : [],
      backupsDir: paths.backups
    });
    logActivity({ category: 'nasani', action: 'Sửa lỗi tự động', target: site.name, status: 'ok', detail: res.applied.join('; ') });
    return { ...res, backupFile: res.backupFile ? path.relative(root, res.backupFile) : '' };
  })));

  ipcMain.handle('nasani:fixApplyRecords', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const selectedRecords = Array.isArray(req.records) ? req.records : [];
    const scanMap = isRecord(req.previousScanIds) ? req.previousScanIds : {};
    const projectNames = Array.isArray(req.projectsToRescan) && req.projectsToRescan.length
      ? req.projectsToRescan
      : [...new Set(selectedRecords.flatMap(r => Array.isArray(r.projects) ? r.projects : []))];
    const projectsToRescan = [];
    for (const pName of projectNames) {
      let site;
      try { site = findSite(pName); } catch { continue; }
      let previousReport = null;
      const scanId = scanMap[pName];
      if (scanId) {
        try { previousReport = nasaniMod.loadValidationReport(paths.nasaniReports, scanId); } catch {}
      }
      if (!previousReport) {
        const latest = nasaniMod.listValidationReports(paths.nasaniReports, { project: pName, limit: 1 })[0];
        if (latest?.scanId) {
          try { previousReport = nasaniMod.loadValidationReport(paths.nasaniReports, latest.scanId); } catch {}
        }
      }
      projectsToRescan.push({
        project: site.name,
        directory: site.directory,
        database: previousReport?.database || site.dbName || '',
        previousReport
      });
    }
    const res = await nasaniMod.applyRecordFixes({
      dbApi: databaseApi(),
      selectedRecords,
      backupsDir: paths.backups,
      projectsToRescan,
      reportsDir: paths.nasaniReports
    });
    logActivity({
      category: 'nasani',
      action: 'Sửa bản ghi NASANICORE',
      target: `${res.applied.length} đã sửa, ${res.skipped.length} bỏ qua`,
      status: res.skipped.length ? 'warn' : 'ok',
      detail: res.backups.map(b => b.database).join(', ')
    });
    return {
      ...res,
      backups: res.backups.map(b => ({ ...b, file: path.relative(root, b.file) }))
    };
  })));

  ipcMain.handle('nasani:cleanUploads', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const latest = nasaniMod.listValidationReports(paths.nasaniReports, { project: site.name, limit: 1 })[0];
    const coverage = req.dbCoverage?.cleanupUploadsLocked
      ? req.dbCoverage
      : (latest?.cleanupUploadsLocked ? { cleanupUploadsLocked: true, cleanupUploadsLockReason: 'Đã khóa dọn ảnh thừa vì dữ liệu DB chưa được kiểm tra đầy đủ ở lần quét gần nhất.' } : null);
    const res = nasaniMod.cleanUnusedUploads(
      site.directory,
      Array.isArray(req.files) ? req.files : [],
      { dbCoverage: coverage }
    );
    logActivity({ category: 'nasani', action: 'Dọn ảnh thừa', target: site.name, status: 'ok', detail: `${res.removed} file` });
    return res;
  }));

  ipcMain.handle('nasani:exportReport', respond(async value => {
    const req = isRecord(value) ? value : {};
    const format = req.format === 'json' ? 'json' : 'markdown';
    const ext = format === 'json' ? 'json' : 'md';
    const prefix = req.diff ? 'nasani-compare' : 'nasani-report';
    const result = await dialog.showSaveDialog(getWindow(), {
      defaultPath: path.join(root, `${prefix}-${Date.now()}.${ext}`),
      filters: [{ name: format.toUpperCase(), extensions: [ext] }]
    });
    if (result.canceled || !result.filePath) return null;
    const text = req.diff
      ? nasaniMod.formatComparisonReport(req.diff, format)
      : nasaniMod.formatValidationReport(req.report, format);
    fs.writeFileSync(result.filePath, text, 'utf8');
    return { filePath: result.filePath };
  }));

  ipcMain.handle('nasani:seedRun', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    const targetDb = req.dbName || site.dbName;
    if (!targetDb) throw new Error('Dự án chưa liên kết database.');
    const sqlPath = path.resolve(paths.sqlSamples, path.basename(String(req.sqlFile || '')));
    if (!fs.existsSync(sqlPath)) throw new Error('Không tìm thấy file SQL mẫu trong data/sql_samples.');
    const api = databaseApi();
    if (req.backupFirst !== false) {
      await api.backup(targetDb, path.join(paths.backups, `pre-seed-${dbMod.backupFilename(targetDb)}`)).catch(() => {});
    }
    await api.restore(targetDb, sqlPath);
    logActivity({ category: 'nasani', action: 'Seed SQL mẫu', target: `${targetDb} ← ${path.basename(sqlPath)}`, status: 'ok' });
    return { database: targetDb, sqlFile: path.basename(sqlPath) };
  })));

  ipcMain.handle('deploy:precheck', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const deployMod = getDeploy();
    let files = [];
    if (req.projectDir) {
      try {
        const preview = await deployMod.previewDeploy({
          projectDir: path.resolve(req.projectDir),
          profileId: req.profileId || '',
          manifestsDir: path.join(paths.data, 'deploy-manifests'),
          options: isRecord(req.options) ? req.options : {}
        });
        files = deployMod.filterByQuickMode(preview.files || [], req.quickMode || 'full');
      } catch {}
    }
    return deployMod.runPreDeployChecks({
      projectDir: req.projectDir ? path.resolve(req.projectDir) : '',
      ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
      dbConfig: isRecord(req.dbConfig) ? req.dbConfig : {},
      options: isRecord(req.options) ? req.options : {},
      files
    });
  }));

  ipcMain.handle('deploy:compare', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const deployMod = getDeploy();
    const projectDir = path.resolve(req.projectDir || '');
    const opts = isRecord(req.options) ? req.options : {};
    const collected = deployMod.collectUploadFiles(projectDir, opts);
    const filtered = deployMod.filterByQuickMode(collected.files, req.quickMode || opts.quickMode || 'full');
    const manifestPath = deployMod.manifestFilePath(path.join(paths.data, 'deploy-manifests'), req.profileId || 'default', projectDir);
    const manifest = deployMod.loadManifest(manifestPath);
    return deployMod.compareLocalRemote({ files: filtered, manifest });
  }));

  ipcMain.handle('deploy:compareLive', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const deployMod = getDeploy();
    const projectDir = path.resolve(req.projectDir || '');
    const opts = isRecord(req.options) ? { ...req.options, quickMode: req.quickMode || req.options.quickMode || 'full' } : { quickMode: req.quickMode || 'full' };
    return deployMod.inspectRemoteChanges({
      projectDir,
      ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
      dbConfig: isRecord(req.dbConfig) ? req.dbConfig : {},
      options: opts,
      profileId: req.profileId || '',
      manifestsDir: path.join(paths.data, 'deploy-manifests'),
      baselinesDir: paths.deployBaselines
    });
  }));

  ipcMain.handle('deploy:inspectConflicts', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const deployMod = getDeploy();
    const projectDir = path.resolve(req.projectDir || '');
    const opts = isRecord(req.options) ? { ...req.options, quickMode: req.quickMode || req.options.quickMode || 'full' } : { quickMode: req.quickMode || 'full' };
    return deployMod.inspectDeployConflictsLive({
      projectDir,
      ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
      dbConfig: isRecord(req.dbConfig) ? req.dbConfig : {},
      options: opts,
      profileId: req.profileId || '',
      manifestsDir: path.join(paths.data, 'deploy-manifests'),
      baselinesDir: paths.deployBaselines
    });
  }));

  ipcMain.handle('deploy:conflictDiff', respond(value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().getConflictFileDiff(req.previewId, req.relPath);
  }));

  ipcMain.handle('deploy:history', respond(() => {
    requireVip();
    return getDeploy().loadDeployHistory(paths.deployHistory);
  }));

  ipcMain.handle('deploy:backups:clear', respond(() => {
    requireVip();
    const res = getDeploy().clearDeployBackups(paths.deployBackups, paths.deployHistory);
    logActivity({ category: 'deploy', action: 'Dọn bản sao deploy', target: `${res.removedCount} phiên`, status: 'ok' });
    return res;
  }));

  ipcMain.handle('deploy:rollback:preview', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    return getDeploy().previewRollback({
      deployId: req.deployId,
      ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
      backupsDir: paths.deployBackups
    });
  }));

  ipcMain.handle('deploy:rollback', respond(async value => {
    requireVip();
    const req = isRecord(value) ? value : {};
    const queued = jobQueue.enqueue({
      type: 'deploy_rollback',
      project: String(req.deployId || ''),
      label: `Khôi phục file phiên ${req.deployId || ''}`,
      dedupeKey: `rollback:${req.deployId || ''}`,
      cancellable: false,
      meta: {
        deployId: req.deployId || '',
        host: req.ftpConfig?.host || '',
        remotePath: req.ftpConfig?.remotePath || '',
        deleteNewFiles: Boolean(req.deleteNewFiles)
      },
      runner: async ctx => {
        const res = await getDeploy().rollbackDeploy({
          deployId: req.deployId,
          ftpConfig: isRecord(req.ftpConfig) ? req.ftpConfig : {},
          backupsDir: paths.deployBackups,
          baselinesDir: paths.deployBaselines,
          deleteNewFiles: Boolean(req.deleteNewFiles),
          confirmDeleteNewFiles: Boolean(req.confirmDeleteNewFiles),
          allowDrifted: Boolean(req.allowDrifted),
          onProgress: p => {
            send('deploy-progress', p);
            ctx.setProgress(p);
          }
        });
        logActivity({
          category: 'deploy',
          action: 'Khôi phục file phiên deploy',
          target: req.deployId,
          status: 'ok',
          detail: `${res.restoredCount} file khôi phục, ${res.deletedNewCount} file mới đã xóa`
        });
        return res;
      }
    });
    return queued.promise;
  }));

  ipcMain.handle('deploy:verifyUrl', respond(value => {
    const url = typeof value === 'string' ? value : value?.url;
    return getDeploy().verifyDeployedUrl(url);
  }));

  ipcMain.handle('deploy:sessions', respond(() => {
    requireVip();
    return getDeploy().listDeploySessions(paths.deploySessions);
  }));

  ipcMain.handle('term:create', respond(value => {
    const req = isRecord(value) ? value : {};
    return terminalHub.createSession({
      id: req.id,
      siteName: req.siteName || '',
      shellType: req.shellType === 'cmd' ? 'cmd' : 'powershell',
      paths,
      settings,
      services: getServices(),
      onOutput: payload => send('terminal-output', payload),
      onExit: payload => send('terminal-exit', payload)
    });
  }));

  ipcMain.handle('term:write', respond(value => {
    const req = isRecord(value) ? value : {};
    return terminalHub.writeSession(req.id, req.data);
  }));

  ipcMain.handle('term:close', respond(value => {
    const id = typeof value === 'string' ? value : value?.id;
    return terminalHub.closeSession(id);
  }));

  ipcMain.handle('term:commands:get', respond(() => terminalHub.loadTerminalCommands(paths.terminalCommands)));
  ipcMain.handle('term:commands:save', respond(value => terminalHub.saveTerminalCommands(paths.terminalCommands, isRecord(value) ? value : {})));

  ipcMain.handle('git:status', respond(async value => {
    const avail = await gitMod.isGitAvailable();
    if (!avail.ok) return { gitAvailable: false, isRepo: false, files: [] };
    const site = findSite(typeof value === 'string' ? value : value?.name);
    const st = await gitMod.getStatus(site.directory);
    return { gitAvailable: true, version: avail.version, ...st };
  }));

  ipcMain.handle('git:diff', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return gitMod.getDiff(site.directory, req.file || '');
  }));

  ipcMain.handle('git:branches', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return gitMod.getBranches(site.directory);
  }));

  ipcMain.handle('git:checkout', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return gitMod.checkoutBranch(site.directory, req.branch, Boolean(req.createNew));
  }));

  ipcMain.handle('git:commit', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return gitMod.commitChanges(site.directory, req.message, req.files).then(res => {
      logActivity({ category: 'git', action: 'Commit', target: `${site.name}: ${req.message}`, status: 'ok' });
      return res;
    });
  }));

  ipcMain.handle('git:pull', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return gitMod.pull(site.directory);
  }));

  ipcMain.handle('git:push', respond(value => {
    const site = findSite(typeof value === 'string' ? value : value?.name);
    return gitMod.push(site.directory);
  }));

  ipcMain.handle('git:log', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return gitMod.getLog(site.directory, req.limit || 30);
  }));

  ipcMain.handle('git:clone', respond(value => {
    const req = isRecord(value) ? value : {};
    const name = String(req.folderName || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
    if (!name) throw new Error('Tên thư mục không hợp lệ.');
    const dest = path.join(paths.www, name);
    return gitMod.cloneRepo(req.url, dest).then(res => {
      logActivity({ category: 'git', action: 'Clone repo', target: name, status: 'ok' });
      return res;
    });
  }));

  ipcMain.handle('git:gitignore', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return gitMod.createGitignore(site.directory, req.preset || site.type || 'php');
  }));

  ipcMain.handle('project:phpEnv:inspect', respond(async value => {
    const req = isRecord(value) ? value : { name: typeof value === 'string' ? value : '' };
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const site = allSites.find(s => s.name === req.name);
    if (!site) throw new Error(`Không tìm thấy dự án "${req.name}".`);
    return phpEnvMod.inspectSitePhpEnvironment({
      paths,
      settings,
      services: getServices(),
      site,
      allSites,
      runComposerCheck: site.type !== 'nasani'
    });
  }));

  ipcMain.handle('project:phpEnv:enableExt', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    if (req.confirmed !== true) {
      throw new Error('Cần xác nhận trước khi sửa file php.ini dùng chung.');
    }
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const site = allSites.find(s => s.name === req.name);
    if (!site) throw new Error(`Không tìm thấy dự án "${req.name}".`);
    const targetPhp = req.phpId || site.php || settings.phpRuntime;
    const phpDir = phpDirFor(targetPhp);
    phpConfigMod.setPhpExtension(phpDir, req.extension, true);
    if (manager.state('apache') === 'running') {
      await manager.stop('apache');
      await startService('apache');
    }
    logActivity({ category: 'php', action: 'Bật extension (từ kiểm tra môi trường)', target: `${targetPhp}: ${req.extension}`, status: 'ok' });
    return phpEnvMod.inspectSitePhpEnvironment({
      paths,
      settings,
      services: getServices(),
      site,
      allSites,
      runComposerCheck: site.type !== 'nasani'
    });
  })));

  ipcMain.handle('project:workspace:prefsGet', respond(value => {
    const name = typeof value === 'string' ? value : value?.name || '';
    return phpEnvMod.getSiteWorkspacePrefs(paths.workspacePrefs, name);
  }));

  ipcMain.handle('project:workspace:prefsSet', respond(value => {
    const req = isRecord(value) ? value : {};
    return phpEnvMod.saveWorkspacePrefs(paths.workspacePrefs, {
      siteName: req.name || '',
      prefs: isRecord(req.prefs) ? req.prefs : {},
      saveAsDefault: Boolean(req.saveAsDefault)
    });
  }));

  ipcMain.handle('project:workspace:reset', respond(value => {
    const id = typeof value === 'string' ? value : value?.sessionId || '';
    return phpEnvMod.resetLaunchSession(id);
  }));

  ipcMain.handle('project:workspace:start', respond(value => exclusive(async () => {
    const req = isRecord(value) ? value : {};
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    let site = allSites.find(s => s.name === req.name);
    if (!site) throw new Error(`Không tìm thấy dự án "${req.name}".`);
    const prefs = req.prefs
      ? phpEnvMod.saveWorkspacePrefs(paths.workspacePrefs, {
          siteName: site.name,
          prefs: req.prefs,
          saveAsDefault: Boolean(req.saveAsDefault)
        })
      : phpEnvMod.getSiteWorkspacePrefs(paths.workspacePrefs, site.name);
    let sessionId = typeof req.sessionId === 'string' && req.sessionId.trim() ? req.sessionId.trim() : '';
    if (!sessionId) {
      sessionId = phpEnvMod.createLaunchSession({ site, prefs }).sessionId;
    }
    const result = await phpEnvMod.runLaunchSession(sessionId, {
      site,
      settings,
      skipEnvCheck: Boolean(req.skipEnvCheck),
      inspectEnv: () => phpEnvMod.inspectSitePhpEnvironment({
        paths,
        settings,
        services: getServices(),
        site,
        allSites,
        runComposerCheck: site.type !== 'nasani'
      }),
      enableSite: async siteName => {
        if (typeof applySiteConfig === 'function') {
          await applySiteConfig({ name: siteName, enabled: true });
        } else {
          sites.set(paths.sites, paths.www, settings, getServices(), { name: siteName, enabled: true });
        }
        const refreshed = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime).find(s => s.name === siteName);
        if (refreshed) site = refreshed;
      },
      getServiceState: id => manager.state(id),
      startService: async id => {
        if (typeof isInstalled === 'function' && !isInstalled(getServices().get(id))) {
          throw new Error(`Dịch vụ "${id}" chưa được cài đặt.`);
        }
        await startService(id);
      },
      getPortConflicts: ports => telemetryMod.getPortConflicts(ports),
      openEditor: siteName => editorMod.openInCode(findSite(siteName).directory, settings),
      openExternalTerminal: siteName => getTerminal().openTerminal(paths, settings, getServices(), siteName),
      prepareSiteTerminal: siteName => prepareTerminal(paths, settings, getServices(), siteName),
      openUrl: url => shell.openExternal(url)
    });
    if (result.status === 'done') {
      sites.set(paths.sites, paths.www, settings, getServices(), { name: site.name, lastOpenedAt: new Date().toISOString() });
      logActivity({ category: 'project', action: 'Bắt đầu làm việc', target: `${site.name} (${site.php})`, status: 'ok' });
    }
    return result;
  })));

  ipcMain.handle('project:logs:snapshot', respond(value => {
    const name = typeof value === 'string' ? value : value?.name;
    const site = findSite(name);
    const logFiles = phpLogsMod.discoverProjectLogFiles(paths, site);
    return {
      siteName: site.name,
      cursors: phpLogsMod.createLogCursors(logFiles),
      capturedAt: new Date().toISOString()
    };
  }));

  ipcMain.handle('project:logs:read', respond(value => {
    const req = isRecord(value) ? value : { name: typeof value === 'string' ? value : '' };
    const allSites = sites.load(paths.sites, paths.www, settings.tld, settings.phpRuntime);
    const site = allSites.find(s => s.name === req.name);
    if (!site) throw new Error(`Không tìm thấy dự án "${req.name}".`);
    return phpLogsMod.analyzeProjectLogs({
      paths,
      site,
      allSites,
      cursors: isRecord(req.cursors) ? req.cursors : null,
      mode: req.mode === 'since' ? 'since' : 'recent'
    });
  }));

  ipcMain.handle('project:logs:openLocation', respond(value => {
    const req = isRecord(value) ? value : {};
    const site = findSite(req.name);
    return editorMod.openFileAtLine(site.directory, req.filePath, req.line, settings, { column: req.column || 0 });
  }));

  ipcMain.handle('open:externalPath', respond(value => {
    if (typeof value !== 'string' || !value || !fs.existsSync(value)) throw new Error('Đường dẫn không tồn tại.');
    return shell.openPath(value);
  }));
}

module.exports = { registerExtraIpc };
