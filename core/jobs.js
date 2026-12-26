const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEPLOY_JOB_TYPES = new Set(['deploy', 'deploy_sync_db', 'deploy_rollback']);
const SENSITIVE_KEYS = new Set([
  'password',
  'pass',
  'remotedbpass',
  'dbpass',
  'dbpassword',
  'ftppass',
  'ftppassword',
  'apikey',
  'token',
  'secret',
  'vipkey'
]);

function isDeployJobType(type) {
  return DEPLOY_JOB_TYPES.has(String(type || '').trim());
}

function redactJobText(text) {
  let out = String(text ?? '');
  out = out.replace(/((?:ftp|ftps|sftp|http|https):\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3');
  out = out.replace(/\b(PASS\s+)([^\r\n]+)/gi, '$1[REDACTED]');
  out = out.replace(/((?:DB_PASSWORD|API_KEY|SECRET|TOKEN|PASS|PASSWORD|FTP_PASS|REMOTE_DB_PASS|MYSQL_PWD|VIP_KEY)\s*[:=]\s*)["']?([^\s"'\n\r,;]+)["']?/gi, '$1[REDACTED]');
  out = out.replace(/("(?:password|pass|remoteDbPass|dbPass|dbPassword|ftpPass|ftpPassword|apiKey|token|secret|vipKey)"\s*:\s*")([^"]*)(")/gi, '$1[REDACTED]$3');
  out = out.replace(/(Authorization\s*:\s*Bearer\s+)[^\s\n\r]+/gi, '$1[REDACTED]');
  out = out.replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  out = out.replace(/sk-[A-Za-z0-9_-]{20,}/g, '[REDACTED_KEY]');
  return out;
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const clean = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      clean[key] = value ? '[REDACTED]' : '';
    } else if (typeof value === 'string') {
      clean[key] = redactJobText(value);
    } else if (Array.isArray(value)) {
      clean[key] = value.map(item => (typeof item === 'string' ? redactJobText(item) : item));
    } else if (value && typeof value === 'object') {
      clean[key] = sanitizeMeta(value);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

function snapshotJob(job) {
  return {
    id: job.id,
    type: job.type,
    project: job.project,
    label: job.label,
    dedupeKey: job.dedupeKey,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    progress: { ...(job.progress || { percent: 0, stage: '', message: '' }) },
    error: job.error || '',
    cancellable: Boolean(job.cancellable),
    requiresConfirmToRetry: Boolean(job.requiresConfirmToRetry),
    logCount: Array.isArray(job.logs) ? job.logs.length : 0,
    logs: Array.isArray(job.logs) ? [...job.logs] : [],
    meta: job.meta ? { ...job.meta } : {},
    resultSummary: job.resultSummary || null
  };
}

function makeAbortError(message = 'Tác vụ đã bị hủy.') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.code = 'JOB_CANCELLED';
  return err;
}

function readJobsFile(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJobsFile(file, list) {
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function createJobQueue({ file = '', onChange = null, maxHistory = 100, now = () => Date.now() } = {}) {
  const limit = Math.max(10, Number(maxHistory) || 100);
  const nowIso = () => new Date(now()).toISOString();
  const jobs = [];
  const pending = [];
  const deferred = new Map();
  let runningId = '';
  let runningController = null;
  let pumping = false;

  const persist = () => {
    const trimmed = jobs.slice(0, limit);
    if (trimmed.length !== jobs.length) {
      jobs.length = 0;
      jobs.push(...trimmed);
    }
    try {
      writeJobsFile(file, jobs);
    } catch {}
  };

  const emitChange = () => {
    if (typeof onChange === 'function') {
      try {
        onChange(jobs.map(snapshotJob));
      } catch {}
    }
  };

  const appendLog = (job, line) => {
    if (!Array.isArray(job.logs)) job.logs = [];
    const safe = redactJobText(line).trim();
    if (!safe) return;
    job.logs.push(`[${nowIso()}] ${safe}`);
    if (job.logs.length > 200) {
      job.logs.splice(0, job.logs.length - 200);
    }
  };

  const initial = readJobsFile(file);
  let recovered = false;
  for (const raw of initial) {
    if (!raw || typeof raw !== 'object' || !raw.id) continue;
    const item = {
      id: String(raw.id),
      type: String(raw.type || 'task'),
      project: String(raw.project || ''),
      label: redactJobText(raw.label || ''),
      dedupeKey: String(raw.dedupeKey || ''),
      status: String(raw.status || 'failed'),
      createdAt: String(raw.createdAt || nowIso()),
      startedAt: String(raw.startedAt || ''),
      finishedAt: String(raw.finishedAt || ''),
      progress: raw.progress && typeof raw.progress === 'object' ? { ...raw.progress } : { percent: 0, stage: '', message: '' },
      error: redactJobText(raw.error || ''),
      cancellable: Boolean(raw.cancellable),
      requiresConfirmToRetry: Boolean(raw.requiresConfirmToRetry || isDeployJobType(raw.type)),
      logs: Array.isArray(raw.logs) ? raw.logs.map(l => redactJobText(l)).slice(-200) : [],
      meta: sanitizeMeta(raw.meta),
      resultSummary: raw.resultSummary && typeof raw.resultSummary === 'object' ? sanitizeMeta(raw.resultSummary) : null
    };
    if (item.status === 'running' || item.status === 'queued') {
      item.status = 'interrupted';
      item.finishedAt = nowIso();
      item.cancellable = false;
      item.requiresConfirmToRetry = isDeployJobType(item.type);
      item.error = isDeployJobType(item.type)
        ? 'Ứng dụng đã đóng đột ngột khi đang deploy. Không tự chạy lại; hãy xác nhận trước khi thử lại.'
        : 'Ứng dụng đã đóng đột ngột khi tác vụ chưa hoàn tất.';
      item.progress = {
        percent: Number(item.progress.percent || 0),
        stage: 'interrupted',
        message: 'Bị gián đoạn khi đóng ứng dụng.'
      };
      appendLog(item, isDeployJobType(item.type)
        ? 'Đánh dấu gián đoạn sau khi mở lại ứng dụng. Không tự ghi tiếp lên hosting.'
        : 'Đánh dấu gián đoạn sau khi mở lại ứng dụng.');
      recovered = true;
    }
    jobs.push(item);
  }
  if (recovered) {
    persist();
  }

  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (pending.length > 0) {
        const entry = pending.shift();
        const job = jobs.find(j => j.id === entry.id);
        if (!job || job.status !== 'queued') continue;

        runningId = job.id;
        runningController = new AbortController();
        job.status = 'running';
        job.startedAt = nowIso();
        job.progress = { percent: 0, stage: 'starting', message: 'Đang khởi chạy tác vụ…' };
        appendLog(job, `Bắt đầu ${job.label || job.type}${job.project ? ` (${job.project})` : ''}`);
        persist();
        emitChange();

        const ctx = {
          jobId: job.id,
          signal: runningController.signal,
          setProgress: info => {
            if (!info || typeof info !== 'object') return;
            const pct = info.percent !== undefined ? Math.max(0, Math.min(100, Number(info.percent) || 0)) : job.progress.percent;
            const stage = info.stage !== undefined ? String(info.stage) : job.progress.stage;
            const msgRaw = info.message ?? info.label;
            const message = msgRaw !== undefined ? redactJobText(msgRaw) : job.progress.message;
            job.progress = { percent: pct, stage, message };
            if (msgRaw) appendLog(job, message);
            emitChange();
          },
          log: line => {
            appendLog(job, line);
            emitChange();
          },
          setCancellable: flag => {
            job.cancellable = Boolean(flag);
            emitChange();
          }
        };

        try {
          const result = await entry.runner(ctx);
          if (runningController.signal.aborted) {
            job.status = 'cancelled';
            job.cancellable = false;
            job.finishedAt = nowIso();
            job.progress = { ...job.progress, stage: 'cancelled', message: 'Đã hủy tác vụ.' };
            appendLog(job, 'Tác vụ đã bị hủy.');
            persist();
            emitChange();
            entry.reject(makeAbortError('Tác vụ đã bị hủy.'));
          } else {
            job.status = 'completed';
            job.cancellable = false;
            job.finishedAt = nowIso();
            job.progress = { percent: 100, stage: 'done', message: 'Hoàn tất.' };
            if (result && typeof result === 'object' && !Array.isArray(result)) {
              job.resultSummary = sanitizeMeta({
                id: result.id || result.deployId || '',
                uploadedCount: result.uploadedCount ?? result.uploadedFiles,
                restoredCount: result.restoredCount,
                deletedNewCount: result.deletedNewCount,
                file: result.file || ''
              });
            }
            appendLog(job, 'Hoàn tất tác vụ.');
            persist();
            emitChange();
            entry.resolve(result);
          }
        } catch (error) {
          job.cancellable = false;
          job.finishedAt = nowIso();
          if (error?.name === 'AbortError' || runningController.signal.aborted) {
            job.status = 'cancelled';
            job.error = '';
            job.progress = { ...job.progress, stage: 'cancelled', message: 'Đã hủy tác vụ.' };
            appendLog(job, 'Tác vụ đã bị hủy.');
          } else {
            job.status = 'failed';
            job.error = redactJobText(error?.message || String(error));
            job.progress = { ...job.progress, stage: 'failed', message: job.error };
            appendLog(job, `Lỗi: ${job.error}`);
          }
          persist();
          emitChange();
          entry.reject(error);
        } finally {
          deferred.delete(job.id);
          runningId = '';
          runningController = null;
        }
      }
    } finally {
      pumping = false;
    }
  };

  function enqueue({ type, project = '', label = '', dedupeKey = '', meta = {}, cancellable = true, runner }) {
    if (typeof runner !== 'function') throw new Error('Thiếu hàm xử lý tác vụ.');
    const cleanKey = String(dedupeKey || '').trim();
    if (cleanKey) {
      const existing = jobs.find(j => j.dedupeKey === cleanKey && (j.status === 'queued' || j.status === 'running'));
      if (existing) {
        return {
          job: snapshotJob(existing),
          deduplicated: true,
          promise: deferred.get(existing.id)?.promise || Promise.resolve(null)
        };
      }
    }

    const id = `job_${now()}_${crypto.randomBytes(3).toString('hex')}`;
    const job = {
      id,
      type: String(type || 'task'),
      project: String(project || ''),
      label: redactJobText(label || type || 'Tác vụ nền'),
      dedupeKey: cleanKey,
      status: 'queued',
      createdAt: nowIso(),
      startedAt: '',
      finishedAt: '',
      progress: { percent: 0, stage: 'queued', message: 'Đang chờ trong hàng đợi…' },
      error: '',
      cancellable: Boolean(cancellable),
      requiresConfirmToRetry: isDeployJobType(type),
      logs: [],
      meta: sanitizeMeta(meta),
      resultSummary: null
    };
    appendLog(job, 'Đã xếp vào hàng đợi.');
    jobs.unshift(job);

    let resolveFn, rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    deferred.set(id, { promise, resolve: resolveFn, reject: rejectFn });
    pending.push({ id, runner, resolve: resolveFn, reject: rejectFn });

    persist();
    emitChange();
    Promise.resolve().then(pump);

    return {
      job: snapshotJob(job),
      deduplicated: false,
      promise
    };
  }

  function cancel(id) {
    const job = jobs.find(j => j.id === id);
    if (!job) throw new Error('Không tìm thấy tác vụ.');

    if (job.status === 'queued') {
      const idx = pending.findIndex(item => item.id === id);
      let entry = null;
      if (idx >= 0) {
        entry = pending.splice(idx, 1)[0];
      }
      job.status = 'cancelled';
      job.cancellable = false;
      job.finishedAt = nowIso();
      job.progress = { percent: 0, stage: 'cancelled', message: 'Đã hủy khi đang chờ.' };
      appendLog(job, 'Đã hủy tác vụ đang chờ trong hàng đợi.');
      deferred.delete(id);
      persist();
      emitChange();
      if (entry) entry.reject(makeAbortError('Đã hủy tác vụ đang chờ.'));
      return snapshotJob(job);
    }

    if (job.status === 'running') {
      if (!job.cancellable) {
        throw new Error('Tác vụ đang ở bước không thể hủy an toàn.');
      }
      if (runningId === id && runningController) {
        job.progress = { ...job.progress, message: 'Đang dừng an toàn…' };
        appendLog(job, 'Người dùng yêu cầu hủy tác vụ.');
        runningController.abort();
        emitChange();
      }
      return snapshotJob(job);
    }

    throw new Error('Tác vụ đã kết thúc và không thể hủy.');
  }

  function list(max = 50) {
    const n = Math.max(1, Number(max) || 50);
    return jobs.slice(0, n).map(snapshotJob);
  }

  function get(id) {
    const job = jobs.find(j => j.id === id);
    return job ? snapshotJob(job) : null;
  }

  function getLogs(id) {
    const job = jobs.find(j => j.id === id);
    if (!job) throw new Error('Không tìm thấy tác vụ.');
    return (job.logs || []).map(l => redactJobText(l));
  }

  function hasActive() {
    return jobs.some(j => j.status === 'queued' || j.status === 'running');
  }

  function hasRunning() {
    return Boolean(runningId);
  }

  function clearFinished() {
    const keep = jobs.filter(j => j.status === 'queued' || j.status === 'running');
    jobs.length = 0;
    jobs.push(...keep);
    persist();
    emitChange();
    return list();
  }

  return {
    enqueue,
    cancel,
    list,
    get,
    getLogs,
    hasActive,
    hasRunning,
    clearFinished
  };
}

module.exports = {
  createJobQueue,
  redactJobText,
  sanitizeMeta,
  isDeployJobType
};
