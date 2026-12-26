const backupMod = require('./backup');
const { redactJobText } = require('./jobs');

function getDueSchedules(scheduleDoc, nowMs = Date.now()) {
  if (!scheduleDoc || typeof scheduleDoc !== 'object') return [];
  const items = Array.isArray(scheduleDoc.items) ? scheduleDoc.items : [];
  if (scheduleDoc.needsProjectSelection && items.length === 0) return [];
  const due = [];
  const seenProjects = new Set();
  for (const item of items) {
    if (!item || !item.enabled || !item.project) continue;
    if (seenProjects.has(item.project)) continue;
    const nextIso = item.nextRunAt || backupMod.computeNextRunAt(item, nowMs);
    const nextMs = Date.parse(nextIso);
    if (Number.isNaN(nextMs) || nowMs >= nextMs) {
      seenProjects.add(item.project);
      due.push({ ...item, nextRunAt: nextIso });
    }
  }
  return due;
}

function createBackupScheduler({
  paths,
  loadSites,
  getDbApi,
  jobQueue,
  now = () => Date.now(),
  checkIntervalMs = 60000,
  onUpdate = null,
  onActivity = null,
  checkDiskFn = undefined
} = {}) {
  let timer = null;

  const updateProjectSchedule = (project, patch) => {
    const current = backupMod.loadBackupSchedule(paths.backupSchedule, now());
    const idx = current.items.findIndex(it => it.project === project);
    if (idx < 0) return current;
    const updated = { ...current.items[idx], ...patch };
    const nextItems = [...current.items];
    nextItems[idx] = updated;
    const saved = backupMod.saveBackupSchedule(paths.backupSchedule, { ...current, items: nextItems }, now());
    if (typeof onUpdate === 'function') {
      try { onUpdate(saved); } catch {}
    }
    return saved;
  };

  const enqueueScheduleItem = (item, triggerLabel = 'Sao lưu định kỳ') => {
    const scheduledNow = now();
    const intervalMs = Math.max(1, Math.min(720, Number(item.intervalHours) || 24)) * 3600 * 1000;
    const result = jobQueue.enqueue({
      type: 'backup',
      project: item.project,
      label: `${triggerLabel}: ${item.project}`,
      dedupeKey: `scheduled-backup:${item.project}`,
      cancellable: true,
      meta: {
        scheduleId: item.id,
        backupType: item.type || 'full',
        retention: item.retention || 10,
        scheduled: true
      },
      runner: async ctx => {
        const sites = typeof loadSites === 'function' ? loadSites() : [];
        const site = (sites || []).find(s => s.name === item.project);
        if (!site) {
          throw new Error(`Không tìm thấy dự án "${item.project}" trong danh sách sites.`);
        }
        const needsDb = item.type === 'database' || (item.type === 'full' && Boolean(site.dbName));
        const dbApi = needsDb && typeof getDbApi === 'function' ? getDbApi() : null;
        const entry = await backupMod.createBackup({
          paths,
          site,
          dbApi,
          type: item.type || 'full',
          note: triggerLabel,
          retention: item.retention || 10,
          checkDiskFn: checkDiskFn || backupMod.checkFreeDisk,
          signal: ctx.signal,
          onProgress: p => ctx.setProgress({ percent: p.percent, stage: p.stage, message: p.label })
        });
        return entry;
      }
    });

    if (!result.deduplicated) {
      result.promise.then(
        entry => {
          const doneAt = now();
          updateProjectSchedule(item.project, {
            lastRunAt: new Date(doneAt).toISOString(),
            lastSuccessAt: new Date(doneAt).toISOString(),
            nextRunAt: new Date(doneAt + intervalMs).toISOString(),
            lastError: '',
            lastBackupId: entry?.id || ''
          });
          if (typeof onActivity === 'function') {
            try { onActivity({ category: 'backup', action: triggerLabel, target: item.project, status: 'ok' }); } catch {}
          }
        },
        err => {
          if (err?.name === 'AbortError' || err?.code === 'JOB_CANCELLED') {
            return;
          }
          const failAt = now();
          const retryMs = Math.min(intervalMs, 3600 * 1000);
          updateProjectSchedule(item.project, {
            lastRunAt: new Date(failAt).toISOString(),
            nextRunAt: new Date(failAt + retryMs).toISOString(),
            lastError: redactJobText(err?.message || String(err))
          });
          if (typeof onActivity === 'function') {
            try { onActivity({ category: 'backup', action: triggerLabel, target: item.project, status: 'error', detail: redactJobText(err?.message || '') }); } catch {}
          }
        }
      );
    }

    return {
      project: item.project,
      jobId: result.job.id,
      deduplicated: result.deduplicated,
      promise: result.promise,
      startedAt: new Date(scheduledNow).toISOString()
    };
  };

  function tick() {
    const doc = backupMod.loadBackupSchedule(paths.backupSchedule, now());
    const due = getDueSchedules(doc, now());
    return due.map(item => enqueueScheduleItem(item, 'Sao lưu định kỳ'));
  }

  function runNow(project) {
    const doc = backupMod.loadBackupSchedule(paths.backupSchedule, now());
    const item = doc.items.find(it => it.project === project);
    if (!item) {
      throw new Error(`Chưa có lịch backup cho dự án "${project}".`);
    }
    return enqueueScheduleItem(item, 'Chạy lịch sao lưu');
  }

  function start() {
    stop();
    try { tick(); } catch {}
    timer = setInterval(() => {
      try { tick(); } catch {}
    }, Math.max(5000, Number(checkIntervalMs) || 60000));
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    tick,
    runNow,
    start,
    stop
  };
}

module.exports = {
  getDueSchedules,
  createBackupScheduler,
  computeNextRunAt: backupMod.computeNextRunAt
};
