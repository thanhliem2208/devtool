const net = require('node:net');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const run = promisify(execFile);

function parseNetstat(output) {
  return output.split(/\r?\n/).map(line => {
    const match = line.match(/^\s*TCP\s+\S+:(\d+)\s+[^\s]+\s+LISTENING\s+(\d+)/i);
    return match ? { port: Number(match[1]), pid: Number(match[2]) } : null;
  }).filter(Boolean);
}

function listListeningPorts() {
  return new Promise((resolve, reject) => execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(parseNetstat(stdout))));
}

function checkPort(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true))).listen(port, host);
  });
}

function waitForPortFree(port, timeout = 2500, host = '127.0.0.1') {
  const started = Date.now();
  return new Promise(resolve => {
    const check = () => checkPort(port, host).then(open => {
      if (open) return resolve(true);
      if (Date.now() - started >= timeout) return resolve(false);
      setTimeout(check, 100);
    }).catch(() => resolve(false));
    check();
  });
}

function waitForPort(port, timeout = 10000, host = '127.0.0.1') {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => checkPort(port, host).then(open => {
      if (!open) return resolve(true);
      if (Date.now() - started >= timeout) return reject(new Error(`Timed out waiting for port ${port}`));
      setTimeout(check, 100);
    }).catch(reject);
    check();
  });
}

async function listProcesses() {
  const script = 'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}; @(Get-CimInstance Win32_Process -Filter "ExecutablePath IS NOT NULL" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate) | ConvertTo-Json -Compress';
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
  const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '') || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

function ownedProcesses(records, processes, bin) {
  const base = fs.realpathSync(bin).toLowerCase() + path.sep;
  return records.filter(record => {
    if (!Number.isInteger(record.pid) || record.pid <= 0 || record.pid === process.pid || typeof record.exe !== 'string' || !record.created) return false;
    let executable;
    try { executable = fs.realpathSync(record.exe).toLowerCase(); } catch { return false; }
    if (!executable.startsWith(base)) return false;
    return processes.some(item => item.ProcessId === record.pid && item.ExecutablePath?.toLowerCase() === executable && item.CreationDate === record.created);
  });
}

async function cleanupOrphans(file, bin, inspect = listProcesses, terminate = async pid => {
  await run('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 20000 });
}) {
  if (!fs.existsSync(file)) return [];
  const records = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(records)) throw new Error('Danh sách tiến trình cũ không hợp lệ. Kiểm tra data/processes.json.');
  const removed = [];
  for (const record of ownedProcesses(records, await inspect(), bin)) {
    if (!ownedProcesses([record], await inspect(), bin).length) continue;
    await terminate(record.pid);
    removed.push(record.pid);
  }
  fs.rmSync(file, { force: true });
  return removed;
}

async function rememberProcesses(file, bin, children, inspect = listProcesses) {
  if (!children.size && !fs.existsSync(file)) return [];
  const processes = await inspect();
  const roots = new Set([...children.values()].map(child => child.pid));
  const selected = new Set(roots);
  let previous;
  do {
    previous = selected.size;
    for (const item of processes) if (selected.has(item.ParentProcessId)) selected.add(item.ProcessId);
  } while (previous !== selected.size);
  const previousRecords = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const records = [...previousRecords, ...processes.filter(item => selected.has(item.ProcessId)).map(item => ({ pid: item.ProcessId, exe: item.ExecutablePath, created: item.CreationDate }))];
  const owned = [...new Map(ownedProcesses(records, processes, bin).map(record => [record.pid, record])).values()];
  const temporary = file + '.tmp';
  try { fs.writeFileSync(temporary, JSON.stringify(owned)); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
  return owned;
}

module.exports = { parseNetstat, listListeningPorts, checkPort, waitForPort, waitForPortFree, listProcesses, ownedProcesses, cleanupOrphans, rememberProcesses };
