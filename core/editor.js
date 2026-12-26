const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function isFile(filePath) {
  return Boolean(filePath && fs.statSync(filePath, { throwIfNoEntry: false })?.isFile());
}

function findInPath(env, exes) {
  const lower = new Set(exes.map(e => e.toLowerCase()));
  for (const entry of (env.PATH || '').split(path.delimiter)) {
    const dir = entry.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    for (const exe of exes) {
      const direct = path.join(dir, exe);
      if (isFile(direct)) return direct;
      if (path.basename(dir).toLowerCase() === 'bin') {
        const parent = path.join(path.dirname(dir), exe);
        if (isFile(parent)) return parent;
      }
    }
    if (lower.has('phpstorm64.exe')) {
      const p = path.join(dir, 'phpstorm64.exe');
      if (isFile(p)) return p;
    }
  }
  return '';
}

function findCode(env = process.env) {
  const roots = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    env['ProgramFiles(x86)']
  ].filter(Boolean);
  const candidates = roots.map(root => path.join(root, 'Microsoft VS Code', 'Code.exe'));
  const found = candidates.find(isFile);
  if (found) return found;
  return findInPath(env, ['Code.exe', 'code.cmd']);
}

function findEditorExecutable(editorId = 'vscode', customPath = '', env = process.env) {
  if (editorId === 'custom' && customPath && isFile(customPath)) {
    return customPath;
  }
  const roots = [
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    env['ProgramFiles(x86)']
  ].filter(Boolean);
  const map = {
    vscode: {
      dirs: ['Microsoft VS Code'],
      exes: ['Code.exe']
    },
    cursor: {
      dirs: ['cursor', 'Cursor'],
      exes: ['Cursor.exe']
    },
    windsurf: {
      dirs: ['Windsurf', 'windsurf'],
      exes: ['Windsurf.exe']
    },
    antigravity: {
      dirs: ['Antigravity', 'antigravity'],
      exes: ['Antigravity.exe']
    },
    phpstorm: {
      dirs: ['JetBrains'],
      exes: ['phpstorm64.exe', 'phpstorm.exe']
    }
  };
  const spec = map[editorId] || map.vscode;
  for (const root of roots) {
    for (const dirName of spec.dirs) {
      const base = path.join(root, dirName);
      for (const exe of spec.exes) {
        const direct = path.join(base, exe);
        if (isFile(direct)) return direct;
        const bin = path.join(base, 'bin', exe);
        if (isFile(bin)) return bin;
      }
      if (editorId === 'phpstorm' && fs.existsSync(base)) {
        try {
          for (const sub of fs.readdirSync(base)) {
            if (!/phpstorm/i.test(sub)) continue;
            const candidate = path.join(base, sub, 'bin', 'phpstorm64.exe');
            if (isFile(candidate)) return candidate;
          }
        } catch {}
      }
    }
  }
  const fromPath = findInPath(env, spec.exes);
  if (fromPath) return fromPath;
  if (editorId !== 'vscode') return findCode(env);
  return '';
}

async function openInCode(directory, settings = {}) {
  if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Thư mục dự án không còn tồn tại.');
  }
  const editorId = settings?.defaultEditor || 'vscode';
  const executable = findEditorExecutable(editorId, settings?.customEditorPath || '');
  if (!executable) {
    throw new Error('Chưa tìm thấy editor đã cấu hình. Hãy cài VS Code/Cursor hoặc chọn đường dẫn editor tùy chỉnh trong Cài đặt.');
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [directory], { env, detached: true, windowsHide: false, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
  return { editor: editorId, executable };
}

module.exports = { findCode, findEditorExecutable, openInCode };
