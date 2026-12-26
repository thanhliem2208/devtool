const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const runFile = promisify(execFile);

const GITIGNORE_PRESETS = {
  nasani: [
    'vendor/',
    'node_modules/',
    '.env',
    '.env.bak',
    'caches/*',
    '!caches/.htaccess',
    '!caches/.gitkeep',
    'compiled/*',
    '!compiled/.gitkeep',
    'thumbs/*',
    '!thumbs/.htaccess',
    '!thumbs/.gitkeep',
    '*.log',
    '.DS_Store',
    'Thumbs.db'
  ].join('\n') + '\n',
  laravel: [
    '/vendor',
    '/node_modules',
    '/.env',
    '/public/hot',
    '/public/storage',
    '/storage/*.key',
    '/storage/logs/*.log',
    '/bootstrap/cache/*.php',
    '.DS_Store',
    'Thumbs.db'
  ].join('\n') + '\n',
  wordpress: [
    'wp-config.php',
    'wp-content/uploads/',
    'wp-content/cache/',
    'wp-content/upgrade/',
    '*.log',
    '.DS_Store',
    'Thumbs.db'
  ].join('\n') + '\n',
  php: [
    'vendor/',
    'node_modules/',
    '.env',
    '*.log',
    '.DS_Store',
    'Thumbs.db'
  ].join('\n') + '\n'
};

async function runGit(dir, args, timeout = 30000) {
  const { stdout } = await runFile('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: dir,
    windowsHide: true,
    timeout,
    maxBuffer: 8 * 1024 * 1024
  });
  return stdout;
}

async function isGitAvailable() {
  try {
    const { stdout } = await runFile('git', ['--version'], { windowsHide: true, timeout: 5000 });
    return { ok: true, version: stdout.trim() };
  } catch {
    return { ok: false, version: '' };
  }
}

async function getStatus(dir) {
  if (!dir || !fs.existsSync(dir)) throw new Error('Không tìm thấy thư mục dự án.');
  if (!fs.existsSync(path.join(dir, '.git'))) {
    return { isRepo: false, branch: '', ahead: 0, behind: 0, files: [] };
  }
  const out = await runGit(dir, ['status', '--porcelain=v1', '-b']);
  const lines = out.split(/\r?\n/).filter(Boolean);
  let branch = '';
  let ahead = 0;
  let behind = 0;
  const files = [];
  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3);
      const bMatch = header.match(/^([^.\s]+)/);
      branch = bMatch ? bMatch[1] : header;
      const aMatch = header.match(/ahead (\d+)/);
      const beMatch = header.match(/behind (\d+)/);
      ahead = aMatch ? Number(aMatch[1]) : 0;
      behind = beMatch ? Number(beMatch[1]) : 0;
      continue;
    }
    const xy = line.slice(0, 2);
    const filePath = line.slice(3).trim();
    files.push({
      status: xy.trim() || 'M',
      staged: xy[0] !== ' ' && xy[0] !== '?',
      path: filePath
    });
  }
  return { isRepo: true, branch, ahead, behind, files };
}

async function getDiff(dir, filePath = '') {
  const args = ['diff'];
  if (filePath) args.push('--', filePath);
  const diff = await runGit(dir, args);
  if (diff.trim() || !filePath) return diff;
  const full = path.join(dir, filePath);
  if (fs.existsSync(full) && fs.statSync(full).isFile() && fs.statSync(full).size < 200000) {
    return fs.readFileSync(full, 'utf8').split(/\r?\n/).slice(0, 200).map(l => `+${l}`).join('\n');
  }
  return '';
}

async function getBranches(dir) {
  const out = await runGit(dir, ['branch', '-a', '--format=%(refname:short)|%(HEAD)']);
  return out.split(/\r?\n/).filter(Boolean).map(line => {
    const [name, head] = line.split('|');
    return { name, current: head === '*' };
  });
}

async function checkoutBranch(dir, branch, createNew = false) {
  const clean = String(branch || '').trim();
  if (!clean || /[\s~^:?*\[\\]/.test(clean)) throw new Error('Tên branch không hợp lệ.');
  const args = createNew ? ['checkout', '-b', clean] : ['checkout', clean];
  await runGit(dir, args);
  return getStatus(dir);
}

async function commitChanges(dir, message, files = []) {
  const msg = String(message || '').trim();
  if (!msg) throw new Error('Vui lòng nhập nội dung commit.');
  if (Array.isArray(files) && files.length) {
    await runGit(dir, ['add', '--', ...files]);
  } else {
    await runGit(dir, ['add', '-A']);
  }
  const out = await runGit(dir, ['commit', '-m', msg]);
  return { output: out.trim(), status: await getStatus(dir) };
}

async function pull(dir) {
  const out = await runGit(dir, ['pull'], 60000);
  return { output: out.trim(), status: await getStatus(dir) };
}

async function push(dir) {
  const out = await runGit(dir, ['push'], 60000);
  return { output: out.trim(), status: await getStatus(dir) };
}

async function getLog(dir, limit = 30) {
  if (!fs.existsSync(path.join(dir, '.git'))) return [];
  const count = Math.max(1, Math.min(200, Number(limit) || 30));
  const out = await runGit(dir, ['log', `-n${count}`, '--pretty=format:%h|%an|%ad|%s', '--date=short']);
  return out.split(/\r?\n/).filter(Boolean).map(line => {
    const [hash, author, date, ...rest] = line.split('|');
    return { hash, author, date, subject: rest.join('|') };
  });
}

async function cloneRepo(url, destDir) {
  const cleanUrl = String(url || '').trim();
  if (!/^(?:https?:\/\/|git@|ssh:\/\/)/i.test(cleanUrl)) {
    throw new Error('URL repository không hợp lệ.');
  }
  if (fs.existsSync(destDir)) throw new Error('Thư mục đích đã tồn tại.');
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  await runFile('git', ['clone', '--depth', '1', cleanUrl, destDir], { windowsHide: true, timeout: 180000 });
  return { destDir };
}

function createGitignore(dir, preset = 'nasani') {
  if (!dir || !fs.existsSync(dir)) throw new Error('Không tìm thấy thư mục dự án.');
  const content = GITIGNORE_PRESETS[preset] || GITIGNORE_PRESETS.php;
  const target = path.join(dir, '.gitignore');
  fs.writeFileSync(target, content, 'utf8');
  return { path: target, preset, bytes: Buffer.byteLength(content, 'utf8') };
}

module.exports = {
  GITIGNORE_PRESETS,
  isGitAvailable,
  getStatus,
  getDiff,
  getBranches,
  checkoutBranch,
  commitChanges,
  pull,
  push,
  getLog,
  cloneRepo,
  createGitignore
};
