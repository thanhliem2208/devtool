const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { prepareTerminal } = require('./terminal');

const sessions = new Map();

const DEFAULT_QUICK_COMMANDS = [
  { id: 'qc_composer_install', label: 'composer install', command: 'composer install' },
  { id: 'qc_composer_update', label: 'composer update', command: 'composer update' },
  { id: 'qc_npm_install', label: 'npm install', command: 'npm install' },
  { id: 'qc_npm_dev', label: 'npm run dev', command: 'npm run dev' },
  { id: 'qc_npm_build', label: 'npm run build', command: 'npm run build' }
];

function loadTerminalCommands(file) {
  const def = { global: DEFAULT_QUICK_COMMANDS, bySite: {}, history: [] };
  if (!file || !fs.existsSync(file)) return def;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      global: Array.isArray(parsed.global) && parsed.global.length ? parsed.global : DEFAULT_QUICK_COMMANDS,
      bySite: parsed.bySite && typeof parsed.bySite === 'object' ? parsed.bySite : {},
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : []
    };
  } catch {
    return def;
  }
}

function saveTerminalCommands(file, data) {
  const next = {
    global: Array.isArray(data?.global) ? data.global : DEFAULT_QUICK_COMMANDS,
    bySite: data?.bySite && typeof data.bySite === 'object' ? data.bySite : {},
    history: Array.isArray(data?.history) ? data.history.slice(0, 100) : []
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

function createSession({ id, siteName, shellType = 'powershell', strictSitePhp = false, paths, settings, services, onOutput, onExit }) {
  if (!id) throw new Error('Thiếu mã phiên terminal.');
  closeSession(id);

  let cwd = paths.www;
  let env = { ...process.env };
  let phpId = '';
  let phpExe = '';
  if (siteName) {
    try {
      const prepared = prepareTerminal(paths, settings, services, siteName);
      cwd = prepared.cwd;
      env = prepared.env;
      phpId = prepared.phpId || '';
      phpExe = prepared.phpExe || '';
    } catch (err) {
      if (strictSitePhp) throw err;
    }
  }

  const isPs = shellType !== 'cmd';
  const exe = process.platform === 'win32'
    ? (isPs ? 'powershell.exe' : (process.env.ComSpec || 'cmd.exe'))
    : '/bin/sh';
  const args = process.platform === 'win32'
    ? (isPs ? ['-NoLogo', '-NoExit', '-Command', '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'] : ['/Q', '/K', 'chcp 65001 >nul'])
    : [];

  const child = spawn(exe, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  sessions.set(id, { id, siteName, shellType, child, cwd, phpId, phpExe });
  child.stdout.on('data', chunk => onOutput?.({ id, stream: 'stdout', data: chunk.toString('utf8') }));
  child.stderr.on('data', chunk => onOutput?.({ id, stream: 'stderr', data: chunk.toString('utf8') }));
  child.once('exit', code => {
    sessions.delete(id);
    onExit?.({ id, code });
  });
  child.once('error', err => {
    onOutput?.({ id, stream: 'stderr', data: err.message + '\n' });
    sessions.delete(id);
    onExit?.({ id, code: -1 });
  });

  return { id, siteName, shellType, cwd, pid: child.pid, phpId, phpExe };
}

function writeSession(id, input) {
  const session = sessions.get(id);
  if (!session || !session.child || session.child.killed) throw new Error('Phiên terminal không còn hoạt động.');
  const text = String(input ?? '');
  session.child.stdin.write(text.endsWith('\n') ? text : `${text}\r\n`);
  return true;
}

function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return false;
  try {
    session.child.kill();
  } catch {}
  sessions.delete(id);
  return true;
}

function closeAllSessions() {
  for (const id of [...sessions.keys()]) closeSession(id);
}

module.exports = {
  DEFAULT_QUICK_COMMANDS,
  loadTerminalCommands,
  saveTerminalCommands,
  createSession,
  writeSession,
  closeSession,
  closeAllSessions
};
