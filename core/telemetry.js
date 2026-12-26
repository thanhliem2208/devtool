const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { listListeningPorts } = require('./ports');

const runFile = promisify(execFile);

let prevCpuSnapshot = null;
let storageCache = { at: 0, data: null };
let procCache = { at: 0, key: '', data: {} };

function readCpuTotals() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total, cores: cpus.length || 1 };
}

function getCpuPercent() {
  const current = readCpuTotals();
  if (!prevCpuSnapshot) {
    prevCpuSnapshot = current;
    return 0;
  }
  const idleDiff = current.idle - prevCpuSnapshot.idle;
  const totalDiff = current.total - prevCpuSnapshot.total;
  prevCpuSnapshot = current;
  if (totalDiff <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)));
}

function getDiskStats(rootPath) {
  try {
    const target = rootPath && fs.existsSync(rootPath) ? rootPath : os.homedir();
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(target);
      const total = Number(stat.blocks) * Number(stat.bsize);
      const free = Number(stat.bavail) * Number(stat.bsize);
      const used = Math.max(0, total - free);
      const percent = total > 0 ? Math.round((used / total) * 100) : 0;
      return { totalBytes: total, freeBytes: free, usedBytes: used, percent };
    }
  } catch {}
  return { totalBytes: 0, freeBytes: 0, usedBytes: 0, percent: 0 };
}

function getSystemMetrics(rootPath) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const ramPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;
  const cpuPercent = getCpuPercent();
  const disk = getDiskStats(rootPath);
  return {
    at: Date.now(),
    cpu: { percent: cpuPercent, cores: os.cpus()?.length || 1 },
    ram: { totalBytes: totalMem, usedBytes: usedMem, freeBytes: freeMem, percent: ramPercent },
    disk
  };
}

function getDirectorySizeSafe(dirPath, maxEntries = 25000) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let total = 0;
  let seen = 0;
  const stack = [dirPath];
  while (stack.length && seen < maxEntries) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (seen >= maxEntries) break;
      seen += 1;
      const full = path.join(current, name);
      let stat;
      try {
        stat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        stack.push(full);
      } else if (stat.isFile()) {
        total += stat.size;
      }
    }
  }
  return total;
}

function getStorageStats(paths, force = false) {
  if (!force && storageCache.data && Date.now() - storageCache.at < 60000) {
    return storageCache.data;
  }
  const dbBytes = getDirectorySizeSafe(path.join(paths.data, 'mariadb')) + getDirectorySizeSafe(path.join(paths.data, 'mysql'));
  const data = {
    wwwBytes: getDirectorySizeSafe(paths.www),
    databaseBytes: dbBytes,
    backupsBytes: getDirectorySizeSafe(paths.backups),
    logsBytes: getDirectorySizeSafe(paths.logs),
    cacheBytes: getDirectorySizeSafe(paths.runtime),
    measuredAt: new Date().toISOString()
  };
  storageCache = { at: Date.now(), data };
  return data;
}

async function getProcessMetrics(pids = []) {
  const valid = [...new Set(pids.map(Number).filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  if (!valid.length || process.platform !== 'win32') return {};
  const key = valid.join(',');
  if (procCache.key === key && Date.now() - procCache.at < 3000) return procCache.data;
  try {
    const script = `@(Get-Process -Id ${key} -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,WorkingSet64,CPU) | ConvertTo-Json -Compress`;
    const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 2 * 1024 * 1024
    });
    const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || '[]');
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const map = {};
    for (const item of items) {
      if (!item || !item.Id) continue;
      map[item.Id] = {
        pid: item.Id,
        name: String(item.ProcessName || ''),
        ramBytes: Number(item.WorkingSet64 || 0),
        cpuSec: Number(item.CPU || 0)
      };
    }
    procCache = { at: Date.now(), key, data: map };
    return map;
  } catch {
    return procCache.key === key ? procCache.data : {};
  }
}

async function getPortConflicts(ports = []) {
  const targetPorts = [...new Set(ports.map(Number).filter(p => Number.isInteger(p) && p > 0 && p <= 65535))];
  if (!targetPorts.length) return [];
  let listening = [];
  try {
    listening = await listListeningPorts();
  } catch {
    return [];
  }
  const matches = listening.filter(item => targetPorts.includes(item.port));
  if (!matches.length) return [];
  const pids = matches.map(m => m.pid);
  const procMap = await getProcessMetrics(pids);
  return matches.map(m => ({
    port: m.port,
    pid: m.pid,
    processName: procMap[m.pid]?.name || ''
  }));
}

module.exports = {
  getSystemMetrics,
  getDirectorySizeSafe,
  getStorageStats,
  getProcessMetrics,
  getPortConflicts
};
